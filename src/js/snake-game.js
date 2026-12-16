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
//   data-snake-speed          ms between moves once a run is at full pace
//                             (default 160) — each run actually starts
//                             slower than this and ramps down to it over
//                             its first ~20 moves (see START_SPEED_MULTIPLIER
//                             / SPEED_RAMP_TICKS in js/snake-game.js), so
//                             it visibly speeds up rather than running at
//                             one constant pace throughout.
//   data-snake-goal           pieces of Toblerone to grab to win (default 5)
//                             — ignored by the standalone preview copy under
//                             views/pages/games/ (see SiteGameUI.isPreview()),
//                             which never ends at a goal: the snake just
//                             keeps growing, tracking the current run's own
//                             count and an all-time record (see below)
//                             instead.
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
// The preview copy's best Toblerone count ever eaten is kept as a "record"
// under `<storage-key>-record` in the same shared SiteCookie, and shown
// alongside the current run's own count.
//
// The preview copy's score bar (see `[data-snake-score-image]` below)
// instead shows remaining lives/attempts, not progress towards a goal —
// see updateScoreImage() below.
//
// The preview copy also scatters a handful of pieces of coal across the
// grid (see `[data-snake-coal-image]`, e.g. views/pages/games/snake.hbs) —
// static obstacles that crash the snake exactly like a wall or its own
// tail, the same instant the head reaches one.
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
// How many grid cells, all the way around, food is kept away from — food
// only ever spawns *inside* this margin (see foodMinX/foodMaxX/foodMinY/
// foodMaxY below), so a piece of Toblerone never appears right at the
// border, on top of the field's own CSS padding (see
// scss/components/_snake-game.scss). The snake itself is unrestricted —
// it can still travel all the way to the real wall.
const BORDER_MARGIN_CELLS = 1;
const DEFAULT_SPEED_MS = 160;
// Each run starts this much slower than `speedMs` (its final/fastest
// pace) — e.g. 1.6 means the very first move takes 60% longer than the
// last one — then ramps back down to `speedMs` over SPEED_RAMP_TICKS
// moves (see startRun()/step() below), so a run visibly picks up pace the
// longer it goes rather than being a single constant speed throughout.
const START_SPEED_MULTIPLIER = 1.6;
const SPEED_RAMP_TICKS = 20;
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
// (see data-snake-status) with that photo, cropped shorter per piece of
// progress — towards `data-snake-goal` for the real day pages, or towards
// running out of lives for the preview copy (see updateScoreImage() below).
// Falls back to `null` (plain text status only) for any page that doesn't
// supply one.
function getScoreImageSrc(game) {
  const template = game.querySelector('[data-snake-score-image]');
  const img = template?.querySelector('img');
  return img?.getAttribute('src') || null;
}

// Reads a hazard piece of coal's artwork the same way (see
// getFoodImageSrc above) — a hidden `[data-snake-coal-image]` container
// holding one `<img>` (see views/pages/games/snake.hbs). Only read for the
// preview copy (see `preview` in initSnakeGame below) — the real day pages
// don't scatter coal at all.
function getCoalImageSrc(game) {
  const template = game.querySelector('[data-snake-coal-image]');
  const img = template?.querySelector('img');
  return img?.getAttribute('src') || null;
}

// How many static coal hazards cover the preview's grid — scaled to the
// grid's own area (not a fixed count) so a bigger/smaller field still gets
// a sensibly sparse scattering of obstacles. Clamped to a sane floor/ceiling
// so a tiny custom grid doesn't end up unplayable and a huge one doesn't
// end up wall-to-wall coal.
const COAL_CELLS_PER_HAZARD = 100;
const COAL_MIN_COUNT = 2;
const COAL_MAX_COUNT = 5;


