import vm from "node:vm";

/**
 * Battle-tested 60fps HTML5 Canvas arcade engine compiler.
 * Nosana open models design the game blueprint (genre, theme, custom mechanics,
 * art style, palette, sprite motifs, power-ups, hazard behavior, and witty copy),
 * and this compiler emits a 100% self-contained, zero-dependency index.html
 * with tuned physics, fair hitboxes, Web Audio synth SFX, particles, screen shake,
 * and a verified READY -> PLAYING -> GAMEOVER -> RESTART lifecycle.
 */

export const VALID_GENRES = ["flappy", "arena", "shooter", "whack"];
export const VALID_ART_STYLES = ["default", "pixel-16bit", "pixel-8bit", "cel-neon", "noir-4color"];
export const VALID_BG_STYLES = ["kitchen", "meadow", "alley", "space", "office", "dungeon", "arcade"];
export const VALID_POWERUPS = ["shield", "magnet", "slowmo", "doubleScore"];
export const VALID_HAZARD_MODES = ["classic", "oscillating", "sweeping", "boss_wave"];
export const VALID_HERO_SPRITES = ["bird", "briefcase", "rocket", "coin"];
export const VALID_OBSTACLE_THEMES = ["beam", "pencil", "pipe", "spike"];

function clamp(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function cleanStr(val, fallback, maxLen = 64) {
  const s = String(val ?? "").replace(/[<>"'`]/g, "").trim();
  return (s || fallback).slice(0, maxLen);
}

function cleanEmoji(val, fallback = "") {
  const s = String(val ?? "").replace(/[<>"'`\r\n]/g, "").trim();
  if (!s) return fallback;
  // Take first whitespace-delimited token (supports multi-codepoint emojis like 🌶️, 🩴, 🇺🇸)
  const token = s.split(/\s+/)[0];
  return token.slice(0, 10) || fallback;
}

function cleanColor(val, fallback) {
  const s = String(val ?? "").trim();
  if (/^#[0-9a-fA-F]{3,8}$/.test(s) || /^rgba?\([^)]{3,40}\)$/.test(s)) return s;
  return fallback;
}

const FORBIDDEN_HOOK_TOKENS =
  /\b(?:window|document|fetch|XMLHttpRequest|WebSocket|localStorage|sessionStorage|eval|Function|import|require|process|location|cookie|constructor|__proto__|prototype|globalThis|setTimeout|setInterval|while)\b/;

const HOOK_PALETTE_PROLOGUE =
  "const _p = (BP && BP.palette) || {}; " +
  "const bgTop = _p.bgTop || '#0f172a', bgBottom = _p.bgBottom || '#1e293b', grid = _p.grid || 'rgba(255,255,255,0.1)', " +
  "hero = _p.hero || '#38bdf8', heroAccent = _p.heroAccent || '#f8fafc', hazard = _p.hazard || '#ef4444', " +
  "hazardGlow = _p.hazardGlow || '#fca5a5', collectible = _p.collectible || '#34d399', powerup = _p.powerup || '#fbbf24', text = _p.text || '#f8fafc'; ";

const HERO_SCOPE_PROLOGUE = "const cx = 0, cy = 0, w = r * 2, h = r * 2; " + HOOK_PALETTE_PROLOGUE;
const OBSTACLE_SCOPE_PROLOGUE =
  "const r = Math.min(Math.abs(w), Math.abs(h)) * 0.45, cx = x + w * 0.5, cy = y + h * 0.5; " + HOOK_PALETTE_PROLOGUE;

function createMockCanvasCtx() {
  let drawOps = 0;
  const drawMethods = new Set(["fill", "stroke", "fillRect", "strokeRect", "fillText", "strokeText", "drawImage"]);
  const noop = () => {};
  const grad = { addColorStop: noop };
  const target = {
    fillStyle: "#fff",
    strokeStyle: "#fff",
    lineWidth: 1,
    lineCap: "butt",
    lineJoin: "miter",
    globalAlpha: 1,
    shadowColor: "transparent",
    shadowBlur: 0,
    font: "12px monospace",
    textAlign: "left",
    textBaseline: "alphabetic",
    createLinearGradient: () => grad,
    createRadialGradient: () => grad,
    measureText: () => ({ width: 10 }),
    getDrawOps: () => drawOps,
  };
  return new Proxy(target, {
    get(obj, prop) {
      if (prop in obj) return obj[prop];
      return (..._args) => {
        if (drawMethods.has(String(prop))) drawOps++;
      };
    },
  });
}

/**
 * Validates, sanitizes, and dry-runs an optional Nosana-generated Canvas 2D draw snippet.
 * Injects common geometry & palette variables so shorthand references don't crash on frame 1,
 * and rejects snippets that throw at runtime or emit zero drawing operations.
 */
export function sanitizeCanvasDrawHook(rawCode, paramNames) {
  const code = String(rawCode || "").trim();
  if (!code || code.length > 1600) return "";
  if (FORBIDDEN_HOOK_TOKENS.test(code)) return "";
  if (/<\/script>/i.test(code)) return "";
  const isObstacle = paramNames.includes("tipAtBottom");
  const prologue = isObstacle ? OBSTACLE_SCOPE_PROLOGUE : HERO_SCOPE_PROLOGUE;
  try {
    const script = new vm.Script(`(function(${paramNames}){"use strict"; ${prologue}\n${code}\n})`);
    const fn = script.runInNewContext({ Math });
    const mockCtx = createMockCanvasCtx();
    const mockBp = { palette: STYLE_DEFAULT_PALETTES.default, title: "Test", collectibleSymbol: "$" };
    if (isObstacle) {
      fn(mockCtx, 10, 10, 56, 140, true, mockBp, 1.0);
    } else {
      fn(mockCtx, 18, mockBp, 1.0);
    }
    if (mockCtx.getDrawOps() < 1) return "";
    return code;
  } catch {
    return "";
  }
}

const STYLE_DEFAULT_PALETTES = {
  default: {
    bgTop: "#0f172a",
    bgBottom: "#1e293b",
    grid: "rgba(148,163,184,0.12)",
    hero: "#38bdf8",
    heroAccent: "#f8fafc",
    hazard: "#ef4444",
    hazardGlow: "#fca5a5",
    collectible: "#34d399",
    powerup: "#fbbf24",
    text: "#f8fafc",
  },
  "pixel-16bit": {
    bgTop: "#1a1c2c",
    bgBottom: "#29366f",
    grid: "rgba(244,244,244,0.08)",
    hero: "#ffcd75",
    heroAccent: "#ef7d57",
    hazard: "#b13e53",
    hazardGlow: "#ff0044",
    collectible: "#38b764",
    powerup: "#41a6f6",
    text: "#f4f4f4",
  },
  "pixel-8bit": {
    bgTop: "#1e40af",
    bgBottom: "#38bdf8",
    grid: "rgba(255,255,255,0.10)",
    hero: "#facc15",
    heroAccent: "#ffffff",
    hazard: "#dc2626",
    hazardGlow: "#f97316",
    collectible: "#22c55e",
    powerup: "#fef08a",
    text: "#ffffff",
  },
  "cel-neon": {
    bgTop: "#090218",
    bgBottom: "#1f093d",
    grid: "rgba(232,121,249,0.16)",
    hero: "#22d3ee",
    heroAccent: "#fef08a",
    hazard: "#f43f5e",
    hazardGlow: "#ff2a85",
    collectible: "#a3e635",
    powerup: "#facc15",
    text: "#ffffff",
  },
  "noir-4color": {
    bgTop: "#09090b",
    bgBottom: "#18181b",
    grid: "rgba(244,244,245,0.08)",
    hero: "#f4f4f5",
    heroAccent: "#a1a1aa",
    hazard: "#dc2626",
    hazardGlow: "#ef4444",
    collectible: "#e4e4e7",
    powerup: "#f59e0b",
    text: "#fafafa",
  },
};

/**
 * Validates and clamps a Nosana-generated JSON blueprint so physics and hitboxes
 * are guaranteed fun, responsive, and impossible to break (e.g. no 3px/s pipes).
 */
export function normalizeBlueprint(raw = {}, { fallbackPrompt = "Arcade Survival", forceStyle = null } = {}) {
  const genre = VALID_GENRES.includes(raw.genre)
    ? raw.genre
    : /whack|mole|smash|bonk|pop[\s-]?up/i.test(`${raw.title || ""} ${fallbackPrompt}`)
      ? "whack"
      : "flappy";
  const requestedStyle = forceStyle || raw.artStyle;
  const artStyle = VALID_ART_STYLES.includes(requestedStyle) ? requestedStyle : "default";
  const basePal = STYLE_DEFAULT_PALETTES[artStyle];
  const p = raw.palette || {};
  // When an explicit style overhaul is requested, use that style's iconic palette unless model customized it well
  const usePal = forceStyle && !raw._stylePaletteUpdated ? basePal : {
    bgTop: cleanColor(p.bgTop, basePal.bgTop),
    bgBottom: cleanColor(p.bgBottom, basePal.bgBottom),
    grid: cleanColor(p.grid, basePal.grid),
    hero: cleanColor(p.hero, basePal.hero),
    heroAccent: cleanColor(p.heroAccent, basePal.heroAccent),
    hazard: cleanColor(p.hazard, basePal.hazard),
    hazardGlow: cleanColor(p.hazardGlow, basePal.hazardGlow),
    collectible: cleanColor(p.collectible, basePal.collectible),
    powerup: cleanColor(p.powerup, basePal.powerup),
    text: cleanColor(p.text, basePal.text),
  };

  const phys = raw.physics || {};
  const mech = raw.mechanics || {};
  const copy = raw.copy || {};
  const vis = raw.visuals || {};

  const heroSprite = VALID_HERO_SPRITES.includes(raw.heroSprite)
    ? raw.heroSprite
    : /tax|audit|office|irs|file|money|bank/i.test(`${raw.title || ""} ${fallbackPrompt}`)
      ? "briefcase"
      : "bird";
  const rawObstacleTheme = String(raw.obstacleTheme || mech.obstacleTheme || "").trim();
  const obstacleTheme = VALID_OBSTACLE_THEMES.includes(rawObstacleTheme)
    ? rawObstacleTheme
    : /pencil/i.test(`${raw.hazardLabel || ""} ${raw.twistRule || ""} ${mech.twistRule || ""} ${fallbackPrompt}`)
      ? "pencil"
      : "beam";

  const rawPowerup = String(mech.powerupType || raw.powerupType || "").trim();
  const rawPowerLabel = cleanStr(raw.powerupLabel, "Shield", 24);
  const inferredPowerup = VALID_POWERUPS.includes(rawPowerup)
    ? rawPowerup
    : /magnet/i.test(rawPowerLabel)
      ? "magnet"
      : /slow|freeze|time/i.test(rawPowerLabel)
        ? "slowmo"
        : /double|2x|multi/i.test(rawPowerLabel)
          ? "doubleScore"
          : "shield";
  const rawHazardMode = String(mech.hazardMode || raw.hazardMode || "").trim();

  const rawBgStyle = String(vis.bgStyle || raw.bgStyle || "").trim().toLowerCase();
  const bgStyle = VALID_BG_STYLES.includes(rawBgStyle)
    ? rawBgStyle
    : genre === "whack"
      ? "meadow"
      : heroSprite === "briefcase"
        ? "office"
        : genre === "shooter"
          ? "space"
          : "arcade";

  const heroEmoji = cleanEmoji(vis.heroEmoji || raw.heroEmoji, "");
  const enemyEmoji = cleanEmoji(vis.enemyEmoji || raw.enemyEmoji, genre === "whack" ? "👾" : "");
  const bonusEmoji = cleanEmoji(vis.bonusEmoji || raw.bonusEmoji, "👑");
  const allyEmoji = cleanEmoji(vis.allyEmoji || raw.allyEmoji, "💚");
  const allyLabel = cleanStr(vis.allyLabel || raw.allyLabel, "FRIEND!", 16).toUpperCase();
  const projectileEmoji = cleanEmoji(vis.projectileEmoji || raw.projectileEmoji, "");
  const hitVerb = cleanStr(vis.hitVerb || raw.hitVerb, "SMASH!", 14).toUpperCase();

  // If Nosana left the generic dark-slate default palette on a bright/themed bgStyle, upgrade to matching world colors
  const isGenericSlate = usePal.bgTop.toLowerCase() === "#0f172a" && usePal.bgBottom.toLowerCase() === "#1e293b";
  if (isGenericSlate && artStyle === "default") {
    if (bgStyle === "kitchen") {
      usePal.bgTop = "#fef3c7";
      usePal.bgBottom = "#e7cfa3";
      usePal.hero = "#ec4899";
      usePal.hazard = "#9a3412";
      usePal.hazardGlow = "#f97316";
    } else if (bgStyle === "meadow") {
      usePal.bgTop = "#38bdf8";
      usePal.bgBottom = "#4ade80";
      usePal.hero = "#f59e0b";
      usePal.hazard = "#dc2626";
      usePal.hazardGlow = "#f87171";
    } else if (bgStyle === "dungeon") {
      usePal.bgTop = "#292524";
      usePal.bgBottom = "#1c1917";
      usePal.hazard = "#b91c1c";
      usePal.hazardGlow = "#fb923c";
    }
  }

  const customDrawHeroJs = sanitizeCanvasDrawHook(
    raw.customDrawHeroJs || mech.customDrawHeroJs,
    "ctx, r, BP, t",
  );
  const customDrawObstacleJs = sanitizeCanvasDrawHook(
    raw.customDrawObstacleJs || mech.customDrawObstacleJs,
    "ctx, x, y, w, h, tipAtBottom, BP, t",
  );

  return {
    genre,
    artStyle,
    heroSprite,
    obstacleTheme,
    visuals: {
      bgStyle,
      heroEmoji,
      enemyEmoji,
      bonusEmoji,
      allyEmoji,
      allyLabel,
      projectileEmoji,
      hitVerb,
    },
    customDrawHeroJs,
    customDrawObstacleJs,
    versionTag: cleanStr(raw.versionTag || "", "", 32),
    title: cleanStr(raw.title, fallbackPrompt.slice(0, 36), 44),
    subtitle: cleanStr(raw.subtitle, "Survive, score big, beat the odds", 80),
    heroLabel: cleanStr(raw.heroLabel, "Hero", 24),
    heroIcon: cleanStr(raw.heroIcon, "★", 4),
    hazardLabel: cleanStr(raw.hazardLabel, "Hazard", 24),
    collectibleLabel: cleanStr(raw.collectibleLabel, "Bonus", 24),
    collectibleSymbol: cleanEmoji(raw.collectibleSymbol, "$"),
    powerupLabel: rawPowerLabel,
    powerupType: inferredPowerup,
    hazardMode: VALID_HAZARD_MODES.includes(rawHazardMode) ? rawHazardMode : "oscillating",
    twistRule: cleanStr(mech.twistRule, "Speed escalates every 5 points — grab combos for bonus power!", 96),
    scoreUnit: cleanStr(copy.scoreUnit, "SCORE", 16).toUpperCase(),
    gameOverTitle: cleanStr(copy.gameOverTitle, "GAME OVER", 36).toUpperCase(),
    gameOverQuip: cleanStr(copy.gameOverQuip, "Nice run — tweak and try again!", 96),
    palette: usePal,
    physics: {
      // Strictly in pixels/second for smooth 60fps dt-independent feel
      gravity: clamp(phys.gravity, 950, 1450, 1180),
      flapVelocity: clamp(phys.flapVelocity, -450, -340, -395),
      scrollSpeed: clamp(phys.scrollSpeed, 210, 320, 255),
      gapSize: clamp(phys.gapSize, 142, 190, 164),
      playerSpeed: clamp(phys.playerSpeed, 280, 440, 350),
      spawnRate: clamp(phys.spawnRate, 0.9, 1.8, 1.35),
      difficultyRamp: clamp(phys.difficultyRamp, 0.02, 0.08, 0.045),
      collectibleValue: clamp(mech.collectibleValue, 1, 5, 2),
    },
  };
}

/**
 * Extracts a JSON blueprint from a raw LLM response (handles <think> blocks and fences).
 */
export function extractBlueprintJson(rawText) {
  const cleaned = String(rawText || "")
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .trim();
  const fenced = cleaned.match(/```(?:json)?\s*\n?([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : cleaned;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) {
    throw new Error("No JSON object found in model output");
  }
  return JSON.parse(candidate.slice(start, end + 1));
}

/**
 * Compiles a normalized blueprint into a complete, self-contained, playable HTML5 Canvas game.
 */
export function compileBlueprintToHtml(rawBlueprint, opts = {}) {
  const bp = normalizeBlueprint(rawBlueprint, opts);
  const safeJson = JSON.stringify(bp).replace(/<\//g, "<\\/");

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${bp.title}</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    background: #07090f;
    color: ${bp.palette.text};
    font-family: ${bp.artStyle === "pixel-16bit" || bp.artStyle === "pixel-8bit" ? '"Courier New", monospace' : '-apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", sans-serif'};
    min-height: 100vh;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    overflow: hidden;
    user-select: none;
  }
  .shell {
    width: min(860px, 96vw);
    display: flex;
    flex-direction: column;
    gap: 10px;
    align-items: center;
  }
  .topbar {
    width: 100%;
    display: flex;
    justify-content: space-between;
    align-items: center;
    font-size: 13px;
    padding: 0 4px;
    opacity: 0.92;
  }
  .tag {
    padding: 3px 9px;
    border-radius: 999px;
    background: rgba(255,255,255,0.08);
    border: 1px solid rgba(255,255,255,0.16);
    font-size: 11px;
    letter-spacing: 0.04em;
    text-transform: uppercase;
  }
  canvas {
    width: 100%;
    aspect-ratio: 800 / 500;
    border-radius: ${bp.artStyle === "pixel-16bit" || bp.artStyle === "pixel-8bit" ? "2px" : "14px"};
    border: ${bp.artStyle === "cel-neon" ? "3px solid " + bp.palette.hero : bp.artStyle === "pixel-8bit" ? "4px solid " + bp.palette.text : "2px solid rgba(255,255,255,0.18)"};
    box-shadow: 0 18px 60px rgba(0,0,0,0.65)${bp.artStyle === "cel-neon" ? ", 0 0 28px " + bp.palette.hazardGlow + "55" : ""};
    image-rendering: ${bp.artStyle === "pixel-16bit" || bp.artStyle === "pixel-8bit" ? "pixelated" : "auto"};
    cursor: pointer;
    display: block;
    background: ${bp.palette.bgTop};
  }
  .foot {
    font-size: 12px;
    opacity: 0.72;
    text-align: center;
  }
</style>
</head>
<body>
<div class="shell">
  <div class="topbar">
    <div><strong>${bp.title}</strong> &middot; <span style="opacity:0.75">${bp.twistRule}</span></div>
    <span class="tag">${bp.versionTag ? bp.versionTag + " &middot; " : ""}${bp.artStyle} &middot; ${bp.genre}</span>
  </div>
  <canvas id="game" width="800" height="500" aria-label="${bp.title}"></canvas>
  <div class="foot" id="controls-hint"></div>
</div>
<script>
(() => {
  const BP = ${safeJson};
  const canvas = document.getElementById("game");
  const ctx = canvas.getContext("2d");
  const W = canvas.width;
  const H = canvas.height;
  if (BP.artStyle === "pixel-16bit" || BP.artStyle === "pixel-8bit") ctx.imageSmoothingEnabled = false;

  // Compile optional Nosana-generated custom Canvas 2D draw hooks with convenience scope + try/catch fallback
  const VIS = BP.visuals || {};
  let customHeroFn = null;
  let customObstacleFn = null;
  if (BP.customDrawHeroJs) {
    try {
      customHeroFn = new Function("ctx", "r", "BP", "t", ${JSON.stringify(`"use strict"; ${HERO_SCOPE_PROLOGUE} `)} + BP.customDrawHeroJs);
    } catch { customHeroFn = null; }
  }
  if (BP.customDrawObstacleJs) {
    try {
      customObstacleFn = new Function("ctx", "x", "y", "w", "h", "tipAtBottom", "BP", "t", ${JSON.stringify(`"use strict"; ${OBSTACLE_SCOPE_PROLOGUE} `)} + BP.customDrawObstacleJs);
    } catch { customObstacleFn = null; }
  }

  // Sprite cache for crisp emoji-illustrated sprites (with true offscreen pixelation in 8-bit / 16-bit modes)
  const spriteCache = new Map();
  function drawThemeSprite(emoji, cx, cy, size, opts = {}) {
    if (!emoji) return false;
    const pixelRes = BP.artStyle === "pixel-8bit" ? 16 : BP.artStyle === "pixel-16bit" ? 26 : 0;
    ctx.save();
    ctx.translate(cx, cy);
    if (opts.rotate) ctx.rotate(opts.rotate);
    if (opts.scaleX || opts.scaleY) ctx.scale(opts.scaleX || 1, opts.scaleY || 1);
    if (opts.flipX) ctx.scale(-1, 1);
    if (opts.glow) {
      ctx.shadowColor = opts.glow;
      ctx.shadowBlur = BP.artStyle === "cel-neon" ? 18 : 10;
    }
    if (pixelRes > 0) {
      const key = emoji + ":" + pixelRes;
      let off = spriteCache.get(key);
      if (!off) {
        off = document.createElement("canvas");
        off.width = pixelRes;
        off.height = pixelRes;
        const octx = off.getContext("2d");
        octx.fillStyle = "#ffffff";
        octx.font = Math.round(pixelRes * 0.78) + 'px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';
        octx.textAlign = "center";
        octx.textBaseline = "middle";
        octx.fillText(emoji, pixelRes / 2, pixelRes / 2 + 1);
        spriteCache.set(key, off);
      }
      const prevSmooth = ctx.imageSmoothingEnabled;
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(off, -size / 2, -size / 2, size, size);
      ctx.imageSmoothingEnabled = prevSmooth;
    } else {
      ctx.fillStyle = "#ffffff";
      ctx.font = Math.round(size * 0.86) + 'px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(emoji, 0, 2);
    }
    ctx.restore();
    return true;
  }

  const hintEl = document.getElementById("controls-hint");
  hintEl.textContent = BP.genre === "flappy"
    ? "Controls: SPACE / UP / CLICK to flap · Collect " + BP.collectibleLabel + " (" + BP.collectibleSymbol + ") · Grab " + BP.powerupLabel + " · R to restart"
    : BP.genre === "whack"
      ? "Controls: CLICK (or press 1-9 / SPACE) to smash popping " + BP.hazardLabel + " · Avoid allies · Beat the 30s clock · R to restart"
      : BP.genre === "arena"
        ? "Controls: WASD / ARROWS or MOUSE to steer · SPACE for dash · Grab " + BP.collectibleLabel + " & " + BP.powerupLabel
        : "Controls: WASD / ARROWS or MOUSE to move · SPACE / CLICK to fire · Dodge " + BP.hazardLabel + " & grab " + BP.powerupLabel;

  // Lightweight procedural Web Audio synth (zero external audio files)
  let audioCtx = null;
  function beep(freq, dur = 0.08, type = "square", vol = 0.08) {
    try {
      if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === "suspended") audioCtx.resume();
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, audioCtx.currentTime);
      gain.gain.setValueAtTime(vol, audioCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + dur);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start();
      osc.stop(audioCtx.currentTime + dur);
    } catch {}
  }

  const STORAGE_KEY = "sotf_best_" + BP.title.replace(/[^a-z0-9]/gi, "_").toLowerCase();
  let best = Number(localStorage.getItem(STORAGE_KEY) || 0);

  let state = "READY"; // READY | PLAYING | GAMEOVER
  let score = 0;
  let combo = 0;
  let runCount = 0;
  let elapsed = 0;
  let shake = 0;
  let flashAlpha = 0;
  let powerTimer = 0;
  let shieldHits = 0;
  let spawnTimer = 0;
  let powerSpawnTimer = 4.5;
  let lastTs = performance.now();

  const keys = Object.create(null);
  let pointer = { x: W * 0.5, y: H * 0.5, active: false };

  const player = { x: 180, y: H / 2, vx: 0, vy: 0, r: 17, dashCd: 0, fireCd: 0, invuln: 0 };
  let obstacles = [];
  let collectibles = [];
  let powerups = [];
  let bullets = [];
  let particles = [];
  let popups = [];
  let whackTimer = 30;
  let malletSwing = 0;
  let holes = Array.from({ length: 9 }, (_, i) => ({
    idx: i,
    x: 210 + (i % 3) * 190,
    y: 155 + Math.floor(i / 3) * 125,
    rx: 58,
    ry: 22,
    active: null,
  }));
  let stars = Array.from({ length: 34 }, (_, i) => ({
    x: (i * 97) % W,
    y: (i * 53) % H,
    s: 1 + (i % 3),
    sp: 22 + (i % 4) * 18,
  }));
  let skyline = Array.from({ length: 14 }, (_, i) => ({
    x: i * 68,
    w: 44 + (i % 3) * 14,
    h: 45 + ((i * 37) % 85),
  }));

  function spawnPopup(x, y, text, color = BP.palette.collectible) {
    popups.push({ x, y, text, color, life: 0.9, maxLife: 0.9 });
  }

  function spawnParticles(x, y, color, count = 12, speed = 170) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = speed * (0.35 + Math.random() * 0.85);
      particles.push({
        x, y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        life: 0.35 + Math.random() * 0.35,
        maxLife: 0.7,
        size: BP.artStyle === "pixel-8bit" ? 7 : BP.artStyle === "pixel-16bit" ? 5 : 3 + Math.random() * 3,
        color,
      });
    }
  }

  function syncDebugState() {
    window.__GAME_STATE__ = {
      state,
      score,
      best,
      runCount,
      genre: BP.genre,
      artStyle: BP.artStyle,
      bgStyle: VIS.bgStyle || "arcade",
      heroEmoji: VIS.heroEmoji || "",
      enemyEmoji: VIS.enemyEmoji || "",
      playerX: Math.round(player.x),
      playerY: Math.round(player.y),
      shieldHits,
      powerTimer: Number(powerTimer.toFixed(2)),
      obstacleCount: BP.genre === "whack" ? holes.filter((h) => h.active && !h.active.hit).length : obstacles.length,
      customDrawHero: Boolean(customHeroFn),
      customDrawObstacle: Boolean(customObstacleFn),
    };
  }

  function resetEntities() {
    score = 0;
    combo = 0;
    elapsed = 0;
    shake = 0;
    flashAlpha = 0;
    powerTimer = 0;
    shieldHits = 0;
    spawnTimer = 0.6;
    powerSpawnTimer = 5.0;
    obstacles = [];
    collectibles = [];
    powerups = [];
    bullets = [];
    particles = [];
    popups = [];
    whackTimer = 30;
    malletSwing = 0;
    for (const h of holes) h.active = null;
    if (BP.genre === "flappy") {
      player.x = 180;
      player.y = H * 0.46;
      player.vx = 0;
      player.vy = 0;
      player.r = 17;
    } else if (BP.genre === "whack") {
      player.x = W * 0.5;
      player.y = H * 0.5;
      player.vx = 0;
      player.vy = 0;
      player.r = 20;
      spawnTimer = 0.2;
    } else if (BP.genre === "arena") {
      player.x = W * 0.5;
      player.y = H * 0.5;
      player.vx = 0;
      player.vy = 0;
      player.r = 18;
      for (let i = 0; i < 3; i++) spawnArenaCollectible();
    } else {
      player.x = 110;
      player.y = H * 0.5;
      player.vx = 0;
      player.vy = 0;
      player.r = 18;
    }
    player.dashCd = 0;
    player.fireCd = 0;
    player.invuln = 0;
    syncDebugState();
  }

  function spawnWhackMole() {
    const empty = holes.filter((h) => !h.active);
    if (empty.length === 0) return;
    const hole = empty[Math.floor(Math.random() * empty.length)];
    const r = Math.random();
    const kind = r < 0.14 ? "bonus" : r < 0.24 ? "ally" : "enemy";
    const dur = Math.max(0.75, 1.55 - (30 - whackTimer) * 0.02);
    hole.active = { kind, rise: 0, ttl: dur, maxTtl: dur, hit: false };
  }

  function tryWhackAt(wx, wy, forcedHoleIdx = -1) {
    malletSwing = 0.18;
    player.x = wx;
    player.y = wy;
    let targetHole = forcedHoleIdx >= 0 ? holes[forcedHoleIdx] : null;
    if (!targetHole) {
      for (const h of holes) {
        if (Math.abs(wx - h.x) <= h.rx + 14 && wy >= h.y - 88 && wy <= h.y + 28) {
          targetHole = h;
          break;
        }
      }
    }
    if (targetHole && targetHole.active && !targetHole.active.hit) {
      const m = targetHole.active;
      m.hit = true;
      m.ttl = 0.16;
      shake = 0.18;
      if (m.kind === "ally") {
        combo = 0;
        score = Math.max(0, score - 2);
        spawnParticles(targetHole.x, targetHole.y - 34, "#fbbf24", 14, 180);
        spawnPopup(targetHole.x, targetHole.y - 54, "OOPS! " + (VIS.allyLabel || "FRIEND!") + " -2", "#f87171");
        beep(180, 0.15, "sawtooth", 0.1);
      } else {
        combo++;
        const pts = m.kind === "bonus" ? 3 : 1;
        addScore(pts, targetHole.x, targetHole.y - 36, m.kind === "bonus" ? BP.palette.powerup : BP.palette.collectible, m.kind === "bonus" ? "CRIT!" : (VIS.hitVerb || "SMASH!"));
      }
      syncDebugState();
    } else {
      spawnParticles(wx, wy, "rgba(255,255,255,0.45)", 5, 80);
      beep(240, 0.04, "triangle", 0.05);
    }
  }

  function startRun(withInitialAction = true) {
    resetEntities();
    state = "PLAYING";
    runCount++;
    if (withInitialAction && BP.genre === "flappy") {
      doFlap();
    } else if (withInitialAction && BP.genre === "whack") {
      spawnWhackMole();
      spawnWhackMole();
      beep(520, 0.08, "triangle", 0.09);
    } else if (withInitialAction && BP.genre === "shooter") {
      fireBullet();
    } else {
      beep(520, 0.08, "triangle", 0.09);
    }
    syncDebugState();
  }

  function triggerGameOver() {
    if (state !== "PLAYING") return;
    if (shieldHits > 0) {
      shieldHits--;
      player.invuln = 1.1;
      shake = 0.22;
      flashAlpha = 0.35;
      spawnParticles(player.x, player.y, BP.palette.powerup, 20, 230);
      spawnPopup(player.x, player.y - 24, BP.powerupLabel.toUpperCase() + " SAVED!", BP.palette.powerup);
      beep(310, 0.14, "sawtooth", 0.1);
      if (BP.genre === "flappy") {
        player.y = Math.max(45, Math.min(H - 65, player.y));
        player.vy = BP.physics.flapVelocity * 0.75;
      }
      return;
    }
    state = "GAMEOVER";
    shake = 0.32;
    flashAlpha = 0.55;
    spawnParticles(player.x, player.y, BP.palette.hazard, 28, 260);
    beep(140, 0.25, "sawtooth", 0.12);
    if (score > best) {
      best = score;
      try { localStorage.setItem(STORAGE_KEY, String(best)); } catch {}
    }
    syncDebugState();
  }

  function addScore(pts, x, y, color = BP.palette.collectible, label = "") {
    const mult = (BP.powerupType === "doubleScore" && powerTimer > 0) ? 2 : 1;
    const total = pts * mult;
    score += total;
    if (score > best) {
      best = score;
      try { localStorage.setItem(STORAGE_KEY, String(best)); } catch {}
    }
    spawnParticles(x, y, color, 10, 140);
    spawnPopup(x, y - 14, "+" + total + (label ? " " + label : ""), color);
    beep(680 + Math.min(400, combo * 45), 0.06, "sine", 0.08);
  }

  function grantPowerup(x, y) {
    spawnParticles(x, y, BP.palette.powerup, 18, 210);
    spawnPopup(x, y - 18, BP.powerupLabel.toUpperCase() + "!", BP.palette.powerup);
    beep(880, 0.12, "triangle", 0.1);
    if (BP.powerupType === "shield") {
      shieldHits = Math.min(2, shieldHits + 1);
    } else {
      powerTimer = 6.5;
    }
  }

  function doFlap() {
    player.vy = BP.physics.flapVelocity;
    spawnParticles(player.x - 12, player.y + 6, BP.palette.heroAccent, 6, 95);
    beep(440, 0.055, "square", 0.06);
  }

  function fireBullet() {
    if (player.fireCd > 0) return;
    player.fireCd = 0.17;
    const spread = powerTimer > 0 ? [-110, 0, 110] : [0];
    for (const vy of spread) {
      bullets.push({ x: player.x + 20, y: player.y, vx: 560, vy, r: 5 });
    }
    beep(740, 0.04, "square", 0.05);
  }

  function spawnFlappyPipe() {
    const ramp = 1 + Math.min(0.6, score * BP.physics.difficultyRamp * 0.5);
    const gap = Math.max(122, BP.physics.gapSize - Math.min(26, score * 0.9));
    const minTop = 64;
    const maxTop = H - gap - 64;
    const baseTop = minTop + Math.random() * (maxTop - minTop);
    const isBoss = BP.hazardMode === "boss_wave" && score > 0 && score % 6 === 0;
    const pipe = {
      x: W + 40,
      w: isBoss ? 72 : 56,
      topY: baseTop,
      baseTop,
      gap,
      oscAmp: (BP.hazardMode === "oscillating" || BP.hazardMode === "sweeping" || isBoss) ? (isBoss ? 48 : 30) : 0,
      oscPhase: Math.random() * Math.PI * 2,
      passed: false,
      isBoss,
      speed: BP.physics.scrollSpeed * ramp,
    };
    obstacles.push(pipe);
    // Always place a fair reachable collectible inside or near the gap
    collectibles.push({
      x: pipe.x + pipe.w * 0.5 + 85,
      y: Math.max(70, Math.min(H - 70, baseTop + gap * 0.5 + (Math.random() - 0.5) * 45)),
      r: 13,
      vx: -pipe.speed,
      collected: false,
    });
  }

  function spawnArenaCollectible() {
    collectibles.push({
      x: 60 + Math.random() * (W - 120),
      y: 70 + Math.random() * (H - 140),
      r: 13,
      vx: 0,
      collected: false,
    });
  }

  function spawnArenaHazard() {
    const side = Math.floor(Math.random() * 4);
    let x = 0, y = 0;
    if (side === 0) { x = -24; y = Math.random() * H; }
    else if (side === 1) { x = W + 24; y = Math.random() * H; }
    else if (side === 2) { x = Math.random() * W; y = -24; }
    else { x = Math.random() * W; y = H + 24; }
    const ang = Math.atan2(player.y - y, player.x - x) + (Math.random() - 0.5) * 0.4;
    const sp = (165 + Math.min(140, score * 6)) * (BP.hazardMode === "sweeping" ? 1.15 : 1);
    obstacles.push({
      x, y,
      vx: Math.cos(ang) * sp,
      vy: Math.sin(ang) * sp,
      r: 16 + (Math.random() < 0.2 ? 6 : 0),
      homing: BP.hazardMode === "oscillating" || BP.hazardMode === "boss_wave",
    });
  }

  function spawnShooterEnemy() {
    const isBoss = BP.hazardMode === "boss_wave" && score > 0 && score % 10 === 0;
    obstacles.push({
      x: W + 30,
      y: 65 + Math.random() * (H - 130),
      vx: -(160 + Math.min(140, score * 5)),
      vy: (Math.random() - 0.5) * 90,
      r: isBoss ? 26 : 17,
      hp: isBoss ? 4 : 1,
      isBoss,
    });
  }

  function spawnPowerup() {
    powerups.push({
      x: BP.genre === "arena" ? 80 + Math.random() * (W - 160) : W + 30,
      y: 80 + Math.random() * (H - 160),
      vx: BP.genre === "arena" ? 0 : -BP.physics.scrollSpeed * 0.85,
      r: 15,
      collected: false,
    });
  }

  function handlePrimaryInput(clickX = null, clickY = null) {
    if (state === "READY") {
      startRun(true);
    } else if (state === "GAMEOVER") {
      startRun(true);
    } else if (state === "PLAYING") {
      if (BP.genre === "flappy") doFlap();
      else if (BP.genre === "whack") {
        if (clickX !== null && clickY !== null) {
          tryWhackAt(clickX, clickY);
        } else {
          const live = holes.find((h) => h.active && !h.active.hit && h.active.kind !== "ally") || holes[4];
          tryWhackAt(live.x, live.y - 28, live.idx);
        }
      }
      else if (BP.genre === "shooter") fireBullet();
      else if (BP.genre === "arena" && player.dashCd <= 0) {
        player.dashCd = 1.2;
        player.invuln = 0.28;
        spawnParticles(player.x, player.y, BP.palette.heroAccent, 12, 190);
        beep(600, 0.08, "triangle", 0.08);
      }
    }
  }

  window.addEventListener("keydown", (e) => {
    keys[e.code] = true;
    if (BP.genre === "whack" && state === "PLAYING" && /^Digit[1-9]$/.test(e.code)) {
      const idx = Number(e.code.slice(5)) - 1;
      const h = holes[idx];
      if (h) tryWhackAt(h.x, h.y - 28, idx);
      return;
    }
    if (e.code === "Space" || e.code === "ArrowUp" || e.code === "KeyW" || e.code === "Enter") {
      if (e.code === "Space" || e.code === "ArrowUp" || e.code === "ArrowDown") e.preventDefault();
      if (BP.genre === "flappy" || BP.genre === "whack" || state !== "PLAYING" || e.code === "Space") {
        handlePrimaryInput();
      }
    } else if (e.code === "KeyR" && state !== "READY") {
      startRun(true);
    }
  });

  window.addEventListener("keyup", (e) => { keys[e.code] = false; });

  canvas.addEventListener("pointerdown", (e) => {
    const rect = canvas.getBoundingClientRect();
    pointer.x = ((e.clientX - rect.left) / rect.width) * W;
    pointer.y = ((e.clientY - rect.top) / rect.height) * H;
    pointer.active = true;
    handlePrimaryInput(pointer.x, pointer.y);
  });

  canvas.addEventListener("pointermove", (e) => {
    const rect = canvas.getBoundingClientRect();
    pointer.x = ((e.clientX - rect.left) / rect.width) * W;
    pointer.y = ((e.clientY - rect.top) / rect.height) * H;
    if (BP.genre === "whack" && state === "PLAYING") {
      player.x = pointer.x;
      player.y = pointer.y;
    }
  });

  canvas.addEventListener("pointerup", () => { pointer.active = false; });

  function update(dt) {
    for (const s of stars) {
      s.x -= s.sp * dt;
      if (s.x < 0) { s.x = W; s.y = Math.random() * H; }
    }
    for (const b of skyline) {
      b.x -= (state === "PLAYING" ? 42 : 14) * dt;
      if (b.x + b.w < 0) b.x = W + 20;
    }
    for (let i = popups.length - 1; i >= 0; i--) {
      popups[i].y -= 44 * dt;
      popups[i].life -= dt;
      if (popups[i].life <= 0) popups.splice(i, 1);
    }
    if (shake > 0) shake = Math.max(0, shake - dt);
    if (flashAlpha > 0) flashAlpha = Math.max(0, flashAlpha - dt * 1.8);
    for (let i = particles.length - 1; i >= 0; i--) {
      const pt = particles[i];
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      pt.life -= dt;
      if (pt.life <= 0) particles.splice(i, 1);
    }

    if (state !== "PLAYING") return;

    const slowScale = (BP.powerupType === "slowmo" && powerTimer > 0) ? 0.58 : 1;
    const simDt = dt * slowScale;
    elapsed += dt;
    if (powerTimer > 0) powerTimer = Math.max(0, powerTimer - dt);
    if (player.invuln > 0) player.invuln = Math.max(0, player.invuln - dt);
    if (player.dashCd > 0) player.dashCd = Math.max(0, player.dashCd - dt);
    if (player.fireCd > 0) player.fireCd = Math.max(0, player.fireCd - dt);

    powerSpawnTimer -= dt;
    if (powerSpawnTimer <= 0 && BP.genre !== "whack") {
      spawnPowerup();
      powerSpawnTimer = 7.5 + Math.random() * 3.5;
    }

    if (BP.genre === "whack") {
      if (malletSwing > 0) malletSwing = Math.max(0, malletSwing - dt);
      whackTimer = Math.max(0, whackTimer - dt);
      if (whackTimer <= 0) {
        triggerGameOver();
        return;
      }
      spawnTimer -= dt;
      if (spawnTimer <= 0) {
        spawnWhackMole();
        spawnTimer = Math.max(0.32, 0.78 - (30 - whackTimer) * 0.015);
      }
      for (const h of holes) {
        if (!h.active) continue;
        h.active.rise = Math.min(1, h.active.rise + dt * 7);
        h.active.ttl -= dt;
        if (h.active.ttl <= 0) h.active = null;
      }
      syncDebugState();
      return;
    }

    if (BP.genre === "flappy") {
      player.vy += BP.physics.gravity * dt;
      player.y += player.vy * dt;
      if (player.y - player.r <= 0 || player.y + player.r >= H) {
        triggerGameOver();
        return;
      }

      spawnTimer -= simDt;
      if (spawnTimer <= 0) {
        spawnFlappyPipe();
        spawnTimer = BP.physics.spawnRate;
      }

      for (let i = obstacles.length - 1; i >= 0; i--) {
        const p = obstacles[i];
        p.x -= p.speed * simDt;
        if (p.oscAmp > 0) {
          p.topY = p.baseTop + Math.sin(elapsed * 2.2 + p.oscPhase) * p.oscAmp;
          p.topY = Math.max(48, Math.min(H - p.gap - 48, p.topY));
        }
        if (!p.passed && p.x + p.w < player.x) {
          p.passed = true;
          combo++;
          addScore(1, player.x + 12, player.y - 18, BP.palette.heroAccent);
        }
        // Forgiving hitbox (3px grace margin)
        const hitX = player.x + player.r - 3 > p.x && player.x - player.r + 3 < p.x + p.w;
        const hitY = player.y - player.r + 3 < p.topY || player.y + player.r - 3 > p.topY + p.gap;
        if (hitX && hitY && player.invuln <= 0) {
          triggerGameOver();
          return;
        }
        if (p.x + p.w < -40) obstacles.splice(i, 1);
      }
    } else if (BP.genre === "arena") {
      let mx = 0, my = 0;
      if (keys.ArrowLeft || keys.KeyA) mx -= 1;
      if (keys.ArrowRight || keys.KeyD) mx += 1;
      if (keys.ArrowUp || keys.KeyW) my -= 1;
      if (keys.ArrowDown || keys.KeyS) my += 1;
      if (mx === 0 && my === 0 && pointer.active) {
        const dx = pointer.x - player.x, dy = pointer.y - player.y;
        const dist = Math.hypot(dx, dy);
        if (dist > 8) { mx = dx / dist; my = dy / dist; }
      }
      const len = Math.hypot(mx, my) || 1;
      const dashBoost = player.invuln > 0 ? 1.85 : 1;
      player.x = Math.max(24, Math.min(W - 24, player.x + (mx / len) * BP.physics.playerSpeed * dashBoost * dt));
      player.y = Math.max(24, Math.min(H - 24, player.y + (my / len) * BP.physics.playerSpeed * dashBoost * dt));

      spawnTimer -= simDt;
      if (spawnTimer <= 0) {
        spawnArenaHazard();
        spawnTimer = Math.max(0.45, BP.physics.spawnRate * 0.72 - score * 0.015);
      }

      for (let i = obstacles.length - 1; i >= 0; i--) {
        const o = obstacles[i];
        if (o.homing) {
          const ang = Math.atan2(player.y - o.y, player.x - o.x);
          o.vx += Math.cos(ang) * 75 * simDt;
          o.vy += Math.sin(ang) * 75 * simDt;
        }
        o.x += o.vx * simDt;
        o.y += o.vy * simDt;
        if (Math.hypot(o.x - player.x, o.y - player.y) < o.r + player.r - 4 && player.invuln <= 0) {
          triggerGameOver();
          return;
        }
        if (o.x < -80 || o.x > W + 80 || o.y < -80 || o.y > H + 80) obstacles.splice(i, 1);
      }
      if (collectibles.length < 3) spawnArenaCollectible();
    } else {
      // Shooter genre
      let mx = 0, my = 0;
      if (keys.ArrowLeft || keys.KeyA) mx -= 1;
      if (keys.ArrowRight || keys.KeyD) mx += 1;
      if (keys.ArrowUp || keys.KeyW) my -= 1;
      if (keys.ArrowDown || keys.KeyS) my += 1;
      if (mx === 0 && my === 0 && pointer.active) {
        const dx = pointer.x - player.x, dy = pointer.y - player.y;
        const dist = Math.hypot(dx, dy);
        if (dist > 8) { mx = dx / dist; my = dy / dist; }
      }
      const len = Math.hypot(mx, my) || 1;
      player.x = Math.max(26, Math.min(W * 0.6, player.x + (mx / len) * BP.physics.playerSpeed * dt));
      player.y = Math.max(26, Math.min(H - 26, player.y + (my / len) * BP.physics.playerSpeed * dt));
      if (keys.Space || pointer.active) fireBullet();

      spawnTimer -= simDt;
      if (spawnTimer <= 0) {
        spawnShooterEnemy();
        spawnTimer = Math.max(0.42, BP.physics.spawnRate * 0.65 - score * 0.01);
      }

      for (let i = bullets.length - 1; i >= 0; i--) {
        const b = bullets[i];
        b.x += b.vx * dt;
        b.y += b.vy * dt;
        if (b.x > W + 20 || b.y < -20 || b.y > H + 20) bullets.splice(i, 1);
      }

      for (let i = obstacles.length - 1; i >= 0; i--) {
        const o = obstacles[i];
        o.x += o.vx * simDt;
        o.y += o.vy * simDt;
        if (o.y < 30 || o.y > H - 30) o.vy *= -1;
        let killed = false;
        for (let j = bullets.length - 1; j >= 0; j--) {
          const b = bullets[j];
          if (Math.hypot(b.x - o.x, b.y - o.y) < b.r + o.r) {
            bullets.splice(j, 1);
            o.hp--;
            spawnParticles(b.x, b.y, BP.palette.heroAccent, 6, 120);
            if (o.hp <= 0) {
              killed = true;
              combo++;
              addScore(o.isBoss ? 5 : 2, o.x, o.y, BP.palette.collectible);
              break;
            }
          }
        }
        if (killed) { obstacles.splice(i, 1); continue; }
        if (Math.hypot(o.x - player.x, o.y - player.y) < o.r + player.r - 4 && player.invuln <= 0) {
          triggerGameOver();
          return;
        }
        if (o.x < -40) obstacles.splice(i, 1);
      }
    }

    // Collectibles (with optional magnet attraction!)
    for (let i = collectibles.length - 1; i >= 0; i--) {
      const c = collectibles[i];
      c.x += (c.vx || 0) * simDt;
      if (BP.powerupType === "magnet" && powerTimer > 0) {
        const dx = player.x - c.x, dy = player.y - c.y;
        const d = Math.hypot(dx, dy) || 1;
        if (d < 220) { c.x += (dx / d) * 320 * dt; c.y += (dy / d) * 320 * dt; }
      }
      if (Math.hypot(c.x - player.x, c.y - player.y) < c.r + player.r + 3) {
        combo++;
        addScore(BP.physics.collectibleValue, c.x, c.y, BP.palette.collectible);
        collectibles.splice(i, 1);
      } else if (c.x < -40) {
        collectibles.splice(i, 1);
      }
    }

    // Power-ups
    for (let i = powerups.length - 1; i >= 0; i--) {
      const pw = powerups[i];
      pw.x += (pw.vx || 0) * simDt;
      if (Math.hypot(pw.x - player.x, pw.y - player.y) < pw.r + player.r + 4) {
        grantPowerup(pw.x, pw.y);
        powerups.splice(i, 1);
      } else if (pw.x < -40) {
        powerups.splice(i, 1);
      }
    }

    syncDebugState();
  }

  function drawHero() {
    ctx.save();
    ctx.translate(player.x, player.y);
    if (BP.genre === "flappy") {
      const tilt = Math.max(-0.55, Math.min(0.7, player.vy / 650));
      ctx.rotate(tilt);
    }
    if (shieldHits > 0 || player.invuln > 0) {
      ctx.strokeStyle = BP.palette.powerup;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(0, 0, player.r + 7, 0, Math.PI * 2);
      ctx.stroke();
    }
    const wingFlap = Math.sin(performance.now() * 0.018) * 6;
    if (customHeroFn) {
      try {
        ctx.save();
        customHeroFn(ctx, player.r, BP, performance.now() * 0.001);
        ctx.restore();
        ctx.restore();
        return;
      } catch {
        ctx.restore();
        customHeroFn = null;
      }
    }
    if (VIS.heroEmoji) {
      // Stylized themed character rig: animated aura/wing + crisp/pixelated Nosana heroEmoji
      ctx.fillStyle = BP.palette.hero + "44";
      ctx.beginPath();
      ctx.arc(0, 0, player.r + 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = BP.artStyle === "cel-neon" ? BP.palette.heroAccent : BP.palette.hero;
      ctx.lineWidth = BP.artStyle === "cel-neon" ? 3 : 2;
      ctx.stroke();
      if (BP.genre === "flappy") {
        ctx.fillStyle = BP.palette.heroAccent;
        ctx.beginPath();
        ctx.moveTo(-10, 0);
        ctx.lineTo(-26, -10 + wingFlap);
        ctx.lineTo(-16, 8);
        ctx.closePath();
        ctx.fill();
      }
      drawThemeSprite(VIS.heroEmoji, 0, 0, player.r * 2.45, {
        glow: BP.artStyle === "cel-neon" ? BP.palette.hero : "rgba(0,0,0,0.45)",
      });
      ctx.restore();
      return;
    }
    if (BP.heroSprite === "briefcase") {
      // Winged flying Tax Briefcase!
      ctx.fillStyle = BP.palette.heroAccent;
      ctx.beginPath();
      ctx.moveTo(-6, -4);
      ctx.lineTo(-22, -14 + wingFlap);
      ctx.lineTo(-14, 4);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = BP.palette.hero;
      ctx.fillRect(-16, -11, 32, 22);
      ctx.strokeStyle = BP.artStyle === "cel-neon" ? "#000" : BP.palette.heroAccent;
      ctx.lineWidth = BP.artStyle === "cel-neon" ? 3 : 2;
      ctx.strokeRect(-16, -11, 32, 22);
      ctx.strokeRect(-6, -16, 12, 5);
      ctx.fillStyle = BP.palette.powerup;
      ctx.fillRect(-3, -2, 6, 5);
      ctx.fillStyle = "#111";
      ctx.font = "bold 11px monospace";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(BP.collectibleSymbol, 8, 1);
    } else if (BP.heroSprite === "rocket") {
      ctx.fillStyle = BP.palette.powerup;
      ctx.beginPath();
      ctx.moveTo(-16, 0);
      ctx.lineTo(-26 - Math.random() * 6, -5);
      ctx.lineTo(-26 - Math.random() * 6, 5);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = BP.palette.hero;
      ctx.beginPath();
      ctx.moveTo(20, 0);
      ctx.lineTo(-12, -12);
      ctx.lineTo(-16, 0);
      ctx.lineTo(-12, 12);
      ctx.closePath();
      ctx.fill();
      if (BP.artStyle === "cel-neon") { ctx.strokeStyle = "#000"; ctx.lineWidth = 3; ctx.stroke(); }
      ctx.fillStyle = BP.palette.heroAccent;
      ctx.beginPath();
      ctx.arc(3, 0, 5, 0, Math.PI * 2);
      ctx.fill();
    } else if (BP.artStyle === "pixel-16bit") {
      const s = player.r;
      ctx.fillStyle = BP.palette.hero;
      ctx.fillRect(-s, -s + 3, s * 2, s * 2 - 6);
      ctx.fillStyle = BP.palette.heroAccent;
      ctx.fillRect(-s + 4, -s + 6 + Math.round(wingFlap * 0.4), s, 6);
      ctx.fillStyle = BP.palette.powerup;
      ctx.fillRect(s - 2, -2, 7, 5);
      ctx.fillStyle = "#111";
      ctx.fillRect(s - 9, -6, 5, 5);
    } else {
      ctx.fillStyle = BP.palette.hero;
      ctx.beginPath();
      ctx.arc(0, 0, player.r, 0, Math.PI * 2);
      ctx.fill();
      if (BP.artStyle === "cel-neon") {
        ctx.strokeStyle = "#000";
        ctx.lineWidth = 4;
        ctx.stroke();
      }
      ctx.fillStyle = BP.palette.heroAccent;
      ctx.beginPath();
      ctx.ellipse(-6, 2 + wingFlap * 0.5, 9, 5, -0.3, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = BP.palette.powerup;
      ctx.beginPath();
      ctx.moveTo(player.r - 2, -4);
      ctx.lineTo(player.r + 9, 0);
      ctx.lineTo(player.r - 2, 5);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = "#fff";
      ctx.beginPath();
      ctx.arc(6, -5, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#0b0d12";
      ctx.beginPath();
      ctx.arc(8, -5, 2.3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  function drawPencilObstacle(x, y, w, h, tipAtBottom) {
    if (h <= 4) return;
    const tipH = Math.min(34, Math.max(16, Math.floor(h * 0.28)));
    const graphiteH = Math.max(6, Math.floor(tipH * 0.34));
    const eraserH = Math.min(18, Math.max(0, h - tipH - 18));
    const ferruleH = eraserH > 0 ? 7 : 0;
    const bodyH = Math.max(4, h - tipH - eraserH - ferruleH);
    const bodyY = tipAtBottom ? y + eraserH + ferruleH : y + tipH;

    // Eraser + silver metal ferrule (at outer wall end)
    if (eraserH > 0) {
      const eY = tipAtBottom ? y : y + h - eraserH;
      const fY = tipAtBottom ? y + eraserH : y + h - eraserH - ferruleH;
      ctx.fillStyle = "#f472b6";
      ctx.fillRect(x + 2, eY, w - 4, eraserH);
      ctx.fillStyle = "#cbd5e1";
      ctx.fillRect(x + 1, fY, w - 2, ferruleH);
      ctx.fillStyle = "#64748b";
      ctx.fillRect(x + 1, fY + Math.floor(ferruleH / 2), w - 2, 2);
    }

    // Yellow hexagonal wooden pencil barrel with 3 pixel ridges
    ctx.fillStyle = "#eab308";
    ctx.fillRect(x + 2, bodyY, w - 4, bodyH);
    ctx.fillStyle = "#fde047";
    ctx.fillRect(x + 5, bodyY, Math.floor((w - 10) * 0.36), bodyH);
    ctx.fillStyle = "#ca8a04";
    ctx.fillRect(x + w - Math.floor((w - 10) * 0.36) - 5, bodyY, Math.floor((w - 10) * 0.36), bodyH);
    ctx.strokeStyle = "#18181b";
    ctx.lineWidth = 2;
    ctx.strokeRect(x + 2, bodyY, w - 4, bodyH);

    // Sharpened tan wood cone + graphite tip facing the gate!
    const cx = x + w / 2;
    const coneBaseY = tipAtBottom ? y + h - tipH : y + tipH;
    const tipY = tipAtBottom ? y + h : y;
    ctx.fillStyle = "#e8c39e";
    ctx.beginPath();
    ctx.moveTo(x + 2, coneBaseY);
    ctx.lineTo(x + w - 2, coneBaseY);
    ctx.lineTo(cx, tipY);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = "#18181b";
    ctx.lineWidth = 2;
    ctx.stroke();

    // Dark graphite point right at the gate edge
    const ratio = graphiteH / tipH;
    const gHalf = ((w - 4) / 2) * ratio;
    const gBaseY = tipAtBottom ? tipY - graphiteH : tipY + graphiteH;
    ctx.fillStyle = "#1f2937";
    ctx.beginPath();
    ctx.moveTo(cx - gHalf, gBaseY);
    ctx.lineTo(cx + gHalf, gBaseY);
    ctx.lineTo(cx, tipY);
    ctx.closePath();
    ctx.fill();
  }

  function drawBackground() {
    const bg = VIS.bgStyle || "arcade";
    const grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, BP.palette.bgTop);
    grad.addColorStop(1, BP.palette.bgBottom);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    if (bg === "kitchen") {
      // Warm checkered kitchen tile floor + top baseboard molding
      const tile = BP.artStyle === "pixel-8bit" ? 40 : 50;
      for (let ty = 48; ty < H; ty += tile) {
        for (let tx = 0; tx < W; tx += tile) {
          const alt = ((Math.floor(tx / tile) + Math.floor(ty / tile)) % 2) === 0;
          ctx.fillStyle = alt ? "rgba(255,255,255,0.12)" : "rgba(0,0,0,0.10)";
          ctx.fillRect(tx, ty, tile, tile);
          ctx.strokeStyle = "rgba(0,0,0,0.10)";
          ctx.lineWidth = 1;
          ctx.strokeRect(tx, ty, tile, tile);
        }
      }
      ctx.fillStyle = "rgba(0,0,0,0.22)";
      ctx.fillRect(0, 0, W, 48);
      ctx.fillStyle = "rgba(255,255,255,0.16)";
      ctx.fillRect(0, 44, W, 4);
      return;
    }

    if (bg === "meadow") {
      // Soft rolling hills + drifting clouds + grass tufts
      ctx.fillStyle = "rgba(255,255,255,0.24)";
      for (let i = 0; i < 4; i++) {
        const cx = ((i * 230 + (W - (stars[i].x % W))) % (W + 120)) - 60;
        const cy = 54 + (i % 2) * 28;
        ctx.beginPath();
        ctx.ellipse(cx, cy, 44, 15, 0, 0, Math.PI * 2);
        ctx.ellipse(cx - 22, cy + 4, 24, 11, 0, 0, Math.PI * 2);
        ctx.ellipse(cx + 24, cy + 4, 24, 11, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = "rgba(20, 83, 45, 0.28)";
      ctx.beginPath();
      ctx.ellipse(W * 0.25, H + 40, W * 0.45, 190, 0, 0, Math.PI * 2);
      ctx.ellipse(W * 0.78, H + 30, W * 0.48, 210, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,0.08)";
      for (let i = 0; i < 18; i++) {
        const gx = (i * 53 + 18) % W;
        const gy = 115 + ((i * 71) % (H - 135));
        ctx.fillRect(gx, gy, 3, 9);
        ctx.fillRect(gx + 5, gy + 2, 3, 7);
      }
      return;
    }

    if (bg === "alley") {
      // Moonlit urban alley: crescent moon + subtle brick courses + dark skyline
      ctx.fillStyle = "rgba(254, 249, 195, 0.85)";
      ctx.beginPath();
      ctx.arc(W - 95, 78, 26, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = BP.palette.bgTop;
      ctx.beginPath();
      ctx.arc(W - 84, 72, 22, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "rgba(255,255,255,0.05)";
      ctx.lineWidth = 1;
      for (let by = 48; by < H; by += 28) {
        ctx.beginPath(); ctx.moveTo(0, by); ctx.lineTo(W, by); ctx.stroke();
        const off = (Math.floor(by / 28) % 2) * 32;
        for (let bx = off; bx < W; bx += 64) {
          ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(bx, by + 28); ctx.stroke();
        }
      }
      ctx.fillStyle = "rgba(0,0,0,0.28)";
      for (const b of skyline) ctx.fillRect(b.x, H - b.h, b.w, b.h);
      return;
    }

    if (bg === "dungeon") {
      // Staggered stone bricks + warm flickering torch glows
      ctx.strokeStyle = "rgba(0,0,0,0.32)";
      ctx.lineWidth = 2;
      for (let by = 0; by < H; by += 36) {
        ctx.beginPath(); ctx.moveTo(0, by); ctx.lineTo(W, by); ctx.stroke();
        const off = (Math.floor(by / 36) % 2) * 36;
        for (let bx = off; bx < W; bx += 72) {
          ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(bx, by + 36); ctx.stroke();
        }
      }
      const pulse = 0.75 + 0.25 * Math.sin(performance.now() * 0.008);
      for (const tx of [140, W / 2, W - 140]) {
        const tg = ctx.createRadialGradient(tx, 64, 4, tx, 64, 90 * pulse);
        tg.addColorStop(0, "rgba(251, 146, 60, 0.34)");
        tg.addColorStop(1, "rgba(251, 146, 60, 0)");
        ctx.fillStyle = tg;
        ctx.fillRect(tx - 95, 0, 190, 160);
      }
      return;
    }

    if (bg === "space") {
      // Nebula glows + twinkling multi-depth stars
      const neb1 = ctx.createRadialGradient(W * 0.25, H * 0.35, 10, W * 0.25, H * 0.35, 190);
      neb1.addColorStop(0, BP.palette.hero + "26");
      neb1.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = neb1;
      ctx.fillRect(0, 0, W, H);
      const neb2 = ctx.createRadialGradient(W * 0.78, H * 0.7, 10, W * 0.78, H * 0.7, 180);
      neb2.addColorStop(0, BP.palette.hazardGlow + "22");
      neb2.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = neb2;
      ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = "rgba(255,255,255,0.65)";
      for (const s of stars) ctx.fillRect(s.x, s.y, s.s + 1, s.s + 1);
      return;
    }

    // Default "office" or "arcade": subtle grid + skyline + stars/rain
    ctx.strokeStyle = BP.palette.grid;
    ctx.lineWidth = 1;
    const step = BP.artStyle === "pixel-8bit" ? 24 : BP.artStyle === "pixel-16bit" ? 32 : 48;
    for (let x = 0; x < W; x += step) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
    for (let y = 0; y < H; y += step) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
    ctx.fillStyle = BP.artStyle === "noir-4color" ? "rgba(255,255,255,0.06)" : "rgba(255,255,255,0.06)";
    for (const b of skyline) ctx.fillRect(b.x, H - b.h, b.w, b.h);
    ctx.fillStyle = BP.artStyle === "noir-4color" ? "rgba(255,255,255,0.22)" : "rgba(255,255,255,0.35)";
    for (const s of stars) {
      if (BP.artStyle === "noir-4color") ctx.fillRect(s.x, s.y, 1, 12);
      else ctx.fillRect(s.x, s.y, s.s, s.s);
    }
  }

  function draw() {
    ctx.save();
    if (shake > 0) {
      const mag = shake * 18;
      ctx.translate((Math.random() - 0.5) * mag, (Math.random() - 0.5) * mag);
    }

    drawBackground();

    // Whack-a-mole 3x3 holes & popping themed targets (100% driven by Nosana blueprint visuals)
    if (BP.genre === "whack") {
      const bg = VIS.bgStyle || "meadow";
      const nowS = performance.now() * 0.001;
      for (const h of holes) {
        // Hole rim styled to match the prompt's environment (kitchen floor crack, meadow burrow, alley drain, portal)
        ctx.fillStyle = "rgba(0,0,0,0.38)";
        ctx.beginPath();
        ctx.ellipse(h.x, h.y + 5, h.rx + 5, h.ry + 5, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = bg === "kitchen" ? "#292524" : bg === "meadow" ? "#3f2e1d" : bg === "space" || bg === "arcade" ? "#090d1f" : "#1c1917";
        ctx.beginPath();
        ctx.ellipse(h.x, h.y, h.rx, h.ry, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = bg === "space" || bg === "arcade" ? BP.palette.hero : bg === "meadow" ? "#65a30d" : "rgba(255,255,255,0.26)";
        ctx.lineWidth = 3;
        ctx.stroke();

        // Crisp numbered key badge (1-9)
        ctx.fillStyle = "rgba(0,0,0,0.52)";
        ctx.beginPath();
        ctx.arc(h.x, h.y + h.ry + 12, 10, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#f8fafc";
        ctx.font = "bold 11px monospace";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(String(h.idx + 1), h.x, h.y + h.ry + 12);

        if (h.active) {
          const m = h.active;
          const popH = Math.round(58 * m.rise);
          const popY = h.y - popH + 14;
          const tx = h.x - 28;
          const ty = h.y - popH - 12;
          const tw = 56;
          const th = popH + 16;
          ctx.save();
          let drewCustom = false;
          if (customObstacleFn && m.kind === "enemy") {
            try {
              customObstacleFn(ctx, tx, ty, tw, th, false, BP, nowS);
              drewCustom = true;
            } catch {
              customObstacleFn = null;
            }
          }
          if (!drewCustom) {
            const wobble = m.hit ? 0 : Math.sin(nowS * 14 + h.idx) * 0.14;
            const ringColor = m.kind === "ally" ? "#38bdf8" : m.kind === "bonus" ? BP.palette.powerup : BP.palette.hazardGlow;
            const badgeFill = m.kind === "ally" ? "rgba(14, 116, 144, 0.35)" : m.kind === "bonus" ? "rgba(234, 179, 8, 0.32)" : BP.palette.hazard + "40";
            // Glowing backdrop disc behind popping sprite
            ctx.fillStyle = badgeFill;
            ctx.beginPath();
            ctx.arc(h.x, popY, m.hit ? 28 : 26, 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = ringColor;
            ctx.lineWidth = m.kind === "bonus" ? 3 : 2;
            ctx.stroke();

            const emoji = m.kind === "ally"
              ? (VIS.allyEmoji || "💚")
              : m.kind === "bonus"
                ? (VIS.bonusEmoji || "👑")
                : (VIS.enemyEmoji || "👾");
            drawThemeSprite(emoji, h.x, popY, m.kind === "bonus" ? 52 : 48, {
              rotate: wobble,
              scaleX: m.hit ? 1.45 : 1,
              scaleY: m.hit ? 0.38 : 1,
              glow: ringColor,
            });

            if (m.kind === "ally") {
              const lbl = VIS.allyLabel || "FRIEND!";
              ctx.fillStyle = "rgba(7, 9, 15, 0.82)";
              ctx.fillRect(h.x - 42, popY - 42, 84, 18);
              ctx.fillStyle = "#7dd3fc";
              ctx.font = "bold 11px monospace";
              ctx.textAlign = "center";
              ctx.textBaseline = "middle";
              ctx.fillText(lbl, h.x, popY - 33);
            } else if (m.kind === "bonus") {
              ctx.fillStyle = "rgba(7, 9, 15, 0.82)";
              ctx.fillRect(h.x - 24, popY - 42, 48, 17);
              ctx.fillStyle = BP.palette.powerup;
              ctx.font = "bold 11px monospace";
              ctx.textAlign = "center";
              ctx.textBaseline = "middle";
              ctx.fillText("+3!", h.x, popY - 33);
            }
          }
          ctx.restore();
        }
      }
    }

    // Obstacles
    for (const o of obstacles) {
      if (BP.genre === "flappy") {
        if (customObstacleFn) {
          let drewOk = false;
          try {
            ctx.save();
            customObstacleFn(ctx, o.x, 0, o.w, o.topY, true, BP, performance.now() * 0.001);
            ctx.restore();
            ctx.save();
            customObstacleFn(ctx, o.x, o.topY + o.gap, o.w, H - (o.topY + o.gap), false, BP, performance.now() * 0.001);
            ctx.restore();
            drewOk = true;
          } catch {
            ctx.restore();
            customObstacleFn = null;
          }
          if (drewOk) continue;
        }
        if (BP.obstacleTheme === "pencil") {
          drawPencilObstacle(o.x, 0, o.w, o.topY, true);
          drawPencilObstacle(o.x, o.topY + o.gap, o.w, H - (o.topY + o.gap), false);
        } else {
          // Rich beveled themed obstacle columns + enemyEmoji gate emblems
          const colFill = o.isBoss ? BP.palette.hazardGlow : BP.palette.hazard;
          const drawPillar = (px, py, pw, ph, capAtBottom) => {
            if (ph <= 2) return;
            ctx.fillStyle = colFill;
            ctx.fillRect(px, py, pw, ph);
            ctx.fillStyle = "rgba(255,255,255,0.18)";
            ctx.fillRect(px + 4, py, Math.max(4, Math.floor(pw * 0.22)), ph);
            ctx.fillStyle = "rgba(0,0,0,0.22)";
            ctx.fillRect(px + pw - Math.max(4, Math.floor(pw * 0.2)), py, Math.max(4, Math.floor(pw * 0.2)), ph);
            ctx.strokeStyle = BP.artStyle === "cel-neon" ? "#000" : BP.palette.hazardGlow;
            ctx.lineWidth = BP.artStyle === "cel-neon" ? 4 : 2;
            ctx.strokeRect(px, py, pw, ph);
            const capH = Math.min(26, ph);
            const capY = capAtBottom ? py + ph - capH : py;
            ctx.fillStyle = BP.palette.hazardGlow;
            ctx.fillRect(px - 4, capY, pw + 8, capH);
            ctx.strokeRect(px - 4, capY, pw + 8, capH);
            if (VIS.enemyEmoji && ph >= 32) {
              drawThemeSprite(VIS.enemyEmoji, px + pw / 2, capAtBottom ? py + ph - 22 : py + 22, 30);
            }
          };
          drawPillar(o.x, 0, o.w, o.topY, true);
          drawPillar(o.x, o.topY + o.gap, o.w, H - (o.topY + o.gap), false);
        }
      } else {
        if (customObstacleFn) {
          let drewOk = false;
          try {
            ctx.save();
            customObstacleFn(ctx, o.x - o.r, o.y - o.r, o.r * 2, o.r * 2, false, BP, performance.now() * 0.001);
            ctx.restore();
            drewOk = true;
          } catch {
            ctx.restore();
            customObstacleFn = null;
          }
          if (drewOk) continue;
        }
        ctx.fillStyle = (o.isBoss ? BP.palette.hazardGlow : BP.palette.hazard) + (VIS.enemyEmoji ? "44" : "");
        ctx.beginPath();
        ctx.arc(o.x, o.y, o.r, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = BP.artStyle === "cel-neon" ? "#000" : BP.palette.hazardGlow;
        ctx.lineWidth = 3;
        ctx.stroke();
        if (VIS.enemyEmoji) {
          drawThemeSprite(VIS.enemyEmoji, o.x, o.y, o.r * 2.25, { glow: BP.palette.hazardGlow });
        }
        if (o.isBoss && o.hp > 1) {
          ctx.fillStyle = "rgba(0,0,0,0.7)";
          ctx.fillRect(o.x - 20, o.y - o.r - 12, 40, 6);
          ctx.fillStyle = BP.palette.hazardGlow;
          ctx.fillRect(o.x - 19, o.y - o.r - 11, Math.round(38 * (o.hp / 4)), 4);
        }
      }
    }

    // Bullets (themed projectileEmoji when provided)
    for (const b of bullets) {
      if (VIS.projectileEmoji) {
        drawThemeSprite(VIS.projectileEmoji, b.x, b.y, 22, {
          rotate: performance.now() * 0.015,
          glow: BP.palette.heroAccent,
        });
      } else {
        ctx.fillStyle = BP.palette.heroAccent;
        ctx.beginPath();
        ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Collectibles
    for (const c of collectibles) {
      ctx.fillStyle = BP.palette.collectible;
      ctx.beginPath();
      ctx.arc(c.x, c.y, c.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#08120c";
      ctx.font = "bold 14px monospace";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(BP.collectibleSymbol, c.x, c.y + 1);
    }

    // Power-ups
    for (const pw of powerups) {
      ctx.fillStyle = BP.palette.powerup;
      ctx.beginPath();
      ctx.arc(pw.x, pw.y, pw.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#fff";
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = "#111";
      ctx.font = "bold 13px monospace";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("★", pw.x, pw.y + 1);
    }

    // Particles
    for (const pt of particles) {
      ctx.globalAlpha = Math.max(0, pt.life / pt.maxLife);
      ctx.fillStyle = pt.color;
      ctx.fillRect(pt.x - pt.size / 2, pt.y - pt.size / 2, pt.size, pt.size);
    }
    // Floating score/event popups
    ctx.font = "bold 15px monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (const pop of popups) {
      ctx.globalAlpha = Math.max(0, pop.life / pop.maxLife);
      ctx.fillStyle = pop.color;
      ctx.fillText(pop.text, pop.x, pop.y);
    }
    ctx.globalAlpha = 1;

    if (BP.genre === "whack" && state === "PLAYING") {
      ctx.save();
      ctx.translate(player.x, player.y);
      if (malletSwing > 0) {
        // Motion-blur impact shockwave ring on slam
        ctx.strokeStyle = BP.palette.powerup;
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.arc(0, 8, 30 + (0.18 - malletSwing) * 90, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.rotate(malletSwing > 0 ? -0.95 : 0.2);
      let drewCustomMallet = false;
      if (customHeroFn) {
        try {
          customHeroFn(ctx, player.r, BP, performance.now() * 0.001);
          drewCustomMallet = true;
        } catch {
          customHeroFn = null;
        }
      }
      if (!drewCustomMallet) {
        // Giant themed smasher sprite (e.g. giant slipper 🩴) — zero hardcoded mallet!
        ctx.fillStyle = "rgba(0,0,0,0.28)";
        ctx.beginPath();
        ctx.ellipse(6, 18, 22, 9, 0, 0, Math.PI * 2);
        ctx.fill();
        drawThemeSprite(VIS.heroEmoji || "🔨", 0, -4, 62, {
          glow: BP.palette.hero,
        });
      }
      ctx.restore();
    } else if (BP.genre !== "whack") {
      drawHero();
    }

    // HUD (crisp dark pills so SCORE / BEST never clash with bright obstacles)
    ctx.fillStyle = "rgba(7, 9, 15, 0.72)";
    ctx.fillRect(10, 8, 195, 32);
    ctx.fillRect(W - 150, 8, 140, 32);
    if (BP.genre === "whack") {
      ctx.fillRect(W / 2 - 75, 8, 150, 32);
      ctx.fillStyle = whackTimer <= 7 ? "#f87171" : BP.palette.powerup;
      ctx.font = "bold 20px monospace";
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      ctx.fillText("TIME: " + Math.ceil(whackTimer) + "s", W / 2, 14);
    }
    ctx.fillStyle = BP.palette.text;
    ctx.font = "bold 20px monospace";
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillText(BP.scoreUnit + ": " + score, 18, 14);
    ctx.textAlign = "right";
    ctx.fillText("BEST: " + best, W - 18, 14);

    if (shieldHits > 0 || powerTimer > 0) {
      ctx.textAlign = "center";
      ctx.fillStyle = BP.palette.powerup;
      ctx.font = "bold 15px monospace";
      const label = shieldHits > 0
        ? BP.powerupLabel.toUpperCase() + " x" + shieldHits
        : BP.powerupLabel.toUpperCase() + " " + powerTimer.toFixed(1) + "s";
      ctx.fillText(label, W / 2, 18);
    }

    if (flashAlpha > 0) {
      ctx.fillStyle = "rgba(255,255,255," + flashAlpha + ")";
      ctx.fillRect(0, 0, W, H);
    }

    // Pixel scanlines overlay for 8-bit / 16-bit styles
    if (BP.artStyle === "pixel-16bit" || BP.artStyle === "pixel-8bit") {
      ctx.fillStyle = BP.artStyle === "pixel-8bit" ? "rgba(0,0,0,0.16)" : "rgba(0,0,0,0.12)";
      for (let y = 0; y < H; y += BP.artStyle === "pixel-8bit" ? 6 : 4) ctx.fillRect(0, y, W, 2);
    }

    // Overlays
    if (state === "READY") {
      ctx.fillStyle = "rgba(7, 9, 15, 0.58)";
      ctx.fillRect(0, 0, W, H);
      if (VIS.heroEmoji || VIS.enemyEmoji) {
        const bob = Math.sin(performance.now() * 0.006) * 5;
        if (VIS.heroEmoji) drawThemeSprite(VIS.heroEmoji, W / 2 - 64, H / 2 - 122 + bob, 56, { glow: BP.palette.hero });
        if (VIS.heroEmoji && VIS.enemyEmoji) {
          ctx.fillStyle = BP.palette.powerup;
          ctx.font = "900 18px monospace";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText("VS", W / 2, H / 2 - 122);
        }
        if (VIS.enemyEmoji) drawThemeSprite(VIS.enemyEmoji, W / 2 + 64, H / 2 - 122 - bob, 56, { glow: BP.palette.hazardGlow });
      }
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = "#f8fafc";
      ctx.font = "900 42px monospace";
      ctx.fillText(BP.title.toUpperCase(), W / 2, H / 2 - 48);
      ctx.fillStyle = BP.palette.hero;
      ctx.font = "bold 18px monospace";
      ctx.fillText(BP.subtitle, W / 2, H / 2 - 4);
      ctx.fillStyle = BP.palette.powerup;
      ctx.font = "bold 19px monospace";
      ctx.fillText("PRESS SPACE OR CLICK TO PLAY", W / 2, H / 2 + 52);
    } else if (state === "GAMEOVER") {
      ctx.fillStyle = "rgba(10, 6, 12, 0.76)";
      ctx.fillRect(0, 0, W, H);
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = BP.palette.hazardGlow;
      ctx.font = "900 44px monospace";
      ctx.fillText(BP.gameOverTitle, W / 2, H / 2 - 74);
      ctx.fillStyle = BP.palette.text;
      ctx.font = "bold 22px monospace";
      ctx.fillText(BP.scoreUnit + ": " + score + "   |   BEST: " + best, W / 2, H / 2 - 22);
      ctx.fillStyle = "rgba(255,255,255,0.82)";
      ctx.font = "16px monospace";
      ctx.fillText(BP.gameOverQuip, W / 2, H / 2 + 18);
      ctx.fillStyle = BP.palette.collectible;
      ctx.font = "bold 20px monospace";
      ctx.fillText("PRESS SPACE / CLICK / R TO PLAY AGAIN", W / 2, H / 2 + 72);
    }
    ctx.restore();
  }

  function loop(ts) {
    const dt = Math.min((ts - lastTs) / 1000, 0.05);
    lastTs = ts;
    update(dt);
    draw();
    requestAnimationFrame(loop);
  }

  resetEntities();
  draw();
  requestAnimationFrame(loop);
})();
</script>
</body>
</html>`;
}
