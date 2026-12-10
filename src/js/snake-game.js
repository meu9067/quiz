// Reusable Toblerone-themed Snake game — opt in with `data-js="snake-game"`
// on any container. No page-specific JS is required: the grid, the snake
// and the food are all built and positioned by this script, not markup
// (same approach as js/catch-game.js's falling candies or js/flappy-game.js's
// mountains).
//
// The "snake" is drawn as a row of green, organic "blob" shapes (styled in
// CSS + merged with an SVG goo filter, see scss/components/_snake-game.scss
// and ensureGooFilter() below) that grows by one piece every time it
// reaches a piece of food — a Toblerone piece, see getFoodImageSrc() below
// — eating `data-snake-goal` of them wins.
//
// Expected markup inside the container:
//   data-snake-field    the fixed-size viewport the grid/snake/food are
//                       drawn into (see scss/components/_snake-game.scss)
//   data-snake-start    button that kicks off the first run (optional —
//                       without one the game starts immediately)
//   data-snake-status   status text (progress / mid-run retry)
//   data-snake-alert    a distinct, more prominent message shown only once
//                       the game is over for good (win or final loss)
//
// Optional attributes on the container:
//   data-snake-cols/rows      grid size in cells (default 16 x 16)
//   data-snake-cell-size      cell size in px (default 26)
//   data-snake-speed          ms between moves — lower is faster (default
//                             160)
//   data-snake-goal           pieces of Toblerone to grab to win (default 5)
//   data-snake-max-attempts   how many full runs the player gets before a
//                             loss is locked in for good (default 3) — each
//                             wall/self hit ends the current run; losing one
//                             with at least one attempt left shows a
//                             "Réessayer" button instead of immediately
//                             failing the game.
//   data-snake-storage-key    key used to remember a final loss so a page
//                             refresh can't be used to retry (defaults to
//                             `snake-<path>`, derived from the URL, matching
//                             the `<game>-<date>` scheme used by the other
//                             games) — stored via the shared SiteCookie.
//
// Controls: the arrow keys turn the snake (can't reverse directly into
// itself); tapping/clicking the field turns it towards whichever side of
// the head was tapped, for touch devices with no keyboard.
//
// On reaching the goal, this shows `#snake-form-wrapper` (if present on the
// page) — the same way every other day-game gates its "claim your win" form
// (see js/site-game-ui.js's revealWinForm()).
import { SiteCookie } from './site-cookie.js';
import { SiteDate } from './site-date.js';
import { SiteGameUI } from './site-game-ui.js';
import { SitePageFade } from './site-page-fade.js';

const DEFAULT_COLS = 16;
const DEFAULT_ROWS = 16;
const DEFAULT_CELL_SIZE = 26;
const DEFAULT_SPEED_MS = 160;
const DEFAULT_GOAL = 5;
const DEFAULT_MAX_ATTEMPTS = 3;
// How much taller than wide each body segment is drawn (1 = square, same
// as the food) — a little over 1 gives the pyramid-ish blobs (see
// .snake-segment in scss/components/_snake-game.scss) a more upright
// silhouette instead of a squat, flattened one. Used once the snake has
// eaten at least one piece of Toblerone — before that first bite, the
// starting 3 segments are drawn noticeably flatter/shorter (see
// SEGMENT_HEIGHT_SCALE_FLAT, well under 1), then switch to this taller
// "pyramid" look right after, making the change clearly visible.
const SEGMENT_HEIGHT_SCALE = 1.2;
const SEGMENT_HEIGHT_SCALE_FLAT = 0.55;

const DIRECTIONS = {
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
};

