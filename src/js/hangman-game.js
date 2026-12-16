// Reusable Hangman game.
//
// Any element opting in with `data-js="hangman-game"` becomes a playable
// hangman game — no per-page JS required. The word to guess is declared
// right on the page via `data-hangman-word`, so several pages can reuse
// this same script with different words.
//
// Required child elements inside the container:
//   data-hangman-word-display   where the blanked-out word is rendered
//   data-hangman-keyboard       where the letter buttons get built
//   data-hangman-status         status text (chances left / win / lose)
// Optional:
//   data-hangman-image           <img> swapped for a new stage per mistake
//   data-hangman-clue            the clue text shown alongside the game —
//                                only needed if the page also uses the
//                                custom-word modal below, which rewrites it
//
// Optional attributes on the container:
//   data-hangman-max-mistakes   number of wrong guesses allowed (default 4)
//   data-hangman-storage-key    key used to remember a loss so a page
//                               refresh can't be used to retry (defaults to
//                               `hangman-<path>`, derived from the URL,
//                               matching the `<game>-<date>` scheme used by
//                               js/drop-game.js and the day-quiz forms in
//                               config/forms.js) — stored via the shared
//                               SiteCookie (see js/site-cookie.js), so this
//                               game's result lives alongside every other
//                               field in the site's one cookie.
//
// Optional "propose your own word" modal, e.g. views/pages/games/hangman.hbs
// — a self-contained block opted into via `[data-hangman-custom-word]`:
//   data-hangman-custom-word            wraps the trigger + modal
//   data-hangman-custom-word-trigger    button that opens the modal
//   data-hangman-custom-word-modal      the modal itself (toggled via
//                                       `hidden`, not removed/re-created)
//   data-hangman-custom-word-form       the modal's form
//   data-hangman-custom-word-input      the word to guess
//   data-hangman-custom-word-clue-input the clue shown alongside the game
//   data-hangman-custom-word-submit     "Jouer" — disabled until both
//                                       inputs are non-empty
//   data-hangman-custom-word-cancel     closes the modal without starting
//                                       anything
// Submitting it closes the modal, swaps in the typed word/clue (letters and
// spaces only, accents stripped so every letter stays guessable from the
// plain A-Z keyboard — see sanitizeCustomWord() below) and restarts the game
// from scratch with those — repeatably, so a finished game can be followed
// by another custom word without leaving the page.
//
// On a win, this shows `#hangman-form-wrapper` (if present on the page) —
// the same way js/memory-game.js gates its "claim your win" form behind
// completing the game.
//
// On the fourth (or configured) mistake, the shared SiteCookie records
// `{ date, failed: true }` under this game's storage key. If that's already
// present on load, the game renders as already lost and the keyboard stays
// disabled — refreshing the page does not grant a new attempt.
import { SiteCookie } from './site-cookie.js';
import { SiteDate } from './site-date.js';
import { SiteGameUI } from './site-game-ui.js';
import { SitePageFade } from './site-page-fade.js';

