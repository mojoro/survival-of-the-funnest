#!/usr/bin/env node
import { formatIdeaSummary, postToAlook, postVotingCardToAlook } from "./alook-post.js";
import { deleteDaytonaSandboxes } from "./daytona.js";
import { checkNosanaHealth } from "./nosana.js";
import { GameStudioPipeline } from "./pipeline.js";
import { StudioStore } from "./store.js";

function parseArgs(argv) {
  const [cmd, ...rest] = argv;
  const opts = {};
  const positional = [];
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a.startsWith("--")) {
      const key = a.slice(2);
      const next = rest[i + 1];
      if (!next || next.startsWith("--")) {
        opts[key] = true;
      } else {
        opts[key] = next;
        i++;
      }
    } else {
      positional.push(a);
    }
  }
  return { cmd, opts, positional };
}

async function main() {
  const { cmd, opts, positional } = parseArgs(process.argv.slice(2));
  const store = new StudioStore();
  const pipeline = new GameStudioPipeline(store, {
    onEvent: (ev) => console.error(`[${ev.type}] ${ev.message}`),
  });

  if (cmd === "health") {
    const nosana = await checkNosanaHealth();
    console.log(JSON.stringify({ nosana }, null, 2));
    return;
  }

  if (cmd === "list") {
    console.log(JSON.stringify(store.listState(), null, 2));
    return;
  }

  if (cmd === "generate") {
    const prompt = opts.prompt || positional.join(" ");
    if (!prompt) throw new Error("Usage: npm run studio -- generate --prompt \"...\" [--variants 2]");
    const res = await pipeline.runIdea({
      prompt,
      variantCount: Number(opts.variants || 2),
      author: opts.author || "alook",
    });
    if (opts["post-to"]) {
      postToAlook(opts["post-to"], formatIdeaSummary(res.idea, res.results));
      const games = res.results.map((r) => r.game);
      if (games.filter((g) => g.latestWorkingVersion).length > 1) {
        postVotingCardToAlook(opts["post-to"], { prompt, games });
      }
    }
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  if (cmd === "promote") {
    const gameId = opts.game || positional[0];
    if (!gameId) throw new Error("Usage: npm run studio -- promote --game <gameId>");
    const game = store.promoteToRefining(gameId);
    console.log(JSON.stringify({ game }, null, 2));
    return;
  }

  if (cmd === "refine") {
    const gameId = opts.game || positional[0];
    const feedback = opts.feedback || "";
    const stylePreset = opts.style || undefined;
    if (!gameId || (!feedback && !stylePreset)) {
      throw new Error("Usage: npm run studio -- refine --game <gameId> --feedback \"...\" [--version 1] [--style pixel-16bit]");
    }
    const res = await pipeline.refineGame({
      gameId,
      baseVersion: opts.version ? Number(opts.version) : undefined,
      feedback,
      stylePreset,
    });
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  if (cmd === "adopt") {
    const gameId = opts.game || positional[0];
    if (!gameId) throw new Error("Usage: npm run studio -- adopt --game <gameId> [--version 2] [--note \"...\"]");
    const game = store.adoptVersion(gameId, opts.version ? Number(opts.version) : undefined, {
      adoptedBy: opts.by || "team",
      note: opts.note || "",
    });
    console.log(JSON.stringify({ game }, null, 2));
    return;
  }

  if (cmd === "cleanup") {
    const ids = store.listSandboxIds();
    const res = await deleteDaytonaSandboxes(ids);
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  console.log(`Survival of the Funnest CLI
Commands:
  health                                         Check Nosana endpoint status
  list                                           List all ideas & versioned games
  generate --prompt "..." [--variants 2]         Generate variants on Nosana + boot on Daytona
  promote --game <id>                            Move playable game to Refinement Lab
  refine --game <id> --feedback "..." [--style]  Refine a version into a new Daytona sandbox
  adopt --game <id> [--version N]                Pin immutable adopted version
  cleanup                                        Delete active Daytona sandboxes`);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
