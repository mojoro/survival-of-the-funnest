import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { detectStyleFromFeedback, parseAdoptChoice, parsePromoteChoice } from "../src/alook-worker.js";
import { compileBlueprintToHtml, extractBlueprintJson, normalizeBlueprint, sanitizeCanvasDrawHook } from "../src/game-engine.js";
import { GameStudioPipeline } from "../src/pipeline.js";
import { extractHtmlDocument, runStaticPlayabilityCheck } from "../src/smoke-check.js";
import { StudioStore } from "../src/store.js";

const SAMPLE_BLUEPRINT_V1 = {
  genre: "flappy",
  artStyle: "default",
  title: "Tax Flap: Audit Run",
  subtitle: "Dodge IRS beams and grab deductions",
  heroLabel: "Taxpayer",
  hazardLabel: "IRS Beam",
  collectibleLabel: "Deduction",
  collectibleSymbol: "$",
  powerupLabel: "Tax Shield",
  mechanics: {
    powerupType: "shield",
    hazardMode: "oscillating",
    collectibleValue: 2,
    twistRule: "Audit beams oscillate faster as your deductions grow",
  },
  copy: {
    scoreUnit: "DEDUCTIONS",
    gameOverTitle: "AUDITED!",
    gameOverQuip: "Should have filed an extension!",
  },
  physics: {
    gravity: 1180,
    flapVelocity: -395,
    scrollSpeed: 260,
    gapSize: 164,
  },
};

const SAMPLE_BLUEPRINT_V2 = {
  ...SAMPLE_BLUEPRINT_V1,
  artStyle: "pixel-16bit",
  title: "Tax Flap: 16-Bit Audit",
  mechanics: {
    ...SAMPLE_BLUEPRINT_V1.mechanics,
    hazardMode: "boss_wave",
    twistRule: "Golden Refund Shield absorbs audit hits",
  },
};

test("extractHtmlDocument strips qwen <think> blocks and markdown fences", () => {
  const html = compileBlueprintToHtml(SAMPLE_BLUEPRINT_V1);
  const raw = `<think>Planning the tax game...</think>\n\`\`\`html\n${html}\n\`\`\``;
  const extracted = extractHtmlDocument(raw);
  assert.ok(extracted.startsWith("<!DOCTYPE html>"));
  assert.ok(extracted.endsWith("</html>"));
  assert.ok(!extracted.includes("<think>"));
});

test("blueprint compiler clamps out-of-range physics and produces valid self-contained HTML5 games across all 3 genres", () => {
  const wild = normalizeBlueprint({
    genre: "flappy",
    physics: { gravity: 0.5, scrollSpeed: 3.5, flapVelocity: -8.5 }, // classic 9B broken physics!
  });
  assert.ok(wild.physics.gravity >= 950, "gravity must be clamped to px/sec");
  assert.ok(wild.physics.scrollSpeed >= 210, "scrollSpeed must be clamped to px/sec");
  assert.ok(wild.physics.flapVelocity <= -340, "flapVelocity must be clamped to px/sec");

  for (const genre of ["flappy", "arena", "shooter", "whack"]) {
    const html = compileBlueprintToHtml({ ...SAMPLE_BLUEPRINT_V1, genre });
    const check = runStaticPlayabilityCheck(html);
    assert.equal(check.passed, true, `compiled ${genre} build should pass static playability checks`);
    assert.equal(check.score, check.total);
  }
});

test("extractBlueprintJson parses fenced JSON with thinking blocks", () => {
  const raw = `<think>choosing palette</think>\n\`\`\`json\n${JSON.stringify(SAMPLE_BLUEPRINT_V1)}\n\`\`\``;
  const parsed = extractBlueprintJson(raw);
  assert.equal(parsed.title, "Tax Flap: Audit Run");
  assert.equal(parsed.genre, "flappy");
});

