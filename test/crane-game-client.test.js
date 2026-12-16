const { test } = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const fs = require('node:fs');
const path = require('node:path');

function craneMarkup({ storageKey = 'crane-test', maxAttempts = 2 } = {}) {
  return `
    <main class="page">
      <section data-js="crane-game" data-crane-storage-key="${storageKey}" data-crane-max-attempts="${maxAttempts}">
        <div data-crane-field>
          <div data-crane-carriage><div data-crane-held></div></div>
          <div data-crane-stack></div>
        </div>
        <button type="button" data-crane-drop>Lâcher le bloc</button>
        <p data-crane-status></p>
        <p data-crane-alert hidden></p>
      </section>
      <section id="crane-form-wrapper" hidden></section>
    </main>
  `;
}

async function loadCrane(dom) {
  await new Promise((resolve) => dom.window.document.addEventListener('DOMContentLoaded', resolve, { once: true }));
  global.window = dom.window;
  global.document = dom.window.document;
  global.location = dom.window.location;
  global.CustomEvent = dom.window.CustomEvent;
  // Models real rAF as a queue of pending callbacks, flushed in whole
  // frames (`__flushCraneFrame`) rather than a single slot — needed
  // because a drop in crane-game.js chains two rAFs (and a later click can
  // schedule a third, for `sway`) before anything actually sets a style,
  // so a single-callback mock would silently drop everything queued
  // before the most recent `requestAnimationFrame` call.
  dom.window.__craneQueue = [];
  global.requestAnimationFrame = (callback) => { dom.window.__craneQueue.push(callback); return dom.window.__craneQueue.length; };
  // Runs every callback currently queued (and only those — anything a
  // callback schedules while running lands in the *next* flush), passing
  // `time` through to each, the same way one real animation frame would.
  dom.window.__flushCraneFrame = (time) => {
    const queue = dom.window.__craneQueue;
    dom.window.__craneQueue = [];
    queue.forEach((callback) => callback(time));
  };
  global.cancelAnimationFrame = () => {};
  global.Image = dom.window.Image;
  const { initCraneGame } = await import(`../src/js/crane-game.js?t=${Date.now()}-${Math.random()}`);
  await initCraneGame();
}

test('a previously lost game remains locked and dimmed on reload', async () => {
  const markup = craneMarkup({ storageKey: 'crane-already-lost' });
  const seed = new JSDOM(`<!doctype html><body>${markup}</body>`, { url: 'http://localhost/' });
  global.document = seed.window.document;
  const { SiteCookie } = await import('../src/js/site-cookie.js');
  SiteCookie.setGame('crane-already-lost', { date: '01-01', failed: true });

  const dom = new JSDOM(`<!doctype html><body>${markup}</body>`, { url: 'http://localhost/' });
  dom.window.document.cookie = seed.window.document.cookie;
  await loadCrane(dom);

  assert.equal(dom.window.document.querySelector('[data-crane-drop]').disabled, true);
  assert.match(dom.window.document.querySelector('[data-crane-status]').textContent, /déjà perdu/);
  const alert = dom.window.document.querySelector('[data-crane-alert]');
  assert.equal(alert.hidden, false);
  assert.ok(alert.classList.contains('is-lost'));
  assert.equal(dom.window.document.querySelector('main > section').style.opacity, '0.5');
  assert.equal(dom.window.document.querySelector('#crane-form-wrapper').hidden, true);
});

test('dropping an aligned block adds it to the stack and prepares the next one', async () => {
  const dom = new JSDOM(`<!doctype html><body>${craneMarkup()}</body>`, { url: 'http://localhost/' });
  dom.window.setTimeout = (callback) => { callback(); return 1; };
  await loadCrane(dom);

  const button = dom.window.document.querySelector('[data-crane-drop]');
  button.click();

  assert.equal(dom.window.document.querySelectorAll('[data-crane-stack] [data-crane-block]').length, 1);
  assert.match(dom.window.document.querySelector('[data-crane-status]').textContent, /1 \/ 5/);
  assert.equal(button.disabled, false);
  assert.equal(dom.window.document.querySelector('#crane-form-wrapper').hidden, true);
});

