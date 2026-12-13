const { test } = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');

// Note: match-game.js's drag-and-drop is driven by getBoundingClientRect()
// and elementsFromPoint(), neither of which jsdom lays out realistically.
// Tests that need a drop target stub elementsFromPoint() directly rather
// than relying on real layout/coordinates.
function matchMarkup({ storageKey = 'match-test', pairs = defaultPairs() } = {}) {
  const pairsHtml = pairs
    .map(
      (pair) =>
        `<div data-key="${pair.key}" data-left-src="${pair.leftSrc}" data-right-src="${pair.rightSrc}"></div>`
    )
    .join('');

  return `
    <main class="page">
      <section data-js="match-game" data-match-storage-key="${storageKey}">
        <p data-match-status></p>
        <p data-match-alert hidden></p>
        <div data-match-board>
          <div data-match-left></div>
          <div data-match-right></div>
        </div>
        <div data-match-pairs hidden>${pairsHtml}</div>
      </section>
    </main>
  `;
}

function defaultPairs() {
  return [
    { key: '1', leftSrc: '/images/picture-quiz/quiz-image1.png', rightSrc: '/images/fishing/bait1.png' },
    { key: '2', leftSrc: '/images/picture-quiz/quiz-image2.png', rightSrc: '/images/fishing/bait2.png' },
  ];
}

async function setup(markup) {
  const html = `<!DOCTYPE html><html><body>${markup}</body></html>`;
  const dom = new JSDOM(html, { runScripts: 'dangerously', url: 'http://localhost/' });
  await new Promise((resolve) => {
    dom.window.document.addEventListener('DOMContentLoaded', () => resolve(), { once: true });
  });

  global.window = dom.window;
  global.document = dom.window.document;
  global.location = dom.window.location;
  global.CustomEvent = dom.window.CustomEvent;
  const { initMatchGame } = await import(`../src/js/match-game.js?t=${Date.now()}-${Math.random()}`);
  initMatchGame();

  return dom;
}

function drag(dom, leftCard, dropTarget) {
  // Stub elementsFromPoint for the duration of this drag so onPointerDown's
  // lookup of the element under the pointer-up finds dropTarget, the same
  // way a real drop would via the browser's hit-testing.
  dom.window.document.elementsFromPoint = () => (dropTarget ? [dropTarget] : []);

  leftCard.dispatchEvent(
    Object.assign(new dom.window.Event('pointerdown', { bubbles: true }), {
      clientX: 0,
      clientY: 0,
      pointerId: 1,
    })
  );
  dom.window.dispatchEvent(
    Object.assign(new dom.window.Event('pointerup', { bubbles: true }), {
      clientX: 0,
      clientY: 0,
      pointerId: 1,
    })
  );
}

test('the drag line is hidden once the pointer is released, even away from a target', async () => {
  const dom = await setup(matchMarkup({ storageKey: 'match-release-away' }));

  const left = dom.window.document.querySelector('.match-game__card--left[data-key="1"]');
  drag(dom, left, null);

  const dragLine = dom.window.document.querySelector('.match-game__line--drag');
  assert.ok(dragLine.hasAttribute('hidden'));
  assert.ok(!left.classList.contains('is-dragging'));
});

test('releasing the pointer outside the window (pointercancel) also hides the drag line', async () => {
  const dom = await setup(matchMarkup({ storageKey: 'match-cancel' }));

  const left = dom.window.document.querySelector('.match-game__card--left[data-key="1"]');
  dom.window.document.elementsFromPoint = () => [];
  left.dispatchEvent(
    Object.assign(new dom.window.Event('pointerdown', { bubbles: true }), {
      clientX: 0,
      clientY: 0,
      pointerId: 1,
    })
  );
  left.dispatchEvent(
    Object.assign(new dom.window.Event('pointercancel', { bubbles: true }), {
      clientX: 0,
      clientY: 0,
      pointerId: 1,
    })
  );

  const dragLine = dom.window.document.querySelector('.match-game__line--drag');
  assert.ok(dragLine.hasAttribute('hidden'));
  assert.ok(!left.classList.contains('is-dragging'));
});

