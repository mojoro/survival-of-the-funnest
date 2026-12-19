import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runBrowserPlayabilityCheck } from "./browser-check.js";
import { deleteDaytonaSandboxes, deployAndVerifyInDaytona, updateHtmlInDaytonaSandbox } from "./daytona.js";
import { generateHtmlWithNosana } from "./nosana.js";
import { buildGenerateMessages, buildRefineMessages, VARIANT_TWISTS } from "./prompts.js";
import { runStaticPlayabilityCheck } from "./smoke-check.js";

function deriveGameTitle(prompt, html) {
  const titleMatch = String(html || "").match(/<title>([^<]{2,60})<\/title>/i);
  if (titleMatch) {
    const t = titleMatch[1].trim();
    if (t && !/^document|index|game$/i.test(t)) return t;
  }
  const words = String(prompt || "Untitled Game")
    .replace(/[^a-zA-Z0-9\s-]/g, " ")
    .trim()
    .split(/\s+/)
    .slice(0, 5)
    .join(" ");
  return words || "Untitled Game";
}

function mergeSmokeChecks(staticCheck, daytonaChecks = [], browserChecks = []) {
  const combined = [...(staticCheck?.checks || []), ...daytonaChecks, ...browserChecks];
  const passed =
    Boolean(staticCheck?.passed) &&
    daytonaChecks.every((c) => c.ok) &&
    browserChecks.every((c) => c.ok);
  return {
    passed,
    score: combined.filter((c) => c.ok).length,
    total: combined.length,
    checks: combined,
  };
}

export class GameStudioPipeline {
  constructor(
    store,
    {
      generateHtml = generateHtmlWithNosana,
      deployInDaytona = deployAndVerifyInDaytona,
      browserCheck = runBrowserPlayabilityCheck,
      updateSandboxHtml = updateHtmlInDaytonaSandbox,
      cleanupSandboxes = deleteDaytonaSandboxes,
      onEvent = () => {},
    } = {},
  ) {
    this.store = store;
    this.generateHtml = generateHtml;
    this.deployInDaytona = deployInDaytona;
    this.browserCheck = browserCheck;
    this.updateSandboxHtml = updateSandboxHtml;
    this.cleanupSandboxes = cleanupSandboxes;
    this.onEvent = onEvent;
  }

  async _verifyOrRepairInBrowser({ messages, gen, daytonaRes, label, genOpts = {} }) {
    let currentGen = gen;
    let browserRes = await this._runLiveBrowserCheck(daytonaRes.previewUrl);
    if (browserRes.passed) {
      return { gen: currentGen, browserRes };
    }

    const failedDetails = browserRes.checks
      .filter((c) => !c.ok)
      .map((c) => `${c.name}: ${c.detail}`)
      .join("; ");

    this._emit(
      "browser_repair",
      `${label} failed live Chromium playtest (${failedDetails}) — repairing on Nosana and hot-reloading Daytona sandbox...`,
    );

    try {
      const repairMessages = [
        ...messages,
        { role: "assistant", content: currentGen.html },
        {
          role: "user",
          content: `Your game booted in Daytona but FAILED live headless Chromium playtesting: (${failedDetails}). Fix those exact runtime/rendering bugs (ensure all variables are declared before use, draw the vibrant READY screen immediately on page load, and keep Space/Click controls responsive). Return ONLY the complete fixed <!DOCTYPE html>...</html>.`,
        },
      ];
      const repaired = await this.generateHtml(repairMessages, genOpts);
      const staticRepaired = runStaticPlayabilityCheck(repaired.html);
      if (staticRepaired.passed && daytonaRes.sandboxId) {
        await this.updateSandboxHtml(daytonaRes.sandboxId, repaired.html);
        await new Promise((r) => setTimeout(r, 400));
        currentGen = { ...repaired, staticCheck: staticRepaired };
        browserRes = await this._runLiveBrowserCheck(daytonaRes.previewUrl);
      }
    } catch {
      // Fall through with original failed browserRes
    }

    return { gen: currentGen, browserRes };
  }

