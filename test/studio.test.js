import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { GameStudioPipeline } from "../src/pipeline.js";
import { extractHtmlDocument, runStaticPlayabilityCheck } from "../src/smoke-check.js";
import { StudioStore } from "../src/store.js";

const VALID_GAME_HTML = `<!DOCTYPE html>
<html>
<head><title>Tax Flappy</title></head>
<body>
<canvas id="game" width="800" height="500"></canvas>
<script>
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
let score = 0;
let gameOver = false;
function restart() { score = 0; gameOver = false; }
window.addEventListener('keydown', (e) => { if (e.code === 'Space') score++; });
function loop() { ctx.clearRect(0, 0, 800, 500); requestAnimationFrame(loop); }
requestAnimationFrame(loop);
</script>
</body>
</html>`;

const REFINED_GAME_HTML = VALID_GAME_HTML.replace("Tax Flappy", "Tax Flappy Boss Edition").replace(
  "score++",
  "score += 2",
);

const BROKEN_SYNTAX_HTML = `<!DOCTYPE html>
<html><body><canvas id="game"></canvas><script>
function broken( { const x = ;
</script></body></html>`;

test("extractHtmlDocument strips qwen <think> blocks and markdown fences", () => {
  const raw = `<think>Let's plan this game carefully.</think>\n\`\`\`html\n${VALID_GAME_HTML}\n\`\`\``;
  const extracted = extractHtmlDocument(raw);
  assert.ok(extracted.startsWith("<!DOCTYPE html>"));
  assert.ok(extracted.endsWith("</html>"));
  assert.ok(!extracted.includes("<think>"));
});

test("static playability check passes valid game and rejects broken syntax", () => {
  const pass = runStaticPlayabilityCheck(VALID_GAME_HTML);
  assert.equal(pass.passed, true);
  assert.equal(pass.score, pass.total);

  const fail = runStaticPlayabilityCheck(BROKEN_SYNTAX_HTML);
  assert.equal(fail.passed, false);
  const syntax = fail.checks.find((c) => c.name === "js_syntax_valid");
  assert.equal(syntax.ok, false);
});

test("pipeline preserves previous working version on failed refinement and keeps adopted release immutable", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sotf-test-"));
  try {
    const store = new StudioStore(tmpDir);
    let callCount = 0;
    const mockGenerate = async () => {
      callCount++;
      if (callCount === 1) return { html: VALID_GAME_HTML, model: "mock-qwen" };
      if (callCount === 2) return { html: REFINED_GAME_HTML, model: "mock-qwen" };
      // Refinement failure (both initial & repair fail syntax)
      return { html: BROKEN_SYNTAX_HTML, model: "mock-qwen" };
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
      generateHtml: mockGenerate,
      deployInDaytona: mockDeploy,
      browserCheck: async () => ({
        passed: true,
        checks: [
          { name: "canvas_non_blank", ok: true, detail: "20 colors" },
          { name: "controls_respond", ok: true, detail: "mutated" },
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

    // 2. Refine into v2
    const ref2 = await pipeline.refineGame({
      gameId,
      baseVersion: 1,
      feedback: "Add IRS boss drone",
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
    assert.ok(adoptedSnapshotBefore.html.includes("Tax Flappy Boss Edition"));

    // 4. Subsequent failed refinement must NOT overwrite v2 or adopted snapshot
    const ref3 = await pipeline.refineGame({
      gameId,
      baseVersion: 2,
      feedback: "Experimental broken tweak",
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

test("blank-canvas browser probe failure eliminates variant and tears down its Daytona sandbox", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sotf-elim-"));
  try {
    const store = new StudioStore(tmpDir);
    const deleted = [];
    const pipeline = new GameStudioPipeline(store, {
      generateHtml: async () => ({ html: VALID_GAME_HTML, model: "mock-qwen" }),
      deployInDaytona: async () => ({
        passed: true,
        sandboxId: "sb_blank_canvas",
        previewUrl: "https://8080-sb_blank_canvas.daytona.test",
        checks: [{ name: "sandbox_http_200", ok: true, detail: "HTTP 200" }],
      }),
      browserCheck: async () => ({
        passed: false,
        checks: [{ name: "canvas_non_blank", ok: false, detail: "1 color bucket (blank canvas)" }],
      }),
      updateSandboxHtml: async () => ({ ok: true }),
      cleanupSandboxes: async (ids) => {
        deleted.push(...ids);
        return { removed: ids.length, errors: [] };
      },
    });

    const { results } = await pipeline.runIdea({ prompt: "Black screen test", variantCount: 1 });
    assert.equal(results[0].versionRecord.status, "eliminated");
    assert.equal(results[0].versionRecord.sandboxId, null);
    assert.deepEqual(deleted, ["sb_blank_canvas"]);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
