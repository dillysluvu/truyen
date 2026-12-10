import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";

const BASE_URL = process.env.BASE_URL || "http://127.0.0.1:3199";
const PROJECT_ROOT = path.resolve(process.cwd());
const SCREENSHOT_DIR =
  process.env.SCREENSHOT_DIR ||
  "/home/uyvu/.gemini/antigravity-cli/brain/3da83379-6c09-49ac-a2af-e1c43437fe21";
const CHROMIUM_PATH =
  process.env.CHROMIUM_PATH || "/usr/bin/chromium-browser";

const ROUTES = ["/", "/library", "/studio", "/read/muc-than-ky/1"];

const VIEWPORTS = [
  {
    name: "desktop-1920",
    width: 1920,
    height: 1080,
    isMobile: false,
    hasTouch: false,
    deviceScaleFactor: 1,
    screenshots: {
      "/": "desktop-home-1920.png",
      "/read/muc-than-ky/1": "desktop-reader-1920.png",
    },
  },
  {
    name: "desktop-1440",
    width: 1440,
    height: 900,
    isMobile: false,
    hasTouch: false,
    deviceScaleFactor: 1,
    screenshots: {},
  },
  {
    name: "iphone-414",
    width: 414,
    height: 896,
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 3,
    userAgent:
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
    screenshots: {
      "/": "iphone-home-414.png",
      "/read/muc-than-ky/1": "iphone-reader-414.png",
      "/studio": "iphone-studio-414.png",
    },
  },
];

const failures = [];
const passedChecks = [];

function recordPass(label) {
  passedChecks.push(label);
  console.log(`PASS: ${label}`);
}

function recordFail(label, details) {
  const msg = `${label}: ${details}`;
  failures.push(msg);
  console.error(`FAIL: ${msg}`);
}

function collectFilesRecursive(dir) {
  if (!fs.existsSync(dir)) return [];
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFilesRecursive(fullPath));
    } else if (/\.(ts|tsx|js|jsx|mjs|css)$/.test(entry.name)) {
      results.push(fullPath);
    }
  }
  return results;
}