  async _runLiveBrowserCheck(previewUrl) {
    const tmpShot = path.join(os.tmpdir(), `sotf-shot-${Date.now()}-${Math.random().toString(16).slice(2)}.png`);
    try {
      const res = await this.browserCheck(previewUrl, { screenshotPath: tmpShot });
      let screenshotBuffer = null;
      if (fs.existsSync(tmpShot)) {
        screenshotBuffer = fs.readFileSync(tmpShot);
        fs.unlinkSync(tmpShot);
      }
      return { ...res, screenshotBuffer };
    } catch (err) {
      if (fs.existsSync(tmpShot)) fs.unlinkSync(tmpShot);
      return {
        passed: false,
        checks: [{ name: "browser_probe", ok: false, detail: err.message }],
        screenshotBuffer: null,
      };
    }
  }

  _emit(type, message, extra = {}) {
    this.onEvent({ type, message, timestamp: new Date().toISOString(), ...extra });
  }

  async _generateWithOneRepair(messages, label, genOpts = {}) {
    const first = await this.generateHtml(messages, genOpts);
    const staticFirst = runStaticPlayabilityCheck(first.html);
    if (staticFirst.passed) {
      return { ...first, staticCheck: staticFirst };
    }

    const failedReasons = staticFirst.checks
      .filter((c) => !c.ok)
      .map((c) => `${c.name}: ${c.detail}`)
      .join("; ");

    this._emit("repair", `${label} failed static check (${failedReasons}) — running 1 fast repair pass on Nosana`);

    const repairMessages = [
      ...messages,
      { role: "assistant", content: first.html },
      {
        role: "user",
        content: `Your HTML failed automated playability checks (${failedReasons}). Fix those exact issues and return ONLY the complete, valid, self-contained HTML5 document starting with <!DOCTYPE html> and ending with </html>.`,
      },
    ];

    const second = await this.generateHtml(repairMessages, genOpts);
    const staticSecond = runStaticPlayabilityCheck(second.html);
    return { ...second, staticCheck: staticSecond };
  }

