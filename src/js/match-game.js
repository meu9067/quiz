// Reusable "matching" game: two columns of images — left and right — where
// each left image has exactly one correct partner in the right column.
// The player clicks an image, in either column, to select it, then moves
// the mouse (or finger) — a coloured line follows the pointer — and clicks
// an image on the other side to confirm the pair. Confirming the correct
// partner keeps the line in place and locks both images; confirming the
// wrong one shows a brief alert banner and counts as an error. Clicking the
// selected image again (or another image on the same side) cancels/replaces
// the selection. Only a limited number of wrong tries are allowed for the
// whole game.
//
// Any element opting in with `data-js="match-game"` gets both columns
// built and wired up automatically — no per-page JS required, the same
// convention as js/picture-quiz-game.js and js/memory-game.js.
//
// Expected child elements inside the container:
//   data-match-left     where the left column's images get built
//   data-match-right     where the right column's images get built
//   data-match-board     wraps both columns and the SVG overlay the lines
//                        are drawn on (defaults to the container itself)
//   data-match-status    status text (errors left / win / lose)
//   data-match-alert     optional, kept hidden by this game — wrong
//                         matches are only shown via the cross-marked,
//                         zoomed-in cards (see markWrong), not a banner
//
// The pairs live on the page itself, as a hidden source list (never
// removed, just read from — the same "declare content in markup, let the
// script build the widget" shape as js/picture-quiz-game.js's
// `[data-picture-quiz-images]`):
//   data-match-pairs     one element per pair, each with a `data-key`
//                        shared by its two images, a `data-left-src`/
//                        `data-left-alt` and a `data-right-src`/
//                        `data-right-alt`
//
// Optional attributes on the container:
//   data-match-max-errors   wrong matches allowed before losing (default 5)
//   data-match-storage-key  key used to remember a loss so a page refresh
//                           can't be used to retry (defaults to
//                           `match-<path>`, matching the `<game>-<date>`
//                           scheme used elsewhere) — stored via the shared
//                           SiteCookie (see js/site-cookie.js).
//
// On a win (every pair matched before running out of errors), this shows
// `#match-form-wrapper` (if present on the page) — the same way the other
// games gate their "claim your win" form.
//
// On the configured number of wrong matches, the shared SiteCookie records
// `{ date, failed: true }` under this game's storage key. If that's already
// present on load, the game renders as already lost and both columns are
// locked — refreshing the page does not grant a new attempt.
import { SiteCookie } from './site-cookie.js';
import { SiteDate } from './site-date.js';
import { SiteGameUI } from './site-game-ui.js';
import { SitePageFade } from './site-page-fade.js';

