const { test } = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');

// Note: fishing-game.js's win/loss paths are driven by click coordinates
// matched against getBoundingClientRect() of animated fish, which jsdom
// doesn't lay out or animate realistically — so those paths aren't covered
// here. This test sticks to the one path that's plain DOM/cookie logic: a
// game already lost on a previous visit staying locked on load.
function fishingMarkup({ storageKey = 'fishing-test' } = {}) {
  return `
    <main class="page">
      <section data-js="fishing-game" data-fishing-storage-key="${storageKey}">
        <div data-fishing-field>
          <div data-fishing-catches></div>
          <div data-fishing-lane></div>
          <div data-fishing-hook>
            <span data-fishing-hook-line></span>
            <span data-fishing-hook-dot></span>
          </div>
        </div>
        <p data-fishing-status></p>
        <div data-fishing-images hidden>
          <img src="/images/picture-quiz/quiz-image1.png" data-key="good-1" data-fishing-valid="true">
          <img src="/images/memory/memory1.png" data-key="bad-1" data-fishing-valid="false">
        </div>
      </section>
    </main>
  `;
}

test('a game already lost on a previous visit stays locked on load', async () => {
  const markup = fishingMarkup({ storageKey: 'fishing-already-lost' });
  const seedHtml = `<!DOCTYPE html><html><body>${markup}</body></html>`;
  const seedDom = new JSDOM(seedHtml, { runScripts: 'dangerously', url: 'http://localhost/' });
  global.document = seedDom.window.document;
  const { SiteCookie } = await import('../src/js/site-cookie.js');
  SiteCookie.setGame('fishing-already-lost', { date: '01-01', failed: true });
  const cookie = seedDom.window.document.cookie;

  const html = `<!DOCTYPE html><html><body>${markup}</body></html>`;
  const dom = new JSDOM(html, { runScripts: 'dangerously', url: 'http://localhost/' });
  dom.window.document.cookie = cookie;
  await new Promise((resolve) => {
    dom.window.document.addEventListener('DOMContentLoaded', () => resolve(), { once: true });
  });

  global.window = dom.window;
  global.document = dom.window.document;
  global.location = dom.window.location;
  global.CustomEvent = dom.window.CustomEvent;
  const { initFishingGame } = await import(`../src/js/fishing-game.js?t=${Date.now()}-${Math.random()}`);
  initFishingGame();

  const status = dom.window.document.querySelector('[data-fishing-status]');
  assert.match(status.textContent, /déjà perdu/);

  const fish = [...dom.window.document.querySelectorAll('.fishing-fish')];
  assert.ok(fish.length > 0);
  assert.ok(fish.every((el) => el.classList.contains('is-locked')));

  const section = dom.window.document.querySelector('main > section');
  assert.equal(section.style.opacity, '0.5');
});

test('every fish is drawn from the declared pool and starts unlocked', async () => {
  const markup = fishingMarkup({ storageKey: 'fishing-fresh' });
  const html = `<!DOCTYPE html><html><body>${markup}</body></html>`;
  const dom = new JSDOM(html, { runScripts: 'dangerously', url: 'http://localhost/' });
  await new Promise((resolve) => {
    dom.window.document.addEventListener('DOMContentLoaded', () => resolve(), { once: true });
  });

  global.window = dom.window;
  global.document = dom.window.document;
  global.location = dom.window.location;
  global.CustomEvent = dom.window.CustomEvent;
  const { initFishingGame } = await import(`../src/js/fishing-game.js?t=${Date.now()}-${Math.random()}`);
  initFishingGame();

  const status = dom.window.document.querySelector('[data-fishing-status]');
  assert.match(status.textContent, /Attrape les 1 bons poissons/);

  const fish = [...dom.window.document.querySelectorAll('.fishing-fish')];
  assert.equal(fish.length, 4);
  assert.ok(fish.every((el) => el.classList.contains('is-locked') === false));
  assert.ok(fish.every((el) => ['good-1', 'bad-1'].includes(el.dataset.key)));
});

test('the status line always shows how many fish are still missing and how many mistakes have been made', async () => {
  const markup = fishingMarkup({ storageKey: 'fishing-status-counts' });
  const html = `<!DOCTYPE html><html><body>${markup}</body></html>`;
  const dom = new JSDOM(html, { runScripts: 'dangerously', url: 'http://localhost/' });
  await new Promise((resolve) => {
    dom.window.document.addEventListener('DOMContentLoaded', () => resolve(), { once: true });
  });

  global.window = dom.window;
  global.document = dom.window.document;
  global.location = dom.window.location;
  global.CustomEvent = dom.window.CustomEvent;
  const { initFishingGame } = await import(`../src/js/fishing-game.js?t=${Date.now()}-${Math.random()}`);
  initFishingGame();

  const status = dom.window.document.querySelector('[data-fishing-status]');
  assert.match(status.textContent, /Il manque 1 poisson, tu as fait 0 erreur sur 3\./);
});