function readNumber(dataset, key, fallback) {
  const parsed = parseInt(dataset[key], 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function isOpposite(a, b) {
  return a.x === -b.x && a.y === -b.y;
}

// Reads the food's artwork straight from the page's own markup — a hidden
// `[data-snake-food-image]` container holding one `<img>` (see
// views/pages/days/11-23.hbs / views/pages/games/snake.hbs) — so the food
// is drawn as that Toblerone photo instead of the plain CSS triangle (see
// .snake-food__piece in scss/components/_snake-game.scss) whenever a page
// supplies one. Falls back to `null` (the CSS triangle) for any page that
// doesn't.
function getFoodImageSrc(game) {
  const template = game.querySelector('[data-snake-food-image]');
  const img = template?.querySelector('img');
  return img?.getAttribute('src') || null;
}

// Reads the score bar's artwork the same way (see getFoodImageSrc above) —
// a hidden `[data-snake-score-image]` container holding one `<img>` of
// `/images/snake/toblerone-score.png`, a photo of a 9-piece Toblerone bar.
// When a page supplies one, it replaces the plain text progress status
// (see data-snake-status) with that photo, cropped shorter by one ninth
// for every piece of Toblerone eaten so far — see updateScoreImage()
// below. Falls back to `null` (plain text status only) for any page that
// doesn't supply one.
function getScoreImageSrc(game) {
  const template = game.querySelector('[data-snake-score-image]');
  const img = template?.querySelector('img');
  return img?.getAttribute('src') || null;
}

// How many individual pieces the score bar's artwork actually shows —
// fixed to the real photo (see getScoreImageSrc above), independent of
// `data-snake-goal`: a goal above this just keeps the bar looking fully
// eaten (cropped away to nothing) for its last few pieces, a goal below it
// simply wins before the bar is fully cropped away.
const SCORE_IMAGE_PIECES = 9;

// The classic SVG "goo"/metaball filter: blurring adjacent shapes together
// and then snapping the blur's soft alpha edge back to fully opaque/fully
// transparent (via the color matrix's huge alpha multiplier) merges any
// shapes that are close enough to overlap once blurred into one smooth,
// organic blob outline — which is what actually makes consecutive snake
// segments (see .snake-segment in scss/components/_snake-game.scss) read
// as one continuous body instead of a row of fully separate pieces.
// Defined once per page (guarded by the id check below), not per game
// instance, so multiple snake games on the same page (e.g. the days/ page
// and its games/ showcase copy) don't fight over duplicate ids.
function ensureGooFilter() {
  if (document.getElementById('snake-goo-filter')) return;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('width', '0');
  svg.setAttribute('height', '0');
  svg.style.position = 'absolute';
  svg.innerHTML = `
    <filter id="snake-goo-filter">
      <feGaussianBlur in="SourceGraphic" stdDeviation="6" result="blur" />
      <feColorMatrix in="blur" mode="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 24 -10" result="goo" />
      <feComposite in="SourceGraphic" in2="goo" operator="atop" />
    </filter>
  `;
  document.body.appendChild(svg);
}

export function initSnakeGame() {
  document.querySelectorAll('[data-js="snake-game"]').forEach((game) => {
    const field = game.querySelector('[data-snake-field]');
    const startButton = game.querySelector('[data-snake-start]');
    const status = game.querySelector('[data-snake-status]');
    const alertEl = game.querySelector('[data-snake-alert]');
    if (!field) return;

    const cols = Math.max(6, readNumber(game.dataset, 'snakeCols', DEFAULT_COLS));
    const rows = Math.max(6, readNumber(game.dataset, 'snakeRows', DEFAULT_ROWS));
    const cellSize = Math.max(8, readNumber(game.dataset, 'snakeCellSize', DEFAULT_CELL_SIZE));
    const speedMs = Math.max(40, readNumber(game.dataset, 'snakeSpeed', DEFAULT_SPEED_MS));
    const goal = Math.max(1, readNumber(game.dataset, 'snakeGoal', DEFAULT_GOAL));
    const maxAttempts = Math.max(1, readNumber(game.dataset, 'snakeMaxAttempts', DEFAULT_MAX_ATTEMPTS));
    const storageKey = game.dataset.snakeStorageKey || `snake-${location.pathname}`;
    const foodImageSrc = getFoodImageSrc(game);
    const scoreImageSrc = getScoreImageSrc(game);
    ensureGooFilter();
    // See SiteGameUI.isPreview() — the standalone games/ showcase copy of
    // this game skips the cookie-backed loss entirely and goes to
    // /game-end instead of /defeat or revealing a wrapped claim form.
    const preview = SiteGameUI.isPreview(game);

    field.style.width = `${cols * cellSize}px`;
    field.style.height = `${rows * cellSize}px`;

    // `.snake-field` has `max-width: 100%` (see
    // scss/components/_snake-game.scss) — on a narrow viewport the box
    // itself visually shrinks below its natural `cols * cellSize` width
    // set above, but every px computed from `cellSize` directly (segment/
    // food size and position) would stay at the UN-shrunk scale, pushing
    // them outside the now-smaller visible box. This reads the field's
    // actual rendered width back out and scales every px placement by how
    // much smaller (never bigger — `max-width` only ever shrinks) it
    // actually ended up, so the grid always stays inside the field
    // regardless of viewport width.
    function getRenderScale() {
      const renderedWidth = field.getBoundingClientRect().width;
      const naturalWidth = cols * cellSize;
      if (!renderedWidth || !naturalWidth) return 1;
      return Math.min(1, renderedWidth / naturalWidth);
    }

    // When a page supplies score bar artwork, that photo (cropped shorter
    // as pieces are eaten, see updateScoreImage() below) replaces the
    // plain text progress status visually — the text itself is kept
    // (just visually hidden, see .snake-status--visually-hidden in
    // scss/components/_snake-game.scss) so screen readers still get the
    // same progress announcements. Placed as a sibling right before the
    // field itself (not inside it) — a normal block above the playing
    // field, not an overlay on top of it.
    let scoreImageEl = null;
    if (scoreImageSrc) {
      scoreImageEl = document.createElement('img');
      scoreImageEl.className = 'snake-score';
      scoreImageEl.src = scoreImageSrc;
      scoreImageEl.alt = '';
      if (status) status.classList.add('snake-status--visually-hidden');
      field.insertAdjacentElement('beforebegin', scoreImageEl);
    }

    // Crops the score bar's artwork one ninth shorter per piece of
    // Toblerone eaten so far (see SCORE_IMAGE_PIECES above) — clip-path
    // rather than resizing the image, so it reveals less of the same photo
    // instead of shrinking/squashing it.
    function updateScoreImage() {
      if (!scoreImageEl) return;
      const fraction = Math.min(1, eaten / SCORE_IMAGE_PIECES);
      scoreImageEl.style.clipPath = `inset(0 ${(fraction * 100).toFixed(2)}% 0 0)`;
    }

    if (!preview && SiteCookie.getGame(storageKey)) {
      game.classList.add('is-lost');
      setStatus('Tu as déjà perdu cette partie — reviens un autre jour pour réessayer.');
      showAlert('is-lost', 'Partie déjà perdue — reviens un autre jour pour réessayer.');
      if (startButton) startButton.disabled = true;
      SitePageFade.fadeOut();
      SiteGameUI.goToDefeat();
      return;
    }

    let snake = [];
    let direction = { x: 1, y: 0 };
    let pendingDirection = direction;
    let food = { x: 0, y: 0 };
    let eaten = 0;
    // How many of the tail-most segments are still "flat" (see is-flat
    // below) — starts out covering the whole starting snake, then counts
    // down by one per tick once the first bite happens (see step()),
    // converting one segment at a time from the head backwards so the
    // first piece of Toblerone visibly travels down the body, like
    // swallowing, instead of the whole snake puffing up at once.
    let flatRemaining = 0;
    let attempt = 1;
    let over = false;
    let started = false;
    let rafId = null;
    let lastTick = 0;

    setStatus(`${goal} Toblerone à croquer, ${maxAttempts} essais.`);

    if (startButton) {
      startButton.addEventListener('click', () => {
        if (over || started) return;
        started = true;
        startButton.disabled = true;
        startButton.hidden = true;
        field.classList.add('is-playing');
        startRun();
      });
    } else {
      started = true;
      field.classList.add('is-playing');
      startRun();
    }

    document.addEventListener('keydown', onKeyDown);
    field.addEventListener('pointerdown', onFieldTap);
    // Re-renders immediately on a viewport resize (not just on the next
    // game tick) so the grid snaps back to matching the field's actual
    // size right away — see getRenderScale() above.
    window.addEventListener('resize', () => {
      if (snake.length) render();
    });

    function onKeyDown(event) {
      const nextDirection = DIRECTIONS[event.key];
      if (!nextDirection || over || !started) return;
      event.preventDefault();
      turn(nextDirection);
    }

    // Lets a tap/click on the field (no keyboard needed) turn the snake
    // towards whichever side of the head was tapped — picks whichever axis
    // (horizontal/vertical) the tap is furthest along, same idea as a
    // virtual d-pad without needing to draw one.
    function onFieldTap(event) {
      if (over || !started) return;
      const rect = field.getBoundingClientRect();
      const head = snake[0];
      if (!head) return;
      const baseCell = cellSize * getRenderScale();
      const headCenterX = (head.x + 0.5) * baseCell;
      const headCenterY = (head.y + 0.5) * baseCell;
      const tapX = event.clientX - rect.left;
      const tapY = event.clientY - rect.top;
      const dx = tapX - headCenterX;
      const dy = tapY - headCenterY;
      if (Math.abs(dx) > Math.abs(dy)) {
        turn(dx > 0 ? DIRECTIONS.ArrowRight : DIRECTIONS.ArrowLeft);
      } else {
        turn(dy > 0 ? DIRECTIONS.ArrowDown : DIRECTIONS.ArrowUp);
      }
    }

    // A direction can never reverse straight into the snake's own neck.
    // Checked against pendingDirection (the turn already queued for the
    // next step), not the currently-applied `direction` — otherwise two
    // quick key presses landing in the same tick (e.g. Down then Up, right
    // as the player lines the head up on a piece of Toblerone) could both
    // pass the opposite-of-`direction` check and leave a queued reversal
    // of the OTHER queued turn, sending the head straight back into its own
    // neck (or off in the wrong direction) the moment it should have
    // reached the food instead.
    function turn(nextDirection) {
      if (isOpposite(nextDirection, pendingDirection)) return;
      pendingDirection = nextDirection;
    }

    function startRun() {
      const startX = Math.floor(cols / 4);
      const startY = Math.floor(rows / 2);
      snake = [
        { x: startX, y: startY },
        { x: startX - 1, y: startY },
        { x: startX - 2, y: startY },
      ];
      direction = { x: 1, y: 0 };
      pendingDirection = direction;
      eaten = 0;
      flatRemaining = snake.length;
      over = false;
      updateScoreImage();
      placeFood();
      render();

      cancelAnimationFrame(rafId);
      lastTick = 0;
      rafId = requestAnimationFrame(loop);
    }

    function placeFood() {
      const free = [];
      for (let y = 0; y < rows; y += 1) {
        for (let x = 0; x < cols; x += 1) {
          if (!snake.some((segment) => segment.x === x && segment.y === y)) {
            free.push({ x, y });
          }
        }
      }
      food = free[Math.floor(Math.random() * free.length)] || { x: 0, y: 0 };
    }

    function loop(time) {
      if (over) return;
      if (!lastTick) lastTick = time;

      if (time - lastTick >= speedMs) {
        lastTick = time;
        step();
      }

      if (!over) rafId = requestAnimationFrame(loop);
    }

    function step() {
      direction = pendingDirection;
      const head = snake[0];
      const nextHead = { x: head.x + direction.x, y: head.y + direction.y };

      if (nextHead.x < 0 || nextHead.x >= cols || nextHead.y < 0 || nextHead.y >= rows) {
        onCrash();
        return;
      }

      const growing = nextHead.x === food.x && nextHead.y === food.y;
      // The tail cell is about to move away (unless the snake is growing
      // this step), so it never counts as a collision with itself.
      const body = growing ? snake : snake.slice(0, -1);
      if (body.some((segment) => segment.x === nextHead.x && segment.y === nextHead.y)) {
        onCrash();
        return;
      }

      snake.unshift(nextHead);
      if (growing) {
        eaten += 1;
        updateScoreImage();
        if (eaten >= goal) {
          render();
          onWin();
          return;
        }
        placeFood();
        setStatus(`${eaten}/${goal} Toblerone !`);
      } else {
        snake.pop();
      }

      // Counts a tail-most flat segment down to a pyramid one, one per
      // tick, from the first bite onwards (see flatRemaining above) —
      // stays untouched before any bite (eaten still 0).
      if (eaten > 0 && flatRemaining > 0) {
        flatRemaining -= 1;
      }

      render();
    }

    function render() {
      field.querySelectorAll('.snake-segment, .snake-food, .snake-body').forEach((el) => el.remove());

      const foodEl = document.createElement('div');
      foodEl.className = 'snake-food';
      // The pulse animation lives on this inner element, not foodEl itself
      // — see the comment on .snake-food__piece in
      // scss/components/_snake-game.scss for why (a running CSS animation
      // on `transform` would otherwise override the positioning
      // `translate(x, y)` set below on foodEl). It's an <img> when the page
      // supplies food artwork (see getFoodImageSrc above), otherwise a
      // plain div styled as a CSS triangle.
      const foodPiece = document.createElement(foodImageSrc ? 'img' : 'div');
      foodPiece.className = 'snake-food__piece';
      if (foodImageSrc) {
        foodPiece.src = foodImageSrc;
        foodPiece.alt = '';
      }
      foodEl.appendChild(foodPiece);
      positionCell(foodEl, food);
      field.appendChild(foodEl);

      // Every segment is a soft, pyramid-ish blob (see .snake-segment in
      // scss/components/_snake-game.scss) — it's `.snake-body` (not the
      // field itself) that carries the goo filter (see ensureGooFilter()
      // above), so only the snake's own blobs melt together; the food and
      // the rest of the field stay crisp.
      const body = document.createElement('div');
      body.className = 'snake-body';
      // The tail-most `flatRemaining` segments (see above) are drawn
      // flatter (SEGMENT_HEIGHT_SCALE_FLAT) and rounder (.is-flat) than
      // the rest — every segment starts out that way, and that count
      // shrinks by one per tick from the first bite onwards, so the
      // flat-to-pyramid change travels down the body from the head
      // backwards, one segment at a time, instead of the whole snake
      // changing at once.
      const flatFromIndex = snake.length - flatRemaining;
      snake.forEach((segment, index) => {
        const el = document.createElement('div');
        el.className = 'snake-segment';
        if (index === 0) el.classList.add('is-head');
        // Rounder (see .is-flat in scss/components/_snake-game.scss,
        // which drops the pyramid clip-path in favour of the plain round
        // border-radius already set as this element's base style) for
        // this segment while it's still in the flat/tail portion of the
        // body (see flatFromIndex above) — back to the sharp pyramid
        // shape once the flat-to-pyramid change has travelled past it.
        const isFlat = flatRemaining > 0 && index >= flatFromIndex;
        const heightScale = isFlat ? SEGMENT_HEIGHT_SCALE_FLAT : SEGMENT_HEIGHT_SCALE;
        if (isFlat) el.classList.add('is-flat');
        // The triangle is drawn pointing "up", matching a horizontal
        // stretch of the body — rotated (see .is-vertical in
        // scss/components/_snake-game.scss) when this stretch is actually
        // running up/down instead, so it still points across the body
        // rather than always straight up. Direction comes from whichever
        // neighbour this segment actually has (the next one towards the
        // tail, falling back to the previous one towards the head for the
        // last segment, which has no next) — never a fixed assumption.
        const neighbour = snake[index + 1] || snake[index - 1];
        const isVertical = !!(neighbour && neighbour.y !== segment.y);
        if (isVertical) el.classList.add('is-vertical');
        // Segments are drawn a bit "taller" than their own cell (see
        // heightScale above) for a more upright, pyramid-like silhouette
        // instead of a squat blob — stretched along whichever axis the
        // triangle is actually pointing along (width instead of height
        // when `is-vertical`, so the rotated triangle isn't skewed onto a
        // box with the wrong aspect ratio).
        positionCell(el, segment, heightScale, isVertical);
        body.appendChild(el);
      });
      field.appendChild(body);
    }

    // Draws `cell` at its exact grid position, `scale` times the normal
    // cell size (default 1, used as-is by the food) along one axis —
    // height for a horizontal/default segment, width instead when
    // `stretchWidth` is true (a vertical-stretch segment, see is-vertical
    // above) so the rotated triangle is stretched along the same axis it's
    // actually pointing along rather than skewed onto the wrong aspect
    // ratio. Centered on the same grid cell either way (the extra size is
    // split evenly on both sides via the offsets), so this never shifts
    // the underlying grid alignment collision logic relies on. Every px
    // value is also multiplied by getRenderScale() (see above), so this
    // still lines up with the field's own actual rendered size on a
    // viewport narrow enough to shrink it below its natural size.
    function positionCell(el, cell, scale = 1, stretchWidth = false) {
      const baseCell = cellSize * getRenderScale();
      const width = stretchWidth ? baseCell * scale : baseCell;
      const height = stretchWidth ? baseCell : baseCell * scale;
      const xOffset = (width - baseCell) / 2;
      const yOffset = (height - baseCell) / 2;
      el.style.width = `${width}px`;
      el.style.height = `${height}px`;
      el.style.transform = `translate(${cell.x * baseCell - xOffset}px, ${cell.y * baseCell - yOffset}px)`;
    }

    function onCrash() {
      cancelAnimationFrame(rafId);
      game.classList.add('is-hit');
      window.setTimeout(() => game.classList.remove('is-hit'), 300);

      if (attempt < maxAttempts) {
        onAttemptLost();
      } else {
        onLose();
      }
    }

    function onAttemptLost() {
      over = true;
      attempt += 1;
      const attemptsLeft = maxAttempts - attempt + 1;
      setStatus(`Perdu ! Il te reste ${attemptsLeft} essai${attemptsLeft > 1 ? 's' : ''}.`);
      showAlert('is-lost', `Touché ! Il te reste ${attemptsLeft} essai${attemptsLeft > 1 ? 's' : ''} sur ${maxAttempts}.`);
      showOverlay('Perdu !', { label: 'Réessayer', onClick: retryAttempt });
    }

    function retryAttempt() {
      hideOverlay();
      if (alertEl) alertEl.hidden = true;
      setStatus(`${goal} Toblerone à croquer, ${maxAttempts - attempt + 1} essai(s) restant(s).`);
      startRun();
    }

    function onLose() {
      over = true;
      setStatus('Plus de vies — tu as perdu cette fois-ci.');
      showAlert('is-lost', `Perdu ! Tu as utilisé tes ${maxAttempts} essais — reviens un autre jour pour réessayer.`);
      game.dispatchEvent(new CustomEvent('snake-game:lost', { bubbles: true }));

      if (preview) {
        SiteGameUI.goToGameEnd('defeat');
        return;
      }

      SiteCookie.setGame(storageKey, { date: SiteDate.todaySlug(), failed: true });
      SitePageFade.fadeOut();
      SiteGameUI.goToDefeat();
    }

    function onWin() {
      over = true;
      cancelAnimationFrame(rafId);
      field.classList.add('is-won');
      setStatus('Tu as croqué tout le Toblerone ! 🎉');
      showAlert('is-won', 'Gagné !');
      showOverlay('Gagné ! 🎉');

      if (preview) {
        SiteGameUI.goToGameEnd('victory');
        return;
      }

      SiteGameUI.revealWinForm('snake');
      game.dispatchEvent(new CustomEvent('snake-game:won', { bubbles: true }));
    }

    function setStatus(message) {
      if (status) status.textContent = message;
    }

    function showAlert(stateClass, message) {
      if (!alertEl) return;
      alertEl.textContent = message;
      alertEl.classList.remove('is-won', 'is-lost');
      alertEl.classList.add(stateClass);
      alertEl.hidden = false;
    }

    let overlayEl = null;

    function showOverlay(message, button) {
      hideOverlay();
      overlayEl = document.createElement('div');
      overlayEl.className = 'snake-overlay';

      const text = document.createElement('p');
      text.textContent = message;
      overlayEl.appendChild(text);

      if (button) {
        const actionButton = document.createElement('button');
        actionButton.type = 'button';
        actionButton.className = 'btn snake-overlay__replay';
        actionButton.textContent = button.label;
        actionButton.addEventListener('click', button.onClick);
        overlayEl.appendChild(actionButton);
      }

      field.appendChild(overlayEl);
    }

    function hideOverlay() {
      if (overlayEl) {
        overlayEl.remove();
        overlayEl = null;
      }
    }
  });
}

document.addEventListener('DOMContentLoaded', initSnakeGame);
