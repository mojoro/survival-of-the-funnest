import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runBrowserPlayabilityCheck } from "./browser-check.js";
import { deleteDaytonaSandboxes, deployAndVerifyInDaytona } from "./daytona.js";
import { compileBlueprintToHtml, normalizeBlueprint } from "./game-engine.js";
import { generateBlueprintWithNosana } from "./nosana.js";
import { buildBlueprintMessages, buildRefineBlueprintMessages, VARIANT_TWISTS } from "./prompts.js";
import { runStaticPlayabilityCheck } from "./smoke-check.js";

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
      generateBlueprint = generateBlueprintWithNosana,
      deployInDaytona = deployAndVerifyInDaytona,
      browserCheck = runBrowserPlayabilityCheck,
      cleanupSandboxes = deleteDaytonaSandboxes,
      onEvent = () => {},
    } = {},
  ) {
    this.store = store;
    this.generateBlueprint = generateBlueprint;
    this.deployInDaytona = deployInDaytona;
    this.browserCheck = browserCheck;
    this.cleanupSandboxes = cleanupSandboxes;
    this.onEvent = onEvent;
  }

  _emit(type, message, extra = {}) {
    this.onEvent({ type, message, timestamp: new Date().toISOString(), ...extra });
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

  /**
   * Generates 1..3 contrasting game variants using Nosana JSON Game Blueprints
   * compiled into our battle-tested 60fps arcade engine kernel, boots each in an
   * isolated Daytona sandbox, and runs full READY -> play -> Game Over -> restart
   * headless browser verification.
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
        title: `${prompt.slice(0, 32)} (${String.fromCharCode(65 + i)})`,
        prompt: idea.prompt,
        variantLabel: spec.label,
        stylePreset: spec.stylePreset,
        author,
      });

      this._emit("variant_generating", `Designing ${spec.label} blueprint on Nosana...`, {
        ideaId: idea.id,
        gameId: game.id,
        refresh: true,
      });

      try {
        const messages = buildBlueprintMessages({
          prompt: idea.prompt,
          variantLabel: spec.label,
          twist: spec.twist,
          stylePreset: spec.stylePreset,
        });

        const gen = await this.generateBlueprint(messages, { endpointIndex: i });
        const blueprint = normalizeBlueprint(gen.blueprint, {
          fallbackPrompt: idea.prompt,
          forceStyle: spec.stylePreset,
        });
        const html = compileBlueprintToHtml(blueprint);
        const staticCheck = runStaticPlayabilityCheck(html);

        if (!staticCheck.passed) {
          const { versionRecord } = this.store.addVersion(game.id, {
            html,
            blueprint,
            stylePreset: blueprint.artStyle,
            model: gen.model,
            smokeCheck: staticCheck,
            status: "eliminated",
            error: "Eliminated by static playability check",
            durationMs: Date.now() - startedAt,
          });
          return { game: this.store.getGame(game.id), versionRecord };
        }

        this._emit("variant_booting", `Booting ${blueprint.title} (${blueprint.genre}/${blueprint.artStyle}) in Daytona sandbox...`, {
          gameId: game.id,
        });

        const daytonaRes = await this.deployInDaytona(html);
        let browserRes = { passed: true, checks: [], screenshotBuffer: null };
        if (daytonaRes.passed && daytonaRes.previewUrl) {
          this._emit("variant_verifying", `Running READY -> play -> Game Over -> restart probe on ${blueprint.title}...`, {
            gameId: game.id,
          });
          browserRes = await this._runLiveBrowserCheck(daytonaRes.previewUrl);
          if (!browserRes.passed && daytonaRes.sandboxId) {
            await this.cleanupSandboxes([daytonaRes.sandboxId]).catch(() => {});
            daytonaRes.sandboxId = null;
            daytonaRes.previewUrl = null;
          }
        }

        const smokeCheck = mergeSmokeChecks(staticCheck, daytonaRes.checks, browserRes.checks);
        const status = daytonaRes.passed && browserRes.passed && smokeCheck.passed ? "ready" : "eliminated";

        const currentGame = this.store.getGame(game.id);
        if (currentGame) {
          currentGame.title = blueprint.title;
          currentGame.stylePreset = blueprint.artStyle;
          this.store._writeGameMeta(game.id, currentGame);
        }

        const { game: updatedGame, versionRecord } = this.store.addVersion(game.id, {
          html,
          blueprint,
          stylePreset: blueprint.artStyle,
          model: gen.model,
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
            ? `${updatedGame.title} v1 LIVE on Daytona (${smokeCheck.score}/${smokeCheck.total}): ${daytonaRes.previewUrl}`
            : `${updatedGame.title} eliminated during playability check`,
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
   * Refines a passing version by mutating its JSON Game Blueprint on Nosana,
   * compiling a new standalone build, booting it in a fresh Daytona sandbox,
   * and verifying the full lifecycle. Previous versions and adopted builds
   * are never overwritten.
   */
  async refineGame({ gameId, baseVersion, feedback, stylePreset }) {
    const game = this.store.getGame(gameId);
    if (!game) throw new Error(`Game not found: ${gameId}`);

    const targetBase = Number(baseVersion || game.latestWorkingVersion);
    const baseRecord = game.versions.find((v) => v.version === targetBase);
    if (!baseRecord || baseRecord.status !== "ready") {
      throw new Error(`Base version v${targetBase} is not a passing playable build.`);
    }

    const baseBlueprint =
      this.store.getVersionBlueprint(gameId, targetBase) ||
      normalizeBlueprint({ title: game.title, artStyle: baseRecord.stylePreset }, { fallbackPrompt: game.prompt });

    const startedAt = Date.now();
    this._emit(
      "refine_started",
      `Refining ${game.title} from v${targetBase}${stylePreset ? ` [${stylePreset}]` : ""}: "${feedback || "polish"}"`,
      { gameId, baseVersion: targetBase },
    );

    try {
      const messages = buildRefineBlueprintMessages({
        prompt: game.prompt,
        baseBlueprint,
        feedback,
        stylePreset,
      });

      const gen = await this.generateBlueprint(messages, { endpointIndex: 0 });
      const nextVer = game.versions.length + 1;
      const refinedBlueprint = normalizeBlueprint(
        {
          ...baseBlueprint,
          ...gen.blueprint,
          versionTag: `v${nextVer} · from v${targetBase}`,
          _stylePaletteUpdated: Boolean(gen.blueprint?.palette),
        },
        {
          fallbackPrompt: `${game.prompt} ${feedback || ""}`,
          forceStyle: stylePreset || null,
        },
      );
      const html = compileBlueprintToHtml(refinedBlueprint);
      const staticCheck = runStaticPlayabilityCheck(html);

      if (!staticCheck.passed) {
        const { game: updatedGame, versionRecord } = this.store.addVersion(gameId, {
          html,
          blueprint: refinedBlueprint,
          parentVersion: targetBase,
          feedback,
          stylePreset: refinedBlueprint.artStyle,
          model: gen.model,
          smokeCheck: staticCheck,
          status: "failed",
          error: `Refinement failed static check; v${targetBase} preserved`,
          durationMs: Date.now() - startedAt,
        });
        return { game: updatedGame, versionRecord };
      }

      this._emit("refine_booting", `Booting refined ${refinedBlueprint.title} in fresh Daytona sandbox...`, { gameId });
      const daytonaRes = await this.deployInDaytona(html);
      let browserRes = { passed: true, checks: [], screenshotBuffer: null };
      if (daytonaRes.passed && daytonaRes.previewUrl) {
        this._emit("refine_verifying", `Running full playability lifecycle probe on refined ${refinedBlueprint.title}...`, {
          gameId,
        });
        browserRes = await this._runLiveBrowserCheck(daytonaRes.previewUrl);
        if (!browserRes.passed && daytonaRes.sandboxId) {
          await this.cleanupSandboxes([daytonaRes.sandboxId]).catch(() => {});
          daytonaRes.sandboxId = null;
          daytonaRes.previewUrl = null;
        }
      }

      const smokeCheck = mergeSmokeChecks(staticCheck, daytonaRes.checks, browserRes.checks);
      const status = daytonaRes.passed && browserRes.passed && smokeCheck.passed ? "ready" : "failed";

      const { game: updatedGame, versionRecord } = this.store.addVersion(gameId, {
        html,
        blueprint: refinedBlueprint,
        parentVersion: targetBase,
        feedback,
        stylePreset: refinedBlueprint.artStyle,
        model: gen.model,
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
          ? `${updatedGame.title} v${versionRecord.version} LIVE (${smokeCheck.score}/${smokeCheck.total}): ${daytonaRes.previewUrl}`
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