  /**
   * Generates 1..3 contrasting game variants for an idea, smoke-tests each,
   * boots passing ones in isolated Daytona sandboxes, and eliminates crashers.
   */
  async runIdea({ prompt, variantCount = 2, author = "team" }) {
    const count = Math.max(1, Math.min(3, Number(variantCount) || 2));
    const idea = this.store.createIdea({ prompt, author, variantCount: count });
    this._emit("idea_started", `Queued "${idea.prompt}" (${count} variant${count > 1 ? "s" : ""})`, {
      ideaId: idea.id,
      refresh: true,
    });

    const variants = VARIANT_TWISTS.slice(0, count);

    const runOneVariant = async (spec, i) => {
      const startedAt = Date.now();
      const game = this.store.createGame({
        ideaId: idea.id,
        title: `${deriveGameTitle(prompt)} (${String.fromCharCode(65 + i)})`,
        prompt: idea.prompt,
        variantLabel: spec.label,
        stylePreset: spec.stylePreset,
        author,
      });

      this._emit("variant_generating", `Generating ${spec.label} on Nosana...`, {
        ideaId: idea.id,
        gameId: game.id,
        refresh: true,
      });

      try {
        const messages = buildGenerateMessages({
          prompt: idea.prompt,
          variantLabel: spec.label,
          twist: spec.twist,
          stylePreset: spec.stylePreset,
        });

        const gen = await this._generateWithOneRepair(messages, spec.label, { endpointIndex: i });

        if (!gen.staticCheck.passed) {
          const { versionRecord } = this.store.addVersion(game.id, {
            html: gen.html,
            stylePreset: spec.stylePreset,
            model: gen.model,
            smokeCheck: gen.staticCheck,
            status: "eliminated",
            error: "Eliminated by static playability check before sandbox boot",
            durationMs: Date.now() - startedAt,
          });
          this._emit("variant_eliminated", `${spec.label} eliminated (failed playability check)`, {
            gameId: game.id,
            version: versionRecord.version,
            refresh: true,
          });
          return { game: this.store.getGame(game.id), versionRecord };
        }

        this._emit("variant_booting", `Booting ${spec.label} in isolated Daytona sandbox...`, {
          gameId: game.id,
        });

        let finalGen = gen;
        const daytonaRes = await this.deployInDaytona(finalGen.html);
        let browserRes = { passed: true, checks: [], screenshotBuffer: null };
        if (daytonaRes.passed && daytonaRes.previewUrl) {
          this._emit("variant_verifying", `Running headless browser playability check on ${spec.label}...`, {
            gameId: game.id,
          });
          const verified = await this._verifyOrRepairInBrowser({
            messages,
            gen: finalGen,
            daytonaRes,
            label: spec.label,
            genOpts: { endpointIndex: i },
          });
          finalGen = verified.gen;
          browserRes = verified.browserRes;
          if (!browserRes.passed && daytonaRes.sandboxId) {
            await this.cleanupSandboxes([daytonaRes.sandboxId]).catch(() => {});
            daytonaRes.sandboxId = null;
            daytonaRes.previewUrl = null;
          }
        }

        const smokeCheck = mergeSmokeChecks(finalGen.staticCheck, daytonaRes.checks, browserRes.checks);
        const status = daytonaRes.passed && browserRes.passed && smokeCheck.passed ? "ready" : "eliminated";

        const niceTitle = deriveGameTitle(prompt, finalGen.html);
        const currentGame = this.store.getGame(game.id);
        if (niceTitle && currentGame) {
          currentGame.title = niceTitle;
          this.store._writeGameMeta(game.id, currentGame);
        }

        const { game: updatedGame, versionRecord } = this.store.addVersion(game.id, {
          html: finalGen.html,
          stylePreset: spec.stylePreset,
          model: finalGen.model,
          sandboxId: daytonaRes.sandboxId,
          previewUrl: daytonaRes.previewUrl,
          smokeCheck,
          status,
          error: status === "ready" ? null : "Eliminated by Daytona/browser playability check",
          durationMs: Date.now() - startedAt,
          screenshotBuffer: browserRes.screenshotBuffer,
        });

        this._emit(
          status === "ready" ? "variant_ready" : "variant_eliminated",
          status === "ready"
            ? `${updatedGame.title} v1 LIVE on Daytona: ${daytonaRes.previewUrl}`
            : `${updatedGame.title} eliminated during Daytona smoke test`,
          {
            gameId: updatedGame.id,
            version: versionRecord.version,
            previewUrl: daytonaRes.previewUrl,
            refresh: true,
          },
        );
        return { game: updatedGame, versionRecord };
      } catch (err) {
        const { game: updatedGame, versionRecord } = this.store.addVersion(game.id, {
          html: "",
          stylePreset: spec.stylePreset,
          status: "failed",
          error: err.message,
          durationMs: Date.now() - startedAt,
        });
        this._emit("variant_failed", `${spec.label} failed: ${err.message}`, {
          gameId: game.id,
          error: err.message,
          refresh: true,
        });
        return { game: updatedGame, versionRecord };
      }
    };

    // Run variants in parallel across available Nosana GPU nodes + isolated Daytona sandboxes
    const results = await Promise.all(variants.map((spec, i) => runOneVariant(spec, i)));

    const readyCount = results.filter((r) => r.versionRecord.status === "ready").length;
    this.store.updateIdea(idea.id, {
      status: readyCount > 0 ? "completed" : "failed",
      readyCount,
    });
    this._emit("idea_completed", `Finished "${idea.prompt}" — ${readyCount}/${count} playable survivor(s)`, {
      ideaId: idea.id,
      refresh: true,
    });
    return { idea: this.store.listState().ideas.find((i) => i.id === idea.id), results };
  }

