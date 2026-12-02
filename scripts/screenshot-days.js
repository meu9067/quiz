#!/usr/bin/env node
// Generates one screenshot per day page (views/pages/days/<slug>.hbs),
// saved to public/images/days/<slug>.png, for the "days" listing page
// (views/pages/days.hbs) to show alongside each day's link.
//
// By default boots the real server itself on an ephemeral local port —
// same approach as scripts/build-static.js. Set SCREENSHOT_BASE_URL (e.g.
// http://localhost:3000) to reuse an already-running server instead (handy
// when this script's own `app.listen` / headless Chrome can't both run in
// the current environment, e.g. a sandboxed shell).
//
// Opens each /day/<slug>?date=true page in headless Chrome, closes the
// intro modal (if any) before capturing so the screenshot shows the page
// itself rather than the modal overlay.
const fs = require('fs');
const path = require('path');
const puppeteer = require('puppeteer-core');

const SCREENSHOTS_DIR = path.join(__dirname, '..', 'public', 'images', 'days');
const EXTERNAL_BASE_URL = process.env.SCREENSHOT_BASE_URL;

// Common install locations for a system Chrome/Chromium — puppeteer-core
// doesn't bundle its own browser, so one of these needs to exist.
const CHROME_CANDIDATES = [
  process.env.PUPPETEER_EXECUTABLE_PATH,
  '/usr/bin/google-chrome',
  '/usr/bin/chromium-browser',
  '/usr/bin/chromium',
  '/snap/bin/chromium',
].filter(Boolean);

function findChrome() {
  for (const candidate of CHROME_CANDIDATES) {
    if (fs.existsSync(candidate)) return candidate;
  }
  throw new Error(
    `No Chrome/Chromium executable found. Tried: ${CHROME_CANDIDATES.join(', ')}. ` +
      'Set PUPPETEER_EXECUTABLE_PATH to override.'
  );
}

async function main() {
  fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });

  // Either reuse an already-running server (SCREENSHOT_BASE_URL) or boot
  // our own ephemeral one, so this script works whether or not it's
  // allowed to open its own listening socket in the current environment.
  let server = null;
  let baseUrl = EXTERNAL_BASE_URL;
  let dayPageNames;

  if (baseUrl) {
    ({ dayPageNames } = require('../server'));
  } else {
    const serverModule = require('../server');
    dayPageNames = serverModule.dayPageNames;
    server = serverModule.app.listen(0);
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  }

  const browser = await puppeteer.launch({
    executablePath: findChrome(),
    headless: true,
    args: ['--no-sandbox'],
  });

  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 800 });

    for (const dateSlug of dayPageNames) {
      await page.goto(`${baseUrl}/day/${dateSlug}?date=true`, {
        waitUntil: 'networkidle0',
      });

      // Dismiss the intro modal, if this day has one — see
      // views/partials/day-intro-modal.hbs — so the screenshot shows the
      // page underneath rather than the overlay.
      await page.evaluate(() => {
        document.getElementById('day-intro-modal')?.remove();
      });

      await page.screenshot({
        path: path.join(SCREENSHOTS_DIR, `${dateSlug}.png`),
      });
      console.log(`Captured ${dateSlug}`);
    }
  } finally {
    await browser.close();
    server?.close();
  }

  console.log(`Day screenshots written to ${SCREENSHOTS_DIR}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
