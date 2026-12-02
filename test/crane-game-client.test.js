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
  global.requestAnimationFrame = (callback) => { dom.window.__craneFrame = callback; return 1; };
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
  dom.window.__craneFrame(900); // the held block has drifted far from the stack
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
  dom.window.__craneFrame(900);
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

test('the block width shrinks so 5 blocks of a tall image still fit above the floor', async () => {
  const markup = `
    <main class="page">
      <section data-js="crane-game" data-crane-storage-key="crane-tall-stack" data-crane-max-attempts="2" data-crane-image="/very-tall.png">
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
  const width = parseFloat(held.style.width);
  const height = parseFloat(held.style.height);
  // 5 blocks at the unscaled height would total ~5 * (80 * 4) = 1600px —
  // far more than the field's ~460px. Scaled down, the full stack must fit
  // above the floor.
  assert.ok(height * 5 <= 460 - 32, `expected 5 blocks (${height}px each) to fit above the floor, total ${height * 5}`);
  assert.ok(width > 0 && height > 0);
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

test('day 11-13 provides a gated crane claim form and registers the game assets', () => {
  const form = require('../config/forms.js').dayFlappy1113;
  assert.equal(form.page, '11-13');
  assert.equal(form.victoryAward, 'G');
  assert.equal(form.redirectToVictory, true);
  // No name field: winning the crane game alone claims the victory, no
  // player input required.
  assert.deepEqual(form.fields, []);

  const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  const page = read('views/pages/days/11-13.hbs');
  assert.match(page, /data-js="crane-game"/);
  assert.match(page, /id="crane"[^}]*form=formsByName\.dayFlappy1113/);
  assert.match(read('src/js/main-entry.js'), /import '\.\/crane-game\.js'/);
  assert.match(read('scss/main.scss'), /@use 'components\/crane-game'/);
});
