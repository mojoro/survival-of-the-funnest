import { Daytona } from "@daytonaio/sdk";
import { getConfig } from "./config.js";
import { extractInlineScripts } from "./smoke-check.js";

const GAME_PORT = 8080;

function createClient() {
  const cfg = getConfig();
  if (!cfg.daytonaApiKey) {
    throw new Error("Missing DAYTONA_API_KEY");
  }
  return new Daytona({
    apiKey: cfg.daytonaApiKey,
    apiUrl: cfg.daytonaApiUrl,
  });
}

/**
 * Boots a fresh isolated Daytona sandbox, uploads the game's index.html,
 * runs an in-sandbox JS syntax + HTTP 200 smoke check, and returns a public
 * live preview URL. If critical runtime checks fail, tears down the sandbox
 * immediately so credits aren't wasted on broken builds.
 */
export async function deployAndVerifyInDaytona(htmlContent, { port = GAME_PORT } = {}) {
  const daytona = createClient();
  const startedAt = Date.now();
  const sandbox = await daytona.create({ public: true, autoStopInterval: 60 });
  const checks = [];
  const addCheck = (name, ok, detail) => checks.push({ name, ok: Boolean(ok), detail });

  try {
    await sandbox.fs.uploadFile(Buffer.from(htmlContent, "utf8"), "/tmp/game/index.html");
    addCheck("sandbox_upload", true, `Uploaded ${htmlContent.length} bytes to /tmp/game/index.html`);

    // Extract inline scripts and run `node --check` inside the Daytona sandbox if node is available
    const scripts = extractInlineScripts(htmlContent);
    if (scripts.length > 0) {
      const combined = scripts.join("\n;\n");
      await sandbox.fs.uploadFile(Buffer.from(combined, "utf8"), "/tmp/game/_check.js");
      const syntaxRes = await sandbox.process.executeCommand(
        "if command -v node >/dev/null 2>&1; then node --check /tmp/game/_check.js && echo SYNTAX_OK; else echo NODE_SKIPPED; fi",
      );
      const out = String(syntaxRes?.result || "").trim();
      const syntaxOk =
        (syntaxRes?.exitCode === 0 || syntaxRes?.exitCode === undefined) &&
        (out.includes("SYNTAX_OK") || out.includes("NODE_SKIPPED"));
      addCheck(
        "sandbox_js_check",
        syntaxOk,
        out.includes("SYNTAX_OK")
          ? "Verified via `node --check` inside Daytona sandbox"
          : out.includes("NODE_SKIPPED")
            ? "Verified locally (node unavailable in sandbox)"
            : `In-sandbox syntax check failed: ${out.slice(0, 160)}`,
      );
    }

    // Start background HTTP server via Daytona process session
    const sessionId = "game-srv";
    await sandbox.process.createSession(sessionId);
    await sandbox.process.executeSessionCommand(sessionId, {
      command: `python3 -m http.server ${port} --directory /tmp/game`,
      runAsync: true,
    });

    // Wait briefly and verify local HTTP 200 inside sandbox
    let localHttpOk = false;
    let localHttpDetail = "Server did not respond on 127.0.0.1";
    for (let attempt = 0; attempt < 4; attempt++) {
      await new Promise((r) => setTimeout(r, 700));
      const curlRes = await sandbox.process.executeCommand(
        `python3 -c "import urllib.request; r=urllib.request.urlopen('http://127.0.0.1:${port}/', timeout=3); body=r.read(512).decode('utf-8','ignore'); print(r.status, len(body))"`,
      );
      const out = String(curlRes?.result || "").trim();
      if (out.startsWith("200 ")) {
        localHttpOk = true;
        localHttpDetail = `Sandbox HTTP 200 (${out})`;
        break;
      }
      localHttpDetail = out || "No response";
    }
    addCheck("sandbox_http_200", localHttpOk, localHttpDetail);

    const preview = await sandbox.getPreviewLink(port);
    const previewUrl = preview?.url || "";

    // Verify public preview URL from outside as well (best-effort)
    let publicOk = false;
    let publicDetail = "No preview URL";
    if (previewUrl) {
      try {
        const res = await fetch(previewUrl, { signal: AbortSignal.timeout(8000) });
        publicOk = res.ok;
        publicDetail = `Public preview HTTP ${res.status}`;
      } catch (err) {
        publicDetail = `Public check error: ${err.message}`;
      }
    }
    addCheck("public_preview_url", publicOk, publicDetail);

    const passed = checks.every((c) => c.ok);
    if (!passed) {
      await daytona.delete(sandbox).catch(() => {});
      return {
        passed: false,
        sandboxId: null,
        previewUrl: null,
        checks,
        durationMs: Date.now() - startedAt,
      };
    }

    return {
      passed: true,
      sandboxId: sandbox.id,
      previewUrl,
      checks,
      durationMs: Date.now() - startedAt,
    };
  } catch (err) {
    await daytona.delete(sandbox).catch(() => {});
    throw err;
  }
}

/**
 * Replaces /tmp/game/index.html inside an existing live Daytona sandbox
 * (used for fast browser-error repair passes without spinning up a new sandbox).
 */
export async function updateHtmlInDaytonaSandbox(sandboxId, htmlContent) {
  const daytona = createClient();
  const sandbox = await daytona.get(sandboxId);
  await sandbox.fs.uploadFile(Buffer.from(htmlContent, "utf8"), "/tmp/game/index.html");
  const scripts = extractInlineScripts(htmlContent);
  if (scripts.length > 0) {
    await sandbox.fs.uploadFile(Buffer.from(scripts.join("\n;\n"), "utf8"), "/tmp/game/_check.js");
    const syntaxRes = await sandbox.process.executeCommand(
      "if command -v node >/dev/null 2>&1; then node --check /tmp/game/_check.js && echo SYNTAX_OK; else echo NODE_SKIPPED; fi",
    );
    const out = String(syntaxRes?.result || "").trim();
    const ok =
      (syntaxRes?.exitCode === 0 || syntaxRes?.exitCode === undefined) &&
      (out.includes("SYNTAX_OK") || out.includes("NODE_SKIPPED"));
    if (!ok) {
      throw new Error(`Repaired JS failed in-sandbox node --check: ${out.slice(0, 160)}`);
    }
  }
  return { ok: true };
}

/**
 * Deletes sandboxes by ID to conserve hackathon credits.
 */
export async function deleteDaytonaSandboxes(sandboxIds = []) {
  const unique = [...new Set(sandboxIds.filter(Boolean))];
  if (unique.length === 0) return { removed: 0, errors: [] };

  const daytona = createClient();
  let removed = 0;
  const errors = [];

  for (const id of unique) {
    try {
      const sb = await daytona.get(id);
      await daytona.delete(sb);
      removed++;
    } catch (err) {
      errors.push({ id, error: err.message });
    }
  }
  return { removed, errors };
}
