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
    const word = (game.dataset.hangmanWord || '').trim().toUpperCase();
    const wordDisplay = game.querySelector('[data-hangman-word-display]');
    const keyboard = game.querySelector('[data-hangman-keyboard]');
    const status = game.querySelector('[data-hangman-status]');
    const image = game.querySelector('[data-hangman-image]');
    const jewel = game.querySelector('[data-hangman-jewel]');
    if (!word || !wordDisplay || !keyboard) return;

    const maxMistakes = parseInt(game.dataset.hangmanMaxMistakes, 10) || 4;
    const storageKey = game.dataset.hangmanStorageKey || `hangman-${location.pathname}`;
    // See SiteGameUI.isPreview() — the standalone games/ showcase copy of
    // this game skips the cookie-backed loss entirely and goes to
    // /game-end instead of /defeat or revealing a wrapped claim form.
    const preview = SiteGameUI.isPreview(game);

    const guessed = new Set();
    let mistakes = 0;
    let over = false;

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

      window.setTimeout(() => {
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
  });
}

document.addEventListener('DOMContentLoaded', initHangmanGame);
