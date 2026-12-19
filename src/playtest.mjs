// Standalone real-browser playtest for a live game URL (e.g. a Daytona preview).
//
// Gate = deterministic checks only. The deep checks read the engine's existing hook:
//   window.__GAME_STATE__ = { state: "READY"|"PLAYING"|"GAMEOVER", score, playerX, playerY, obstacleCount, ... }
// (published by src/game-engine.js). Games without the hook run in "hookless" mode: state-based
// checks are reported as skipped, and spawn/progression falls back to a pixel heuristic.
//
// The optional vision check (screenshot -> Nosana Ollama model) is advisory evidence only:
// it is recorded in `advisory` and NEVER changes `pass`.
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";

const BROWSERS = [
  process.env.CHROME_PATH,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
].filter(Boolean);

export const findBrowser = () => BROWSERS.find((p) => fs.existsSync(p)) || null;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const STATE_MAP = { READY: "start", PLAYING: "playing", GAMEOVER: "over" };

/**
 * @param {string} url
 * @param {{ outDir?: string, tag?: string, hookless?: boolean }} [opts]
 * @returns {Promise<{pass:boolean, mode:string, checks:Array, errors:string[], screenshots:Object}>}
 */
export async function playtest(url, { outDir = "playtest-out", tag = "pt", hookless = false } = {}) {
  const executablePath = findBrowser();
  if (!executablePath) {
    // Never silently pass: no browser = failed run.
    return { pass: false, mode: "none", checks: [{ name: "browser_available", pass: false, detail: "no Chrome/Chromium/Edge found (set CHROME_PATH)" }], errors: [], screenshots: {} };
  }
  fs.mkdirSync(outDir, { recursive: true });
  const browser = await chromium.launch({ executablePath, headless: true });
  const ctx = await browser.newContext({
    viewport: { width: 960, height: 720 },
    extraHTTPHeaders: { "X-Daytona-Skip-Preview-Warning": "true" },
  });
  const page = await ctx.newPage();
  await page.route("**/favicon.ico", (r) => r.fulfill({ status: 204, body: "" }));
  const errors = [];
  page.on("pageerror", (e) => {
    const loc = (e.stack || "").match(/:(\d+):(\d+)\)?\s*$/m);
    errors.push("pageerror: " + e.message + (loc ? ` (line ${loc[1]})` : ""));
  });
  page.on("console", (m) => { if (m.type() === "error") errors.push("console.error: " + m.text()); });
  page.on("dialog", (d) => { errors.push("dialog opened: " + d.type()); d.dismiss().catch(() => {}); });

  const checks = [];
  const add = (name, pass, detail = "", skipped = false) => {
    checks.push({ name, pass: !!pass, skipped, detail });
    console.log(`    ${skipped ? "SKIP" : pass ? "PASS" : "FAIL"} ${name}${detail ? " — " + detail : ""}`);
  };
  const shots = {};
  const shot = async (name) => { const p = path.join(outDir, `${tag}-${name}.png`); await page.screenshot({ path: p }).catch(() => {}); shots[name] = p; };

  let useHook = !hookless;
  let mode = "error";
  const state = async () => {
    if (!useHook) return null;
    return page.evaluate((map) => {
      const g = window.__GAME_STATE__; if (!g) return null;
      return { state: map[g.state] || String(g.state).toLowerCase(), raw: g.state, score: Number(g.score), x: Number(g.playerX), y: Number(g.playerY), entities: Number(g.obstacleCount) };
    }, STATE_MAP).catch(() => null);
  };
  // 48x48 downsample of the largest canvas; `region` = "all" | "right" (right 40%, away from a left-side player)
  const pixels = (region = "all") => page.evaluate((region) => {
    const cs = [...document.querySelectorAll("canvas")]; if (!cs.length) return null;
    const c = cs.sort((a, b) => b.width * b.height - a.width * a.height)[0];
    const t = document.createElement("canvas"); t.width = t.height = 48;
    const x = t.getContext("2d");
    if (region === "right") x.drawImage(c, c.width * 0.6, c.height * 0.15, c.width * 0.4, c.height * 0.7, 0, 0, 48, 48);
    else x.drawImage(c, 0, 0, 48, 48);
    return Array.from(x.getImageData(0, 0, 48, 48).data);
  }, region).catch(() => null);
  const diff = (a, b) => { if (!a || !b) return 0; let s = 0; for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]); return s / a.length; };
  // fraction of downsampled pixels that visibly changed (robust to small sprites on static backgrounds)
  const changed = (a, b) => { if (!a || !b) return 0; let n = 0; for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 24) n++; return n / (a.length / 4); };
  const distinct = (a) => { if (!a) return 0; const s = new Set(); for (let i = 0; i < a.length; i += 4) s.add(`${a[i] >> 4},${a[i + 1] >> 4},${a[i + 2] >> 4}`); return s.size; };
  const clickCanvas = async () => { const c = await page.$("canvas"); const b = c && (await c.boundingBox()); if (b) await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2); };
  const startInput = async () => { await page.keyboard.press("Space"); await sleep(150); const s = await state(); if (s && s.state !== "playing") { await clickCanvas(); await sleep(150); } };
  // Keep the player alive like a minimal human would (flap when below mid-height) for `ms`.
  // Minimal human-like bot: flap whenever the player drops below `flapLine` (its READY spawn height, which the
  // engine puts at a safe mid-level), so progression can actually be observed instead of dying to gravity.
  let flapLine = null;
  const keepAlive = async (ms) => { const t = Date.now(); while (Date.now() - t < ms) { const c = await state(); if (c?.state === "playing" && c.y > flapLine) await page.keyboard.press("Space"); await sleep(50); } };
  // A/B control test. An in-page rAF recorder samples the player every frame. Each pair has
  // (A) a control mark with NO input and (B) one real Playwright key press. For both, fit a quadratic to the
  // 150ms before the mark (the game's natural trajectory), predict the next 150ms and take the max deviation.
  // Input must bend the path well beyond what the game does on its own: B > max(8px, 3*A, 4*fitNoise).
  // Pairs where the run is not PLAYING throughout are discarded. Pass = at least 2 of 3 valid pairs.
  const installRecorder = () => page.evaluate(() => {
    if (window.__ptRec) { window.__ptRec.samples = []; return; }
    const rec = (window.__ptRec = { samples: [] });
    const tick = () => {
      const g = window.__GAME_STATE__;
      if (g) rec.samples.push({ t: performance.now(), x: +g.playerX, y: +g.playerY, st: g.state });
      if (rec.samples.length > 4000) rec.samples.splice(0, 2000);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  const nowInPage = () => page.evaluate(() => performance.now());
  const fitDev = (samples, T, preMs = 150, postFrom = 30, postMs = 150) => {
    const pre = samples.filter((p) => p.t > T - preMs && p.t <= T);
    const post = samples.filter((p) => p.t > T + postFrom && p.t <= T + postMs);
    if (pre.length < 5 || post.length < 3) return null;
    if ([...pre, ...post].some((p) => p.st !== "PLAYING" || !Number.isFinite(p.x) || !Number.isFinite(p.y))) return null;
    const fit = (key) => { // least-squares quadratic v(t) = a + b t + c t^2, t in seconds relative to T
      const S = [0, 0, 0, 0, 0], R = [0, 0, 0];
      for (const p of pre) { const t = (p.t - T) / 1000; for (let k = 0; k < 5; k++) S[k] += t ** k; for (let k = 0; k < 3; k++) R[k] += p[key] * t ** k; }
      const M = [[S[0], S[1], S[2]], [S[1], S[2], S[3]], [S[2], S[3], S[4]]];
      const det = (m) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
      const D = det(M);
      if (Math.abs(D) < 1e-12) { const m = pre.reduce((a, p) => a + p[key], 0) / pre.length; return () => m; }
      const [a, b, c] = [0, 1, 2].map((i) => det(M.map((row, r) => row.map((v, col) => (col === i ? R[r] : v)))) / D);
      return (t) => a + b * t + c * t * t;
    };
    const fx = fit("x"), fy = fit("y");
    const noise = Math.sqrt(pre.reduce((acc, p) => { const t = (p.t - T) / 1000; return acc + (p.x - fx(t)) ** 2 + (p.y - fy(t)) ** 2; }, 0) / pre.length);
    const dev = Math.max(...post.map((p) => { const t = (p.t - T) / 1000; return Math.hypot(p.x - fx(t), p.y - fy(t)); }));
    const moved = Math.hypot(post.at(-1).x - pre[0].x, post.at(-1).y - pre[0].y);
    return { dev, noise, moved };
  };
  const controlAB = async (pairs = 3) => {
    await installRecorder();
    const results = [];
    for (let i = 0; i < pairs; i++) {
      const c = await state();
      if (c?.state !== "playing") break;
      // reposition with the keep-alive bot, then let any flap impulse leave the fit window
      if (c.y > flapLine) await page.keyboard.press("Space");
      await sleep(260);
      const tA = await nowInPage(); await sleep(170);
      const tB = await nowInPage(); await page.keyboard.press("Space"); await sleep(170);
      const samples = await page.evaluate(() => window.__ptRec.samples.slice());
      const A = fitDev(samples, tA), B = fitDev(samples, tB);
      if (!A || !B) { results.push({ valid: false }); continue; }
      const thr = Math.max(8, 3 * A.dev, 4 * Math.max(A.noise, B.noise));
      results.push({ valid: true, A: +A.dev.toFixed(1), B: +B.dev.toFixed(1), thr: +thr.toFixed(1), pass: B.dev > thr, moved: Math.max(A.moved, B.moved) });
    }
    const valid = results.filter((r) => r.valid);
    return { valid: valid.length, passed: valid.filter((r) => r.pass).length, moved: valid.length ? Math.max(...valid.map((r) => r.moved)) : 0, pairs: results };
  };
  const fmtAB = (ab) => `${ab.passed}/${ab.valid} A/B pairs steer [${ab.pairs.map((r) => (r.valid ? `ctrl ${r.A}px vs input ${r.B}px (thr ${r.thr})` : "void")).join("; ")}]`;
  const waitState = async (want, ms) => { const t0 = Date.now(); let s; while (Date.now() - t0 < ms) { s = await state(); if (s?.state === want) return s; await sleep(100); } return s; };

  try {
    const resp = await page.goto(url + (url.includes("?") ? "&" : "?") + "t=" + Date.now(), { waitUntil: "load", timeout: 30000 });
    add("page_loads_http_200", resp && resp.ok(), `HTTP ${resp?.status()}`);
    await sleep(600);
    const px0 = await pixels();
    add("canvas_nonblank", px0 && distinct(px0) >= 3, px0 ? `${distinct(px0)} distinct colours` : "no <canvas>");

    const s0 = await state();
    if (useHook && !s0) useHook = false; // auto-fallback when the page has no hook
    const canvasH = await page.evaluate(() => { const c = [...document.querySelectorAll("canvas")].sort((a, b) => b.width * b.height - a.width * a.height)[0]; return c ? c.height : 600; }).catch(() => 600);
    flapLine = Number.isFinite(s0?.y) ? s0.y : canvasH * 0.45;
    mode = useHook ? "hook" : "hookless";
    add("state_hook", true, useHook ? `__GAME_STATE__ ${JSON.stringify(s0)}` : hookless ? "hookless mode forced" : "window.__GAME_STATE__ missing → hookless mode", !useHook);

    const controls = await page.evaluate(() => {
      const el = document.getElementById("controls");
      if (el && el.offsetParent !== null && el.innerText.trim()) return el.innerText.trim();
      return (document.body.innerText.match(/[^\n]*(space|click|arrow|key|tap)[^\n]*/i) || [""])[0].trim();
    }).catch(() => "");
    add("controls_text_in_dom", /space|click|arrow|key|tap/i.test(controls), controls.slice(0, 100) || "no controls text outside the canvas");

    await sleep(2000);
    const s1 = await state();
    await shot("start");
    if (useHook) add("start_screen_waits_for_input", s0.state === "start" && s1?.state === "start", `t=0.6s ${s0.raw}, t=2.6s ${s1?.raw}`);
    else add("start_screen_waits_for_input", true, "needs hook", true);

    // --- start ---
    const pxBefore = await pixels();
    await startInput();
    await sleep(300);
    const s2 = await state();
    const d = changed(pxBefore, await pixels());
    add("input_starts_game", useHook ? s2?.state === "playing" : d > 0.003, useHook ? `state=${s2?.raw}, ${(d * 100).toFixed(1)}% pixels changed` : `${(d * 100).toFixed(1)}% pixels changed (hookless)`);
    const playStart = Date.now();

    // --- input changes the player's motion (trajectory with vs without input) ---
    if (useHook && s2?.state === "playing" && Number.isFinite(s2.x)) {
      const ab = await controlAB();
      add("input_changes_player_motion", ab.valid >= 2 && ab.passed >= 2, ab.valid >= 2 ? fmtAB(ab) : `not enough valid A/B pairs (${ab.valid}); ${fmtAB(ab)}`);
    } else {
      const a = await pixels(); await page.keyboard.press("Space"); await clickCanvas(); await sleep(300);
      const c2 = changed(a, await pixels()); add("input_changes_player_motion", c2 > 0.003, `${(c2 * 100).toFixed(1)}% pixels changed (pixel-only, hookless)`);
    }

    if (useHook) await keepAlive(800); else await sleep(800);
    const s3 = await state();
    if (useHook) add("no_instant_game_over", s3?.state === "playing", `~1.8s after start: ${s3?.raw}`);
    else add("no_instant_game_over", true, "needs hook", true);
    await shot("playing");

    // --- 10 s scripted-input soak; records spawn/progression evidence ---
    const errsBefore = errors.length; let restarts = 0; let midShot = false;
    const scores = []; const ents = []; let firstSpawnMs = null; const rightDiffs = []; let prevRight = await pixels("right");
    // Input: with the hook, a keep-alive controller (primary input whenever the player is below mid-height,
    // plus periodic arrow taps) so score/progression can actually be observed; hookless = fixed key cycle.
    const seq = ["Space", "ArrowUp", "ArrowLeft", "ArrowRight", "Space", "ArrowDown"];
    const t0 = Date.now(); let i = 0;
    while (Date.now() - t0 < 10000) {
      i++;
      const cur = useHook ? await state() : null;
      if (cur && cur.state === "playing" && Number.isFinite(cur.y)) {
        if (cur.y > flapLine) await page.keyboard.press("Space");
        if (i % 8 === 0) { const k = i % 16 ? "ArrowLeft" : "ArrowRight"; await page.keyboard.down(k); await sleep(80); await page.keyboard.up(k); }
        await sleep(60);
      } else {
        const k = seq[i % seq.length];
        if (k === "ArrowLeft" || k === "ArrowRight" || k === "ArrowDown") { await page.keyboard.down(k); await sleep(120); await page.keyboard.up(k); }
        else await page.keyboard.press(k);
        if (i % 5 === 0) await clickCanvas();
        await sleep(180);
      }
      if (!midShot && Date.now() - t0 > 5000) { midShot = true; await shot("midgame"); }
      const r = await pixels("right"); rightDiffs.push(changed(prevRight, r)); prevRight = r;
      const s = await state();
      if (s) {
        if (s.state === "playing") {
          scores.push(s.score); ents.push(s.entities);
          if (firstSpawnMs === null && s.entities >= 1) firstSpawnMs = Date.now() - playStart;
        }
        if (s.state === "over") { scores.push(s.score); restarts++; await shot("over-soak"); await page.keyboard.press("Space"); await sleep(200); }
      }
    }
    const alive = await page.evaluate(() => 1).catch(() => 0);
    add("survives_10s_scripted_input", alive && errors.length === errsBefore, `${restarts} deaths/restarts, ${errors.length - errsBefore} new errors`);

    // --- deterministic spawn / progression gate ---
    if (useHook) {
      const fe = ents.filter(Number.isFinite);
      add("obstacles_spawn", fe.length && Math.max(...fe) >= 1, fe.length ? `max obstacleCount ${Math.max(...fe)}, first spawn ~${firstSpawnMs ?? "never"}ms after start` : "obstacleCount missing");
      add("obstacles_keep_coming", new Set(fe).size >= 2, `distinct obstacleCount values seen: ${[...new Set(fe)].slice(0, 8).join(",")}`);
      const fs_ = scores.filter(Number.isFinite);
      let progressed = fs_.length && Math.max(...fs_) > Math.min(...fs_);
      let probeNote = "";
      if (!progressed && fs_.length) {
        // Extended score probe (up to 20s, restarts allowed): rules out bot deaths before the first obstacle is cleared.
        const tp = Date.now(); let best = Math.max(...fs_), deaths = 0;
        while (Date.now() - tp < 20000 && best <= Math.min(...fs_)) {
          const c = await state();
          if (c?.state === "over") { deaths++; best = Math.max(best, c.score); await sleep(300); await page.keyboard.press("Space"); continue; }
          if (c?.state !== "playing") { await page.keyboard.press("Space"); await sleep(150); continue; }
          best = Math.max(best, c.score);
          if (c.y > flapLine) await page.keyboard.press("Space");
          await sleep(50);
        }
        progressed = best > Math.min(...fs_);
        probeNote = `; extended probe ${((Date.now() - tp) / 1000).toFixed(1)}s, ${deaths} deaths, best ${best}`;
      }
      add("score_progresses", progressed, fs_.length ? `score ${Math.min(...fs_)}..${Math.max(...fs_)}${probeNote}` : "no numeric score");
    } else {
      const moving = rightDiffs.filter((x) => x > 0.003).length;
      add("obstacles_spawn", moving >= rightDiffs.length * 0.3, `heuristic: right-side canvas changed in ${moving}/${rightDiffs.length} samples (hookless)`);
      add("score_progresses", true, "needs hook", true);
    }

    // --- lose path: stop all input ---
    if (useHook) {
      // Bank a non-zero score first so the post-restart reset check is meaningful, then go fully idle.
      let s4 = await state();
      const tb = Date.now();
      while (Date.now() - tb < 15000) {
        s4 = await state();
        if (s4?.state === "playing" && s4.score >= 1) break;
        if (s4?.state !== "playing") { await page.keyboard.press("Space"); await sleep(250); continue; }
        if (s4.y > flapLine) await page.keyboard.press("Space");
        await sleep(50);
      }
      if (s4?.state !== "playing") { await startInput(); await sleep(300); }
      s4 = await waitState("over", 17000);
      await shot("over");
      add("idle_player_loses", s4?.state === "over", `state after idle: ${s4?.raw}, score at game over=${s4?.score}`);
      if (s4?.state === "over") {
        await sleep(400);
        await page.keyboard.press("Space"); await sleep(250);
        let s5 = await state();
        if (s5?.state !== "playing") { await page.keyboard.press("KeyR"); await sleep(250); s5 = await state(); }
        if (s5?.state !== "playing") { await clickCanvas(); await sleep(250); s5 = await state(); }
        // A real restart = PLAYING + score reset to 0 + the player still moves + fresh input still steers (same A/B test).
        const scoreAfter = s5?.score;
        const ab = s5?.state === "playing" ? await controlAB() : null;
        const reasons = [];
        if (s5?.state !== "playing") reasons.push(`state ${s5?.raw}`);
        if (s5?.state === "playing" && scoreAfter !== 0) reasons.push(`score not reset (${s4.score}→${scoreAfter})`);
        if (s5?.state === "playing") {
          const frames = await page.evaluate(() => (window.__ptRec ? window.__ptRec.samples.slice(-30) : []));
          const span = frames.length ? Math.max(...frames.map((p) => p.y)) - Math.min(...frames.map((p) => p.y)) + Math.max(...frames.map((p) => p.x)) - Math.min(...frames.map((p) => p.x)) : 0;
          if (span < 2 && (!ab || ab.moved < 2)) reasons.push("player frozen after restart");
          else if (!ab || ab.valid < 2 || ab.passed < 2) reasons.push(`input no longer steers after restart (${ab ? fmtAB(ab) : "no data"})`);
        }
        add("restart_works", reasons.length === 0, reasons.length ? reasons.join("; ") : `PLAYING, score ${s4.score}→${scoreAfter}, ${fmtAB(ab)}${s4.score === 0 ? " (note: game-over score was 0, reset not strongly tested)" : ""}`);
        await shot("restarted");
      } else add("restart_works", false, "never reached game over");
    } else {
      await sleep(8000); await shot("over");
      add("idle_player_loses", true, "needs hook", true);
      add("restart_works", true, "needs hook", true);
    }

    add("no_runtime_errors", errors.length === 0, errors.slice(0, 3).join(" | ") || "0 errors");
  } catch (e) {
    add("harness_completed", false, e.message.slice(0, 200));
  } finally {
    await browser.close();
  }
  return {
    pass: checks.every((c) => c.pass),
    mode,
    checks: checks.map(({ name, pass, skipped, detail }) => ({ name, pass, skipped, detail })),
    errors: [...new Set(errors)].slice(0, 10),
    screenshots: shots,
  };
}

/**
 * Advisory vision check: sends ONE screenshot (+ idea) to an Ollama /api/chat endpoint.
 * The result is extra evidence only; callers must not gate on it (a frame can land between hazards).
 */
export async function visionCheck({ idea, screenshotPath, endpoints, model = "qwen3.5:9b" }) {
  const img = fs.readFileSync(screenshotPath).toString("base64");
  const prompt = `This is a screenshot taken about 5 seconds into play of a browser game for the idea: "${idea}".
Describe only what is visible. Reply with JSON exactly: {"obstacles_visible": true|false, "matches_idea": "pass"|"fail", "reason": "<one line, max 25 words>"}`;
  let lastErr;
  for (const base of endpoints) {
    try {
      const res = await fetch(base.replace(/\/$/, "") + "/api/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ model, stream: false, think: false, format: "json", options: { temperature: 0, num_predict: 200 }, messages: [{ role: "user", content: prompt, images: [img] }] }),
        signal: AbortSignal.timeout(90000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const j = await res.json();
      const text = j.message?.content || "";
      let parsed; try { parsed = JSON.parse(text); } catch { parsed = { raw: text.slice(0, 200) }; }
      return { endpoint: base, screenshot: screenshotPath, ...parsed };
    } catch (e) { lastErr = e; }
  }
  return { error: String(lastErr?.message || "no endpoint configured") };
}