test('five aligned blocks win and reveal the claim form without recording a loss', async () => {
  const dom = new JSDOM(`<!doctype html><body>${craneMarkup()}</body>`, { url: 'http://localhost/' });
  dom.window.setTimeout = (callback) => { callback(); return 1; };
  await loadCrane(dom);

  const button = dom.window.document.querySelector('[data-crane-drop]');
  for (let i = 0; i < 5; i += 1) button.click();

  assert.equal(dom.window.document.querySelectorAll('[data-crane-stack] [data-crane-block]').length, 5);
  assert.equal(button.disabled, true);
  assert.equal(dom.window.document.querySelector('#crane-form-wrapper').hidden, false);
  assert.equal(dom.window.document.querySelector('[data-crane-alert]').hidden, false);
  assert.ok(dom.window.document.querySelector('[data-crane-alert]').classList.contains('is-won'));
  const { SiteCookie } = await import('../src/js/site-cookie.js');
  assert.equal(SiteCookie.getGame('crane-test'), null);
});

test('a missed block only loses that block — the stack is kept, then a final miss persists the loss', async () => {
  const dom = new JSDOM(`<!doctype html><body data-test-date-override="2026-11-13">${craneMarkup({ storageKey: 'crane-miss' })}</body>`, { url: 'http://localhost/' });
  dom.window.setTimeout = (callback) => { callback(); return 1; };
  await loadCrane(dom);

  const button = dom.window.document.querySelector('[data-crane-drop]');
  button.click(); // placed, stays on the stack even through later misses
  assert.equal(dom.window.document.querySelectorAll('[data-crane-stack] [data-crane-block]').length, 1);
  dom.window.__flushCraneFrame(900); // the held block has drifted far from the stack
  button.click();
  assert.equal(dom.window.document.querySelectorAll('[data-crane-stack] [data-crane-block]').length, 1);
  assert.equal(button.textContent, 'Réessayer');
  assert.equal(button.disabled, false);
  assert.match(dom.window.document.querySelector('[data-crane-status]').textContent, /1 essai\./);
  const { SiteCookie } = await import('../src/js/site-cookie.js');
  assert.equal(SiteCookie.getGame('crane-miss'), null);

  button.click(); // begin the next attempt — the previously placed block stays
  assert.equal(dom.window.document.querySelectorAll('[data-crane-stack] [data-crane-block]').length, 1);
  // Regression: the crane's carried-block preview was left hidden from the
  // miss that triggered this retry, so the whole second attempt played with
  // no block visibly held — looking like the blocks had disappeared.
  assert.equal(dom.window.document.querySelector('[data-crane-held]').hidden, false);
  dom.window.__flushCraneFrame(900);
  button.click();

  assert.deepEqual(SiteCookie.getGame('crane-miss'), { date: '11-13', failed: true });
  assert.equal(button.disabled, true);
  assert.equal(dom.window.document.querySelector('#crane-form-wrapper').hidden, true);
  assert.ok(dom.window.document.querySelector('[data-crane-alert]').classList.contains('is-lost'));
  assert.equal(dom.window.document.querySelector('main > section').style.opacity, '0.5');
});