export function initMatchGame() {
  const games = document.querySelectorAll('[data-js="match-game"]');

  games.forEach((game) => {
    const leftColumn = game.querySelector('[data-match-left]');
    const rightColumn = game.querySelector('[data-match-right]');
    const board = game.querySelector('[data-match-board]') || game;
    const status = game.querySelector('[data-match-status]');
    const alertEl = game.querySelector('[data-match-alert]');
    if (!leftColumn || !rightColumn) return;

    const pairsContainer = game.querySelector('[data-match-pairs]');
    const pairs = pairsContainer
      ? [...pairsContainer.children].map((el) => ({
          key: el.dataset.key,
          leftSrc: el.dataset.leftSrc,
          leftAlt: el.dataset.leftAlt || '',
          rightSrc: el.dataset.rightSrc,
          rightAlt: el.dataset.rightAlt || '',
        }))
      : [];

    if (!pairs.length) return;

    const maxErrors = parseInt(game.dataset.matchMaxErrors, 10) || 5;
    const storageKey = game.dataset.matchStorageKey || `match-${location.pathname}`;
    // See SiteGameUI.isPreview() — the standalone games/ showcase copy of
    // this game skips the cookie-backed loss entirely and goes to
    // /game-end instead of /defeat or revealing a wrapped claim form.
    const preview = SiteGameUI.isPreview(game);

    let errors = 0;
    let over = false;
    let solved = new Set();
    let pending = null; // { key, el } while a left image is selected, waiting for a right click

    // An SVG overlay, positioned over the board, used to draw both the
    // in-progress drag line and every confirmed match — one <line> per
    // match, plus one more while dragging.
    let svg = board.querySelector('[data-match-svg]');
    if (!svg) {
      svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('data-match-svg', '');
      svg.classList.add('match-game__svg');
      board.appendChild(svg);
    }
    const dragLine = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    dragLine.classList.add('match-game__line', 'match-game__line--drag');
    dragLine.setAttribute('hidden', 'true');
    svg.appendChild(dragLine);

    // A win overlay, covering the whole board with a green tint and a
    // "Gagné" message once every pair is matched — hidden the rest of the
    // time, built once and reused across replays (same convention as the
    // SVG overlay above).
    let winOverlay = board.querySelector('[data-match-win-overlay]');
    if (!winOverlay) {
      winOverlay = document.createElement('div');
      winOverlay.setAttribute('data-match-win-overlay', '');
      winOverlay.classList.add('match-game__win-overlay');
      winOverlay.textContent = 'Gagné !';
      winOverlay.hidden = true;
      board.appendChild(winOverlay);
    }

    const leftButtons = new Map();
    const rightButtons = new Map();

    const leftOrder = shuffle(pairs);
    // Shuffle the right column independently, so pairs don't line up side by
    // side with their left-column counterpart (a "derangement" relative to
    // leftOrder). Reshuffling until no row matches works fine for the small
    // pair counts these games use; with fewer than two pairs a derangement
    // is impossible, so just keep whatever shuffle() produced.
    let rightOrder = shuffle(pairs);
    if (pairs.length > 1) {
      let attempts = 0;
      while (rightOrder.some((pair, index) => pair.key === leftOrder[index].key) && attempts < 100) {
        rightOrder = shuffle(pairs);
        attempts += 1;
      }
    }

    leftColumn.innerHTML = '';
    leftOrder.forEach((pair) => {
      const button = createImageButton(pair.key, pair.leftSrc, pair.leftAlt, 'left');
      leftButtons.set(pair.key, button);
      leftColumn.appendChild(button);
    });

    rightColumn.innerHTML = '';
    rightOrder.forEach((pair) => {
      const button = createImageButton(pair.key, pair.rightSrc, pair.rightAlt, 'right');
      rightButtons.set(pair.key, button);
      rightColumn.appendChild(button);
    });

    if (!preview && SiteCookie.getGame(storageKey)) {
      over = true;
      lockAll();
      setStatus('Tu as déjà perdu cette partie — reviens un autre jour pour réessayer.');
      SitePageFade.fadeOut();
      SiteGameUI.goToDefeat();
      return;
    }

    setStatus(`${pairs.length} paires à relier — ${maxErrors} erreur(s) autorisée(s).`);

    function createImageButton(key, src, alt, side) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `match-game__card match-game__card--${side}`;
      button.dataset.key = key;
      button.dataset.side = side;
      button.innerHTML = `<img src="${src}" alt="${alt}" class="match-game__image" draggable="false">`;

      button.addEventListener('click', (event) => onCardClick(event, button, side));
      // Belt-and-braces alongside `draggable="false"` above and the CSS
      // `user-drag`/`user-select: none` rules — without this, some
      // browsers still let the mouse "select" or start a native image drag
      // on the <img>.
      button.addEventListener('dragstart', (event) => event.preventDefault());
      return button;
    }

    function onCardClick(event, button, side) {
      if (over || button.classList.contains('is-solved')) return;

      // Clicking a card always clears its own stale "wrong" mark right
      // away, rather than making the player wait out the rest of
      // markWrong's 2-second timeout before it can be selected again.
      clearWrong(button);

      if (pending && pending.side === side) {
        // Clicking another card on the same side as the current selection:
        // re-selecting the same card cancels it, any other card replaces
        // it as the new pending selection.
        if (pending.el === button) {
          cancelPending();
        } else {
          cancelPending();
          selectCard(button, side);
        }
        return;
      }

      if (pending) {
        // Clicking a card on the opposite side attempts the match,
        // regardless of which side the selection started from.
        const other = pending.el;
        const otherSide = pending.side;
        cancelPending();
        const leftButton = otherSide === 'left' ? other : button;
        const rightButton = otherSide === 'left' ? button : other;
        onDrop(leftButton, rightButton);
        return;
      }

      selectCard(button, side);
    }

    // Selecting an image starts (or replaces) the pending match: the drag
    // line appears pinned to it and follows the pointer until a card on
    // the other side is clicked. Clicking the already-selected image again
    // cancels the selection instead of restarting it. Selection can start
    // from either column.
    function selectCard(button, side) {
      pending = { key: button.dataset.key, el: button, side };
      button.classList.add('is-dragging');
      dragLine.setAttribute('stroke', randomColor());
      dragLine.removeAttribute('hidden');

      // Start the line at the selected image's own centre (zero length)
      // until the pointer actually moves.
      const rect = button.getBoundingClientRect();
      positionDragLine(button, rect.left + rect.width / 2, rect.top + rect.height / 2);

      document.addEventListener('pointermove', onPointerMove);
    }

    function cancelPending() {
      if (!pending) return;
      pending.el.classList.remove('is-dragging');
      dragLine.setAttribute('hidden', 'true');
      document.removeEventListener('pointermove', onPointerMove);
      pending = null;
    }

    function onPointerMove(event) {
      if (!pending) return;
      positionDragLine(pending.el, event.clientX, event.clientY);
    }

    function onDrop(leftButton, rightButton) {
      if (rightButton.classList.contains('is-solved')) return;

      if (leftButton.dataset.key === rightButton.dataset.key) {
        onCorrectMatch(leftButton, rightButton);
      } else {
        onWrongMatch(leftButton, rightButton);
      }
    }

    function onCorrectMatch(leftButton, rightButton) {
      const key = leftButton.dataset.key;
      solved.add(key);
      leftButton.classList.add('is-solved');
      rightButton.classList.add('is-solved');
      drawPermanentLine(leftButton, rightButton);
      hideAlert();

      if (solved.size === pairs.length) {
        onWin();
      } else {
        setStatus(`${pairs.length - solved.size} paire(s) restante(s) — ${maxErrors - errors} erreur(s) autorisée(s).`);
      }
    }

    function onWrongMatch(leftButton, rightButton) {
      errors += 1;
      [leftButton, rightButton].forEach((el) => markWrong(el));

      if (errors >= maxErrors) {
        onLose();
      } else {
        setStatus(`Mauvaise association ! ${maxErrors - errors} erreur(s) restante(s).`);
      }
    }

    // A wrong match stays marked (cross, zoomed in) on both cards for 1
    // second — long enough for the player to get a clear look at which two
    // images didn't go together — then clears automatically. Re-clicking a
    // still-marked card (see onCardClick) clears it right away instead of
    // waiting out the rest of the delay.
    const wrongCleanup = new WeakMap();
    function markWrong(el) {
      clearWrong(el);
      el.classList.add('is-wrong');
      const timeoutId = setTimeout(() => clearWrong(el), 1000);
      wrongCleanup.set(el, timeoutId);
    }

    function clearWrong(el) {
      el.classList.remove('is-wrong');
      const timeoutId = wrongCleanup.get(el);
      if (timeoutId) {
        clearTimeout(timeoutId);
        wrongCleanup.delete(el);
      }
    }

    function onWin() {
      over = true;
      cancelPending();
      lockAll();
      setStatus(`Bravo, toutes les paires sont trouvées ! 🎉`);
      hideAlert();
      winOverlay.hidden = false;

      if (preview) {
        SiteGameUI.goToGameEnd('victory');
      } else {
        SiteGameUI.revealWinForm('match');
      }

      game.dispatchEvent(new CustomEvent('match-game:won', { bubbles: true }));
    }

    function onLose() {
      over = true;
      cancelPending();
      setStatus(`Perdu ! Tu as fait ${maxErrors} erreurs.`);
      game.dispatchEvent(new CustomEvent('match-game:lost', { bubbles: true }));

      // Give the player a moment to actually see the final wrong pair
      // still zoomed in/crossed out from markWrong before leaving the
      // page. `over` already blocks further play, so locking the cards
      // (which sets `pointer-events: none`) can wait too — doing it now
      // would make the browser treat the currently-pointed-at card as
      // instantly left, clearing its wrong state right away instead of
      // after the pause.
      setTimeout(() => {
        lockAll();

        if (preview) {
          SiteGameUI.goToGameEnd('defeat');
          return;
        }

        SiteCookie.setGame(storageKey, { date: SiteDate.todaySlug(), failed: true });
        SitePageFade.fadeOut();
        SiteGameUI.goToDefeat();
      }, 1000);
    }

    function lockAll() {
      leftButtons.forEach((button) => button.classList.add('is-locked'));
      rightButtons.forEach((button) => button.classList.add('is-locked'));
    }

    function setStatus(message) {
      if (status) status.textContent = message;
    }

    function hideAlert() {
      if (!alertEl) return;
      alertEl.hidden = true;
    }

    // Centre point of an element, in the SVG's own coordinate space (i.e.
    // relative to the board, not the viewport) — both the live drag line
    // and every confirmed match line are positioned this way, so they stay
    // put across scrolling/resizing as long as the layout itself is stable.
    function centerOf(el) {
      const elRect = el.getBoundingClientRect();
      const boardRect = board.getBoundingClientRect();
      return {
        x: elRect.left + elRect.width / 2 - boardRect.left,
        y: elRect.top + elRect.height / 2 - boardRect.top,
      };
    }

    function positionDragLine(fromEl, clientX, clientY) {
      const from = centerOf(fromEl);
      const boardRect = board.getBoundingClientRect();
      dragLine.setAttribute('x1', from.x);
      dragLine.setAttribute('y1', from.y);
      dragLine.setAttribute('x2', clientX - boardRect.left);
      dragLine.setAttribute('y2', clientY - boardRect.top);
    }

    function drawPermanentLine(leftButton, rightButton) {
      const from = centerOf(leftButton);
      const to = centerOf(rightButton);
      const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      line.classList.add('match-game__line', 'match-game__line--solved');
      line.setAttribute('x1', from.x);
      line.setAttribute('y1', from.y);
      line.setAttribute('x2', to.x);
      line.setAttribute('y2', to.y);
      svg.appendChild(line);
    }
  });

  // Fisher-Yates shuffle, done in place — randomizes which position each
  // image lands on in its column, so the layout isn't the same on every
  // playthrough (the same convention as js/drop-game.js's shuffle()).
  function shuffle(array) {
    const result = [...array];
    for (let i = result.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [result[i], result[j]] = [result[j], result[i]];
    }
    return result;
  }

  // A fresh, reasonably readable colour for every selection — picked anew
  // each time an image is selected (see selectCard), rather than the
  // line always being the same fixed colour.
  function randomColor() {
    const hue = Math.floor(Math.random() * 360);
    return `hsl(${hue}, 80%, 45%)`;
  }
}

document.addEventListener('DOMContentLoaded', initMatchGame);
