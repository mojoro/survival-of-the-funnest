import { getConfig } from "./config.js";
import { extractBlueprintJson } from "./game-engine.js";
import { extractHtmlDocument } from "./smoke-check.js";

async function probeEndpoint(baseUrl, preferredModel, timeoutMs = 4500) {
  const url = baseUrl.replace(/\/+$/, "");
  try {
    const res = await fetch(`${url}/api/tags`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await res.text();
    if (!res.ok || text.trim().startsWith("<")) {
      return {
        online: false,
        url,
        model: preferredModel,
        detail: text.includes("Service Initializing") ? "initializing" : `HTTP ${res.status}`,
      };
    }
    const json = JSON.parse(text);
    const models = (json.models || []).map((m) => m.name);
    const activeModel = models.includes(preferredModel) ? preferredModel : models[0] || preferredModel;
    return { online: true, url, model: activeModel, models };
  } catch (err) {
    return { online: false, url, model: preferredModel, detail: err.message };
  }
}

async function discoverNosanaUrls(cfg) {
  if (cfg.nosanaInferenceUrls.length > 0) return cfg.nosanaInferenceUrls;
  if (!cfg.nosanaApiKey) return [];
  try {
    const res = await fetch("https://api.nosana.com/api/deployments", {
      headers: { Authorization: `Bearer ${cfg.nosanaApiKey}` },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return [];
    const data = await res.json();
    return (data.deployments || [])
      .filter((d) => d.status === "RUNNING" && d.endpoints?.[0]?.url)
      .map((d) => d.endpoints[0].url);
  } catch {
    return [];
  }
}

/**
 * Checks all configured (or auto-discovered) Nosana endpoints in priority order
 * and returns the healthiest online endpoint(s).
 */
export async function checkNosanaHealth({ timeoutMs = 5000 } = {}) {
  const cfg = getConfig();
  const urls = await discoverNosanaUrls(cfg);
  if (urls.length === 0) {
    return {
      online: false,
      url: "",
      model: cfg.nosanaModel,
      endpoints: [],
      onlineCount: 0,
      detail: "No NOSANA_INFERENCE_URLS configured and no RUNNING deployments discovered",
    };
  }
  const checks = await Promise.all(
    urls.map((u) => probeEndpoint(u, cfg.nosanaModel, timeoutMs)),
  );
  const onlineList = checks.filter((c) => c.online);
  if (onlineList.length > 0) {
    return {
      online: true,
      url: onlineList[0].url,
      model: onlineList[0].model,
      models: onlineList[0].models,
      endpoints: checks,
      onlineCount: onlineList.length,
    };
  }
  return {
    online: false,
    url: checks[0]?.url || "",
    model: cfg.nosanaModel,
    endpoints: checks,
    onlineCount: 0,
    detail: checks.map((c) => `${c.url}: ${c.detail}`).join("; "),
  };
}

/**
 * Calls the best available Nosana open-model endpoint (or specific endpointIndex)
 * to generate or refine a single-file HTML5 game.
 */
export async function generateHtmlWithNosana(
  messages,
  { temperature = 0.7, maxTokens = 6144, timeoutMs = 180000, endpointIndex = 0 } = {},
) {
  const cfg = getConfig();
  const health = await checkNosanaHealth({ timeoutMs: 6000 });
  if (!health.online) {
    throw new Error(`Nosana endpoint not ready yet: ${health.detail}`);
  }

  const onlineEndpoints = health.endpoints.filter((e) => e.online);
  const chosen = onlineEndpoints[endpointIndex % onlineEndpoints.length];
  const { url, model } = chosen;
  let rawContent = "";

  // Prefer Ollama native /api/chat with think:false for 2-3x faster live-demo generation
  if (cfg.nosanaDisableThink) {
    try {
      const res = await fetch(`${url}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model,
          messages,
          stream: false,
          think: false,
          options: {
            temperature,
            num_predict: maxTokens,
          },
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.ok) {
        const data = await res.json();
        rawContent = data?.message?.content || "";
      }
    } catch {
      // Fall through to OpenAI-compatible route
    }
  }

  if (!rawContent) {
    const res = await fetch(`${url}/v1/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        messages,
        temperature,
        max_tokens: maxTokens,
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`Nosana inference HTTP ${res.status}: ${body.slice(0, 240)}`);
    }
    const data = await res.json();
    rawContent = data?.choices?.[0]?.message?.content || "";
  }

  const html = extractHtmlDocument(rawContent);
  if (!html) {
    throw new Error("Nosana returned empty HTML output");
  }
  return {
    html,
    model,
    endpointUrl: url,
  };
}

/**
 * Calls Nosana open-model endpoint to produce a structured JSON Game Blueprint
 * that compiles into our proven 60fps arcade engine kernel.
 */
export async function generateBlueprintWithNosana(
  messages,
  { temperature = 0.75, maxTokens = 2048, timeoutMs = 90000, endpointIndex = 0 } = {},
) {
  const cfg = getConfig();
  const health = await checkNosanaHealth({ timeoutMs: 6000 });
  if (!health.online) {
    throw new Error(`Nosana endpoint not ready yet: ${health.detail}`);
  }

  const onlineEndpoints = health.endpoints.filter((e) => e.online);
  const chosen = onlineEndpoints[endpointIndex % onlineEndpoints.length];
  const { url, model } = chosen;
  let rawContent = "";

  if (cfg.nosanaDisableThink) {
    try {
      const res = await fetch(`${url}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model,
          messages,
          stream: false,
          think: false,
          format: "json",
          options: {
            temperature,
            num_predict: maxTokens,
          },
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.ok) {
        const data = await res.json();
        rawContent = data?.message?.content || "";
      }
    } catch {
      // Fall through to OpenAI-compatible route
    }
  }

  if (!rawContent) {
    const res = await fetch(`${url}/v1/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        messages,
        temperature,
        max_tokens: maxTokens,
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`Nosana blueprint HTTP ${res.status}: ${body.slice(0, 240)}`);
    }
    const data = await res.json();
    rawContent = data?.choices?.[0]?.message?.content || "";
  }

  const blueprint = extractBlueprintJson(rawContent);
  return {
    blueprint,
    model,
    endpointUrl: url,
  };
}