test('data-crane-images paints each block with its own image and sizes it from that image, cycling if there are fewer images than blocks', async () => {
  const markup = `
    <main class="page">
      <section data-js="crane-game" data-crane-storage-key="crane-images" data-crane-max-attempts="2" data-crane-images="/a.png,/b.png">
        <div data-crane-field>
          <div data-crane-carriage><div data-crane-held></div></div>
          <div data-crane-stack></div>
        </div>
        <button type="button" data-crane-drop>Lâcher le bloc</button>
        <p data-crane-status></p>
        <p data-crane-alert hidden></p>
      </section>
      <section id="crane-form-wrapper" hidden></section>
    </main>
  `;
  const dom = new JSDOM(`<!doctype html><body>${markup}</body>`, { url: 'http://localhost/' });
  dom.window.setTimeout = (callback) => { callback(); return 1; };
  // jsdom doesn't actually fetch/decode images, so stub a synchronous
  // `Image` that reports a different natural size per URL — a.png wide,
  // b.png tall — so the test can check each block gets its own shape, not
  // just its own picture.
  dom.window.Image = class {
    set src(value) {
      this._src = value;
      this.onload && this.onload();
    }
    get naturalWidth() { return this._src.includes('b.png') ? 40 : 80; }
    get naturalHeight() { return this._src.includes('b.png') ? 80 : 40; }
  };
  await loadCrane(dom);

  const held = dom.window.document.querySelector('[data-crane-held]');
  assert.match(held.style.backgroundImage, /a\.png/);
  assert.ok(parseFloat(held.style.width) > parseFloat(held.style.height)); // a.png is wide

  const button = dom.window.document.querySelector('[data-crane-drop]');
  button.click();
  const stacked = dom.window.document.querySelector('[data-crane-stack] [data-crane-block]');
  assert.match(stacked.style.backgroundImage, /a\.png/);
  assert.ok(stacked.classList.contains('has-image'));
  assert.match(held.style.backgroundImage, /b\.png/);
  // Regression: the held preview previously shared one size across every
  // block (taken from the first image only) — here b.png is tall, so the
  // next block's preview must be taller than it is wide, not stuck at
  // a.png's wide shape.
  assert.ok(parseFloat(held.style.height) > parseFloat(held.style.width));

  button.click();
  const secondBlock = dom.window.document.querySelectorAll('[data-crane-stack] [data-crane-block]')[1];
  assert.match(secondBlock.style.backgroundImage, /b\.png/);
  assert.ok(parseFloat(secondBlock.style.height) > parseFloat(secondBlock.style.width));
  assert.match(held.style.backgroundImage, /a\.png/); // cycles back
  assert.ok(parseFloat(held.style.width) > parseFloat(held.style.height));
});

test('the block size matches the image\'s exact aspect ratio, even outside a narrow range', async () => {
  const markup = `
    <main class="page">
      <section data-js="crane-game" data-crane-storage-key="crane-ratio" data-crane-max-attempts="2" data-crane-image="/tall.png">
        <div data-crane-field>
          <div data-crane-carriage><div data-crane-held></div></div>
          <div data-crane-stack></div>
        </div>
        <button type="button" data-crane-drop>Lâcher le bloc</button>
        <p data-crane-status></p>
        <p data-crane-alert hidden></p>
      </section>
      <section id="crane-form-wrapper" hidden></section>
    </main>
  `;
  const dom = new JSDOM(`<!doctype html><body>${markup}</body>`, { url: 'http://localhost/' });
  dom.window.setTimeout = (callback) => { callback(); return 1; };
  // A very tall, narrow source image (1:5 width/height) — well outside the
  // old [0.3, 3] clamp, which would have forced it no taller than 3.33x its
  // width instead of the true 5x.
  dom.window.Image = class {
    set src(_value) { this.onload && this.onload(); }
    get naturalWidth() { return 20; }
    get naturalHeight() { return 100; }
  };
  await loadCrane(dom);

  const held = dom.window.document.querySelector('[data-crane-held]');
  const width = parseFloat(held.style.width);
  const height = parseFloat(held.style.height);
  assert.ok(width > 0 && height > 0);
  assert.ok(Math.abs(height / width - 5) < 0.1, `expected the block's ratio to match the image's true 1:5 ratio, got ${width}x${height}`);
});

