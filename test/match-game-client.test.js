const { test } = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');

// Note: match-game.js draws its lines using getBoundingClientRect(), which
// jsdom doesn't lay out realistically — elements report zero size/position.
// That's fine for these tests: they only assert on classes/attributes the
// click handlers set, not on the (meaningless, in jsdom) line coordinates.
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

function click(dom, el) {
  el.dispatchEvent(
    Object.assign(new dom.window.Event('click', { bubbles: true }), {
      clientX: 0,
      clientY: 0,
    })
  );
}

function select(dom, leftCard) {
  click(dom, leftCard);
}

function match(dom, leftCard, rightCard) {
  click(dom, leftCard);
  click(dom, rightCard);
}

test('the drag line is hidden once a left image is selected then deselected', async () => {
  const dom = await setup(matchMarkup({ storageKey: 'match-release-away' }));

  const left = dom.window.document.querySelector('.match-game__card--left[data-key="1"]');
  select(dom, left);
  select(dom, left); // clicking the same left image again cancels the selection

  const dragLine = dom.window.document.querySelector('.match-game__line--drag');
  assert.ok(dragLine.hasAttribute('hidden'));
  assert.ok(!left.classList.contains('is-dragging'));
});

test('selecting a different left image replaces the pending selection', async () => {
  const dom = await setup(matchMarkup({ storageKey: 'match-switch' }));

  const left1 = dom.window.document.querySelector('.match-game__card--left[data-key="1"]');
  const left2 = dom.window.document.querySelector('.match-game__card--left[data-key="2"]');
  select(dom, left1);
  select(dom, left2);

  assert.ok(!left1.classList.contains('is-dragging'));
  assert.ok(left2.classList.contains('is-dragging'));

  const dragLine = dom.window.document.querySelector('.match-game__line--drag');
  assert.ok(!dragLine.hasAttribute('hidden'));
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

test('clicking a left image then its matching right image solves the pair', async () => {
  const dom = await setup(matchMarkup({ storageKey: 'match-correct' }));

  const left = dom.window.document.querySelector('.match-game__card--left[data-key="1"]');
  const right = dom.window.document.querySelector('.match-game__card--right[data-key="1"]');
  match(dom, left, right);

  assert.ok(left.classList.contains('is-solved'));
  assert.ok(right.classList.contains('is-solved'));

  const line = dom.window.document.querySelector('.match-game__line--solved');
  assert.ok(line);
});

test('clicking a left image then the wrong right image counts as an error, without showing an alert banner', async () => {
  const dom = await setup(matchMarkup({ storageKey: 'match-wrong' }));

  const left = dom.window.document.querySelector('.match-game__card--left[data-key="1"]');
  const wrongRight = dom.window.document.querySelector('.match-game__card--right[data-key="2"]');
  match(dom, left, wrongRight);

  assert.ok(!left.classList.contains('is-solved'));
  assert.ok(!wrongRight.classList.contains('is-solved'));

  const alertEl = dom.window.document.querySelector('[data-match-alert]');
  assert.equal(alertEl.hidden, true);

  const status = dom.window.document.querySelector('[data-match-status]');
  assert.match(status.textContent, /Mauvaise association/);
});

test('a wrong match stays marked for 1 second, then clears automatically', async () => {
  const { mock } = require('node:test');
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const dom = await setup(matchMarkup({ storageKey: 'match-wrong-stays' }));

    const left = dom.window.document.querySelector('.match-game__card--left[data-key="1"]');
    const wrongRight = dom.window.document.querySelector('.match-game__card--right[data-key="2"]');
    match(dom, left, wrongRight);

    assert.ok(left.classList.contains('is-wrong'));
    assert.ok(wrongRight.classList.contains('is-wrong'));

    mock.timers.tick(999);
    assert.ok(left.classList.contains('is-wrong'));
    assert.ok(wrongRight.classList.contains('is-wrong'));

    mock.timers.tick(1);
    assert.ok(!left.classList.contains('is-wrong'));
    assert.ok(!wrongRight.classList.contains('is-wrong'));
  } finally {
    mock.timers.reset();
  }
});

test('re-clicking a still-wrong card clears its mark immediately, without waiting out the timeout', async () => {
  const dom = await setup(matchMarkup({ storageKey: 'match-wrong-reclick' }));

  const left = dom.window.document.querySelector('.match-game__card--left[data-key="1"]');
  const wrongRight = dom.window.document.querySelector('.match-game__card--right[data-key="2"]');
  match(dom, left, wrongRight);

  assert.ok(left.classList.contains('is-wrong'));

  click(dom, left);
  assert.ok(!left.classList.contains('is-wrong'));
  assert.ok(left.classList.contains('is-dragging'));
});

test('clicking a right image first selects it, and clicking its matching left image solves the pair', async () => {
  const dom = await setup(matchMarkup({ storageKey: 'match-right-first' }));

  const left = dom.window.document.querySelector('.match-game__card--left[data-key="1"]');
  const right = dom.window.document.querySelector('.match-game__card--right[data-key="1"]');
  click(dom, right);
  assert.ok(right.classList.contains('is-dragging'));

  click(dom, left);
  assert.ok(left.classList.contains('is-solved'));
  assert.ok(right.classList.contains('is-solved'));
});

test('the game is lost after the configured number of errors', async () => {
  const markup = matchMarkup({ storageKey: 'match-lose' });
  const html = markup.replace('data-js="match-game"', 'data-js="match-game" data-match-max-errors="1"');
  const { mock } = require('node:test');
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const dom = await setup(html);

    const left = dom.window.document.querySelector('.match-game__card--left[data-key="1"]');
    const wrongRight = dom.window.document.querySelector('.match-game__card--right[data-key="2"]');
    match(dom, left, wrongRight);

    const status = dom.window.document.querySelector('[data-match-status]');
    assert.match(status.textContent, /Perdu/);

    // The cards don't lock immediately — see onLose()'s comment — so the
    // final wrong pair stays visibly marked for a couple of seconds before
    // the page locks and navigates away.
    mock.timers.tick(2000);

    const cards = [...dom.window.document.querySelectorAll('.match-game__card')];
    assert.ok(cards.every((el) => el.classList.contains('is-locked')));
  } finally {
    mock.timers.reset();
  }
});
