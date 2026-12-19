export const STYLE_PRESETS = {
  default: {
    id: "default",
    label: "Arcade Crisp",
    directive:
      "Clean modern arcade palette with deep slate/navy background, bright high-contrast hero, crisp glowing hazards, and vibrant collectible coins.",
  },
  "pixel-16bit": {
    id: "pixel-16bit",
    label: "16-Bit Pixel",
    directive:
      "16-bit SNES/GBA retro pixel palette (rich indigo/cobalt sky, warm golden hero, crimson/magenta retro hazards, emerald pickups, chunky pixel sprites).",
  },
  "pixel-8bit": {
    id: "pixel-8bit",
    label: "8-Bit Retro",
    directive:
      "Chunky NES / Game Boy 8-bit pixel aesthetic with limited high-contrast non-purple palette (e.g. bright NES cobalt sky blue or retro Game Boy forest green/amber), thick pixel borders, and bold retro HUD.",
  },
  "cel-neon": {
    id: "cel-neon",
    label: "Cel-Shaded Neon",
    directive:
      "Electric cyber-anime neon palette (deep midnight violet background, electric cyan hero, hot magenta/rose hazards, acid-lime pickups, bold outlines).",
  },
  "noir-4color": {
    id: "noir-4color",
    label: "4-Color Noir",
    directive:
      "Stark graphic-novel 4-color noir palette (ink black & charcoal background, stark white hero, single crimson red hazards, amber gold power-ups).",
  },
};

export const VARIANT_TWISTS = [
  {
    label: "Variant A — Classic Arcade",
    stylePreset: "default",
    preferredGenre: null,
    twist: "Classic tight arcade feel with oscillating hazards, a lifesaving Shield power-up, and witty theme copy.",
  },
  {
    label: "Variant B — Neon Turbo Twist",
    stylePreset: "cel-neon",
    preferredGenre: null,
    twist: "Higher-energy cyber-neon take with sweeping/boss hazard waves, Magnet or Double-Score power-up, and punchier pace.",
  },
  {
    label: "Variant C — 16-Bit Retro Remix",
    stylePreset: "pixel-16bit",
    preferredGenre: null,
    twist: "Retro 16-bit pixel edition with Slow-Mo or Shield power-up and tighter arcade challenge.",
  },
];

const BLUEPRINT_SCHEMA_DOC = `{
  "genre": "flappy" | "arena" | "shooter" | "whack",
  "artStyle": "default" | "pixel-16bit" | "pixel-8bit" | "cel-neon" | "noir-4color",
  "heroSprite": "bird" | "briefcase" | "rocket" | "coin",
  "obstacleTheme": "beam" | "pencil" | "pipe" | "spike",
  "customDrawHeroJs": "REQUIRED pure Canvas2D JS body using (ctx, r, BP, t) centered at (0,0) inside radius r to draw the prompt's hero (example taco: ctx.fillStyle='#facc15';ctx.beginPath();ctx.arc(0,4,r,Math.PI,0);ctx.fill();ctx.fillStyle='#22c55e';ctx.fillRect(-r+3,0,r*2-6,5);). Pure ctx calls only, <= 600 chars.",
  "customDrawObstacleJs": "REQUIRED pure Canvas2D JS body using (ctx, x, y, w, h, tipAtBottom, BP, t) to draw the prompt's themed obstacle inside rect (x,y,w,h). tipAtBottom=true is top obstacle pointing DOWN to gate at y+h; tipAtBottom=false is bottom obstacle pointing UP to gate at y. Pure ctx calls only, <= 800 chars.",
  "title": "Short punchy game title (<= 36 chars)",
  "subtitle": "1-line witty hook explaining the objective (<= 72 chars)",
  "heroLabel": "Name of player character (<= 20 chars)",
  "hazardLabel": "Name of obstacles/enemies (<= 20 chars)",
  "collectibleLabel": "Name of collectible items (<= 20 chars)",
  "collectibleSymbol": "1-2 char symbol like $, ★, ♥, ₿, ⚡",
  "powerupLabel": "Name of powerup (<= 20 chars)",
  "mechanics": {
    "powerupType": "shield" | "magnet" | "slowmo" | "doubleScore",
    "hazardMode": "classic" | "oscillating" | "sweeping" | "boss_wave",
    "collectibleValue": 1..5,
    "twistRule": "Short 1-line description of the special twist (<= 88 chars)"
  },
  "copy": {
    "scoreUnit": "1-word HUD unit matching the prompt (e.g. SMASHED, SCORE, GOLD, POINTS)",
    "gameOverTitle": "Punchy themed game over headline matching the prompt",
    "gameOverQuip": "Funny 1-line themed game over quip (<= 88 chars)"
  },
  "palette": {
    "bgTop": "#hex",
    "bgBottom": "#hex",
    "grid": "rgba(r,g,b,0.12)",
    "hero": "#hex",
    "heroAccent": "#hex",
    "hazard": "#hex",
    "hazardGlow": "#hex",
    "collectible": "#hex",
    "powerup": "#hex",
    "text": "#hex"
  },
  "physics": {
    "gravity": 1000..1400,
    "flapVelocity": -430..-350,
    "scrollSpeed": 220..310,
    "gapSize": 148..185,
    "playerSpeed": 300..420,
    "spawnRate": 1.0..1.7,
    "difficultyRamp": 0.03..0.07
  }
}`;

