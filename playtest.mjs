#!/usr/bin/env node
// Standalone playtest CLI.
//   node playtest.mjs <url> [--out dir] [--tag name] [--hookless] [--vision "<idea>"]
// stdout: JSON result. stderr: progress. Exit 0 = deterministic gate passed, 1 = failed, 2 = usage.
// --vision sends ONE mid-game screenshot to the Nosana Ollama endpoint(s) from NOSANA_INFERENCE_URL(S).
// Its verdict lands in `advisory.vision` and never changes `pass`.
import { getConfig } from "./src/config.js";
import { playtest, visionCheck } from "./src/playtest.mjs";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args.splice(i, 2)[1] : d; };
const flag = (n) => { const i = args.indexOf(n); return i >= 0 ? (args.splice(i, 1), true) : false; };
const outDir = opt("--out", "playtest-out");
const tag = opt("--tag", "pt");
const idea = opt("--vision", null);
const hookless = flag("--hookless");
const url = args[0];
if (!url) { console.error('usage: node playtest.mjs <url> [--out dir] [--tag name] [--hookless] [--vision "<idea>"]'); process.exit(2); }

console.log = (...a) => console.error(...a); // keep stdout pure JSON
const result = await playtest(url, { outDir, tag, hookless });
const advisory = {};
if (idea) {
  const shotPath = result.screenshots.midgame || result.screenshots.playing;
  const cfg = getConfig();
  advisory.vision = shotPath
    ? await visionCheck({ idea, screenshotPath: shotPath, endpoints: cfg.nosanaInferenceUrls, model: cfg.nosanaModel })
    : { error: "no mid-game screenshot" };
  console.error(`    ADVISORY vision — ${JSON.stringify(advisory.vision)}`);
}
process.stdout.write(JSON.stringify({ url, ...result, advisory }, null, 2) + "\n");
process.exit(result.pass ? 0 : 1);
