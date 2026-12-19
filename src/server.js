import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { getConfig, ROOT_DIR } from "./config.js";
import { deleteDaytonaSandboxes } from "./daytona.js";
import { checkNosanaHealth } from "./nosana.js";
import { GameStudioPipeline } from "./pipeline.js";
import { StudioStore } from "./store.js";

const store = new StudioStore();
const sseClients = new Set();

function broadcast(event) {
  const payload = `data: ${JSON.stringify(event)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(payload);
    } catch {
      sseClients.delete(res);
    }
  }
}

const pipeline = new GameStudioPipeline(store, { onEvent: broadcast });

function sendJson(res, status, data) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(data));
}

async function readJsonBody(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > 1024 * 1024) throw new Error("Payload too large");
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return {};
  return JSON.parse(raw);
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    const pathname = url.pathname;
    const method = req.method || "GET";

    if (method === "GET" && pathname === "/") {
      const html = fs.readFileSync(path.join(ROOT_DIR, "public", "index.html"), "utf8");
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(html);
      return;
    }

    if (method === "GET" && pathname === "/api/events") {
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      });
      res.write(`data: ${JSON.stringify({ type: "connected", message: "Connected to studio event stream." })}\n\n`);
      sseClients.add(res);
      req.on("close", () => sseClients.delete(res));
      return;
    }

    if (method === "GET" && pathname === "/api/state") {
      const cfg = getConfig();
      const nosana = await checkNosanaHealth({ timeoutMs: 2500 }).catch(() => ({ online: false }));
      const state = store.listState();
      sendJson(res, 200, {
        ...state,
        health: {
          daytonaConfigured: Boolean(cfg.daytonaApiKey),
          nosanaConfigured: Boolean(nosana.online),
          nosanaModel: nosana.model || cfg.nosanaModel,
          nosanaDetail: nosana.detail || null,
          activeSandboxes: store.listSandboxIds().length,
        },
      });
      return;
    }

    if (method === "POST" && pathname === "/api/ideas") {
      const body = await readJsonBody(req);
      if (!body.prompt || !String(body.prompt).trim()) {
        sendJson(res, 400, { error: "prompt is required" });
        return;
      }
      // Run asynchronously so UI stays responsive and receives live SSE updates
      const runPromise = pipeline.runIdea({
        prompt: String(body.prompt).trim(),
        variantCount: Number(body.variantCount || 2),
        author: String(body.author || "studio"),
      });
      runPromise.catch((err) => broadcast({ type: "error", message: err.message, refresh: true }));
      sendJson(res, 202, { ok: true, message: "Idea generation started" });
      return;
    }

    const promoteMatch = pathname.match(/^\/api\/games\/([^/]+)\/promote$/);
    if (method === "POST" && promoteMatch) {
      const gameId = decodeURIComponent(promoteMatch[1]);
      const game = store.promoteToRefining(gameId);
      broadcast({ type: "promoted", message: `Promoted ${game.title} to Refinement Lab`, gameId, refresh: true });
      sendJson(res, 200, { game });
      return;
    }

    const refineMatch = pathname.match(/^\/api\/games\/([^/]+)\/refine$/);
    if (method === "POST" && refineMatch) {
      const gameId = decodeURIComponent(refineMatch[1]);
      const body = await readJsonBody(req);
      const result = await pipeline.refineGame({
        gameId,
        baseVersion: body.baseVersion,
        feedback: String(body.feedback || "").trim(),
        stylePreset: body.stylePreset || undefined,
      });
      sendJson(res, 200, result);
      return;
    }

    const adoptMatch = pathname.match(/^\/api\/games\/([^/]+)\/adopt$/);
    if (method === "POST" && adoptMatch) {
      const gameId = decodeURIComponent(adoptMatch[1]);
      const body = await readJsonBody(req);
      const game = store.adoptVersion(gameId, body.version, {
        adoptedBy: String(body.adoptedBy || "team"),
        note: String(body.note || ""),
      });
      broadcast({
        type: "adopted",
        message: `Adopted immutable release ${game.title} v${game.adopted.version}`,
        gameId,
        refresh: true,
      });
      sendJson(res, 200, { game });
      return;
    }

    const previewMatch = pathname.match(/^\/api\/games\/([^/]+)\/versions\/(\d+)\/preview$/);
    if (method === "GET" && previewMatch) {
      const gameId = decodeURIComponent(previewMatch[1]);
      const html = store.getVersionHtml(gameId, Number(previewMatch[2]));
      if (!html) {
        sendJson(res, 404, { error: "Version source not found" });
        return;
      }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(html);
      return;
    }

    const shotMatch = pathname.match(/^\/api\/games\/([^/]+)\/versions\/(\d+)\/screenshot\.png$/);
    if (method === "GET" && shotMatch) {
      const gameId = decodeURIComponent(shotMatch[1]);
      const png = store.getVersionScreenshot(gameId, Number(shotMatch[2]));
      if (!png) {
        sendJson(res, 404, { error: "Screenshot not found" });
        return;
      }
      res.writeHead(200, { "Content-Type": "image/png", "Cache-Control": "public, max-age=300" });
      res.end(png);
      return;
    }

    const dlMatch = pathname.match(/^\/api\/games\/([^/]+)\/versions\/(\d+)\/download$/);
    if (method === "GET" && dlMatch) {
      const gameId = decodeURIComponent(dlMatch[1]);
      const version = Number(dlMatch[2]);
      const html = store.getVersionHtml(gameId, version);
      if (!html) {
        sendJson(res, 404, { error: "Version source not found" });
        return;
      }
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Disposition": `attachment; filename="${gameId}-v${version}.html"`,
      });
      res.end(html);
      return;
    }

    const adoptedDlMatch = pathname.match(/^\/api\/games\/([^/]+)\/adopted\/download$/);
    if (method === "GET" && adoptedDlMatch) {
      const gameId = decodeURIComponent(adoptedDlMatch[1]);
      const adopted = store.getAdoptedHtml(gameId);
      if (!adopted) {
        sendJson(res, 404, { error: "No adopted release found for this game" });
        return;
      }
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Disposition": `attachment; filename="${adopted.filename}"`,
      });
      res.end(adopted.html);
      return;
    }

    const stopSbMatch = pathname.match(/^\/api\/games\/([^/]+)\/versions\/(\d+)\/stop-sandbox$/);
    if (method === "POST" && stopSbMatch) {
      const gameId = decodeURIComponent(stopSbMatch[1]);
      const version = Number(stopSbMatch[2]);
      const game = store.getGame(gameId);
      const vRec = game?.versions?.find((v) => v.version === version);
      if (!vRec || !vRec.sandboxId) {
        sendJson(res, 404, { error: "No active sandbox for this version" });
        return;
      }
      const sbId = vRec.sandboxId;
      const result = await deleteDaytonaSandboxes([sbId]);
      store.markSandboxesStopped([sbId]);
      broadcast({
        type: "sandbox_stopped",
        message: `Stopped Daytona sandbox ${sbId.slice(0, 8)} for ${game.title} v${version}`,
        gameId,
        refresh: true,
      });
      sendJson(res, 200, { ...result, sandboxId: sbId });
      return;
    }

    if (method === "POST" && pathname === "/api/sandboxes/cleanup") {
      const ids = store.listSandboxIds({ excludeAdopted: true });
      const result = await deleteDaytonaSandboxes(ids);
      store.markSandboxesStopped(ids);
      broadcast({
        type: "cleanup",
        message: `Stopped ${result.removed} non-adopted Daytona sandbox(es) (adopted releases protected).`,
        refresh: true,
      });
      sendJson(res, 200, result);
      return;
    }

    sendJson(res, 404, { error: "Not found" });
  } catch (err) {
    sendJson(res, 500, { error: err.message });
  }
});

const cfg = getConfig();
server.listen(cfg.port, "127.0.0.1", () => {
  console.log(`Survival of the Funnest Studio running at http://127.0.0.1:${cfg.port}`);
});