  /**
   * Refines a specific passing version into a new immutable version in its own
   * Daytona sandbox. If refinement fails, the base version and any adopted
   * snapshot remain completely untouched.
   */
  async refineGame({ gameId, baseVersion, feedback, stylePreset }) {
    const game = this.store.getGame(gameId);
    if (!game) throw new Error(`Game not found: ${gameId}`);

    const targetBase = Number(baseVersion || game.latestWorkingVersion);
    const baseRecord = game.versions.find((v) => v.version === targetBase);
    if (!baseRecord || baseRecord.status !== "ready") {
      throw new Error(`Base version v${targetBase} is not a passing playable build.`);
    }

    const baseHtml = this.store.getVersionHtml(gameId, targetBase);
    if (!baseHtml) throw new Error(`Missing source HTML for v${targetBase}`);

    const startedAt = Date.now();
    this._emit(
      "refine_started",
      `Refining ${game.title} from v${targetBase}${stylePreset ? ` [${stylePreset}]` : ""}: "${feedback || "polish"}"`,
      { gameId, baseVersion: targetBase },
    );

    try {
      const messages = buildRefineMessages({
        prompt: game.prompt,
        baseHtml,
        feedback,
        stylePreset,
      });

      const gen = await this._generateWithOneRepair(messages, `${game.title} refinement`);
      if (!gen.staticCheck.passed) {
        const { game: updatedGame, versionRecord } = this.store.addVersion(gameId, {
          html: gen.html,
          parentVersion: targetBase,
          feedback,
          stylePreset: stylePreset || baseRecord.stylePreset,
          model: gen.model,
          smokeCheck: gen.staticCheck,
          status: "failed",
          error: `Refinement failed playability check; v${targetBase} preserved`,
          durationMs: Date.now() - startedAt,
        });
        this._emit("refine_failed", `Refinement failed check — v${targetBase} preserved safely`, {
          gameId,
          version: versionRecord.version,
          refresh: true,
        });
        return { game: updatedGame, versionRecord };
      }

      this._emit("refine_booting", `Booting refined ${game.title} in fresh Daytona sandbox...`, { gameId });
      let finalGen = gen;
      const daytonaRes = await this.deployInDaytona(finalGen.html);
      let browserRes = { passed: true, checks: [], screenshotBuffer: null };
      if (daytonaRes.passed && daytonaRes.previewUrl) {
        this._emit("refine_verifying", `Running headless browser playability check on refined ${game.title}...`, {
          gameId,
        });
        const verified = await this._verifyOrRepairInBrowser({
          messages,
          gen: finalGen,
          daytonaRes,
          label: `${game.title} refinement`,
        });
        finalGen = verified.gen;
        browserRes = verified.browserRes;
        if (!browserRes.passed && daytonaRes.sandboxId) {
          await this.cleanupSandboxes([daytonaRes.sandboxId]).catch(() => {});
          daytonaRes.sandboxId = null;
          daytonaRes.previewUrl = null;
        }
      }

      const smokeCheck = mergeSmokeChecks(finalGen.staticCheck, daytonaRes.checks, browserRes.checks);
      const status = daytonaRes.passed && browserRes.passed && smokeCheck.passed ? "ready" : "failed";

      const { game: updatedGame, versionRecord } = this.store.addVersion(gameId, {
        html: finalGen.html,
        parentVersion: targetBase,
        feedback,
        stylePreset: stylePreset || baseRecord.stylePreset,
        model: finalGen.model,
        sandboxId: daytonaRes.sandboxId,
        previewUrl: daytonaRes.previewUrl,
        smokeCheck,
        status,
        error: status === "ready" ? null : `Playability check failed; v${targetBase} preserved`,
        durationMs: Date.now() - startedAt,
        screenshotBuffer: browserRes.screenshotBuffer,
      });

      this._emit(
        status === "ready" ? "refine_ready" : "refine_failed",
        status === "ready"
          ? `${updatedGame.title} v${versionRecord.version} LIVE: ${daytonaRes.previewUrl}`
          : `${updatedGame.title} refinement failed — v${targetBase} preserved`,
        {
          gameId,
          version: versionRecord.version,
          previewUrl: daytonaRes.previewUrl,
          refresh: true,
        },
      );
      return { game: updatedGame, versionRecord };
    } catch (err) {
      const { game: updatedGame, versionRecord } = this.store.addVersion(gameId, {
        html: "",
        parentVersion: targetBase,
        feedback,
        stylePreset: stylePreset || baseRecord.stylePreset,
        status: "failed",
        error: `${err.message} (v${targetBase} preserved)`,
        durationMs: Date.now() - startedAt,
      });
      this._emit("refine_failed", `Refinement error: ${err.message} (v${targetBase} preserved)`, {
        gameId,
        version: versionRecord.version,
        refresh: true,
      });
      return { game: updatedGame, versionRecord };
    }
  }
}