export function initHangmanGame() {
  const games = document.querySelectorAll('[data-js="hangman-game"]');

  const STAGE_IMAGES = [    '/images/hangman/PAPI-1.png',
    '/images/hangman/PAPI-2.png',
    '/images/hangman/PAPI-3.png',
    '/images/hangman/PAPI-4.png',
    '/images/hangman/PAPI-5.png',
  ];

  // Keep in sync with the CSS duration for `.is-last-chance` (glimmer) in
  // scss/components/_hangman-game.scss.
  const JEWEL_GLIMMER_MS = 900;

  // Each space-separated word is wrapped in its own span (kept on one line
  // via CSS `white-space: nowrap`) so the layout can only wrap the display
  // between words, never in the middle of one. The gap between spans mixes
  // a breakable space with non-breaking ones so it stays wider than the gap
  // between letters and remains a valid wrap point.
  const WORD_GAP = ' \u00A0\u00A0';

  games.forEach((game) => {
    const wordDisplay = game.querySelector('[data-hangman-word-display]');
    const keyboard = game.querySelector('[data-hangman-keyboard]');
    const status = game.querySelector('[data-hangman-status]');
    const image = game.querySelector('[data-hangman-image]');
    const jewel = game.querySelector('[data-hangman-jewel]');
    const clueEl = game.querySelector('[data-hangman-clue]');
    if (!wordDisplay || !keyboard) return;

    const maxMistakes = parseInt(game.dataset.hangmanMaxMistakes, 10) || 4;
    const storageKey = game.dataset.hangmanStorageKey || `hangman-${location.pathname}`;
    // See SiteGameUI.isPreview() — the standalone games/ showcase copy of
    // this game skips the cookie-backed loss entirely and goes to
    // /game-end instead of /defeat or revealing a wrapped claim form.
    const preview = SiteGameUI.isPreview(game);

    let word = '';
    let guessed = new Set();
    let mistakes = 0;
    let over = false;
    // Guards the delayed onLose() in playLossSequence() — a new word
    // started mid-glimmer (see the custom-word modal above) bumps this, so
    // the stale timeout's onLose() call no-ops instead of ending the brand
    // new run it fires into.
    let runId = 0;
    let lossTimeoutId = null;

    // (Re)starts the game from scratch with `nextWord` (falling back to the
    // container's own `data-hangman-word` the first time) — the only thing
    // that's ever reset is this per-run state; `maxMistakes`/`storageKey`/
    // `preview` above stay fixed for the life of the page.
    function setup(nextWord) {
      word = (nextWord || game.dataset.hangmanWord || '').trim().toUpperCase();
      if (!word) return;

      runId += 1;
      if (lossTimeoutId !== null) {
        window.clearTimeout(lossTimeoutId);
        lossTimeoutId = null;
      }

      guessed = new Set();
      mistakes = 0;
      over = false;
      if (jewel) jewel.classList.remove('is-last-chance');

      buildKeyboard();

      const savedLoss = !preview && SiteCookie.getGame(storageKey);
      if (savedLoss) {
        over = true;
        revealWord();
        setImage(maxMistakes);
        setStatus(`Tu as déjà perdu cette partie — le mot était « ${word} ». Reviens un autre jour pour réessayer.`);
        disableKeyboard();
        SitePageFade.fadeOut();
        SiteGameUI.goToDefeat();
        return;
      }

      renderWord();
      setStatus(`${maxMistakes} chances restantes.`);
      setImage(0);
    }

    function buildKeyboard() {
      keyboard.innerHTML = '';
      'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').forEach((letter) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'hangman-key';
        btn.textContent = letter;
        btn.addEventListener('click', () => onGuess(letter, btn));
        keyboard.appendChild(btn);
      });
    }

    function onGuess(letter, btn) {
      if (over || guessed.has(letter)) return;

      guessed.add(letter);
      btn.disabled = true;

      if (word.includes(letter)) {
        btn.classList.add('is-correct');
        renderWord();

        if (isWordComplete()) {
          onWin();
        }
      } else {
        btn.classList.add('is-wrong');
        mistakes += 1;

        if (mistakes >= maxMistakes) {
          disableKeyboard();
          playLossSequence();
        } else {
          setImage(mistakes);
          setStatus(`${maxMistakes - mistakes} chances restantes.`);
        }
      }
    }

    function isRevealed(letter) {
      return letter === ' ' || guessed.has(letter);
    }

    function isWordComplete() {
      return word.split('').every((letter) => isRevealed(letter));
    }

    // Each space-separated word is wrapped in its own span so the layout
    // can wrap between words but never in the middle of one.
    function wordGroupMarkup(mapLetter) {
      return word
        .split(' ')
        .map((part) => `<span class="hangman-word-group">${part.split('').map(mapLetter).join(' ')}</span>`)
        .join(WORD_GAP);
    }

    function renderWord() {
      wordDisplay.innerHTML = wordGroupMarkup((letter) => (isRevealed(letter) ? letter : '_'));
    }

    function revealWord() {
      wordDisplay.innerHTML = wordGroupMarkup((letter) => letter);
    }

    function onWin() {
      over = true;
      disableKeyboard();

      if (preview) {
        SiteGameUI.goToGameEnd('victory');
      } else {
        SiteGameUI.revealWinForm('hangman');
      }

      game.dispatchEvent(new CustomEvent('hangman-game:won', { bubbles: true }));
    }

    function onLose() {
      over = true;
      revealWord();
      setStatus(`Perdu ! Le mot était « ${word} ».`);
      disableKeyboard();
      game.dispatchEvent(new CustomEvent('hangman-game:lost', { bubbles: true }));

      if (preview) {
        SiteGameUI.goToGameEnd('defeat');
        return;
      }

      SiteCookie.setGame(storageKey, { date: SiteDate.todaySlug(), failed: true });
      SitePageFade.fadeOut();
      SiteGameUI.goToDefeat();
    }

    // Plays the glimmer on the jewel at the same moment the final stage
    // image appears, then wraps up the loss once the glimmer finishes.
    function playLossSequence() {
      setImage(mistakes);

      if (jewel) {
        jewel.classList.add('is-last-chance');
      }

      const thisRun = runId;
      lossTimeoutId = window.setTimeout(() => {
        lossTimeoutId = null;
        if (thisRun !== runId) return; // a new word started mid-glimmer — see `runId` above
        if (jewel) {
          jewel.classList.remove('is-last-chance');
        }
        onLose();
      }, JEWEL_GLIMMER_MS);
    }

    function disableKeyboard() {
      keyboard.querySelectorAll('button').forEach((btn) => {
        btn.disabled = true;
      });
    }

    function setImage(stage) {
      if (!image) return;
      image.src = STAGE_IMAGES[Math.min(stage, STAGE_IMAGES.length - 1)];
      image.alt = `Étape ${stage} sur ${maxMistakes} du pendu`;
    }

    function setStatus(message) {
      if (status) status.textContent = message;
    }

    initCustomWordModal(game, clueEl, setup);

    setup();
  });
}

