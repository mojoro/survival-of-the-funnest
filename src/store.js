import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { getConfig } from "./config.js";

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function sha256(content) {
  return crypto.createHash("sha256").update(content, "utf8").digest("hex");
}

function slugify(text) {
  return (
    String(text || "game")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 36) || "game"
  );
}

export class StudioStore {
  constructor(dataDir = getConfig().dataDir) {
    this.dataDir = dataDir;
    this.gamesDir = path.join(this.dataDir, "games");
    this.indexPath = path.join(this.dataDir, "studio-index.json");
    ensureDir(this.gamesDir);
  }

  _readIndex() {
    if (!fs.existsSync(this.indexPath)) {
      return { ideas: [], games: [] };
    }
    return JSON.parse(fs.readFileSync(this.indexPath, "utf8"));
  }

  _writeIndex(data) {
    ensureDir(this.dataDir);
    const tmp = `${this.indexPath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), "utf8");
    fs.renameSync(tmp, this.indexPath);
  }

  listState() {
    const idx = this._readIndex();
    const games = idx.games
      .map((id) => this.getGame(id))
      .filter(Boolean)
      .sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || ""));
    return {
      ideas: idx.ideas,
      games,
    };
  }

  createIdea({ prompt, author = "team", variantCount = 2 }) {
    const idx = this._readIndex();
    const id = `idea_${Date.now().toString(36)}_${crypto.randomBytes(2).toString("hex")}`;
    const idea = {
      id,
      prompt: String(prompt).trim(),
      author,
      variantCount,
      gameIds: [],
      status: "generating",
      createdAt: new Date().toISOString(),
    };
    idx.ideas.unshift(idea);
    this._writeIndex(idx);
    return idea;
  }

  updateIdea(ideaId, patch) {
    const idx = this._readIndex();
    const idea = idx.ideas.find((i) => i.id === ideaId);
    if (!idea) return null;
    Object.assign(idea, patch);
    this._writeIndex(idx);
    return idea;
  }

  createGame({ ideaId, title, prompt, variantLabel, stylePreset = "default", author = "team" }) {
    const idx = this._readIndex();
    const shortRand = crypto.randomBytes(2).toString("hex");
    const id = `${slugify(title)}-${shortRand}`;
    const gameDir = path.join(this.gamesDir, id);
    ensureDir(gameDir);

    const now = new Date().toISOString();
    const game = {
      id,
      ideaId,
      title: title || prompt.slice(0, 48),
      prompt,
      variantLabel: variantLabel || "Variant A",
      stylePreset,
      author,
      stage: "ideas", // ideas | playable | refining | adopted
      latestWorkingVersion: null,
      adopted: null, // { version, sha256, previewUrl, adoptedAt, adoptedBy, note, frozenPath }
      versions: [],
      createdAt: now,
      updatedAt: now,
    };

    this._writeGameMeta(id, game);

    if (!idx.games.includes(id)) {
      idx.games.unshift(id);
    }
    const idea = idx.ideas.find((i) => i.id === ideaId);
    if (idea && !idea.gameIds.includes(id)) {
      idea.gameIds.push(id);
    }
    this._writeIndex(idx);
    return game;
  }

  _gameMetaPath(gameId) {
    return path.join(this.gamesDir, gameId, "game.json");
  }

  _writeGameMeta(gameId, game) {
    const metaPath = this._gameMetaPath(gameId);
    ensureDir(path.dirname(metaPath));
    const tmp = `${metaPath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(game, null, 2), "utf8");
    fs.renameSync(tmp, metaPath);
  }

  getGame(gameId) {
    const metaPath = this._gameMetaPath(gameId);
    if (!fs.existsSync(metaPath)) return null;
    return JSON.parse(fs.readFileSync(metaPath, "utf8"));
  }

  /**
   * Appends a brand-new immutable version to a game.
   * Never mutates previous versions or an already-adopted snapshot.
   */
  addVersion(gameId, {
    html,
    parentVersion = null,
    feedback = null,
    stylePreset = null,
    model = null,
    sandboxId = null,
    previewUrl = null,
    smokeCheck = null,
    status = "ready", // ready | failed | eliminated
    error = null,
    durationMs = null,
    screenshotBuffer = null,
    blueprint = null,
  }) {
    const game = this.getGame(gameId);
    if (!game) throw new Error(`Game not found: ${gameId}`);

    const version = game.versions.length + 1;
    const versionDir = path.join(this.gamesDir, gameId, `v${version}`);
    ensureDir(versionDir);

    let htmlHash = null;
    if (typeof html === "string" && html.length > 0) {
      fs.writeFileSync(path.join(versionDir, "index.html"), html, "utf8");
      htmlHash = sha256(html);
    }

    if (blueprint && typeof blueprint === "object") {
      fs.writeFileSync(
        path.join(versionDir, "blueprint.json"),
        JSON.stringify(blueprint, null, 2),
        "utf8",
      );
    }

    let hasScreenshot = false;
    if (screenshotBuffer && screenshotBuffer.length > 0) {
      fs.writeFileSync(path.join(versionDir, "preview.png"), screenshotBuffer);
      hasScreenshot = true;
    }

    const record = {
      version,
      parentVersion,
      feedback,
      stylePreset: stylePreset || game.stylePreset,
      model,
      sandboxId,
      previewUrl,
      smokeCheck,
      status,
      error,
      durationMs,
      sha256: htmlHash,
      hasSource: Boolean(htmlHash),
      hasScreenshot,
      blueprintSummary: blueprint
        ? {
            genre: blueprint.genre,
            artStyle: blueprint.artStyle,
            powerupType: blueprint.powerupType,
            hazardMode: blueprint.hazardMode,
            twistRule: blueprint.twistRule,
          }
        : null,
      createdAt: new Date().toISOString(),
    };

    fs.writeFileSync(
      path.join(versionDir, "meta.json"),
      JSON.stringify(record, null, 2),
      "utf8",
    );

    game.versions.push(record);
    if (status === "ready") {
      game.latestWorkingVersion = version;
      if (game.stage === "ideas") {
        game.stage = "playable";
      } else if (parentVersion !== null && game.stage !== "adopted") {
        game.stage = "refining";
      }
    }
    game.updatedAt = new Date().toISOString();
    this._writeGameMeta(gameId, game);
    return { game, versionRecord: record };
  }