// width — purely cosmetic (see updateScoreImage() below): instead of a
// plain straight vertical cut, the revealed/cropped-away edge is sliced at
// a slight angle, so it looks more like the bar is being bitten away than
// mechanically masked off.
const SCORE_IMAGE_SLANT_PERCENT = 6;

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
    // Where food is allowed to spawn — inset by BORDER_MARGIN_CELLS on
    // every side (see its definition above), so a piece of Toblerone never
    // appears right at the border. The snake itself isn't restricted to
    // this area — it can still travel all the way to the actual wall.
    const foodMinX = BORDER_MARGIN_CELLS;
    const foodMinY = BORDER_MARGIN_CELLS;
    const foodMaxX = cols - 1 - BORDER_MARGIN_CELLS;
    const foodMaxY = rows - 1 - BORDER_MARGIN_CELLS;
    const foodImageSrc = getFoodImageSrc(game);
    const scoreImageSrc = getScoreImageSrc(game);
    ensureGooFilter();
    // See SiteGameUI.isPreview() — the standalone games/ showcase copy of
    // this game skips the cookie-backed loss entirely and goes to
    // /game-end instead of /defeat or revealing a wrapped claim form. It
    // also never ends at the goal, and scatters coal hazards — see
    // getCoalImageSrc() above and the `preview` branches below.
    const preview = SiteGameUI.isPreview(game);
    const coalImageSrc = preview ? getCoalImageSrc(game) : null;
    const recordKey = `${storageKey}-record`;

    // `.snake-field` carries its own padding and border (see
    // scss/components/_snake-game.scss) so the grid/snake/food never touch
    // (and visually clip against) the border — read both back here rather
    // than hard-coded so they stay in sync. Two separate things are
    // needed to actually get that gap, not just one:
    //  1. The field's outer box (set just below) is grown by padding +
    //     border on top of the natural `cols * cellSize` grid size, since
    //     `box-sizing: border-box` (see scss/base/_reset.scss) shrinks the
    //     content area by both — skipping either used to shrink the grid
    //     just enough for `overflow: hidden` to clip the last row/column,
    //     making a wall hit look like the snake passed straight through
    //     instead of visibly colliding.
    //  2. Every segment/food position (see positionCell() below) is
    //     explicitly shifted by `fieldPaddingLeft`/`fieldPaddingTop`.
    //     Absolutely positioned children with `top/left: 0` align flush
    //     with the *padding edge* of their containing block — i.e. right
    //     where the padding starts, immediately inside the border — they
    //     do NOT get pushed past the padding the way normal in-flow
    //     content would. Without this explicit shift the padding only
    //     ever showed up as extra unused space on the far (bottom/right)
    //     side, leaving the near (top/left) side of the grid still flush
    //     against the border with no gap at all — so a wall hit on that
    //     side still looked uncollided.
    const fieldStyle = window.getComputedStyle(field);
    const fieldPaddingLeft = parseFloat(fieldStyle.paddingLeft) || 0;
    const fieldPaddingTop = parseFloat(fieldStyle.paddingTop) || 0;
    const fieldPaddingX = fieldPaddingLeft + (parseFloat(fieldStyle.paddingRight) || 0);
    const fieldPaddingY = fieldPaddingTop + (parseFloat(fieldStyle.paddingBottom) || 0);
    const fieldBorderX = (parseFloat(fieldStyle.borderLeftWidth) || 0) + (parseFloat(fieldStyle.borderRightWidth) || 0);
    const fieldBorderY = (parseFloat(fieldStyle.borderTopWidth) || 0) + (parseFloat(fieldStyle.borderBottomWidth) || 0);
    // A non-flat segment is drawn `SEGMENT_HEIGHT_SCALE` times taller than
    // its own cell (see positionCell() below), centered on that cell —
    // meaning it bleeds past the cell's own edge by this much on either
    // side. For a segment sitting in the grid's first/last row or column,
    // that bleed eats straight into (and without this, past) the plain
    // CSS padding above, undoing it — so it's added as its own extra
    // inset on top of that padding, not folded into it, since it only
    // applies to the stretched dimension of the segments (not the food,
    // which is never stretched) and scales with `cellSize`, not a fixed
    // CSS px value.
    const segmentOverflow = Math.ceil(((SEGMENT_HEIGHT_SCALE - 1) / 2) * cellSize);
    const gridInsetLeft = fieldPaddingLeft + segmentOverflow;
    const gridInsetTop = fieldPaddingTop + segmentOverflow;
    const fieldExtraX = fieldPaddingX + fieldBorderX + segmentOverflow * 2;
    const fieldExtraY = fieldPaddingY + fieldBorderY + segmentOverflow * 2;

    field.style.width = `${cols * cellSize + fieldExtraX}px`;
    // `.snake-field` only constrains *width* (`max-width: 100%`, see
    // scss/components/_snake-game.scss) — on a narrow viewport the
    // rendered width shrinks below the natural size set above, but an
    // explicit pixel `height` would never shrink along with it on its
    // own, so `height` is deliberately left `auto` here and derived from
    // `aspect-ratio` instead (an explicit height would make
    // `aspect-ratio` inert — it only resolves a dimension that's actually
    // `auto`). getRenderScale() below derives its one scale factor purely
    // from how much the width shrank and applies it uniformly to every
    // dimension — without the height actually following it via this
    // ratio, the field's rendered height would stay at its full,
    // un-shrunk size while the logical grid (and the collision bounds
    // that come with it) got scaled down to match the width instead,
    // leaving a real gap between the bottom (and only the bottom — width
    // stays self-consistent by construction) of the visible playing field
    // and where the snake actually dies hitting the bottom "wall".
    // Locking the box to this aspect ratio makes the browser derive the
    // height from exactly the same shrink factor as the width, so the two
    // stay in sync and a single scale factor is valid again.
    field.style.height = 'auto';
    field.style.aspectRatio = `${cols * cellSize + fieldExtraX} / ${rows * cellSize + fieldExtraY}`;

    // `.snake-field` has `max-width: 100%` (see
    // scss/components/_snake-game.scss) — on a narrow viewport the box
    // itself visually shrinks below its natural `cols * cellSize +
    // fieldExtraX` width set above, but every px computed from
    // `cellSize` directly (segment/food size and position) would stay at
    // the UN-shrunk scale, pushing them outside the now-smaller visible
    // box. This reads the field's actual rendered width back out and
    // scales every px placement by how much smaller (never bigger —
    // `max-width` only ever shrinks) it actually ended up, so the grid
    // always stays inside the field regardless of viewport width.
    function getRenderScale() {
      const renderedWidth = field.getBoundingClientRect().width;
      const naturalWidth = cols * cellSize + fieldExtraX;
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
    let scoreLivesEl = null;
    if (scoreImageSrc) {
      const scoreWrapperEl = document.createElement('div');
      scoreWrapperEl.className = 'snake-score-wrapper';
      // Matches the field's own natural width exactly (not just visually
      // approximating it) — both carry the same `max-width: 100%` (see
      // scss/components/_snake-game.scss), so they still shrink together,
      // in step, on a narrow viewport.
      scoreWrapperEl.style.width = field.style.width;
      scoreImageEl = document.createElement('img');
      scoreImageEl.className = 'snake-score';
      scoreImageEl.src = scoreImageSrc;
      scoreImageEl.alt = '';
      scoreWrapperEl.appendChild(scoreImageEl);
      // The preview copy's bar reads as a lives indicator (see
      // updateScoreImage() below), so it gets an explicit "N vies" message
      // next to the photo — the real day pages' bar is goal progress, which
      // the plain status text (see data-snake-status) already announces.
      if (preview) {
        scoreLivesEl = document.createElement('p');
        scoreLivesEl.className = 'snake-score-lives';
        scoreWrapperEl.appendChild(scoreLivesEl);
      }
      if (status) status.classList.add('snake-status--visually-hidden');
      field.insertAdjacentElement('beforebegin', scoreWrapperEl);
    }

    // Crops the score bar's artwork shorter per piece of progress — for the
    // real day pages, per piece of Toblerone eaten so far (as a fraction of
    // `goal`, so the bar reaches fully cropped exactly when the goal is
    // reached); for the preview copy, which has no goal, per life lost
    // instead (as a fraction of `maxAttempts`, see `attemptsUsed` below), so
    // the bar instead reads as a lives/attempts-remaining indicator — with
    // the remaining count also spelled out in `scoreLivesEl` next to it. A
    // `polygon()` clip-path is used (rather than a plain `inset()`, and
    // rather than resizing the image) so the right edge disappears at a
    // slight angle (see SCORE_IMAGE_SLANT_PERCENT above) instead of a flat
    // vertical cut, and so it reveals less of the same photo instead of
    // shrinking/squashing it.
    function updateScoreImage() {
      if (!scoreImageEl) return;
      const fraction = preview ? Math.min(1, attemptsUsed / maxAttempts) : Math.min(1, eaten / goal);
      const revealedPercent = 100 - fraction * 100;
      const topX = Math.max(0, revealedPercent - SCORE_IMAGE_SLANT_PERCENT).toFixed(2);
      const bottomX = Math.max(0, revealedPercent).toFixed(2);
      scoreImageEl.style.clipPath = `polygon(0 0, ${topX}% 0, ${bottomX}% 100%, 0 100%)`;

      if (scoreLivesEl) {
        const livesLeft = Math.max(0, maxAttempts - attemptsUsed);
        scoreLivesEl.textContent = `${livesLeft} vie${livesLeft > 1 ? 's' : ''}`;
      }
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
    let coals = []; // static coal hazards for this run — see placeCoals() below
    let eaten = 0;
    // The most Toblerone eaten so far in this playthrough — unlike `eaten`
    // itself (reset to 0 every time an attempt is lost on a real day page;
    // the preview copy keeps growing across lives instead, see startRun()
    // below), this only ever grows, so it reads like the run's own current
    // "score". Only used by the preview copy (see `preview` above).
    let runBest = 0;
    let record = SiteCookie.get(recordKey) || 0;
    // How many attempts have actually been lost so far — drives the
    // preview copy's score bar (see updateScoreImage() above). Incremented
    // once per crash (see onCrash() below), regardless of whether that
    // crash lost the whole game or just the current attempt.
    let attemptsUsed = 0;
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
    // The actual ms-between-moves for the run in progress — starts above
    // `speedMs` (see START_SPEED_MULTIPLIER) and counts back down to it one
    // step at a time (see step() below); `speedRampStepMs` is the fixed
    // amount shaved off per move, computed once per run so it reaches
    // `speedMs` exactly after SPEED_RAMP_TICKS moves regardless of how slow
    // the configured start actually was.
    let currentSpeedMs = speedMs;
    let speedRampStepMs = 0;

    setStatus(
      preview
        ? `Croque un maximum de Toblerone — ${maxAttempts} essais. Record : ${record}.`
        : `${goal} Toblerone à croquer, ${maxAttempts} essais.`
    );
    updateScoreImage();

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
      const headCenterX = gridInsetLeft + (head.x + 0.5) * baseCell;
      const headCenterY = gridInsetTop + (head.y + 0.5) * baseCell;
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
      // The preview copy never loses its tail on a crash — it keeps
      // whatever length it had already grown to (see `eaten`, left
      // untouched below) and just respawns at the start position with
      // that many segments, instead of resetting back down to 3. The real
      // day pages are unaffected: each lost attempt there still starts a
      // fresh 3-segment snake, as before.
      const startingSegments = preview ? 3 + eaten : 3;
      snake = Array.from({ length: startingSegments }, (_, index) => ({ x: startX - index, y: startY }));
      direction = { x: 1, y: 0 };
      pendingDirection = direction;
      if (!preview) eaten = 0;
      // Only the real, never-yet-grown starting snake gets the flat/round
      // look (see .is-flat in scss/components/_snake-game.scss) — a
      // preview run respawning with an already-grown body (eaten > 0)
      // keeps the sharper pyramid shape it had already earned instead of
      // visually reverting.
      flatRemaining = eaten > 0 ? 0 : snake.length;
      over = false;
      currentSpeedMs = speedMs * START_SPEED_MULTIPLIER;
      speedRampStepMs = (currentSpeedMs - speedMs) / SPEED_RAMP_TICKS;
      updateScoreImage();
      placeCoals();
      placeFood();
      render();

      cancelAnimationFrame(rafId);
      lastTick = 0;
      rafId = requestAnimationFrame(loop);
    }

    // Scatters a handful of static coal hazards across the grid, well clear
    // of the snake's own starting segments — only for the preview copy (see
    // `coalImageSrc` above); every other page gets an empty `coals` array
    // and none of this runs. Unlike the food, these never move or respawn
    // once a run starts — they're the one actual "obstacle" in this game,
    // alongside the walls and the snake's own tail.
    function placeCoals() {
      if (!coalImageSrc) {
        coals = [];
        return;
      }

      const coalCount = Math.min(
        COAL_MAX_COUNT,
        Math.max(COAL_MIN_COUNT, Math.round((cols * rows) / COAL_CELLS_PER_HAZARD))
      );

      const free = [];
      for (let y = foodMinY; y <= foodMaxY; y += 1) {
        for (let x = foodMinX; x <= foodMaxX; x += 1) {
          if (!snake.some((segment) => segment.x === x && segment.y === y)) {
            free.push({ x, y });
          }
        }
      }

      coals = [];
      for (let i = 0; i < coalCount && free.length > 0; i += 1) {
        const index = Math.floor(Math.random() * free.length);
        coals.push(free.splice(index, 1)[0]);
      }
    }

    function placeFood() {
      const free = [];
      for (let y = foodMinY; y <= foodMaxY; y += 1) {
        for (let x = foodMinX; x <= foodMaxX; x += 1) {
          const blocked =
            snake.some((segment) => segment.x === x && segment.y === y) ||
            coals.some((coal) => coal.x === x && coal.y === y);
          if (!blocked) free.push({ x, y });
        }
      }
      food = free[Math.floor(Math.random() * free.length)] || { x: foodMinX, y: foodMinY };
    }

    // Tracks the run's furthest point and the all-time record (see
    // `runBest`/`record` above), and keeps the status line showing both —
    // only called by the preview copy, which has no goal/win to reach.
    function updateRunBest() {
      if (eaten <= runBest) return;
      runBest = eaten;
      if (runBest > record) {
        record = runBest;
        SiteCookie.set(recordKey, record);
      }
      setStatus(`${runBest} Toblerone croqués — record : ${record}.`);
    }

    function loop(time) {
      if (over) return;
      if (!lastTick) lastTick = time;

      if (time - lastTick >= currentSpeedMs) {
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

      if (coals.some((coal) => coal.x === nextHead.x && coal.y === nextHead.y)) {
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
        if (preview) {
          updateRunBest();
          placeFood();
        } else if (eaten >= goal) {
          render();
          onWin();
          return;
        } else {
          placeFood();
          setStatus(`${eaten}/${goal} Toblerone !`);
        }
      } else {
        snake.pop();
      }

      // Counts a tail-most flat segment down to a pyramid one, one per
      // tick, from the first bite onwards (see flatRemaining above) —
      // stays untouched before any bite (eaten still 0).
      if (eaten > 0 && flatRemaining > 0) {
        flatRemaining -= 1;
      }

      // Ramps the pace back down towards `speedMs` by a fixed step per
      // move (see speedRampStepMs above) — every successful move speeds
      // the run up a little, not just moves that eat food, so the whole
      // run gradually picks up pace rather than only getting faster in
      // bursts tied to eating.
      if (currentSpeedMs > speedMs) {
        currentSpeedMs = Math.max(speedMs, currentSpeedMs - speedRampStepMs);
      }

      render();
    }

    function render() {
      field.querySelectorAll('.snake-segment, .snake-food, .snake-coal, .snake-body').forEach((el) => el.remove());

      // Static coal hazards (see placeCoals() above) — only ever present
      // for the preview copy, and drawn once per run since they never move.
      coals.forEach((coal) => {
        const coalEl = document.createElement('div');
        coalEl.className = 'snake-coal';
        const coalPiece = document.createElement(coalImageSrc ? 'img' : 'div');
        coalPiece.className = 'snake-coal__piece';
        if (coalImageSrc) {
          coalPiece.src = coalImageSrc;
          coalPiece.alt = '';
        }
        coalEl.appendChild(coalPiece);
        positionCell(coalEl, coal);
        field.appendChild(coalEl);
      });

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
    // `gridInsetLeft`/`gridInsetTop` shift every cell past both the
    // field's own padding and the segments' own max stretch overflow (see
    // the comment above on gridInsetLeft) — without it an absolutely
    // positioned cell at grid (0, 0) would sit flush with the border,
    // ignoring the padding entirely, and a stretched segment there would
    // bleed straight past even the padding and touch the border.
    function positionCell(el, cell, scale = 1, stretchWidth = false) {
      const baseCell = cellSize * getRenderScale();
      const width = stretchWidth ? baseCell * scale : baseCell;
      const height = stretchWidth ? baseCell : baseCell * scale;
      const xOffset = (width - baseCell) / 2;
      const yOffset = (height - baseCell) / 2;
      el.style.width = `${width}px`;
      el.style.height = `${height}px`;
      el.style.transform = `translate(${gridInsetLeft + cell.x * baseCell - xOffset}px, ${gridInsetTop + cell.y * baseCell - yOffset}px)`;
    }

    function onCrash() {
      cancelAnimationFrame(rafId);
      game.classList.add('is-hit');
      window.setTimeout(() => game.classList.remove('is-hit'), 300);

      attemptsUsed += 1;
      updateScoreImage();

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
      const attemptsMessage = `Perdu ! Il te reste ${attemptsLeft} essai${attemptsLeft > 1 ? 's' : ''}.`;
      setStatus(
        preview
          ? `${attemptsMessage} Toblerone croqués : ${runBest} — record : ${record}.`
          : attemptsMessage
      );
      showAlert('is-lost', `Touché ! Il te reste ${attemptsLeft} essai${attemptsLeft > 1 ? 's' : ''} sur ${maxAttempts}.`);
      showOverlay('Perdu !', { label: 'Réessayer', onClick: retryAttempt });
    }

    function retryAttempt() {
      hideOverlay();
      if (alertEl) alertEl.hidden = true;
      setStatus(
        preview
          ? `Croque un maximum de Toblerone — ${maxAttempts - attempt + 1} essai(s) restant(s). Record : ${record}.`
          : `${goal} Toblerone à croquer, ${maxAttempts - attempt + 1} essai(s) restant(s).`
      );
      startRun();
    }

    function onLose() {
      over = true;
      setStatus(
        preview
          ? `Plus de vies — Toblerone croqués : ${runBest} (record : ${record}).`
          : 'Plus de vies — tu as perdu cette fois-ci.'
      );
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

    // Unreachable for the preview copy — see the `preview` branch in step()
    // above, which never checks the goal at all.
    function onWin() {
      over = true;
      cancelAnimationFrame(rafId);
      field.classList.add('is-won');
      setStatus('Tu as croqué tout le Toblerone ! 🎉');
      showAlert('is-won', 'Gagné !');
      showOverlay('Gagné ! 🎉');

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
