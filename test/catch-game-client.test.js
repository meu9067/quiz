const { test } = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');

async function loadCatch(dom) {
  await new Promise((resolve) => {
    dom.window.document.addEventListener('DOMContentLoaded', () => resolve(), { once: true });
  });
  global.window = dom.window;
  global.document = dom.window.document;
  global.location = dom.window.location;
  global.CustomEvent = dom.window.CustomEvent;
  global.requestAnimationFrame = () => 0;
  global.cancelAnimationFrame = () => {};
  const { initCatchGame } = await import(`../src/js/catch-game.js?t=${Date.now()}-${Math.random()}`);
  initCatchGame();
}

// Note: catch-game.js's gameplay (falling items, bag collisions) is driven
// by a requestAnimationFrame loop built on real field/bag pixel sizes,
// which jsdom doesn't lay out — so those paths aren't covered here. This
// test sticks to the one path that's plain DOM/cookie logic: a game already
// lost on a previous visit staying locked on load.
function catchMarkup({ storageKey = 'catch-test' } = {}) {
  return `
    <main class="page">
      <section data-js="catch-game" data-catch-storage-key="${storageKey}">
        <button type="button" data-catch-start>Commencer</button>
        <div data-catch-field>
          <div data-catch-bag><img src="/images/candies/box.png" width="973" height="678" alt="Sac"></div>
        </div>
        <p data-catch-status></p>
        <div data-catch-images hidden>
          <img src="/images/candies/candies1.png" data-key="candy-1" data-catch-valid="true" width="177" height="202" alt="Bonbon">
          <img src="/images/candies/charcoal1.png" data-key="charcoal-1" data-catch-valid="false" width="1290" height="1287" alt="Charbon">
        </div>
      </section>
    </main>
  `;
}

test('a game already lost on a previous visit stays locked on load', async () => {
  const markup = catchMarkup({ storageKey: 'catch-already-lost' });
  const seedHtml = `<!DOCTYPE html><html><body>${markup}</body></html>`;
  const seedDom = new JSDOM(seedHtml, { runScripts: 'dangerously', url: 'http://localhost/' });
  global.document = seedDom.window.document;
  const { SiteCookie } = await import('../src/js/site-cookie.js');
  SiteCookie.setGame('catch-already-lost', { date: '01-01', failed: true });
  const cookie = seedDom.window.document.cookie;

  const html = `<!DOCTYPE html><html><body>${markup}</body></html>`;
  const dom = new JSDOM(html, { runScripts: 'dangerously', url: 'http://localhost/' });
  dom.window.document.cookie = cookie;
  await loadCatch(dom);

  const status = dom.window.document.querySelector('[data-catch-status]');
  assert.match(status.textContent, /déjà perdu/);

  const field = dom.window.document.querySelector('[data-catch-field]');
  assert.ok(field.classList.contains('is-locked'));

  const startButton = dom.window.document.querySelector('[data-catch-start]');
  assert.equal(startButton.disabled, true);

  const section = dom.window.document.querySelector('main > section');
  assert.equal(section.style.opacity, '0.5');
});

test('clicking the start button kicks off the run and shows the playing state', async () => {
  const markup = catchMarkup({ storageKey: 'catch-start-test' });
  const html = `<!DOCTYPE html><html><body>${markup}</body></html>`;
  const dom = new JSDOM(html, { runScripts: 'dangerously', url: 'http://localhost/' });
  await loadCatch(dom);

  const status = dom.window.document.querySelector('[data-catch-status]');
  assert.match(status.textContent, /Attrape un maximum de bonbons/);
  assert.match(status.textContent, /Record : 0 bonbon/);

  const startButton = dom.window.document.querySelector('[data-catch-start]');
  startButton.click();

  assert.equal(startButton.hidden, true);

  const field = dom.window.document.querySelector('[data-catch-field]');
  assert.ok(field.classList.contains('is-playing'));
});

test("the bag is sized from its own image's real proportions, not stretched into a square", async () => {
  const markup = catchMarkup({ storageKey: 'catch-bag-size-test' });
  const html = `<!DOCTYPE html><html><body>${markup}</body></html>`;
  const dom = new JSDOM(html, { runScripts: 'dangerously', url: 'http://localhost/' });
  await loadCatch(dom);

  const bag = dom.window.document.querySelector('[data-catch-bag]');
  const width = parseFloat(bag.style.width);
  const height = parseFloat(bag.style.height);

  assert.equal(width, 120); // BAG_MAX_SIZE — the box image (973x678) is wider than tall
  assert.ok(Math.abs(width / height - 973 / 678) < 0.01);
});