test('a game already lost on a previous visit stays locked on load', async () => {
  const markup = matchMarkup({ storageKey: 'match-already-lost' });
  const seedDom = new JSDOM(`<!DOCTYPE html><html><body>${markup}</body></html>`, {
    runScripts: 'dangerously',
    url: 'http://localhost/',
  });
  global.document = seedDom.window.document;
  const { SiteCookie } = await import('../src/js/site-cookie.js');
  SiteCookie.setGame('match-already-lost', { date: '01-01', failed: true });
  const cookie = seedDom.window.document.cookie;

  const dom = new JSDOM(`<!DOCTYPE html><html><body>${markup}</body></html>`, {
    runScripts: 'dangerously',
    url: 'http://localhost/',
  });
  dom.window.document.cookie = cookie;
  await new Promise((resolve) => {
    dom.window.document.addEventListener('DOMContentLoaded', () => resolve(), { once: true });
  });

  global.window = dom.window;
  global.document = dom.window.document;
  global.location = dom.window.location;
  global.CustomEvent = dom.window.CustomEvent;
  const { initMatchGame } = await import(`../src/js/match-game.js?t=${Date.now()}-${Math.random()}`);
  initMatchGame();

  const status = dom.window.document.querySelector('[data-match-status]');
  assert.match(status.textContent, /déjà perdu/);

  const cards = [...dom.window.document.querySelectorAll('.match-game__card')];
  assert.ok(cards.length > 0);
  assert.ok(cards.every((el) => el.classList.contains('is-locked')));
});

test('card images are not natively draggable, so the mouse only ever drags our own line', async () => {
  const dom = await setup(matchMarkup({ storageKey: 'match-no-native-drag' }));

  const images = [...dom.window.document.querySelectorAll('.match-game__image')];
  assert.ok(images.length > 0);
  assert.ok(images.every((img) => img.getAttribute('draggable') === 'false'));

  const left = dom.window.document.querySelector('.match-game__card--left[data-key="1"]');
  const dragstart = new dom.window.Event('dragstart', { bubbles: true, cancelable: true });
  left.dispatchEvent(dragstart);
  assert.ok(dragstart.defaultPrevented);
});

test('both columns are built from the declared pairs and start unlocked', async () => {
  const dom = await setup(matchMarkup({ storageKey: 'match-fresh' }));

  const left = [...dom.window.document.querySelectorAll('.match-game__card--left')];
  const right = [...dom.window.document.querySelectorAll('.match-game__card--right')];
  assert.equal(left.length, 2);
  assert.equal(right.length, 2);
  assert.ok(left.every((el) => !el.classList.contains('is-locked')));
  assert.deepEqual(left.map((el) => el.dataset.key).sort(), ['1', '2']);
  assert.deepEqual(right.map((el) => el.dataset.key).sort(), ['1', '2']);
});

test('dragging a left image onto its matching right image solves the pair', async () => {
  const dom = await setup(matchMarkup({ storageKey: 'match-correct' }));

  const left = dom.window.document.querySelector('.match-game__card--left[data-key="1"]');
  const right = dom.window.document.querySelector('.match-game__card--right[data-key="1"]');
  drag(dom, left, right);

  assert.ok(left.classList.contains('is-solved'));
  assert.ok(right.classList.contains('is-solved'));

  const line = dom.window.document.querySelector('.match-game__line--solved');
  assert.ok(line);
});

test('dragging a left image onto the wrong right image counts as an error and shows the alert', async () => {
  const dom = await setup(matchMarkup({ storageKey: 'match-wrong' }));

  const left = dom.window.document.querySelector('.match-game__card--left[data-key="1"]');
  const wrongRight = dom.window.document.querySelector('.match-game__card--right[data-key="2"]');
  drag(dom, left, wrongRight);

  assert.ok(!left.classList.contains('is-solved'));
  assert.ok(!wrongRight.classList.contains('is-solved'));

  const alertEl = dom.window.document.querySelector('[data-match-alert]');
  assert.equal(alertEl.hidden, false);

  const status = dom.window.document.querySelector('[data-match-status]');
  assert.match(status.textContent, /Mauvaise association/);
});

test('the game is lost after the configured number of errors', async () => {
  const markup = matchMarkup({ storageKey: 'match-lose' });
  const html = markup.replace('data-js="match-game"', 'data-js="match-game" data-match-max-errors="1"');
  const dom = await setup(html);

  const left = dom.window.document.querySelector('.match-game__card--left[data-key="1"]');
  const wrongRight = dom.window.document.querySelector('.match-game__card--right[data-key="2"]');
  drag(dom, left, wrongRight);

  const status = dom.window.document.querySelector('[data-match-status]');
  assert.match(status.textContent, /Perdu/);

  const cards = [...dom.window.document.querySelectorAll('.match-game__card')];
  assert.ok(cards.every((el) => el.classList.contains('is-locked')));
});