test('a tall stack that outgrows the field scrolls down instead of shrinking blocks or running out of room (preview only)', async () => {
  const markup = `
    <main class="page">
      <section data-js="crane-game" data-game-preview="true" data-crane-storage-key="crane-tall-stack" data-crane-max-attempts="2" data-crane-win-count="5" data-crane-image="/very-tall.png">
        <div data-crane-field style="height: 460px;">
          <div data-crane-base></div>
          <div data-crane-carriage><div data-crane-held></div></div>
          <div data-crane-stack></div>
        </div>
        <button type="button" data-crane-drop>Lâcher le bloc</button>
        <p data-crane-status></p>
        <p data-crane-alert hidden></p>
      </section>
      <section id="crane-form-wrapper" hidden></section>
    </main>
  `;
  const dom = new JSDOM(`<!doctype html><body>${markup}</body>`, { url: 'http://localhost/' });
  dom.window.setTimeout = (callback) => { callback(); return 1; };
  // A very tall, narrow image (1:4 width/height) — at the default 80px
  // block width, 5 stacked blocks would be far taller than the field.
  dom.window.Image = class {
    set src(_value) { this.onload && this.onload(); }
    get naturalWidth() { return 20; }
    get naturalHeight() { return 80; }
  };
  Object.defineProperty(dom.window.HTMLElement.prototype, 'clientHeight', { configurable: true, value: 460 });
  await loadCrane(dom);

  const held = dom.window.document.querySelector('[data-crane-held]');
  // Blocks keep their real aspect ratio/size — they're no longer shrunk to
  // squeeze a known total into the field.
  assert.ok(Math.abs(parseFloat(held.style.height) / parseFloat(held.style.width) - 4) < 0.1);

  const button = dom.window.document.querySelector('[data-crane-drop]');
  button.click(); // lands too high up (top 108 < 140) — triggers the first scroll
  dom.window.__flushCraneFrame();
  dom.window.__flushCraneFrame();
  button.click(); // would land at top -212 without scrolling — triggers a bigger one
  dom.window.__flushCraneFrame();
  dom.window.__flushCraneFrame();

  // Every block placed still wins — nothing was dropped or lost just
  // because the stack grew taller than the field.
  const blocks = Array.from(dom.window.document.querySelectorAll('[data-crane-stack] [data-crane-block]'));
  assert.equal(blocks.length, 2);
  // The first block's `top` is rewritten (synchronously, as part of
  // landing the second one) to follow the scroll — it must never go
  // negative (that's the original "clipped above the field" bug), even
  // though with blocks this tall it legitimately ends up scrolled below
  // the visible field, the same way an old block would disappear beneath
  // a real, ever-growing tower.
  const firstTop = parseFloat(blocks[0].style.top);
  assert.ok(firstTop >= 0, `expected the scrolled block never to be clipped above the field, got top ${firstTop}`);
  // The base scrolls down with the stack too, instead of staying pinned at
  // the bottom while the pile grows past it.
  const base = dom.window.document.querySelector('[data-crane-base]');
  assert.ok(parseFloat(base.style.bottom) < 0, `expected the base to have scrolled down, got bottom ${base.style.bottom}`);
});

test('a block lands clear of the carriage even once the stack has scrolled, instead of overlapping it after a handful of blocks (preview only)', async () => {
  const markup = `
    <main class="page">
      <section data-js="crane-game" data-game-preview="true" data-crane-storage-key="crane-no-overlap" data-crane-max-attempts="2" data-crane-win-count="20" data-crane-image="/crane.png">
        <div data-crane-field style="height: 600px;">
          <div data-crane-base></div>
          <div data-crane-carriage><div data-crane-held></div></div>
          <div data-crane-stack></div>
        </div>
        <button type="button" data-crane-drop>Lâcher le bloc</button>
        <p data-crane-status></p>
        <p data-crane-alert hidden></p>
      </section>
      <section id="crane-form-wrapper" hidden></section>
    </main>
  `;
  const dom = new JSDOM(`<!doctype html><body>${markup}</body>`, { url: 'http://localhost/' });
  dom.window.setTimeout = (callback) => { callback(); return 1; };
  // Roughly the real crane.png's own proportions at a size that lands a
  // handful of blocks before scrolling kicks in — matches the held
  // block's default 80px CSS width fallback (jsdom never actually lays
  // out `offsetWidth`) one-for-one, so the math below (minDropTop = 88 +
  // 106 + 20 = 214) is easy to follow.
  dom.window.Image = class {
    set src(_value) { this.onload && this.onload(); }
    get naturalWidth() { return 150; }
    get naturalHeight() { return 200; }
  };
  Object.defineProperty(dom.window.HTMLElement.prototype, 'clientHeight', { configurable: true, value: 600 });
  await loadCrane(dom);

  const button = dom.window.document.querySelector('[data-crane-drop]');
  // At these sizes, scrolling first kicks in around the 4th block —
  // the regression this guards against only ever showed up once scrolling
  // had started, so keep going well past that point.
  for (let i = 0; i < 8; i += 1) {
    button.click();
    dom.window.__flushCraneFrame();
    dom.window.__flushCraneFrame();
  }

  const blocks = Array.from(dom.window.document.querySelectorAll('[data-crane-stack] [data-crane-block]'));
  assert.equal(blocks.length, 8);
  // Every block whose `top` actually got (re)written by a later scroll —
  // all but the very last one, whose own transition never ran in this
  // mocked rAF — must stay below where it hangs off the carriage's cable
  // (88px) plus its own height plus clearance margins (crane clearance +
  // field-top margin). Before this fix, a fixed 140px minimum let
  // tall/wide blocks land overlapping (behind) the carriage once the stack
  // had scrolled, instead of visibly below it.
  const minDropTop = 88 + 106 + 20 + 40;
  blocks.slice(0, -1).forEach((block, index) => {
    const top = parseFloat(block.style.top);
    assert.ok(top >= minDropTop, `expected block ${index} to clear the carriage (top >= ${minDropTop}), got ${top}`);
  });
});

