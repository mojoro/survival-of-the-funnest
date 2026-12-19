export const STYLE_PRESETS = {
  default: {
    id: "default",
    label: "Theme Illustrated",
    directive:
      "Rich custom color palette tailored specifically to the prompt's setting (e.g. warm cream/terracotta kitchen tiles for indoor bug-smashing, sunny green meadow for outdoor/battlefield, moonlit dark indigo for trash-alley raccoons, vibrant sunset for tacos — avoid generic dark navy unless the prompt is sci-fi/space).",
  },
  "pixel-16bit": {
    id: "pixel-16bit",
    label: "16-Bit Pixel",
    directive:
      "16-bit SNES/GBA retro pixel palette tailored to the prompt with chunky 16-bit sprites, warm high-contrast highlights, and crisp retro HUD.",
  },
  "pixel-8bit": {
    id: "pixel-8bit",
    label: "8-Bit Retro",
    directive:
      "Chunky NES / Game Boy 8-bit pixel aesthetic with limited high-contrast non-purple palette (e.g. bright NES cobalt sky blue or retro Game Boy forest green/amber), thick pixel borders, and pixelated sprites.",
  },
  "cel-neon": {
    id: "cel-neon",
    label: "Cel-Shaded Neon",
    directive:
      "Electric cyber-anime neon palette (deep midnight violet or teal background, electric cyan hero, hot magenta/rose hazards, acid-lime pickups, bold glowing outlines).",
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
    label: "Variant A — Theme Original",
    stylePreset: "default",
    preferredGenre: null,
    twist: "Authentic theme-matched setting, bright readable palette matching the prompt's world, Shield power-up, and punchy theme copy.",
  },
  {
    label: "Variant B — 16-Bit Turbo Remix",
    stylePreset: "pixel-16bit",
    preferredGenre: null,
    twist: "Distinct contrasting 16-bit retro palette & faster arcade twist with Magnet or Double-Score power-up and boss waves.",
  },
  {
    label: "Variant C — Neon Overdrive",
    stylePreset: "cel-neon",
    preferredGenre: null,
    twist: "High-contrast cyber-neon edition with Slow-Mo power-up and sweeping hazards.",
  },
];

const BLUEPRINT_SCHEMA_DOC = `{
  "genre": "flappy" | "arena" | "shooter" | "whack",
  "artStyle": "default" | "pixel-16bit" | "pixel-8bit" | "cel-neon" | "noir-4color",
  "heroSprite": "bird" | "briefcase" | "rocket" | "coin",
  "obstacleTheme": "beam" | "pencil" | "pipe" | "spike",
  "visuals": {
    "bgStyle": "kitchen" | "meadow" | "alley" | "space" | "office" | "dungeon" | "arcade",
    "heroEmoji": "SINGLE vivid emoji for the exact player/weapon (e.g. 🩴 for slipper, 🦝 for raccoon, 🌮 for taco, 🪖 for soldier)",
    "enemyEmoji": "SINGLE vivid emoji for the exact enemy/obstacle (e.g. 🪳 or 🐛 for bug, 🤖 for bot, 💂 for redcoat, 🌶️ for chili)",
    "bonusEmoji": "SINGLE vivid emoji for high-value bonus targets (e.g. 🪲, 👑, 🍕, 💎)",
    "allyEmoji": "SINGLE vivid emoji for friendly/avoid targets in whack games (e.g. 🐞, 🐱, 🫡, 🐶)",
    "allyLabel": "Short 1-2 word warning tag for ally matching the prompt (e.g. LADYBUG!, KITTY!, FRIEND!)",
    "projectileEmoji": "SINGLE vivid emoji for shooter shots (e.g. 🍌, ☕, ⚡, 🔥)",
    "hitVerb": "Punchy 1-word impact callout matching the prompt (e.g. SPLAT!, BONK!, ZAP!, CRUNCH!)"
  },
  "customDrawHeroJs": "Optional pure Canvas2D JS snippet — leave empty string \\"\\" unless user explicitly requested bespoke custom vector/pixel geometry.",
  "customDrawObstacleJs": "Optional pure Canvas2D JS snippet — leave empty string \\"\\" unless user explicitly requested bespoke custom vector/pixel geometry.",
  "title": "Short punchy game title (<= 36 chars)",
  "subtitle": "1-line witty hook explaining the objective (<= 72 chars)",
  "heroLabel": "Name of player character (<= 20 chars)",
  "hazardLabel": "Name of obstacles/enemies (<= 20 chars)",
  "collectibleLabel": "Name of collectible items (<= 20 chars)",
  "collectibleSymbol": "1-2 char emoji or symbol like 🍕, $, ★, 🪙, ⚡",
  "powerupLabel": "Name of powerup (<= 20 chars)",
  "mechanics": {
    "powerupType": "shield" | "magnet" | "slowmo" | "doubleScore",
    "hazardMode": "classic" | "oscillating" | "sweeping" | "boss_wave",
    "collectibleValue": 1..5,
    "twistRule": "Short 1-line description of the special twist (<= 88 chars)"
  },
  "copy": {
    "scoreUnit": "1-word HUD unit matching the prompt (e.g. SQUISHED, SMASHED, SCORE, GOLD)",
    "gameOverTitle": "Punchy themed game over headline matching the prompt",
    "gameOverQuip": "Funny 1-line themed game over quip (<= 88 chars)"
  },
  "palette": {
    "bgTop": "#hex matching the prompt's world (NOT generic dark blue unless space/night)",
    "bgBottom": "#hex matching the prompt's world",
    "grid": "rgba(r,g,b,0.12)",
    "hero": "#hex",
    "heroAccent": "#hex",
    "hazard": "#hex",
    "hazardGlow": "#hex",
    "collectible": "#hex",
    "powerup": "#hex",
    "text": "#hex high contrast against bgTop/bgBottom"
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
Your job is to design a creative, hilarious, visually unmistakable Game Blueprint JSON that compiles into a 60fps HTML5 arcade engine.

RULES:
1. Return ONLY a valid JSON object matching the exact schema below. No markdown explanation outside the JSON.
2. Pick the best matching "genre":
   - "whack" for whack-a-mole, smashing, swatting, bonking, or pop-up target ideas
   - "flappy" for flying/jumping/pipe-dodging ideas (e.g. Flappy Bird twists)
   - "arena" for top-down dodging/collecting/survival ideas
   - "shooter" for blasting/shooting/defending/space-invader ideas
3. VISUALS ARE CRITICAL: ALWAYS fill every field in "visuals" (bgStyle, heroEmoji, enemyEmoji, bonusEmoji, allyEmoji, allyLabel, projectileEmoji, hitVerb) AND a custom "palette" that unmistakably looks like the user's exact prompt!
   - Pick the matching "bgStyle": "kitchen" (indoor floor/home/bugs/cooking), "meadow" (grass/park/battlefield/nature), "alley" (trash/city/raccoon/night street), "space" (sci-fi/aliens/rockets), "office" (taxes/work/desk), "dungeon" (fantasy/monsters/caves), "arcade" (neon/retro/abstract).
   - Pick specific, immediately recognizable emojis (e.g. slipper=🩴, bug/roach=🪳 or 🐛, ladybug=🐞, raccoon=🦝, robot=🤖, banana=🍌, pizza=🍕, taco=🌮, chili=🌶️).
   - Leave "customDrawHeroJs" and "customDrawObstacleJs" as "" unless custom geometric shapes are explicitly requested.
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
