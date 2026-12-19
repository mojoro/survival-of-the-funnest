import vm from "node:vm";

/**
 * Extracts inline <script> blocks from an HTML string.
 */
export function extractInlineScripts(html) {
  const scripts = [];
  const re = /<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    const body = (m[1] || "").trim();
    if (body) scripts.push(body);
  }
  return scripts;
}

/**
 * Extracts a clean standalone HTML document from an LLM response
 * (handles fenced ```html blocks or raw HTML).
 */
export function extractHtmlDocument(rawText) {
  // Strip Qwen/reasoning <think>...</think> blocks before extracting HTML.
  const text = String(rawText || "")
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .trim();
  if (!text) return "";

  const fenced = text.match(/```(?:html)?\s*\n([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : text;

  const docStart = candidate.search(/<!doctype\s+html|<html[\s>]/i);
  if (docStart !== -1) {
    const docEnd = candidate.lastIndexOf("</html>");
    if (docEnd !== -1) {
      return candidate.slice(docStart, docEnd + "</html>".length).trim();
    }
    return candidate.slice(docStart).trim();
  }
  return candidate;
}

/**
 * Static + syntax playability audit.
 * Catches empty pages, broken JS syntax, missing canvas/interactive controls,
 * and missing game loop/state/restart before or alongside Daytona runtime checks.
 */
export function runStaticPlayabilityCheck(html) {
  const checks = [];
  const add = (name, ok, detail) => checks.push({ name, ok: Boolean(ok), detail });

  const clean = String(html || "");
  add("non_empty_html", clean.length >= 400 && /<html|<body|<canvas/i.test(clean), `${clean.length} bytes`);

  const hasExternalDeps = /<(?:script|link)[^>]+(?:src|href)=["']https?:\/\//i.test(clean);
  add(
    "self_contained",
    !hasExternalDeps,
    hasExternalDeps ? "Contains external CDN script/stylesheet URL" : "Zero external CDN dependencies",
  );

  const hasCanvasOrArena = /<canvas[\s>]|<svg[\s>]|id=["'](?:game|board|arena|stage)/i.test(clean);
  add("visual_surface", hasCanvasOrArena, hasCanvasOrArena ? "Canvas/game surface present" : "No canvas or game board element");

  const scripts = extractInlineScripts(clean);
  const hasUnclosedScript = /<script(?:\s[^>]*)?>/i.test(clean) && !/<\/script>/i.test(clean);
  add(
    "has_script",
    scripts.length > 0,
    hasUnclosedScript
      ? "Unclosed <script> tag (model output truncated before </script>)"
      : `${scripts.length} inline script block(s)`,
  );

  let syntaxOk = scripts.length > 0;
  let syntaxDetail = "Valid JavaScript syntax";
  for (let i = 0; i < scripts.length; i++) {
    try {
      // Compile-only check via vm.Script — catches syntax errors without executing untrusted DOM code.
      new vm.Script(scripts[i], { filename: `inline-script-${i}.js` });
    } catch (err) {
      syntaxOk = false;
      syntaxDetail = `SyntaxError in script #${i + 1}: ${err.message}`;
      break;
    }
  }
  add("js_syntax_valid", syntaxOk, syntaxDetail);

  const combinedJs = scripts.join("\n");
  const hasControls = /addEventListener\s*\(\s*["'](?:keydown|keyup|pointerdown|mousedown|click|touchstart)|onkeydown|onclick/i.test(
    combinedJs,
  );
  add("controls_wired", hasControls, hasControls ? "Keyboard/pointer input listeners found" : "No input event listeners found");

  const hasLoop = /requestAnimationFrame|setInterval/i.test(combinedJs);
  add("game_loop", hasLoop, hasLoop ? "Animation/game loop present" : "No requestAnimationFrame/setInterval loop found");

  const hasScoreOrEndState = /score|game\s*over|gameOver|win|restart|reset|retry/i.test(combinedJs);
  add(
    "score_and_endstate",
    hasScoreOrEndState,
    hasScoreOrEndState ? "Score / end-state / restart signals detected" : "Missing clear score/win/lose/restart state",
  );

  // Critical checks required to pass elimination
  const criticalNames = new Set(["non_empty_html", "visual_surface", "has_script", "js_syntax_valid", "controls_wired"]);
  const passed = checks.filter((c) => criticalNames.has(c.name)).every((c) => c.ok);

  return {
    passed,
    score: checks.filter((c) => c.ok).length,
    total: checks.length,
    checks,
  };
}