test('even a short block never lands close to the very top of the field, not just clear of the carriage', async () => {
  const markup = `
    <main class="page">
      <section data-js="crane-game" data-game-preview="true" data-crane-storage-key="crane-short-blocks" data-crane-max-attempts="2" data-crane-image="/short.png">
        <div data-crane-field style="height: 600px;">
          <div data-crane-base></div>
          <div data-crane-carriage><div data-crane-held></div></div>
          <div data-crane-stack></div>
        </div>
        <button type="button" data-crane-drop>Lâcher le bloc</button>
        <p data-crane-status></p>
        <p data-crane-alert hidden></p>
      </section>
      <section id="crane-form-wrapper" hidden></section>
    </main>
  `;
  const dom = new JSDOM(`<!doctype html><body>${markup}</body>`, { url: 'http://localhost/' });
  dom.window.setTimeout = (callback) => { callback(); return 1; };
  // A short, wide block — little height to add to `minDropTop`, so without
  // `FIELD_TOP_MARGIN_PX` it would otherwise land right up against the
  // field's own top edge (y = 0) once the scene has scrolled enough.
  dom.window.Image = class {
    set src(_value) { this.onload && this.onload(); }
    get naturalWidth() { return 150; }
    get naturalHeight() { return 10; }
  };
  Object.defineProperty(dom.window.HTMLElement.prototype, 'clientHeight', { configurable: true, value: 600 });
  await loadCrane(dom);

  const button = dom.window.document.querySelector('[data-crane-drop]');
  for (let i = 0; i < 10; i += 1) {
    button.click();
    dom.window.__flushCraneFrame();
    dom.window.__flushCraneFrame();
  }

  const blocks = Array.from(dom.window.document.querySelectorAll('[data-crane-stack] [data-crane-block]'));
  assert.equal(blocks.length, 10);
  // 88 (crane cable) + its own tiny height + 20 (crane clearance) + 40
  // (field-top margin) — the margin is what actually matters here, since
  // the block's own height barely moves the number at all.
  const minDropTop = 88 + Math.max(4, Math.floor(10 * (80 / 150))) + 20 + 40;
  blocks.slice(0, -1).forEach((block, index) => {
    const top = parseFloat(block.style.top);
    assert.ok(top >= minDropTop, `expected block ${index}'s top to clear the field's own top edge (top >= ${minDropTop}), got ${top}`);
  });
});

