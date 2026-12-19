#!/usr/bin/env node
/**
 * Autonomous Alook Pipeline Worker for "Survival of the Funnest".
 * Watches a server's `brainstorm` -> `refinement` -> `adoption` forum channels
 * via $ALOOK_CLI and drives the entire lifecycle with zero manual agent intervention:
 *   1. New forum post in `brainstorm` -> generates variants on Nosana, boots in Daytona,
 *      runs 19-check browser playtest, replies with live URLs + screenshots + `--ask` vote card.
 *   2. Vote/reply selecting a variant in `brainstorm/#N` -> promotes to `refinement` with a
 *      short game title and preview-link-first opening post.
 *   3. Feedback reply in `refinement/#M` -> refines into `v(N+1)` in a fresh Daytona sandbox
 *      (preserving prior versions), replies with live URL + screenshot + `--ask` Adopt card.
 *   4. Adopt selection in `refinement/#M` -> freezes immutable version + publishes clean post
 *      in `adoption` with live URL, SHA-256, screenshot, and downloadable `.html` source.
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { getConfig } from "./config.js";
import { GameStudioPipeline } from "./pipeline.js";
import { StudioStore } from "./store.js";

export function detectStyleFromFeedback(text) {
  const s = String(text || "").toLowerCase();
  if (/8[\s-]?bit|nes\b|game\s*boy/.test(s)) return "pixel-8bit";
  if (/16[\s-]?bit|pixel|retro|snes|gba/.test(s)) return "pixel-16bit";
  if (/noir|monochrome|black[\s&and]+white|4[\s-]?color/.test(s)) return "noir-4color";
  if (/neon|cel[\s-]?shaded|cyber|anime/.test(s)) return "cel-neon";
  if (/arcade[\s-]?crisp|classic[\s-]?arcade/.test(s)) return "default";
  return undefined;
}

export function parsePromoteChoice(text, games = []) {
  const s = String(text || "");
  if (!/promote|variant\s+[abc]|choose|select|pick/i.test(s)) return null;
  for (let i = 0; i < games.length; i++) {
    const g = games[i];
    const letter = String.fromCharCode(65 + i);
    if (
      s.toLowerCase().includes(g.title.toLowerCase()) ||
      new RegExp(`variant\\s+${letter}\\b`, "i").test(s) ||
      new RegExp(`promote\\s+${letter}\\b`, "i").test(s)
    ) {
      return g;
    }
  }
  return null;
}

export function parseAdoptChoice(text, game) {
  const s = String(text || "");
  if (!/\badopt\b/i.test(s)) return null;
  if (/keep refining|not yet|don't adopt|do not adopt/i.test(s)) return null;
  const verMatch = s.match(/\bv(\d+)\b/i);
  if (verMatch) return Number(verMatch[1]);
  return game?.latestWorkingVersion || null;
}

function runAlook(args, stdinText = null) {
  const cli = process.env.ALOOK_CLI;
  if (!cli) throw new Error("ALOOK_CLI environment variable is required");
  const out = execFileSync(cli, args, {
    input: stdinText ?? undefined,
    encoding: "utf8",
    maxBuffer: 4 * 1024 * 1024,
  });
  return JSON.parse(out.trim());
}

function uploadAttachment(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return null;
  const res = runAlook(["message", "attachment", "upload", "--file", filePath]);
  return res?.success?.id || null;
}

function sendText(target, body, { reply = null, attachments = [] } = {}) {
  const args = ["message", "send", "--target", target];
  if (reply) args.push("--reply", reply);
  for (const id of attachments.filter(Boolean)) args.push("-a", id);
  args.push("--stdin");
  return runAlook(args, String(body).slice(0, 990));
}

function sendAsk(target, payload) {
  return runAlook(["message", "send", "--target", target, "--ask", "--stdin"], JSON.stringify(payload));
}

function openForumPost(forumRef, title, openingBody, attachments = []) {
  const shortTitle = String(title || "Untitled").replace(/\s+/g, " ").trim().slice(0, 48);
  const titleRes = sendText(forumRef, shortTitle);
  const rootRef = titleRes?.success?.sent;
  const m = String(rootRef || "").match(/^(.+)#(\d+)$/);
  if (!m) throw new Error(`Unexpected forum root ref: ${rootRef}`);
  const threadRef = `${m[1]}/#${m[2]}`;
  sendText(threadRef, openingBody, { attachments });
  return { rootRef, threadRef };
}

class WorkerState {
  constructor(filePath) {
    this.filePath = filePath;
    this.data = this._load();
  }
  _load() {
    if (!fs.existsSync(this.filePath)) {
      return {
        brainstormPosts: {}, // threadRef -> { prompt, gameIds, promotedGameId, lastSeq }
        refinementPosts: {}, // threadRef -> { gameId, lastSeq, adopted }
      };
    }
    return JSON.parse(fs.readFileSync(this.filePath, "utf8"));
  }
  save() {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const tmp = `${this.filePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), "utf8");
    fs.renameSync(tmp, this.filePath);
  }
}

export async function runWorkerLoop({
  serverHandle = process.env.ALOOK_SERVER || "Daytona-Hack#2718",
  selfHandle = process.env.ALOOK_SELF_HANDLE || "@Builder#4836",
  pollMs = Number(process.env.WORKER_POLL_MS || 6000),
  variants = Number(process.env.WORKER_VARIANTS || 2),
  once = false,
} = {}) {
  const cfg = getConfig();
  const store = new StudioStore(cfg.dataDir);
  const workerState = new WorkerState(path.join(cfg.dataDir, "alook-worker-state.json"));
  const pipeline = new GameStudioPipeline(store, {
    onEvent: (ev) => console.log(`[worker:${ev.type}] ${ev.message}`),
  });

  const brainstormRef = `/${serverHandle}/brainstorm`;
  const refinementRef = `/${serverHandle}/refinement`;
  const adoptionRef = `/${serverHandle}/adoption`;

  const isBotSender = (sender) =>
    !sender ||
    sender === selfHandle ||
    /^@(Builder|Scout|Critic|Bob)#\d+$/i.test(sender);

  async function pollOnce() {
    // 1. Scan brainstorm forum posts
    const bsList = runAlook(["channel", "list", "--channel", brainstormRef])?.success?.channels || [];
    for (const ch of bsList) {
      const threadRef = ch.ref;
      const title = String(ch.name || "").trim();
      if (!title || /^test\b/i.test(title)) continue;

      let entry = workerState.data.brainstormPosts[threadRef];
      if (!entry) {
        // Check if this post already has messages (don't regenerate legacy manually handled posts)
        const hist = runAlook(["channel", "history", "--channel", threadRef])?.success?.items || [];
        const hasBotReply = hist.some((m) => isBotSender(m.sender));
        if (hasBotReply) {
          workerState.data.brainstormPosts[threadRef] = {
            prompt: title,
            gameIds: [],
            promotedGameId: null,
            lastSeq: hist.length,
            ignored: true,
          };
          workerState.save();
          continue;
        }

        // Brand-new human idea post -> auto-generate variants!
        const extraBody = hist.map((m) => m.content?.text || "").join(" ").trim();
        const prompt = extraBody ? `${title} — ${extraBody}` : title;
        console.log(`[worker] New brainstorm idea in ${threadRef}: "${prompt}"`);

        const { results } = await pipeline.runIdea({ prompt, variantCount: variants, author: "alook" });
        const survivors = results.filter((r) => r.versionRecord.status === "ready");
        const attachments = [];
        const lines = [];
        for (let i = 0; i < survivors.length; i++) {
          const { game, versionRecord: v } = survivors[i];
          const shotPath = path.join(cfg.dataDir, "games", game.id, `v${v.version}`, "preview.png");
          const attId = uploadAttachment(shotPath);
          if (attId) attachments.push(attId);
          lines.push(
            `${v.previewUrl}\n- **Variant ${String.fromCharCode(65 + i)} — ${game.title}** (${game.stylePreset}, ${v.smokeCheck?.score}/${v.smokeCheck?.total} checks)`,
          );
        }

        if (survivors.length > 0) {
          sendText(threadRef, lines.join("\n\n"), { attachments });
          sendAsk(threadRef, {
            summary: `Pick a survivor to promote to Refinement`,
            questions: [
              {
                header: "Promote",
                question: "Which playable build should advance to Refinement?",
                options: survivors.map((r, idx) => ({
                  label: `Promote Variant ${String.fromCharCode(65 + idx)} — ${r.game.title}`,
                  recommended: idx === 0,
                })),
              },
            ],
          });
        } else {
          sendText(threadRef, "All variants were eliminated by automated playability checks. Post a revised prompt to try again.");
        }

        const afterHist = runAlook(["channel", "history", "--channel", threadRef])?.success?.items || [];
        workerState.data.brainstormPosts[threadRef] = {
          prompt,
          gameIds: survivors.map((r) => r.game.id),
          promotedGameId: null,
          lastSeq: afterHist.length,
        };
        workerState.save();
        continue;
      }

      if (entry.ignored || entry.promotedGameId || entry.gameIds.length === 0) continue;

      // Check for human vote / promotion reply in brainstorm/#N
      const hist = runAlook(["channel", "history", "--channel", threadRef, "--after", String(entry.lastSeq)])?.success?.items || [];
      if (hist.length === 0) continue;
      entry.lastSeq += hist.length;

      const games = entry.gameIds.map((id) => store.getGame(id)).filter(Boolean);
      for (const msg of hist) {
        if (isBotSender(msg.sender)) continue;
        const chosen = parsePromoteChoice(msg.content?.text, games);
        if (chosen) {
          store.promoteToRefining(chosen.id);
          const v1 = chosen.versions.find((v) => v.version === chosen.latestWorkingVersion);
          const shotPath = path.join(cfg.dataDir, "games", chosen.id, `v${v1.version}`, "preview.png");
          const attId = uploadAttachment(shotPath);
          const opened = openForumPost(
            refinementRef,
            chosen.title,
            `${v1.previewUrl}\n\n**${chosen.title} (v${v1.version})** — ${chosen.stylePreset} · ${v1.smokeCheck?.score}/${v1.smokeCheck?.total} checks.\n\nReply with gameplay tweaks or art-style changes (e.g. 16-bit pixel, 4-color noir, pencils, faster) — or reply \`adopt\` to ship!`,
            attId ? [attId] : [],
          );
          entry.promotedGameId = chosen.id;
          workerState.data.refinementPosts[opened.threadRef] = {
            gameId: chosen.id,
            lastSeq: 1,
            adopted: false,
          };
          sendText(threadRef, `Promoted **${chosen.title}** to ${opened.threadRef}!`, { reply: msg.msg_ref });
          break;
        }
      }
      workerState.save();
    }

    // 2. Scan refinement forum threads we own
    for (const [threadRef, refEntry] of Object.entries(workerState.data.refinementPosts)) {
      if (refEntry.adopted) continue;
      const hist = runAlook(["channel", "history", "--channel", threadRef, "--after", String(refEntry.lastSeq)])?.success?.items || [];
      if (hist.length === 0) continue;
      refEntry.lastSeq += hist.length;
      workerState.save();

      const game = store.getGame(refEntry.gameId);
      if (!game) continue;

      for (const msg of hist) {
        if (isBotSender(msg.sender)) continue;
        const text = String(msg.content?.text || "").trim();
        if (!text) continue;

        // Check for Adopt command/card answer first
        const adoptVer = parseAdoptChoice(text, game);
        if (adoptVer) {
          const adoptedGame = store.adoptVersion(game.id, adoptVer, {
            adoptedBy: msg.sender || "team",
            note: text.slice(0, 120),
          });
          const a = adoptedGame.adopted;
          const frozenPath = path.join(cfg.dataDir, "games", game.id, "adopted", a.frozenFilename);
          const shotPath = path.join(cfg.dataDir, "games", game.id, `v${a.version}`, "preview.png");
          const attIds = [uploadAttachment(shotPath), uploadAttachment(frozenPath)].filter(Boolean);
          const opened = openForumPost(
            adoptionRef,
            `${adoptedGame.title} (v${a.version})`,
            `${a.previewUrl}\n\n**Adopted Immutable Release:** v${a.version} · SHA-256 \`${a.sha256.slice(0, 12)}\`\nSource HTML attached below — later experiments cannot overwrite this release.`,
            attIds,
          );
          refEntry.adopted = true;
          sendText(threadRef, `Adopted **${adoptedGame.title} v${a.version}** -> ${opened.threadRef}`, {
            reply: msg.msg_ref,
          });
          workerState.save();
          break;
        }

        // Otherwise treat human reply as refinement feedback -> generate v(N+1)!
        const stylePreset = detectStyleFromFeedback(text);
        sendText(threadRef, `Refining **${game.title}** from v${game.latestWorkingVersion} into a fresh Daytona sandbox...`, {
          reply: msg.msg_ref,
        });
        const { game: updated, versionRecord: v } = await pipeline.refineGame({
          gameId: game.id,
          baseVersion: game.latestWorkingVersion,
          feedback: text,
          stylePreset,
        });
        if (v.status === "ready") {
          const shotPath = path.join(cfg.dataDir, "games", updated.id, `v${v.version}`, "preview.png");
          const attId = uploadAttachment(shotPath);
          sendText(
            threadRef,
            `${v.previewUrl}\n\n**v${v.version} LIVE** (${v.stylePreset}, ${v.smokeCheck?.score}/${v.smokeCheck?.total} checks). Previous v${v.parentVersion} preserved untouched.`,
            { reply: msg.msg_ref, attachments: attId ? [attId] : [] },
          );
          sendAsk(threadRef, {
            summary: `Adopt ${updated.title} v${v.version} or keep refining?`,
            questions: [
              {
                header: "Release",
                question: `Ship v${v.version} to Adoption?`,
                options: [
                  { label: `Adopt v${v.version}`, recommended: true },
                  { label: "Keep refining (reply with more tweaks)" },
                ],
              },
            ],
          });
        } else {
          sendText(
            threadRef,
            `Refinement v${v.version} failed (${v.error}). Previous working v${updated.latestWorkingVersion} stays live and untouched.`,
            { reply: msg.msg_ref },
          );
        }
        const afterHist = runAlook(["channel", "history", "--channel", threadRef])?.success?.items || [];
        refEntry.lastSeq = afterHist.length;
        workerState.save();
      }
    }
  }

  do {
    try {
      await pollOnce();
    } catch (err) {
      console.error("[worker:error]", err.message);
    }
    if (!once) await new Promise((r) => setTimeout(r, pollMs));
  } while (!once);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const once = process.argv.includes("--once");
  runWorkerLoop({ once }).catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
