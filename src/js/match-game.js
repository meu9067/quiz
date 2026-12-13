// Reusable "matching" game: two columns of images — left and right — where
// each left image has exactly one correct partner in the right column.
// The player drags from a left image to its matching right image with the
// mouse (or a finger), drawing a coloured line between them. Dropping on
// the right partner keeps the line in place and locks both images; dropping
// on the wrong one shows a brief alert banner and counts as an error. Only
// a limited number of wrong tries are allowed for the whole game.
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
//   data-match-alert     a distinct message shown only while a wrong match
//                        is fresh, the same convention as
//                        js/snake-game.js's data-snake-alert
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
    let pending = null; // { key, el, pointerId } while a line is being dragged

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

    const leftButtons = new Map();
    const rightButtons = new Map();

    leftColumn.innerHTML = '';
    shuffle(pairs).forEach((pair) => {
      const button = createImageButton(pair.key, pair.leftSrc, pair.leftAlt, 'left');
      leftButtons.set(pair.key, button);
      leftColumn.appendChild(button);
    });

    rightColumn.innerHTML = '';
    shuffle(pairs).forEach((pair) => {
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

      button.addEventListener('pointerdown', (event) => onPointerDown(event, button, side));
      // Belt-and-braces alongside `draggable="false"` above and the CSS
      // `user-drag`/`user-select: none` rules — without this, some
      // browsers still let the mouse "select" or start a native image drag
      // on the <img> instead of triggering our own pointer-based drag.
      button.addEventListener('dragstart', (event) => event.preventDefault());
      return button;
    }

    function onPointerDown(event, button, side) {
      if (over || button.classList.contains('is-solved')) return;
      // Dragging always starts from the left column — clicking a right
      // image first does nothing, matching the "drag from left to right"
      // instruction this game is built around.
      if (side !== 'left') return;

      event.preventDefault();
      pending = { key: button.dataset.key, el: button, pointerId: event.pointerId };
      button.classList.add('is-dragging');
      dragLine.setAttribute('stroke', randomColor());
      dragLine.removeAttribute('hidden');
      positionDragLine(button, event.clientX, event.clientY);

      // Pointer capture keeps move/up events coming to this button even once
      // the pointer strays outside it (or outside the window entirely) —
      // without it, releasing the mouse button outside the document (e.g.
      // over the browser chrome, or after the cursor left the viewport)
      // never fires `pointerup` at all, leaving the drag line stuck on
      // screen forever. `pointercancel` (e.g. the OS interrupting the
      // gesture) gets the same cleanup as a plain release with no target.
      if (button.setPointerCapture) {
        try {
          button.setPointerCapture(event.pointerId);
        } catch {
          // Ignore — capture is a best-effort enhancement.
        }
      }

      const onMove = (moveEvent) => positionDragLine(button, moveEvent.clientX, moveEvent.clientY);
      const onUp = (upEvent) => {
        button.removeEventListener('pointermove', onMove);
        button.removeEventListener('pointerup', onUp);
        button.removeEventListener('pointercancel', onUp);
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        finishDrag(upEvent);
      };
      button.addEventListener('pointermove', onMove);
      button.addEventListener('pointerup', onUp);
      button.addEventListener('pointercancel', onUp);
      // Fallbacks in case capture isn't supported (e.g. in tests) — the
      // drag still follows the pointer and the release is still caught as
      // long as both happen over the window.
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    }

    function finishDrag(event) {
      dragLine.setAttribute('hidden', 'true');
      if (!pending) return;

      const left = pending.el;
      left.classList.remove('is-dragging');

      const target = typeof document.elementsFromPoint === 'function'
        ? document
            .elementsFromPoint(event.clientX, event.clientY)
            .find((el) => el.classList && el.classList.contains('match-game__card--right'))
        : null;

      pending = null;
      if (!over && target) onDrop(left, target);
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
      [leftButton, rightButton].forEach((el) => {
        el.classList.add('is-wrong');
        setTimeout(() => el.classList.remove('is-wrong'), 500);
      });
      showAlert('Ce ne sont pas les bonnes images — réessaie !');

      if (errors >= maxErrors) {
        onLose();
      } else {
        setStatus(`Mauvaise association ! ${maxErrors - errors} erreur(s) restante(s).`);
      }
    }

    function onWin() {
      over = true;
      lockAll();
      setStatus(`Bravo, toutes les paires sont trouvées ! 🎉`);
      hideAlert();

      if (preview) {
        SiteGameUI.goToGameEnd('victory');
      } else {
        SiteGameUI.revealWinForm('match');
      }

      game.dispatchEvent(new CustomEvent('match-game:won', { bubbles: true }));
    }

    function onLose() {
      over = true;
      lockAll();
      setStatus(`Perdu ! Tu as fait ${maxErrors} erreurs.`);
      game.dispatchEvent(new CustomEvent('match-game:lost', { bubbles: true }));

      if (preview) {
        SiteGameUI.goToGameEnd('defeat');
        return;
      }

      SiteCookie.setGame(storageKey, { date: SiteDate.todaySlug(), failed: true });
      SitePageFade.fadeOut();
      SiteGameUI.goToDefeat();
    }

    function lockAll() {
      leftButtons.forEach((button) => button.classList.add('is-locked'));
      rightButtons.forEach((button) => button.classList.add('is-locked'));
    }

    function setStatus(message) {
      if (status) status.textContent = message;
    }

    function showAlert(message) {
      if (!alertEl) return;
      alertEl.textContent = message;
      alertEl.hidden = false;
      clearTimeout(alertEl._matchTimeout);
      alertEl._matchTimeout = setTimeout(() => hideAlert(), 1500);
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

  // A fresh, reasonably readable colour for every drag — picked anew each
  // time a drag starts (see onPointerDown), rather than the line always
  // being the same fixed colour.
  function randomColor() {
    const hue = Math.floor(Math.random() * 360);
    return `hsl(${hue}, 80%, 45%)`;
  }
}

document.addEventListener('DOMContentLoaded', initMatchGame);