test('a gated day page (no data-game-preview) keeps the original shrink-to-fit behaviour and never scrolls the base — the new endless mechanics are preview-only', async () => {
  const markup = `
    <main class="page">
      <section data-js="crane-game" data-crane-storage-key="crane-day-like" data-crane-max-attempts="2" data-crane-win-count="5" data-crane-image="/very-tall.png">
        <div data-crane-field style="height: 460px;">
          <div data-crane-base></div>
          <div data-crane-carriage><div data-crane-held></div></div>
          <div data-crane-stack></div>
        </div>
        <button type="button" data-crane-drop>Lâcher le bloc</button>
        <p data-crane-status></p>
        <p data-crane-alert hidden></p>
      </section>
      <section id="crane-form-wrapper" hidden></section>
    </main>
  `;
  const dom = new JSDOM(`<!doctype html><body>${markup}</body>`, { url: 'http://localhost/' });
  dom.window.setTimeout = (callback) => { callback(); return 1; };
  // Same very tall, narrow image as the preview-only scroll test above —
  // at the unscaled size, 5 stacked blocks would be far taller than the
  // field, so this only passes if the original shrink-to-fit `scale`
  // reduction (restored for non-preview games) is still in effect.
  dom.window.Image = class {
    set src(_value) { this.onload && this.onload(); }
    get naturalWidth() { return 20; }
    get naturalHeight() { return 80; }
  };
  Object.defineProperty(dom.window.HTMLElement.prototype, 'clientHeight', { configurable: true, value: 460 });
  await loadCrane(dom);

  const held = dom.window.document.querySelector('[data-crane-held]');
  const height = parseFloat(held.style.height);
  assert.ok(height * 5 <= 460 - 32, `expected 5 blocks (${height}px each) to fit above the floor, total ${height * 5}`);

  const button = dom.window.document.querySelector('[data-crane-drop]');
  for (let i = 0; i < 5; i += 1) {
    button.click();
    dom.window.__flushCraneFrame();
    dom.window.__flushCraneFrame();
  }

  // Winning still works exactly as before, and the base never scrolled.
  assert.equal(dom.window.document.querySelector('#crane-form-wrapper').hidden, false);
  const base = dom.window.document.querySelector('[data-crane-base]');
  assert.equal(base.style.bottom, '', `expected a gated day page's base never to scroll, got bottom ${base.style.bottom}`);
});

test('the crane swings a little faster with every block placed in the preview, capped at a minimum period, and never speeds up on a gated day page', async () => {
  const previewMarkup = `
    <main class="page">
      <section data-js="crane-game" data-game-preview="true" data-crane-storage-key="crane-speedup" data-crane-max-attempts="2">
        <div data-crane-field>
          <div data-crane-carriage><div data-crane-held></div></div>
          <div data-crane-stack></div>
        </div>
        <button type="button" data-crane-drop>Lâcher le bloc</button>
        <p data-crane-status></p>
        <p data-crane-alert hidden></p>
      </section>
      <section id="crane-form-wrapper" hidden></section>
    </main>
  `;
  const dom = new JSDOM(`<!doctype html><body>${previewMarkup}</body>`, { url: 'http://localhost/' });
  dom.window.setTimeout = (callback) => { callback(); return 1; };
  await loadCrane(dom);

  const periods = [];
  dom.window.document.querySelector('[data-js="crane-game"]').addEventListener('crane-game:speed', (event) => {
    periods.push(event.detail.period);
  });

  const button = dom.window.document.querySelector('[data-crane-drop]');
  for (let i = 0; i < 30; i += 1) {
    button.click();
    dom.window.__flushCraneFrame();
    dom.window.__flushCraneFrame();
  }

  assert.equal(periods.length, 30);
  // Strictly decreasing (or flat once the floor is hit) — never speeds
  // back up.
  for (let i = 1; i < periods.length; i += 1) {
    assert.ok(periods[i] <= periods[i - 1], `expected period ${i} (${periods[i]}) not to exceed period ${i - 1} (${periods[i - 1]})`);
  }
  assert.ok(periods[0] < 1400, `expected the very first block to already speed things up, got ${periods[0]}`);
  // 30 blocks at 4% faster each time easily reaches the floor (1400 *
  // 0.96^30 ≈ 420, below SWAY_PERIOD_MIN_MS's 500).
  assert.equal(periods[periods.length - 1], 500);
});

test('a gated day page never speeds the crane up, even across many placed blocks', async () => {
  const dom = new JSDOM(`<!doctype html><body>${craneMarkup({ storageKey: 'crane-no-speedup', maxAttempts: 2 })}</body>`, { url: 'http://localhost/' });
  dom.window.setTimeout = (callback) => { callback(); return 1; };
  await loadCrane(dom);

  let sawSpeedEvent = false;
  dom.window.document.querySelector('[data-js="crane-game"]').addEventListener('crane-game:speed', () => {
    sawSpeedEvent = true;
  });

  const button = dom.window.document.querySelector('[data-crane-drop]');
  for (let i = 0; i < 5; i += 1) {
    button.click();
    dom.window.__flushCraneFrame();
    dom.window.__flushCraneFrame();
  }

  assert.equal(sawSpeedEvent, false, 'a gated day page should never emit crane-game:speed');
});