function runStaticAudit() {
  const audioDirs = [
    path.join(PROJECT_ROOT, "src", "lib", "tts"),
    path.join(PROJECT_ROOT, "src", "components", "audio"),
  ];
  const audioFiles = audioDirs.flatMap((d) => collectFilesRecursive(d));

  if (audioFiles.length === 0) {
    recordFail(
      "Static audio audit",
      "No files found in src/lib/tts/ or src/components/audio/",
    );
  } else {
    const newAudioViolations = [];
    let hasPlaysInline = false;

    for (const filePath of audioFiles) {
      const content = fs.readFileSync(filePath, "utf8");
      const lines = content.split("\n");
      lines.forEach((line, idx) => {
        const trimmed = line.trim();
        if (trimmed.startsWith("//") || trimmed.startsWith("*")) return;
        if (/\bnew\s+(?:window\.)?Audio\s*\(/.test(line)) {
          newAudioViolations.push(
            `${path.relative(PROJECT_ROOT, filePath)}:${idx + 1}`,
          );
        }
      });
      if (/playsInline|playsinline/i.test(content)) {
        hasPlaysInline = true;
      }
    }

    if (newAudioViolations.length > 0) {
      recordFail(
        "Static audio audit (no new Audio())",
        `Found forbidden new Audio() calls at: ${newAudioViolations.join(", ")}`,
      );
    } else {
      recordPass("Static audio audit: zero `new Audio(` calls in TTS/audio modules");
    }

    if (!hasPlaysInline) {
      recordFail(
        "Static audio audit (playsInline)",
        "No playsInline / playsinline attribute found in src/lib/tts/ or src/components/audio/",
      );
    } else {
      recordPass("Static audio audit: playsInline attribute configured on singleton audio");
    }
  }

  // Safe-area CSS rules static check
  const cssAndCompFiles = [
    ...collectFilesRecursive(path.join(PROJECT_ROOT, "src", "styles")),
    ...collectFilesRecursive(path.join(PROJECT_ROOT, "src", "components")),
    ...collectFilesRecursive(path.join(PROJECT_ROOT, "src", "app")),
  ];
  const combinedSource = cssAndCompFiles
    .map((f) => fs.readFileSync(f, "utf8"))
    .join("\n");

  const hasSafeTop = combinedSource.includes("safe-area-inset-top");
  const hasSafeBottom = combinedSource.includes("safe-area-inset-bottom");
  if (!hasSafeTop || !hasSafeBottom) {
    recordFail(
      "Safe-area static audit",
      `Missing env(safe-area-inset-top)=${hasSafeTop}, env(safe-area-inset-bottom)=${hasSafeBottom}`,
    );
  } else {
    recordPass(
      "Safe-area static audit: env(safe-area-inset-top) and env(safe-area-inset-bottom) present",
    );
  }
}

function isValidMp3Header(bytes) {
  if (bytes.length < 4) return false;
  // ID3v2 header: "ID3"
  if (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) {
    return true;
  }
  // Raw MPEG frame sync: 11 set bits (0xFF followed by 0xE0 mask)
  if (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0) {
    return true;
  }
  return false;
}

async function runTtsApiCheck() {
  const sampleText = encodeURIComponent(
    "Xin chào, đây là kiểm thử giọng đọc tiếng Việt của Mặc Thanh.",
  );
  const url = `${BASE_URL}/api/tts?text=${sampleText}&voice=vi-VN-HoaiMyNeural&rate=1&pitch=0`;

  const res = await fetch(url);
  const contentType = res.headers.get("content-type") || "";
  const acceptRanges = res.headers.get("accept-ranges") || "";
  const buf = new Uint8Array(await res.arrayBuffer());

  if (res.status !== 200) {
    recordFail("API /api/tts GET", `Expected 200, got ${res.status}`);
  } else if (!contentType.toLowerCase().includes("audio/mpeg")) {
    recordFail(
      "API /api/tts Content-Type",
      `Expected audio/mpeg, got "${contentType}"`,
    );
  } else if (!acceptRanges.toLowerCase().includes("bytes")) {
    recordFail(
      "API /api/tts Accept-Ranges",
      `Expected bytes, got "${acceptRanges}"`,
    );
  } else if (buf.byteLength <= 500) {
    recordFail(
      "API /api/tts payload size",
      `Expected > 500 bytes, got ${buf.byteLength}`,
    );
  } else if (!isValidMp3Header(buf)) {
    recordFail(
      "API /api/tts MP3 header",
      `Invalid MP3 magic bytes: ${Array.from(buf.slice(0, 8))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join(" ")}`,
    );
  } else {
    recordPass(
      `API /api/tts GET: 200 audio/mpeg, Accept-Ranges: bytes, ${buf.byteLength} valid MP3 bytes`,
    );
  }

  // HTTP Range request (critical for iOS Safari AVPlayer)
  const rangeRes = await fetch(url, {
    headers: { Range: "bytes=0-1023" },
  });
  const rangeContentType = rangeRes.headers.get("content-type") || "";
  const rangeAcceptRanges = rangeRes.headers.get("accept-ranges") || "";
  const contentRange = rangeRes.headers.get("content-range") || "";
  const rangeBuf = new Uint8Array(await rangeRes.arrayBuffer());

  if (rangeRes.status !== 206 && rangeRes.status !== 200) {
    recordFail(
      "API /api/tts Range request",
      `Expected 206 (or 200), got ${rangeRes.status}`,
    );
  } else if (!rangeContentType.toLowerCase().includes("audio/mpeg")) {
    recordFail(
      "API /api/tts Range Content-Type",
      `Expected audio/mpeg, got "${rangeContentType}"`,
    );
  } else if (!rangeAcceptRanges.toLowerCase().includes("bytes")) {
    recordFail(
      "API /api/tts Range Accept-Ranges",
      `Expected bytes, got "${rangeAcceptRanges}"`,
    );
  } else if (rangeRes.status === 206 && !contentRange.startsWith("bytes 0-")) {
    recordFail(
      "API /api/tts Range Content-Range",
      `Unexpected Content-Range header: "${contentRange}"`,
    );
  } else if (rangeBuf.byteLength < 500 || !isValidMp3Header(rangeBuf)) {
    recordFail(
      "API /api/tts Range MP3 bytes",
      `Received ${rangeBuf.byteLength} bytes, validHeader=${isValidMp3Header(rangeBuf)}`,
    );
  } else {
    recordPass(
      `API /api/tts Range: HTTP ${rangeRes.status} (${contentRange || "full"}), ${rangeBuf.byteLength} valid MP3 bytes`,
    );
  }
}

async function waitForPageReady(page, route) {
  await page.waitForLoadState("domcontentloaded");
  await page.waitForLoadState("networkidle").catch(() => {});

  if (route.startsWith("/read/")) {
    await page
      .waitForFunction(
        () => {
          const paragraphs = document.querySelectorAll("article p, main p");
          return paragraphs.length >= 3;
        },
        { timeout: 15000 },
      )
      .catch(() => {});
  } else {
    await page
      .waitForFunction(
        () => (document.body.innerText || "").trim().length > 40,
        { timeout: 15000 },
      )
      .catch(() => {});
  }
  await page.waitForTimeout(450);
}

async function checkRouteMetrics(page, vp, route) {
  const contextLabel = `${vp.name} ${route}`;

  const metrics = await page.evaluate(() => {
    const scrollWidth = document.documentElement.scrollWidth;
    const innerWidth = window.innerWidth;

    const smallInputs = [];
    const controls = document.querySelectorAll("input, select, textarea");
    for (const el of controls) {
      if (el instanceof HTMLInputElement && el.type === "hidden") continue;
      const rect = el.getBoundingClientRect();
      const style = window.getComputedStyle(el);
      if (
        style.display === "none" ||
        style.visibility === "hidden" ||
        parseFloat(style.opacity || "1") === 0 ||
        (rect.width === 0 && rect.height === 0)
      ) {
        continue;
      }
      const fontSize = parseFloat(style.fontSize || "0");
      if (fontSize < 16) {
        smallInputs.push({
          tag: el.tagName.toLowerCase(),
          type: el.getAttribute("type") || "",
          name: el.getAttribute("name") || el.getAttribute("aria-label") || "",
          fontSize,
        });
      }
    }

    // Inspect loaded CSS rules for safe-area insets
    let cssHasSafeTop = false;
    let cssHasSafeBottom = false;
    for (const sheet of Array.from(document.styleSheets)) {
      try {
        for (const rule of Array.from(sheet.cssRules || [])) {
          const txt = rule.cssText || "";
          if (txt.includes("safe-area-inset-top")) cssHasSafeTop = true;
          if (txt.includes("safe-area-inset-bottom")) cssHasSafeBottom = true;
        }
      } catch {
        // Cross-origin stylesheet ignored
      }
    }

    const viewportMeta =
      document
        .querySelector('meta[name="viewport"]')
        ?.getAttribute("content") || "";

    const audioElements = Array.from(document.querySelectorAll("audio")).map(
      (a) => ({
        playsInline: Boolean(a.playsInline || a.hasAttribute("playsinline")),
        preload: a.preload,
      }),
    );

    return {
      scrollWidth,
      innerWidth,
      smallInputs,
      cssHasSafeTop,
      cssHasSafeBottom,
      viewportMeta,
      audioElements,
    };
  });

  if (metrics.scrollWidth > metrics.innerWidth) {
    recordFail(
      `${contextLabel} horizontal overflow`,
      `scrollWidth=${metrics.scrollWidth} > innerWidth=${metrics.innerWidth}`,
    );
  } else {
    recordPass(
      `${contextLabel} no horizontal overflow (${metrics.scrollWidth} <= ${metrics.innerWidth})`,
    );
  }

  if (metrics.smallInputs.length > 0) {
    recordFail(
      `${contextLabel} iOS input font-size >= 16px`,
      `Found inputs < 16px: ${JSON.stringify(metrics.smallInputs)}`,
    );
  } else {
    recordPass(`${contextLabel} all visible form controls >= 16px`);
  }

  if (!metrics.cssHasSafeTop || !metrics.cssHasSafeBottom) {
    recordFail(
      `${contextLabel} runtime CSS safe-area rules`,
      `cssHasSafeTop=${metrics.cssHasSafeTop}, cssHasSafeBottom=${metrics.cssHasSafeBottom}`,
    );
  } else {
    recordPass(`${contextLabel} runtime CSS includes safe-area-inset rules`);
  }

  if (!metrics.viewportMeta.includes("viewport-fit=cover")) {
    recordFail(
      `${contextLabel} viewport meta`,
      `Missing viewport-fit=cover in "${metrics.viewportMeta}"`,
    );
  } else {
    recordPass(`${contextLabel} viewport-fit=cover set`);
  }

  if (metrics.audioElements.length > 1) {
    recordFail(
      `${contextLabel} singleton <audio>`,
      `Expected <= 1 <audio> element, found ${metrics.audioElements.length}`,
    );
  } else if (
    metrics.audioElements.length === 1 &&
    !metrics.audioElements[0].playsInline
  ) {
    recordFail(
      `${contextLabel} <audio playsInline>`,
      "Single <audio> element is missing playsInline attribute",
    );
  }
}

async function verifyMiniPlayerNonOverlap(page, vp) {
  const label = `${vp.name} /read/muc-than-ky/1 mini-player`;

  // Prefer explicit bottom-bar Play trigger so mobile viewports don't match hidden desktop hover buttons
  const preferredTrigger = page.locator('button[data-testid="tts-play-trigger"]').first();
  const listenButton =
    (await preferredTrigger.count()) > 0
      ? preferredTrigger
      : page
          .locator(
            'button[aria-label*="Nghe" i]:visible, button:has-text("Nghe"):visible, button[aria-label*="Audio" i]:visible',
          )
          .first();

  if ((await listenButton.count()) === 0) {
    recordFail(label, "Could not locate Listen/TTS activation button on reader page");
    return;
  }

  await listenButton.click({ force: true });
  await page.waitForTimeout(900);

  // Confirm single persistent <audio playsInline> exists in DOM
  const audioAudit = await page.evaluate(() => {
    const els = Array.from(document.querySelectorAll("audio"));
    return {
      count: els.length,
      allPlaysInline: els.every(
        (el) => Boolean(el.playsInline || el.hasAttribute("playsinline")),
      ),
    };
  });

  if (audioAudit.count !== 1 || !audioAudit.allPlaysInline) {
    recordFail(
      `${label} DOM <audio playsInline>`,
      `Expected 1 persistent <audio playsInline>, got count=${audioAudit.count}, allPlaysInline=${audioAudit.allPlaysInline}`,
    );
  } else {
    recordPass(`${label} DOM has exactly 1 persistent <audio playsInline>`);
  }

  // Pause audio if playing so we don't keep streaming, while keeping mini-player active
  // Scroll all the way to the bottom
  await page.evaluate(async () => {
    window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" });
  });
  await page.waitForTimeout(450);

  const overlapCheck = await page.evaluate(() => {
    const vh = window.innerHeight;

    // Identify visible fixed bottom mini-player element
    const fixedCandidates = Array.from(
      document.querySelectorAll(
        '[data-testid="mini-player"], [role="region"][aria-label*="nghe" i], [role="region"][aria-label*="audio" i], aside, div, footer',
      ),
    ).filter((el) => {
      const style = window.getComputedStyle(el);
      if (style.position !== "fixed" && style.position !== "sticky") return false;
      if (style.display === "none" || style.visibility === "hidden") return false;
      const rect = el.getBoundingClientRect();
      return (
        rect.height >= 44 &&
        rect.height <= 180 &&
        rect.width >= 200 &&
        rect.bottom >= vh - 60 &&
        rect.top > vh / 2
      );
    });

    // Prefer explicit mini-player testid or highest fixed bottom overlay
    let miniPlayer =
      document.querySelector('[data-testid="mini-player"]') ||
      fixedCandidates.sort(
        (a, b) =>
          a.getBoundingClientRect().top - b.getBoundingClientRect().top,
      )[0] ||
      null;

    const miniRect = miniPlayer ? miniPlayer.getBoundingClientRect() : null;

    // Last story paragraph inside article/main
    const storyParagraphs = Array.from(
      document.querySelectorAll(
        "article p, [data-paragraph-index], main p",
      ),
    ).filter((el) => {
      const r = el.getBoundingClientRect();
      return r.height > 10 && (el.textContent || "").trim().length > 20;
    });
    const lastParagraph =
      storyParagraphs.length > 0
        ? storyParagraphs[storyParagraphs.length - 1]
        : null;
    const lastParagraphRect = lastParagraph
      ? lastParagraph.getBoundingClientRect()
      : null;

    // End-of-chapter Next Chapter button/link inside <main>
    const nextChapterCandidates = Array.from(
      document.querySelectorAll("main a, main button"),
    ).filter((el) => {
      const txt = (el.textContent || "").toLowerCase();
      const aria = (el.getAttribute("aria-label") || "").toLowerCase();
      const r = el.getBoundingClientRect();
      if (r.height === 0 || r.width === 0) return false;
      if (miniPlayer && miniPlayer.contains(el)) return false;
      return (
        txt.includes("chương sau") ||
        txt.includes("chương tiếp") ||
        aria.includes("chương sau") ||
        aria.includes("next chapter")
      );
    });
    const nextChapterEl =
      nextChapterCandidates.length > 0
        ? nextChapterCandidates[nextChapterCandidates.length - 1]
        : null;
    const nextChapterRect = nextChapterEl
      ? nextChapterEl.getBoundingClientRect()
      : null;

    // Also verify visible reader bottom toolbar isn't hidden directly underneath a separate MiniPlayer
    // (When unified into a single footer bar, footer === miniPlayer or footer.contains(miniPlayer) is expected.)
    const readerFooter = document.querySelector("footer");
    let footerCoveredByMini = false;
    let footerRectSummary = null;
    if (
      readerFooter &&
      miniRect &&
      miniPlayer &&
      readerFooter !== miniPlayer &&
      !readerFooter.contains(miniPlayer)
    ) {
      const fStyle = window.getComputedStyle(readerFooter);
      const fRect = readerFooter.getBoundingClientRect();
      const fVisible =
        fStyle.display !== "none" &&
        fStyle.visibility !== "hidden" &&
        parseFloat(fStyle.opacity || "1") > 0.1 &&
        fRect.height > 10 &&
        fRect.top < vh;
      if (fVisible) {
        footerRectSummary = {
          top: Math.round(fRect.top),
          bottom: Math.round(fRect.bottom),
        };
        if (fRect.bottom > miniRect.top + 4 && fRect.top < miniRect.bottom - 4) {
          footerCoveredByMini = true;
        }
      }
    }

    const anyParagraphHighlighted = storyParagraphs.some((el) => {
      const bg = window.getComputedStyle(el).backgroundColor;
      return bg && bg !== "rgba(0, 0, 0, 0)" && bg !== "transparent";
    });

    return {
      vh,
      miniFound: Boolean(miniRect),
      miniTop: miniRect ? Math.round(miniRect.top) : null,
      miniBottom: miniRect ? Math.round(miniRect.bottom) : null,
      lastParagraphBottom: lastParagraphRect
        ? Math.round(lastParagraphRect.bottom)
        : null,
      nextChapterFound: Boolean(nextChapterRect),
      nextChapterBottom: nextChapterRect
        ? Math.round(nextChapterRect.bottom)
        : null,
      footerCoveredByMini,
      footerRectSummary,
      anyParagraphHighlighted,
    };
  });

  if (!overlapCheck.miniFound) {
    recordFail(label, "Active mini-player was not found in DOM after clicking Listen");
    return;
  }

  if (
    overlapCheck.lastParagraphBottom !== null &&
    overlapCheck.lastParagraphBottom > overlapCheck.miniTop + 2
  ) {
    recordFail(
      `${label} last paragraph visibility`,
      `Last paragraph bottom (${overlapCheck.lastParagraphBottom}px) is covered by mini-player top (${overlapCheck.miniTop}px)`,
    );
  } else {
    recordPass(
      `${label} last paragraph clear of mini-player (${overlapCheck.lastParagraphBottom}px <= ${overlapCheck.miniTop}px)`,
    );
  }

  if (!overlapCheck.nextChapterFound) {
    recordFail(
      `${label} Next Chapter button`,
      "Could not find Next Chapter ('Chương sau') button/link outside mini-player",
    );
  } else if (overlapCheck.nextChapterBottom > overlapCheck.miniTop + 2) {
    recordFail(
      `${label} Next Chapter button visibility`,
      `Next Chapter bottom (${overlapCheck.nextChapterBottom}px) is covered by mini-player top (${overlapCheck.miniTop}px)`,
    );
  } else {
    recordPass(
      `${label} Next Chapter button clear of mini-player (${overlapCheck.nextChapterBottom}px <= ${overlapCheck.miniTop}px)`,
    );
  }

  if (overlapCheck.footerCoveredByMini) {
    recordFail(
      `${label} reader footer vs mini-player overlap`,
      `Visible <footer> (${JSON.stringify(overlapCheck.footerRectSummary)}) overlaps active MiniPlayer (top=${overlapCheck.miniTop}px, bottom=${overlapCheck.miniBottom}px)`,
    );
  } else {
    recordPass(`${label} reader footer not covered by mini-player`);
  }

  if (overlapCheck.anyParagraphHighlighted) {
    recordFail(
      `${label} no TTS paragraph highlight`,
      "Expected zero paragraph highlight background while TTS is active",
    );
  } else {
    recordPass(`${label} zero paragraph highlight while TTS is active`);
  }
}

async function main() {
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });

  console.log("=== 1. Static Source & Safe-Area Audit ===");
  runStaticAudit();

  console.log("=== 2. /api/tts MP3 & Range Verification ===");
  await runTtsApiCheck();

  console.log("=== 3. Multi-Viewport Playwright Verification ===");
  const browser = await chromium.launch({
    executablePath: CHROMIUM_PATH,
    headless: true,
    args: ["--no-sandbox", "--disable-setuid-sandbox"],
  });

  try {
    for (const vp of VIEWPORTS) {
      const context = await browser.newContext({
        viewport: { width: vp.width, height: vp.height },
        isMobile: vp.isMobile,
        hasTouch: vp.hasTouch,
        deviceScaleFactor: vp.deviceScaleFactor,
        ...(vp.userAgent ? { userAgent: vp.userAgent } : {}),
      });
      const page = await context.newPage();

      const consoleErrors = [];
      const pageErrors = [];
      page.on("console", (msg) => {
        if (msg.type() === "error") {
          consoleErrors.push(msg.text());
        }
      });
      page.on("pageerror", (err) => {
        pageErrors.push(err.message);
      });

      for (const route of ROUTES) {
        consoleErrors.length = 0;
        pageErrors.length = 0;

        const targetUrl = `${BASE_URL}${route}`;
        const response = await page.goto(targetUrl, {
          waitUntil: "domcontentloaded",
          timeout: 30000,
        });
        if (!response || response.status() >= 400) {
          recordFail(
            `${vp.name} ${route} HTTP status`,
            `Received status ${response ? response.status() : "null"}`,
          );
          continue;
        }

        await waitForPageReady(page, route);
        await checkRouteMetrics(page, vp, route);

        if (vp.screenshots[route]) {
          const shotPath = path.join(SCREENSHOT_DIR, vp.screenshots[route]);
          await page.screenshot({ path: shotPath, fullPage: false });
          recordPass(`Screenshot saved: ${shotPath}`);
        }

        if (
          route === "/read/muc-than-ky/1" &&
          (vp.name === "desktop-1920" || vp.name === "iphone-414")
        ) {
          await verifyMiniPlayerNonOverlap(page, vp);
        }

        if (consoleErrors.length > 0) {
          recordFail(
            `${vp.name} ${route} console errors`,
            consoleErrors.join(" | "),
          );
        } else {
          recordPass(`${vp.name} ${route} zero console errors`);
        }

        if (pageErrors.length > 0) {
          recordFail(`${vp.name} ${route} page errors`, pageErrors.join(" | "));
        } else {
          recordPass(`${vp.name} ${route} zero page errors`);
        }
      }

      await context.close();
    }
  } finally {
    await browser.close();
  }

  console.log("\n=== Verification Summary ===");
  console.log(`Passed: ${passedChecks.length}`);
  console.log(`Failed: ${failures.length}`);
  if (failures.length > 0) {
    console.error("\nFailures:");
    for (const f of failures) {
      console.error(` - ${f}`);
    }
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("Fatal verification error:", err);
  process.exit(1);
});