// Wires up the optional "propose your own word" modal (see the doc comment
// above) — entirely opt-in via `[data-hangman-custom-word]`, so pages
// without it (every real day page) are completely unaffected. Submitting
// the form updates the clue text, then calls `setup(word)` to restart the
// game the modal belongs to with that word.
function initCustomWordModal(game, clueEl, setup) {
  const root = game.querySelector('[data-hangman-custom-word]');
  if (!root) return;

  const trigger = root.querySelector('[data-hangman-custom-word-trigger]');
  const modal = root.querySelector('[data-hangman-custom-word-modal]');
  const form = root.querySelector('[data-hangman-custom-word-form]');
  const wordInput = root.querySelector('[data-hangman-custom-word-input]');
  const clueInput = root.querySelector('[data-hangman-custom-word-clue-input]');
  const submitButton = root.querySelector('[data-hangman-custom-word-submit]');
  const cancelButton = root.querySelector('[data-hangman-custom-word-cancel]');
  if (!trigger || !modal || !form || !wordInput || !clueInput) return;

  function sanitize(raw) {
    // Accents removed (the on-screen keyboard only has plain A-Z, so an
    // accented letter could never actually be guessed) and anything that
    // isn't a letter or a space dropped entirely, collapsed/trimmed so
    // stray spaces can't sneak in as "letters" the player never has to
    // guess.
    return raw
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toUpperCase()
      .replace(/[^A-Z ]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  // "Jouer" only ever enables once both fields actually have something in
  // them — checked on every keystroke in either field, not just on submit,
  // so the button's own enabled state is the only validation feedback
  // needed.
  function updateSubmitState() {
    if (!submitButton) return;
    submitButton.disabled = !wordInput.value.trim() || !clueInput.value.trim();
  }

  function openModal() {
    modal.hidden = false;
    wordInput.focus();
  }

  function closeModal() {
    modal.hidden = true;
  }

  trigger.addEventListener('click', openModal);
  if (cancelButton) cancelButton.addEventListener('click', closeModal);
  wordInput.addEventListener('input', updateSubmitState);
  clueInput.addEventListener('input', updateSubmitState);
  updateSubmitState();

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const word = sanitize(wordInput.value);
    const clue = clueInput.value.trim();
    if (!word || !clue) return;

    if (clueEl) clueEl.textContent = `INDICE : ${clue}`;
    closeModal();
    form.reset();
    updateSubmitState();
    setup(word);
  });
}

document.addEventListener('DOMContentLoaded', initHangmanGame);