export function buildBlueprintMessages({ prompt, variantLabel, twist, stylePreset = "default" }) {
  const style = STYLE_PRESETS[stylePreset] || STYLE_PRESETS.default;

  const system = `You are an elite indie game designer and art director for "Survival of the Funnest".
Your job is to design a creative, hilarious, genuinely fun Game Blueprint JSON that compiles into a 60fps HTML5 arcade engine.

RULES:
1. Return ONLY a valid JSON object matching the exact schema below. No markdown explanation outside the JSON.
2. Pick the best matching "genre":
   - "whack" for whack-a-mole, smashing, bonking, or pop-up target ideas
   - "flappy" for flying/jumping/pipe-dodging ideas (e.g. Flappy Bird twists)
   - "arena" for top-down dodging/collecting/survival ideas
   - "shooter" for blasting/defending/space-invader ideas
3. Make the theme, title, copy, palette, powerup, hazardMode, and physics feel distinctly crafted for the prompt. ALWAYS populate BOTH "customDrawHeroJs" and "customDrawObstacleJs" with concise, colorful Canvas 2D drawing code for the prompt's exact hero and obstacles (never leave them empty; use only ctx, Math, r, x, y, w, h, tipAtBottom, BP, t).
4. Keep all physics values strictly within the schema ranges (units are pixels/second).

SCHEMA:
${BLUEPRINT_SCHEMA_DOC}`;

  const user = `Game Idea: "${prompt}"
Variant: ${variantLabel || "Variant A"}
Variant Direction: ${twist || "Make it immediately fun and memorable."}
Target Art Style (${style.id} — ${style.label}): ${style.directive}

Return ONLY the complete JSON blueprint now.`;

  return [
    { role: "system", content: system },
    { role: "user", content: user },
  ];
}

export function buildRefineBlueprintMessages({ prompt, baseBlueprint, feedback, stylePreset }) {
  const style = stylePreset && STYLE_PRESETS[stylePreset] ? STYLE_PRESETS[stylePreset] : null;

  const system = `You are an elite indie game designer refining an existing Game Blueprint JSON based on player feedback.

RULES:
1. Return ONLY a complete, valid JSON object matching the schema below. No commentary.
2. Clearly apply the player's requested gameplay, difficulty, mechanic, copy, or visual style changes while preserving the core identity of the game.
3. Keep all physics numbers strictly inside the schema's pixels/second ranges.

SCHEMA:
${BLUEPRINT_SCHEMA_DOC}`;

  const styleLine = style
    ? `\nMandatory Art Style Overhaul: set "artStyle": "${style.id}" and update "palette" to match: ${style.directive}`
    : "";

  const user = `Original Game Idea: "${prompt}"
Player Refinement Feedback: "${feedback || "Make the gameplay punchier and more rewarding."}"${styleLine}

Current Working Blueprint JSON:
${JSON.stringify(baseBlueprint, null, 2)}

Return ONLY the updated JSON blueprint now.`;

  return [
    { role: "system", content: system },
    { role: "user", content: user },
  ];
}

// Keep legacy exports for compatibility if referenced elsewhere
export const buildGenerateMessages = buildBlueprintMessages;
export const buildRefineMessages = buildRefineBlueprintMessages;
