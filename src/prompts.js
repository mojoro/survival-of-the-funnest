export const STYLE_PRESETS = {
  default: {
    id: "default",
    label: "Arcade Crisp",
    directive:
      "Clean modern arcade aesthetic with high-contrast geometric graphics, subtle glow accents, juicy particle bursts, and crisp readable HUD typography.",
  },
  "pixel-16bit": {
    id: "pixel-16bit",
    label: "16-Bit Pixel",
    directive:
      "16-bit SNES/GBA retro pixel-art aesthetic: chunky crisp pixelated sprites drawn on an integer pixel grid (imageSmoothingEnabled = false), warm saturated 16-color palette, retro arcade HUD font, and scanline/bezel framing.",
  },
  "cel-neon": {
    id: "cel-neon",
    label: "Cel-Shaded Neon",
    directive:
      "Bold cel-shaded anime/cyber-arcade aesthetic: thick ink outlines on every character and obstacle, vibrant electric cyan/magenta/amber flat color blocks, dramatic speed lines, and punchy hit-flash effects.",
  },
  "noir-4color": {
    id: "noir-4color",
    label: "4-Color Noir",
    directive:
      "Stylized 4-color noir aesthetic (deep ink black, warm paper cream, slate gray, and a single crimson/gold accent): dramatic shadows, graphic novel contrast, rain/film-grain atmosphere, and stark minimalist HUD.",
  },
};

export const VARIANT_TWISTS = [
  {
    label: "Variant A — Classic Arcade",
    stylePreset: "default",
    twist: "Fast, tight, immediate arcade mechanics with escalating difficulty and juicy visual feedback.",
  },
  {
    label: "Variant B — Stylistic Twist",
    stylePreset: "cel-neon",
    twist: "A bolder creative interpretation of the theme with a clever risk-reward mechanic, power-ups, and vibrant cel-shaded neon visuals.",
  },
  {
    label: "Variant C — Retro Tactical",
    stylePreset: "pixel-16bit",
    twist: "16-bit pixel-art take with tighter timing, distinct enemy/obstacle patterns, and retro arcade charm.",
  },
];

export function buildGenerateMessages({ prompt, variantLabel, twist, stylePreset = "default" }) {
  const style = STYLE_PRESETS[stylePreset] || STYLE_PRESETS.default;

  const system = `You are an elite indie HTML5 game developer building a complete, genuinely fun, immediately playable browser game in a SINGLE self-contained HTML file.

HARD REQUIREMENTS (your game is automatically eliminated if any fail):
1. Return ONLY a complete, valid HTML5 document starting with <!DOCTYPE html> and ending with </html>. No explanation before or after.
2. ZERO external dependencies: no CDN scripts, no external CSS, no external fonts, no external images or audio URLs. Draw everything with HTML5 Canvas 2D (and optional Web Audio API beeps synthesized in JS).
3. Must be genuinely playable and visually vibrant on load:
   - Responsive centered <canvas> (800x500) with rich, colorful drawn graphics (sky/background, distinct hero sprite, themed obstacles, collectibles, particles).
   - START IN A "READY" TITLE STATE (gravity/hazards paused until first Space/Enter/Click!) showing the rendered scene, hero character, bold game title, 1-line controls hint, and "PRESS SPACE / CLICK TO PLAY" so the game never insta-kills the player on load. ALWAYS invoke your draw/loop immediately on page load so the initial canvas is vibrant and never black.
   - Responsive keyboard controls (Arrow keys / WASD / Space) AND mouse/pointer/click support.
   - Clear score + best score HUD, real collision/lose state ("Game Over" overlay with final score + Restart button / Space), and smooth requestAnimationFrame loop with clamped delta time (dt <= 0.05).
4. Zero JavaScript syntax errors, zero uncaught runtime errors, zero undefined variables.
5. CRITICAL LENGTH BUDGET: Keep CSS ultra-compact (<= 12 lines) and TOTAL file compact (~130–200 lines, concise clean JS, no multi-line comments) so the full file ALWAYS finishes cleanly with </script></body></html>. Never leave tags unclosed.
6. Use this tight structure:
<!DOCTYPE html><html><head><meta charset="utf-8"><title>Game Title</title><style>/* <=12 lines */</style></head><body><canvas id="c" width="800" height="500"></canvas><script>/* complete playable game */</script></body></html>`;

  const user = `Game Idea: "${prompt}"
Variant: ${variantLabel || "Variant A"}
Creative Direction: ${twist || "Make it immediately fun, responsive, and memorable."}
Visual Style (${style.label}): ${style.directive}

Write the complete single-file index.html now.`;

  return [
    { role: "system", content: system },
    { role: "user", content: user },
  ];
}

export function buildRefineMessages({ prompt, baseHtml, feedback, stylePreset }) {
  const style = stylePreset && STYLE_PRESETS[stylePreset] ? STYLE_PRESETS[stylePreset] : null;

  const system = `You are an elite indie HTML5 game developer refining an existing playable single-file HTML5 Canvas game.

HARD REQUIREMENTS:
1. Return ONLY the complete, updated single-file HTML5 document starting with <!DOCTYPE html> and ending with </html>. No commentary.
2. ZERO external dependencies (no external scripts, fonts, images, or CSS URLs).
3. PRESERVE the game's core theme, visual richness, and working mechanics (READY title state before first click/Space, working controls, score HUD, game-over state, instant restart) while visibly implementing the requested feature and/or art-style overhaul. Never replace the game with an empty grid.
4. Zero syntax errors or runtime exceptions. Keep CSS compact (<=15 lines) and total file crisp (~150-240 lines) so </script></body></html> ALWAYS completes cleanly.`;

  const styleBlock = style
    ? `\nRequested Visual Style Overhaul (${style.label}): ${style.directive}`
    : "";

  const user = `Original Game Idea: "${prompt}"
Requested Refinement: "${feedback || "Polish visuals, game feel, and responsiveness."}"${styleBlock}

Here is the current working index.html to evolve:
\`\`\`html
${baseHtml}
\`\`\`

Return the complete improved index.html now.`;

  return [
    { role: "system", content: system },
    { role: "user", content: user },
  ];
}
