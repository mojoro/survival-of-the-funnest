import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, "..");

function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return;
  const raw = fs.readFileSync(filePath, "utf8");
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (!(key in process.env)) {
      process.env[key] = val;
    }
  }
}

loadEnvFile(path.join(ROOT_DIR, ".env"));

export function getConfig() {
  const customUrls = process.env.NOSANA_INFERENCE_URLS
    ? process.env.NOSANA_INFERENCE_URLS.split(",").map((s) => s.trim()).filter(Boolean)
    : process.env.NOSANA_INFERENCE_URL
      ? [process.env.NOSANA_INFERENCE_URL.trim()]
      : [];

  return {
    port: Number(process.env.PORT || 3456),
    dataDir: path.resolve(process.env.DATA_DIR || path.join(ROOT_DIR, "data")),
    daytonaApiKey: process.env.DAYTONA_API_KEY || "",
    daytonaApiUrl: process.env.DAYTONA_API_URL || "https://app.daytona.io/api",
    nosanaApiKey: process.env.NOSANA_API_KEY || "",
    nosanaInferenceUrls: customUrls,
    nosanaModel: process.env.NOSANA_MODEL || "qwen3.5:9b",
    nosanaDisableThink: process.env.NOSANA_DISABLE_THINK !== "false",
  };
}
