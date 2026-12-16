const { test } = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');

function hangmanMarkup({ word = 'CAT', maxMistakes = 2, storageKey = 'hangman-test', customWord = false } = {}) {
  return `
    <main class="page">
      <section
        data-js="hangman-game"
        data-hangman-word="${word}"
        data-hangman-max-mistakes="${maxMistakes}"
        data-hangman-storage-key="${storageKey}"
      >
        <p data-hangman-word-display></p>
        <div data-hangman-keyboard></div>
        <p data-hangman-status></p>
        <p data-hangman-clue>INDICE : Boisson</p>
        ${
          customWord
            ? `
        <div data-hangman-custom-word>
          <button type="button" data-hangman-custom-word-trigger>Proposer un mot</button>
          <div data-hangman-custom-word-modal hidden>
            <form data-hangman-custom-word-form>
              <input type="text" data-hangman-custom-word-input>
              <input type="text" data-hangman-custom-word-clue-input>
              <button type="button" data-hangman-custom-word-cancel>Annuler</button>
              <button type="submit" data-hangman-custom-word-submit disabled>Jouer</button>
            </form>
          </div>
        </div>
        `
            : ''
        }
      </section>
      <section id="hangman-form-wrapper" hidden><p>win form</p></section>
    </main>
  `;
}

// Builds a fresh document and initializes the real game module against it.
async function renderHangman(markup, cookie) {
  const html = `<!DOCTYPE html><html><body data-test-date-override="">${markup}</body></html>`;
  const dom = new JSDOM(html, { runScripts: 'dangerously', url: 'http://localhost/' });
  if (cookie) dom.window.document.cookie = cookie;

  await new Promise((resolve) => {
    dom.window.document.addEventListener('DOMContentLoaded', () => resolve(), { once: true });
  });

  global.window = dom.window;
  global.document = dom.window.document;
  global.location = dom.window.location;
  global.CustomEvent = dom.window.CustomEvent;
  const { initHangmanGame } = await import(`../src/js/hangman-game.js?t=${Date.now()}-${Math.random()}`);
  initHangmanGame();

  return dom;
}

function guess(dom, letter) {
  const keyboard = dom.window.document.querySelector('[data-hangman-keyboard]');
  const btn = [...keyboard.querySelectorAll('button')].find((b) => b.textContent === letter);
  btn.click();
}

test('guessing every letter wins and reveals the win form', async () => {
  const dom = await renderHangman(hangmanMarkup({ word: 'CAT' }));

  'CAT'.split('').forEach((letter) => guess(dom, letter));

  // onWin() no longer sets its own status message (the word display and the
  // revealed win form already make the win obvious) — so check the keyboard
  // is disabled and the win form is revealed, rather than status text.
  const keyboard = dom.window.document.querySelector('[data-hangman-keyboard]');
  assert.ok([...keyboard.querySelectorAll('button')].every((btn) => btn.disabled));

  const formWrapper = dom.window.document.getElementById('hangman-form-wrapper');
  assert.equal(formWrapper.hidden, false);
});

test('running out of mistakes loses, records the cookie, and dims the page', async () => {
  const dom = await renderHangman(hangmanMarkup({ word: 'CAT', maxMistakes: 2, storageKey: 'hangman-lose-test' }));

  guess(dom, 'X');
  guess(dom, 'Y');

  await new Promise((resolve) => dom.window.setTimeout(resolve, 1000));

  const status = dom.window.document.querySelector('[data-hangman-status]');
  assert.match(status.textContent, /Perdu/);

  const { SiteCookie } = await import('../src/js/site-cookie.js');
  const saved = SiteCookie.getGame('hangman-lose-test');
  assert.ok(saved && saved.failed === true);

  const section = dom.window.document.querySelector('main > section');
  assert.equal(section.style.opacity, '0.5');
});

test('a game already lost on a previous visit stays locked and dimmed on load', async () => {
  const markup = hangmanMarkup({ word: 'CAT', storageKey: 'hangman-already-lost' });
  const seedHtml = `<!DOCTYPE html><html><body data-test-date-override="">${markup}</body></html>`;
  const seedDom = new JSDOM(seedHtml, { runScripts: 'dangerously', url: 'http://localhost/' });
  global.document = seedDom.window.document;
  const { SiteCookie } = await import('../src/js/site-cookie.js');
  SiteCookie.setGame('hangman-already-lost', { date: '01-01', failed: true });
  const cookie = seedDom.window.document.cookie;

  const dom = await renderHangman(markup, cookie);

  const status = dom.window.document.querySelector('[data-hangman-status]');
  assert.match(status.textContent, /déjà perdu/);

  const section = dom.window.document.querySelector('main > section');
  assert.equal(section.style.opacity, '0.5');
});

test('the custom-word modal lets a player swap in their own word/clue and restart', async () => {
  const markup = hangmanMarkup({ word: 'CAT', storageKey: 'hangman-custom-word-test', customWord: true });
  const dom = await renderHangman(markup);
  const doc = dom.window.document;

  const modal = doc.querySelector('[data-hangman-custom-word-modal]');
  const trigger = doc.querySelector('[data-hangman-custom-word-trigger]');
  const wordInput = doc.querySelector('[data-hangman-custom-word-input]');
  const clueInput = doc.querySelector('[data-hangman-custom-word-clue-input]');
  const submitButton = doc.querySelector('[data-hangman-custom-word-submit]');
  const form = doc.querySelector('[data-hangman-custom-word-form]');

  assert.equal(modal.hidden, true);
  trigger.click();
  assert.equal(modal.hidden, false);

  // "Jouer" stays disabled until both fields actually have something.
  assert.equal(submitButton.disabled, true);
  wordInput.value = 'dog';
  wordInput.dispatchEvent(new dom.window.Event('input'));
  assert.equal(submitButton.disabled, true);
  clueInput.value = 'Un animal';
  clueInput.dispatchEvent(new dom.window.Event('input'));
  assert.equal(submitButton.disabled, false);

  form.dispatchEvent(new dom.window.Event('submit', { cancelable: true }));

  assert.equal(modal.hidden, true);

  const clueEl = doc.querySelector('[data-hangman-clue]');
  assert.equal(clueEl.textContent, 'INDICE : Un animal');

  // The keyboard was rebuilt for the new word — guessing D, O, G (not C, A,
  // T) now wins.
  'DOG'.split('').forEach((letter) => guess(dom, letter));
  const keyboard = doc.querySelector('[data-hangman-keyboard]');
  assert.ok([...keyboard.querySelectorAll('button')].every((btn) => btn.disabled));
});