test('the carriage width matches the block width, so a narrower (or shrunk) image block stays centered under it', async () => {
  const markup = `
    <main class="page">
      <section data-js="crane-game" data-crane-storage-key="crane-carriage" data-crane-max-attempts="2" data-crane-image="/very-tall.png">
        <div data-crane-field style="height: 460px;">
          <div data-crane-carriage><div data-crane-held></div></div>
          <div data-crane-stack></div>
        </div>
        <button type="button" data-crane-drop>Lâcher le bloc</button>
        <p data-crane-status></p>
        <p data-crane-alert hidden></p>
      </section>
      <section id="crane-form-wrapper" hidden></section>
    </main>
  `;
  const dom = new JSDOM(`<!doctype html><body>${markup}</body>`, { url: 'http://localhost/' });
  dom.window.setTimeout = (callback) => { callback(); return 1; };
  dom.window.Image = class {
    set src(_value) { this.onload && this.onload(); }
    get naturalWidth() { return 20; }
    get naturalHeight() { return 80; }
  };
  Object.defineProperty(dom.window.HTMLElement.prototype, 'clientHeight', { configurable: true, value: 460 });
  await loadCrane(dom);

  const held = dom.window.document.querySelector('[data-crane-held]');
  const carriage = dom.window.document.querySelector('[data-crane-carriage]');
  assert.equal(carriage.style.width, held.style.width);
});

test('a previewed (game-preview) crane keeps going past the usual win count instead of stopping, and remembers a record', async () => {
  const markup = `
    <main class="page">
      <section data-js="crane-game" data-game-preview="true" data-crane-storage-key="crane-preview-record" data-crane-max-attempts="2" data-crane-win-count="2">
        <div data-crane-field>
          <div data-crane-carriage><div data-crane-held></div></div>
          <div data-crane-stack></div>
        </div>
        <button type="button" data-crane-drop>Lâcher le bloc</button>
        <p data-crane-status></p>
        <p data-crane-alert hidden></p>
      </section>
      <section id="crane-form-wrapper" hidden></section>
    </main>
  `;
  const dom = new JSDOM(`<!doctype html><body>${markup}</body>`, { url: 'http://localhost/' });
  dom.window.setTimeout = (callback) => { callback(); return 1; };
  await loadCrane(dom);

  const button = dom.window.document.querySelector('[data-crane-drop]');
  for (let i = 0; i < 3; i += 1) button.click(); // past the configured win-count of 2

  // No win form, no "won" class — the game never stopped for the cap.
  assert.equal(dom.window.document.querySelector('#crane-form-wrapper').hidden, true);
  assert.equal(dom.window.document.querySelector('section[data-js="crane-game"]').classList.contains('is-won'), false);
  assert.equal(dom.window.document.querySelectorAll('[data-crane-stack] [data-crane-block]').length, 3);
  assert.match(dom.window.document.querySelector('[data-crane-status]').textContent, /3 jeux empilés — record : 3/);

  const { SiteCookie } = await import('../src/js/site-cookie.js');
  assert.equal(SiteCookie.get('crane-preview-record-record'), 3);
});

test('day 12-08 provides a gated crane claim form and registers the game assets', () => {
  const form = require('../config/forms.js').day1208;
  assert.equal(form.page, '12-08');
  assert.equal(form.victoryAward, 'A');
  assert.equal(form.redirectToVictory, true);
  // No name field: winning the crane game alone claims the victory, no
  // player input required.
  assert.deepEqual(form.fields, []);

  const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  const page = read('views/pages/days/12-08.hbs');
  assert.match(page, /data-js="crane-game"/);
  assert.match(page, /id="crane"[^}]*form=formsByName\.day1208/);
  assert.match(read('src/js/main-entry.js'), /import '\.\/crane-game\.js'/);
  assert.match(read('scss/main.scss'), /@use 'components\/crane-game'/);
});