test("pipeline preserves previous working version on failed refinement and keeps adopted release immutable", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sotf-test-"));
  try {
    const store = new StudioStore(tmpDir);
    let callCount = 0;
    const mockGenerateBlueprint = async () => {
      callCount++;
      if (callCount === 1) return { blueprint: SAMPLE_BLUEPRINT_V1, model: "gemma4:31b" };
      if (callCount === 2) return { blueprint: SAMPLE_BLUEPRINT_V2, model: "gemma4:31b" };
      throw new Error("Simulated Nosana timeout on v3");
    };
    let sbSeq = 0;
    const mockDeploy = async () => {
      sbSeq++;
      return {
        passed: true,
        sandboxId: `sb_${sbSeq}`,
        previewUrl: `https://8080-sb_${sbSeq}.daytona.test`,
        checks: [{ name: "sandbox_http_200", ok: true, detail: "HTTP 200" }],
      };
    };

    const pipeline = new GameStudioPipeline(store, {
      generateBlueprint: mockGenerateBlueprint,
      deployInDaytona: mockDeploy,
      browserCheck: async () => ({
        passed: true,
        checks: [
          { name: "canvas_non_blank", ok: true, detail: "24 colors" },
          { name: "ready_persists", ok: true, detail: "READY" },
          { name: "controls_start_and_move", ok: true, detail: "PLAYING" },
          { name: "gameover_reachable", ok: true, detail: "GAMEOVER" },
          { name: "restart_second_run", ok: true, detail: "runCount=2" },
          { name: "browser_no_errors", ok: true, detail: "0 errors" },
        ],
      }),
      cleanupSandboxes: async () => ({ removed: 1, errors: [] }),
    });

    // 1. Generate v1
    const { results } = await pipeline.runIdea({ prompt: "Flappy Bird with taxes", variantCount: 1 });
    assert.equal(results.length, 1);
    const gameId = results[0].game.id;
    assert.equal(results[0].game.latestWorkingVersion, 1);
    assert.equal(results[0].game.stage, "playable");
    assert.ok(store.getVersionBlueprint(gameId, 1));

    // 2. Refine into v2
    const ref2 = await pipeline.refineGame({
      gameId,
      baseVersion: 1,
      feedback: "Add IRS boss waves and 16-bit pixel art",
      stylePreset: "pixel-16bit",
    });
    assert.equal(ref2.versionRecord.version, 2);
    assert.equal(ref2.versionRecord.status, "ready");
    assert.equal(ref2.game.latestWorkingVersion, 2);

    // 3. Adopt v2 explicitly
    const adoptedGame = store.adoptVersion(gameId, 2, { adoptedBy: "john", note: "Demo winner" });
    assert.equal(adoptedGame.stage, "adopted");
    assert.equal(adoptedGame.adopted.version, 2);
    const adoptedSnapshotBefore = store.getAdoptedHtml(gameId);
    assert.ok(adoptedSnapshotBefore.html.includes("Tax Flap: 16-Bit Audit"));

    // 4. Subsequent failed refinement must NOT overwrite v2 or adopted snapshot
    const ref3 = await pipeline.refineGame({
      gameId,
      baseVersion: 2,
      feedback: "Experimental failing tweak",
    });
    assert.equal(ref3.versionRecord.version, 3);
    assert.equal(ref3.versionRecord.status, "failed");
    assert.equal(ref3.game.latestWorkingVersion, 2);
    assert.equal(ref3.game.adopted.version, 2);
    const adoptedSnapshotAfter = store.getAdoptedHtml(gameId);
    assert.equal(adoptedSnapshotAfter.html, adoptedSnapshotBefore.html);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("failed browser lifecycle check eliminates variant and tears down its Daytona sandbox", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sotf-elim-"));
  try {
    const store = new StudioStore(tmpDir);
    const deleted = [];
    const pipeline = new GameStudioPipeline(store, {
      generateBlueprint: async () => ({ blueprint: SAMPLE_BLUEPRINT_V1, model: "gemma4:31b" }),
      deployInDaytona: async () => ({
        passed: true,
        sandboxId: "sb_bad_probe",
        previewUrl: "https://8080-sb_bad_probe.daytona.test",
        checks: [{ name: "sandbox_http_200", ok: true, detail: "HTTP 200" }],
      }),
      browserCheck: async () => ({
        passed: false,
        checks: [{ name: "restart_second_run", ok: false, detail: "Space did not restart" }],
      }),
      cleanupSandboxes: async (ids) => {
        deleted.push(...ids);
        return { removed: ids.length, errors: [] };
      },
    });

    const { results } = await pipeline.runIdea({ prompt: "Restart failure test", variantCount: 1 });
    assert.equal(results[0].versionRecord.status, "eliminated");
    assert.equal(results[0].versionRecord.sandboxId, null);
    assert.deepEqual(deleted, ["sb_bad_probe"]);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("autonomous Alook worker parses style, promote, and adopt intents cleanly", () => {
  assert.equal(detectStyleFromFeedback("Make it 16-bit pixel art with pencils"), "pixel-16bit");
  assert.equal(detectStyleFromFeedback("Switch to 4-color noir rain"), "noir-4color");
  assert.equal(detectStyleFromFeedback("Make it cel-shaded neon"), "cel-neon");
  assert.equal(detectStyleFromFeedback("Speed up gravity slightly"), undefined);

  const games = [
    { id: "g1", title: "Flap & File", latestWorkingVersion: 1 },
    { id: "g2", title: "TAX AVENGER", latestWorkingVersion: 2 },
  ];
  assert.equal(parsePromoteChoice("Promote Variant B — TAX AVENGER", games)?.id, "g2");
  assert.equal(parsePromoteChoice("looks cool!", games), null);
  assert.equal(parseAdoptChoice("Adopt v2", games[1]), 2);
  assert.equal(parseAdoptChoice("Keep refining (reply with more tweaks)", games[1]), null);
});

test("sanitizeCanvasDrawHook allows pure Canvas2D drawing, injects shorthand scope, and rejects broken/zero-draw hooks", () => {
  const safeHero = "ctx.fillStyle = '#facc15'; ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fill();";
  const safeObs = "ctx.fillStyle = '#dc2626'; ctx.fillRect(x, y, w, h);";
  const shorthandObs = "ctx.fillStyle = hazard; ctx.strokeStyle = hazardGlow; ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();";
  assert.equal(sanitizeCanvasDrawHook(safeHero, "ctx, r, BP, t"), safeHero);
  assert.equal(sanitizeCanvasDrawHook(safeObs, "ctx, x, y, w, h, tipAtBottom, BP, t"), safeObs);
  assert.equal(sanitizeCanvasDrawHook(shorthandObs, "ctx, x, y, w, h, tipAtBottom, BP, t"), shorthandObs);

  assert.equal(sanitizeCanvasDrawHook("fetch('https://evil.example')", "ctx, r, BP, t"), "");
  assert.equal(sanitizeCanvasDrawHook("document.body.innerHTML = ''", "ctx, r, BP, t"), "");
  assert.equal(sanitizeCanvasDrawHook("ctx.fillRect(0, 0, ", "ctx, r, BP, t"), "");
  assert.equal(sanitizeCanvasDrawHook("ctx.fillStyle = unknownUndefinedVar; ctx.fillRect(x, y, w, h);", "ctx, x, y, w, h, tipAtBottom, BP, t"), "");
  assert.equal(sanitizeCanvasDrawHook("const x = 1 + 2;", "ctx, r, BP, t"), "");

  const html = compileBlueprintToHtml({
    ...SAMPLE_BLUEPRINT_V1,
    customDrawHeroJs: safeHero,
    customDrawObstacleJs: safeObs,
  });
  const check = runStaticPlayabilityCheck(html);
  assert.equal(check.passed, true);
  assert.ok(html.includes("customHeroFn"));
  assert.ok(html.includes("customObstacleFn"));
});

test("whack genre compiles with Nosana visuals and zero hardcoded Revolutionary War fallback", () => {
  const slipperBp = {
    genre: "whack",
    artStyle: "default",
    title: "Slipper Slam",
    subtitle: "Squish kitchen bugs with a giant slipper",
    visuals: {
      bgStyle: "kitchen",
      heroEmoji: "🩴",
      enemyEmoji: "🪳",
      bonusEmoji: "🪲",
      allyEmoji: "🐞",
      allyLabel: "LADYBUG!",
      hitVerb: "SPLAT!",
    },
    palette: {
      bgTop: "#fef3c7",
      bgBottom: "#d6b88d",
      hero: "#ec4899",
      hazard: "#78350f",
      hazardGlow: "#f97316",
    },
  };
  const html = compileBlueprintToHtml(slipperBp);
  const check = runStaticPlayabilityCheck(html);
  assert.equal(check.passed, true);
  assert.ok(!html.includes("PATRIOT!"), "whack engine must never hardcode PATRIOT!");
  assert.ok(html.includes("🩴"));
  assert.ok(html.includes("🪳"));
  assert.ok(html.includes("LADYBUG!"));
  assert.ok(html.includes("kitchen"));
});