  promoteToRefining(gameId) {
    const game = this.getGame(gameId);
    if (!game) throw new Error(`Game not found: ${gameId}`);
    if (!game.latestWorkingVersion) {
      throw new Error("Cannot promote a game with no passing playable version.");
    }
    if (game.stage !== "adopted") {
      game.stage = "refining";
      game.updatedAt = new Date().toISOString();
      this._writeGameMeta(gameId, game);
    }
    return game;
  }

  /**
   * Explicitly pins a specific passing version as the immutable adopted release.
   * Later refinements remain separate versions and never overwrite this snapshot.
   */
  adoptVersion(gameId, version, { adoptedBy = "team", note = "" } = {}) {
    const game = this.getGame(gameId);
    if (!game) throw new Error(`Game not found: ${gameId}`);
    const targetVersion = Number(version || game.latestWorkingVersion);
    const vRec = game.versions.find((v) => v.version === targetVersion);
    if (!vRec) throw new Error(`Version v${targetVersion} not found for ${gameId}`);
    if (vRec.status !== "ready") {
      throw new Error(`Cannot adopt v${targetVersion}: status is "${vRec.status}", not "ready".`);
    }

    const html = this.getVersionHtml(gameId, targetVersion);
    if (!html) throw new Error(`Missing HTML source for ${gameId} v${targetVersion}`);

    const adoptedDir = path.join(this.gamesDir, gameId, "adopted");
    ensureDir(adoptedDir);
    const frozenFilename = `${gameId}-v${targetVersion}-adopted.html`;
    const frozenPath = path.join(adoptedDir, frozenFilename);
    fs.writeFileSync(frozenPath, html, "utf8");

    game.stage = "adopted";
    game.adopted = {
      version: targetVersion,
      sha256: vRec.sha256 || sha256(html),
      previewUrl: vRec.previewUrl,
      sandboxId: vRec.sandboxId,
      adoptedAt: new Date().toISOString(),
      adoptedBy,
      note,
      frozenFilename,
    };
    game.updatedAt = new Date().toISOString();
    this._writeGameMeta(gameId, game);
    return game;
  }

  getVersionHtml(gameId, version) {
    const filePath = path.join(this.gamesDir, gameId, `v${Number(version)}`, "index.html");
    if (!fs.existsSync(filePath)) return null;
    return fs.readFileSync(filePath, "utf8");
  }

  getVersionScreenshot(gameId, version) {
    const filePath = path.join(this.gamesDir, gameId, `v${Number(version)}`, "preview.png");
    if (!fs.existsSync(filePath)) return null;
    return fs.readFileSync(filePath);
  }

  getVersionBlueprint(gameId, version) {
    const filePath = path.join(this.gamesDir, gameId, `v${Number(version)}`, "blueprint.json");
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  }

  getAdoptedHtml(gameId) {
    const game = this.getGame(gameId);
    if (!game?.adopted?.frozenFilename) return null;
    const filePath = path.join(this.gamesDir, gameId, "adopted", game.adopted.frozenFilename);
    if (!fs.existsSync(filePath)) return null;
    return {
      filename: game.adopted.frozenFilename,
      html: fs.readFileSync(filePath, "utf8"),
      adopted: game.adopted,
    };
  }

  markSandboxesStopped(sandboxIds = []) {
    const idSet = new Set(sandboxIds.filter(Boolean));
    if (idSet.size === 0) return 0;
    const { games } = this.listState();
    let updatedCount = 0;
    const now = new Date().toISOString();
    for (const game of games) {
      let dirty = false;
      for (const v of game.versions) {
        if (v.sandboxId && idSet.has(v.sandboxId)) {
          v.sandboxId = null;
          v.previewUrl = null;
          v.sandboxStoppedAt = now;
          dirty = true;
          updatedCount++;
        }
      }
      if (dirty) {
        game.updatedAt = now;
        this._writeGameMeta(game.id, game);
      }
    }
    return updatedCount;
  }

  listSandboxIds({ excludeAdopted = false } = {}) {
    const { games } = this.listState();
    const ids = new Set();
    for (const g of games) {
      const adoptedId = excludeAdopted ? g.adopted?.sandboxId : null;
      for (const v of g.versions) {
        if (v.sandboxId && v.sandboxId !== adoptedId) ids.add(v.sandboxId);
      }
    }
    return [...ids];
  }
}
