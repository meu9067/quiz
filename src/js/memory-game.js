// Vanilla JS memory-matching game.
//
// Any element opting in with `data-js="memory-game"` gets a 4x4 grid (8
// pairs) of flippable cards built and wired up automatically — no per-page
// JS required. Grid markup lives in a child element marked
// `data-memory-grid`, and status text is written to `[data-memory-status]`
// inside the same container.
//
// Card faces come from the page itself: an `<img>` per face inside a
// `[data-memory-images]` element (hidden, used only as a source list — one
// image per pair). If no images are provided, emoji symbols are used as a
// fallback so the game still works without markup changes.
//
// Optional `data-memory-pairs="8"` on the container caps how many pairs are
// dealt. Without it, all available images (or, lacking images, all emoji
// symbols) are used.
//
// On a full match, this shows `#memory-form-wrapper` (if present on the
// page) so a page can gate a form — e.g. "claim your win" — behind
// completing the game, the same way js/forms.js gates success messaging
// behind valid input.
import { SiteGameUI } from './site-game-ui.js';

export function initMemoryGame() {
  const games = document.querySelectorAll('[data-js="memory-game"]');

  const SYMBOLS = ['🍎', '🍌', '🍇', '🍉', '🍒', '🍑', '🍍', '🥝', '🍋', '🍓'];

  games.forEach((game) => {
    const grid = game.querySelector('[data-memory-grid]');
    const status = game.querySelector('[data-memory-status]');
    if (!grid) return;

    const imagesContainer = game.querySelector('[data-memory-images]');
    const imageSrcs = imagesContainer
      ? [...imagesContainer.querySelectorAll('img')].map((img) => img.getAttribute('src'))
      : [];

    const faces = imageSrcs.length ? imageSrcs : SYMBOLS;
    const isImageFaces = imageSrcs.length > 0;

    const requestedPairs = parseInt(game.dataset.memoryPairs, 10);
    const pairCount = Number.isNaN(requestedPairs)
      ? faces.length
      : Math.min(requestedPairs, faces.length);

    const deck = shuffle([...faces.slice(0, pairCount), ...faces.slice(0, pairCount)]);

    let firstCard = null;
    let secondCard = null;
    let lockBoard = false;
    let matchedCount = 0;

    grid.innerHTML = '';
    deck.forEach((value) => grid.appendChild(createCard(value)));
    setStatus(`0/${pairCount} <span>paires trouvées</span>`);

    function createCard(value) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'memory-card';
      card.dataset.value = value;
      card.setAttribute('aria-label', 'Carte mémoire, face cachée');
      const front = isImageFaces
        ? `<img src="${value}" alt="" class="memory-card__image">`
        : value;
      card.innerHTML = `
        <span class="memory-card__face memory-card__face--back" aria-hidden="true">?</span>
        <span class="memory-card__face memory-card__face--front" aria-hidden="true">${front}</span>
      `;
      card.addEventListener('click', () => onCardClick(card));
      return card;
    }

    function onCardClick(card) {
      if (lockBoard || card === firstCard || card.classList.contains('is-matched')) return;

      card.classList.add('is-flipped');

      if (!firstCard) {
        firstCard = card;
        return;
      }

      secondCard = card;
      lockBoard = true;

      if (firstCard.dataset.value === secondCard.dataset.value) {
        firstCard.classList.add('is-matched');
        secondCard.classList.add('is-matched');
        pulseMatch(firstCard);
        pulseMatch(secondCard);
        matchedCount += 1;
        setStatus(`${matchedCount}/${pairCount} <span>paires trouvées</span>`);
        resetTurn();

        if (matchedCount === pairCount) {
          onWin();
        }
      } else {
        setTimeout(() => {
          firstCard.classList.remove('is-flipped');
          secondCard.classList.remove('is-flipped');
          resetTurn();
        }, 700);
      }
    }

    function resetTurn() {
      firstCard = null;
      secondCard = null;
      lockBoard = false;
    }

    function pulseMatch(card) {
      card.classList.add('is-pulsing');
      card.addEventListener(
        'animationend',
        () => card.classList.remove('is-pulsing'),
        { once: true }
      );
    }

    function onWin() {
      setStatus(`<div>Tu as trouvé les ${pairCount} paires ! 🎉</div>`);

      if (SiteGameUI.isPreview(game)) {
        SiteGameUI.goToGameEnd('victory');
      } else {
        SiteGameUI.revealWinForm('memory');
      }

      game.dispatchEvent(new CustomEvent('memory-game:won', { bubbles: true }));
    }

    // innerHTML, not textContent: status messages are allowed to carry
    // markup (e.g. a <span> for styling part of the message) — every
    // message here is a fixed, developer-authored string, never user input,
    // so there's no injection risk.
    function setStatus(message) {
      if (status) status.innerHTML = message;
    }
  });

  function shuffle(array) {
    const result = [...array];
    for (let i = result.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [result[i], result[j]] = [result[j], result[i]];
    }
    return result;
  }
}

document.addEventListener('DOMContentLoaded', initMemoryGame);
