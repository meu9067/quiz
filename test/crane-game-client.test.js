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
  const { initCraneGame } = await import(`../src/js/crane-game.js?t=${Date.now()}-${Math.random()}`);
  initCraneGame();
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
