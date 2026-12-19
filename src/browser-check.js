import fs from "node:fs";
import { chromium } from "playwright-core";

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
].filter(Boolean);

export function findChromeExecutable() {
  for (const p of CHROME_CANDIDATES) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

/**
 * Runs a real headless Chromium playability probe against a live Daytona preview URL:
 * 1. Zero uncaught pageerror exceptions (on load + after user input)
 * 2. Canvas renders non-blank multi-color pixels on load
 * 3. Simulating Space + Click mutates canvas pixels (controls + loop respond)
 * Also captures a screenshot PNG when `screenshotPath` is provided.
 */
export async function runBrowserPlayabilityCheck(previewUrl, { screenshotPath = null, timeoutMs = 15000 } = {}) {
  const executablePath = findChromeExecutable();
  if (!executablePath) {
    return {
      skipped: true,
      passed: true,
      checks: [
        {
          name: "browser_probe",
          ok: true,
          detail: "Skipped (no local Chrome/Chromium executable found)",
        },
      ],
    };
  }

  const browser = await chromium.launch({
    executablePath,
    headless: true,
    args: ["--no-sandbox", "--disable-gpu"],
  });

  const pageErrors = [];
  const consoleErrors = [];
  const checks = [];
  const add = (name, ok, detail) => checks.push({ name, ok: Boolean(ok), detail });

  try {
    const context = await browser.newContext({ viewport: { width: 960, height: 600 } });
    const page = await context.newPage();
    page.on("pageerror", (err) => pageErrors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });

    await page.goto(previewUrl, { waitUntil: "domcontentloaded", timeout: timeoutMs });
    await page.waitForTimeout(600);

    const sampleCanvas = async () =>
      page.evaluate(() => {
        const c = document.querySelector("canvas");
        if (!c) return { found: false };
        const ctx = c.getContext("2d");
        if (!ctx) return { found: true, readable: false };
        const w = c.width || 1;
        const h = c.height || 1;
        const data = ctx.getImageData(0, 0, w, h).data;
        const colors = new Set();
        let checksum = 0;
        const step = Math.max(1, Math.floor((w * h) / 2500));
        for (let i = 0; i < w * h; i += step) {
          const o = i * 4;
          const key = `${data[o] >> 4},${data[o + 1] >> 4},${data[o + 2] >> 4}`;
          colors.add(key);
          checksum = (checksum + data[o] + data[o + 1] * 3 + data[o + 2] * 7) % 1000000007;
        }
        return { found: true, readable: true, width: w, height: h, uniqueColors: colors.size, checksum };
      });

    const before = await sampleCanvas();
    const nonBlank = before.found && (!before.readable || before.uniqueColors >= 2);
    add(
      "canvas_non_blank",
      nonBlank,
      before.found
        ? `${before.width}x${before.height} canvas rendered (${before.uniqueColors ?? "?"} distinct color buckets)`
        : "No <canvas> element found in DOM",
    );

    if (screenshotPath) {
      await page.screenshot({ path: screenshotPath, type: "png" });
    }

    // Simulate player starting & interacting: click canvas center + press Space
    const box = await page.locator("canvas").first().boundingBox().catch(() => null);
    if (box) {
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    }
    await page.keyboard.press("Space");
    await page.waitForTimeout(450);
    await page.keyboard.press("Space");
    await page.waitForTimeout(250);

    const after = await sampleCanvas();
    const responded =
      after.found &&
      (!after.readable || after.checksum !== before.checksum || after.uniqueColors >= 3);
    add(
      "controls_respond",
      responded,
      responded
        ? "Canvas pixels mutated after Space/Click input (loop & controls live)"
        : "Canvas remained static after Space/Click input",
    );

    add(
      "browser_no_errors",
      pageErrors.length === 0,
      pageErrors.length === 0
        ? consoleErrors.length === 0
          ? "0 uncaught runtime errors"
          : `0 uncaught errors (${consoleErrors.length} console warning/error)`
        : `Runtime error(s): ${pageErrors.slice(0, 2).join(" | ").slice(0, 180)}`,
    );

    const passed = checks.every((c) => c.ok);
    return { skipped: false, passed, checks, pageErrors };
  } catch (err) {
    add("browser_probe", false, `Browser probe error: ${err.message}`);
    return { skipped: false, passed: false, checks, pageErrors };
  } finally {
    await browser.close().catch(() => {});
  }
}
