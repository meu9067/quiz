// Reusable crane stacking game — opt in with `data-js="crane-game"` on any
// container. No page-specific JS is required. A crane carries a block back
// and forth; pressing the drop button freezes its horizontal position and
// drops it vertically. Each block must land within ALIGNMENT_TOLERANCE_RATIO
// (60%) of its width of the previous block's position (or the centered base
// for the first block) — i.e. it just needs to meaningfully overlap, not be
// dead-center.
// A miss only loses that one block — the blocks already stacked stay put;
// place five blocks total, across as many misses as `data-crane-max-attempts`
// allows, to win.
//
// The drop itself animates over FALL_DURATION_MS (see scss/components/_crane-game.scss
// for the matching CSS transition) — the style change that starts it is
// applied two animation frames after the block is first painted at the
// crane's height, not one. A single rAF can still land in the same paint as
// the initial inline styles on some browsers, which skips the transition
// entirely and makes the block jump straight to its end position — with
// overflow: hidden and a miss sending it below the field, that jump reads as
// the block just vanishing instead of falling.
//
// Expected markup inside the container:
//   data-crane-field       positioned viewport for the crane and blocks
//   data-crane-carriage    crane head (positioned horizontally by this script)
//     data-crane-held      one reusable held block inside the carriage
//   data-crane-stack       positioned overlay for blocks already landed
//   data-crane-drop        button to release the held block / retry after a miss
//   data-crane-status      text for instructions and the stack/attempt count
//   data-crane-alert       prominent win/loss message (initially hidden)
// The field also needs a centered `.crane-base` beneath the stack. Block
// elements are cloned from the held block and created by this script.
// See scss/components/_crane-game.scss for the field, crane and block sizes.
//
// Optional attributes on the container:
//   data-crane-max-attempts  misses the player can make before a final loss
//                            (default 2; blocks already stacked are kept
//                            across a miss)
//   data-crane-win-count     blocks needed to win (default 5)
//   data-crane-random-order  shuffles data-crane-images once per load, so
//                            each attempt stacks the games in a different
//                            order instead of always the same sequence.
//   data-crane-storage-key   remembers a final loss across refreshes (defaults
//                            to `crane-<path>`, derived from the URL, like
//                            the other day games). Uses the shared SiteCookie
//                            with `{ date: SiteDate.todaySlug(), failed: true }`.
//   data-crane-image         single image URL shown on every block, instead
//                            of the plain amber block (as a CSS background
//                            image, covering and centered). The block's
//                            width/height ratio matches this image exactly.
//   data-crane-images        comma-separated list of image URLs, one per
//                            block position (1st block gets the 1st image,
//                            2nd block the 2nd, etc.); the list cycles if
//                            there are fewer images than blocks to place.
//                            Takes priority over data-crane-image. Each
//                            block takes its own width and height straight
//                            from its own image's exact natural size (so a
//                            wide image yields a wide, short block and a
//                            narrow one a narrow, tall block — real game
//                            boxes aren't all the same footprint), scaled
//                            by one shared factor so relatively bigger
//                            images still render bigger. The gated day
//                            pages fit a known, fixed `winningBlockCount`
//                            by shrinking that shared scale up front
//                            instead, same as before. The standalone
//                            preview (see below) has no such cap: there,
//                            the whole scene (stack, base and every landed
//                            block) instead sinks a little with every
//                            block placed, from the very first one — see
//                            `CONTINUOUS_SINK_PX` and the `cameraOffset`
//                            mechanics below.
//
// On five successful drops, `SiteGameUI.revealWinForm('crane')` unhides
// `#crane-form-wrapper` (rendered by win-form-wrapper.hbs); no loss is saved
// on a win. After the last failed attempt, the game records the loss, fades
// the page with SitePageFade and redirects via SiteGameUI.goToDefeat(). An
// already-recorded loss immediately locks the button and redirects on load.
//
// The standalone preview copy under views/pages/games/ (see
// SiteGameUI.isPreview()) never hits that win cap at all: it just keeps
// going, block after block, for as long as the player keeps landing them.
// The best run ever reached is kept as a "record" under
// `<storage-key>-record` in the same shared SiteCookie and shown alongside
// the current run's own count — the same convention js/catch-game.js and
// js/flappy-game.js use for their own endless-mode previews. A preview run
// still ends (and redirects via SiteGameUI.goToGameEnd('defeat')) on the
// last failed attempt, same as the gated day pages. The crane's own swing
// also speeds up a little with every block placed in the preview (see
// `SWAY_SPEEDUP_PER_BLOCK`), making a long run gradually harder instead of
// staying at one constant pace forever.
import { SiteCookie } from './site-cookie.js';
import { SiteDate } from './site-date.js';
import { SiteGameUI } from './site-game-ui.js';
import { SitePageFade } from './site-page-fade.js';

// How long a drop (successful or missed) takes to animate, and how long the
// crane takes to sway from one side to the other — both slower than the
// first pass at this game, which felt instant rather than animated. Keep
// FALL_DURATION_MS in sync with the `top` transition duration in
// scss/components/_crane-game.scss.
const FALL_DURATION_MS = 900;
const SWAY_PERIOD_MS = 1400;
// Period of the base's own side-to-side sway, used only when
// `data-crane-moving-base="true"` is set on the container (see
// `data-crane-base` on .crane-base). Deliberately a multiple of
// SWAY_PERIOD_MS so the base visibly drifts slower than the crane rather
// than racing it — the whole point of the moving-base variant is that the
// player has to track two independent rhythms instead of one.
const BASE_SWAY_PERIOD_MS = SWAY_PERIOD_MS * 3;
// How much faster the crane's own side-to-side swing gets with every
// block successfully placed, in the endless `/game/crane` preview only
// (see `preview` below) — a small fraction taken off its current period
// each time, so it creeps up gradually rather than jumping speed. Never
// applies to the gated day pages, which keep the single constant
// `SWAY_PERIOD_MS` throughout, same as before.
const SWAY_SPEEDUP_PER_BLOCK = 0.14;
// Fastest the crane's swing period is ever allowed to reach, no matter how
// many blocks have been placed — without a floor, `SWAY_SPEEDUP_PER_BLOCK`
// would keep compounding forever and eventually make the crane swing
// faster than the drop button (and the player) could ever keep up with.
const SWAY_PERIOD_MIN_MS = 500;
// Peak tilt the held block swings to, in degrees, as it travels — like a
// real block hanging off a cable rather than one rigidly glued to the
// carriage. Derived from the sway's velocity (a cosine, 90° out of phase
// with the sine driving its position) rather than its position, so the
// block tilts most as it passes the center — where it's moving fastest —
// and straightens out near the turnaround points, same as a pendulum.
const SWING_ANGLE_DEG = 6;
// Matches .crane-base's height in scss/components/_crane-game.scss, so the
// first block lands exactly on top of the floor instead of floating above
// it or sinking into it.
const FLOOR_HEIGHT_PX = 32;
// How far a block's center can drift from the target (previous block's
// center, or the field's center for the first one) and still count as a
// landing, as a fraction of the block's width — i.e. the block is allowed
// to be off-center as long as it still overlaps the target by at least
// (1 - 2 * ALIGNMENT_TOLERANCE_RATIO) of its width. A block that visibly
// rests on the stack/floor shouldn't be declared a miss just for not being
// dead-center.
const ALIGNMENT_TOLERANCE_RATIO = 0.6;
// Default blocks needed to win when `data-crane-win-count` isn't set — also
// how many block heights the crane-image sizing has to fit into the field's
// available vertical space (see `winningBlockCount` usage below).
const DEFAULT_WINNING_BLOCK_COUNT = 5;
// Minimum `top` (px, within the field) the next block is allowed to land
// at — enough clearance below where it hangs off the carriage's cable
// (see `HELD_TOP_PX`) for its own height plus `DROP_CLEARANCE_PX`, so it
// never lands overlapping (or behind) the crane itself. This is only a
// safety floor for unusually tall blocks — see `CONTINUOUS_SINK_PX` below
// for how the scene normally scrolls.
// Matches `.crane-held`'s `top` in scss/components/_crane-game.scss (and
// the literal `'88px'` this file sets on a block the instant it's
// released) — where a block hangs from the carriage's cable before it
// starts falling.
const HELD_TOP_PX = 88;
const DROP_CLEARANCE_PX = 20;
// Extra buffer (px) the newest block's own top edge must keep clear of the
// field's very top (y = 0) on top of `DROP_CLEARANCE_PX` below the crane —
// without it, a short block (little height to add to `minDropTop`) could
// still land visibly crammed right up against the top edge of the field
// itself, even though it's technically clear of the carriage.
const FIELD_TOP_MARGIN_PX = 140;
// How far (px) the whole scene (stack, base, every landed block) sinks
// with every single block placed, starting with the very first one —
// see `cameraOffset` below. A small, constant amount rather than however
// much room the next block happens to need, so the pile recedes
// gradually and continuously from the start of a run instead of staying
// put for a while and then jumping all at once the moment the field
// actually runs out of room.
const CONTINUOUS_SINK_PX = 10;

// Parses `data-crane-images` (comma-separated, one slot per block position)
// or falls back to a single `data-crane-image` repeated for every block.
// Returns an empty array when neither is set, so callers can fall back to
// the plain CSS block.
function parseBlockImages(game) {
  if (game.dataset.craneImages) {
    return game.dataset.craneImages
      .split(',')
      .map((url) => url.trim())
      .filter(Boolean);
  }
  if (game.dataset.craneImage) return [game.dataset.craneImage.trim()];
  return [];
}

// Paints `el` with the image for block position `index` (0-based), cycling
// through `images` if there are fewer images than blocks. Does nothing when
// `images` is empty, leaving the plain CSS block styling in place.
function applyBlockImage(el, images, index) {
  if (!images.length) return;
  el.style.backgroundImage = `url(${images[index % images.length]})`;
  el.style.backgroundSize = 'cover';
  el.style.backgroundPosition = 'center';
  el.style.backgroundRepeat = 'no-repeat';
  // Drops the plain-block inset shadow, which would otherwise overlay the
  // image with a dark gradient it was never designed to sit under.
  el.classList.add('has-image');
}

// Resolves to the source image's natural pixel size, or null if it can't be
// loaded (missing file, network error, etc.) — callers fall back to the
// plain block's own default size in that case.
function loadImageSize(url) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img.naturalWidth && img.naturalHeight ? { width: img.naturalWidth, height: img.naturalHeight } : null);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

// Fisher-Yates shuffle — used to randomize block image order (see
// `data-crane-random-order`) without mutating the input array, so repeated
// calls (there are none today, but future callers shouldn't be surprised)
// each get an independent shuffle.
function shuffle(items) {
  const result = items.slice();
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

export async function initCraneGame() {
  const games = Array.from(document.querySelectorAll('[data-js="crane-game"]'));
  await Promise.all(games.map(async (game) => {
    const field = game.querySelector('[data-crane-field]');
    const carriage = game.querySelector('[data-crane-carriage]');
    const held = game.querySelector('[data-crane-held]');
    const stack = game.querySelector('[data-crane-stack]');
    const button = game.querySelector('[data-crane-drop]');
    const status = game.querySelector('[data-crane-status]');
    const alert = game.querySelector('[data-crane-alert]');
    const base = game.querySelector('[data-crane-base]');
    if (!field || !carriage || !held || !stack || !button) return;

    const storageKey = game.dataset.craneStorageKey || `crane-${location.pathname}`;
    // See SiteGameUI.isPreview() — the standalone games/ showcase copy of
    // this game skips the cookie-backed loss entirely and goes to
    // /game-end instead of /defeat or revealing a wrapped claim form. It
    // also never hits the win cap below (see `winningBlockCount` usage
    // further down): it just keeps going, block after block, for as long
    // as the player keeps landing them, and tracks the best run ever
    // reached as a "record" under `<storage-key>-record` in the same
    // shared SiteCookie — the same convention js/catch-game.js and
    // js/flappy-game.js use for their own endless-mode previews.
    const preview = SiteGameUI.isPreview(game);
    const recordKey = `${storageKey}-record`;
    let record = SiteCookie.get(recordKey) || 0;
    if (!preview && SiteCookie.getGame(storageKey)) {
      button.disabled = true;
      game.classList.add('is-lost');
      if (status) status.textContent = 'Tu as déjà perdu cette partie — reviens un autre jour pour réessayer.';
      if (alert) {
        alert.hidden = false;
        alert.classList.add('is-lost');
        alert.textContent = 'Partie déjà perdue — reviens un autre jour pour réessayer.';
      }
      SitePageFade.fadeOut();
      SiteGameUI.goToDefeat();
      return;
    }

    let blockImages = parseBlockImages(game);
    if (game.dataset.craneRandomOrder === 'true') blockImages = shuffle(blockImages);
    // Each block position gets its own width and height, taken straight
    // from its own image's natural pixel size (scaled by one shared
    // factor, `scale` below) — so a wide image yields a wide, short block
    // and a narrow one a narrow, tall block, instead of every block being
    // forced into one shared width.
    const sizes = blockImages.length ? await Promise.all(blockImages.map(loadImageSize)) : [];

    const fieldWidth = field.clientWidth || 360;
    const fieldHeight = field.clientHeight || 640; // .crane-field is `height: 80vh`; this is only a fallback for layouts without one (e.g. tests).
    const winningBlockCount = Math.max(1, parseInt(game.dataset.craneWinCount, 10) || DEFAULT_WINNING_BLOCK_COUNT);
    const defaultWidth = held.offsetWidth || 80;
    const defaultHeight = held.offsetHeight || 40;
    // Scales every image's natural size to roughly the plain block's own
    // size on average, so a page that mixes `data-crane-images` with the
    // existing field/carriage sizing still looks proportioned — then, like
    // the old fixed-width version, this is uniformly reduced further below
    // if the full stack wouldn't fit the field.
    let scale = 1;
    if (sizes.length) {
      const widths = sizes.map((size) => (size ? size.width : defaultWidth));
      const avgWidth = widths.reduce((sum, width) => sum + width, 0) / widths.length;
      if (avgWidth) scale = defaultWidth / avgWidth;
    }
    // Width and height for block position `index` (0-based), cycling
    // through `sizes` if there are fewer images than blocks to place.
    // Falls back to the plain block's own default size when there are no
    // images, or that position's image failed to load.
    function dimsForIndex(index) {
      const size = sizes.length ? sizes[index % sizes.length] : null;
      if (!size) return { width: defaultWidth, height: defaultHeight };
      return {
        // Floors at a handful of px rather than 0, so a pathologically
        // sized image still leaves a visible sliver instead of
        // disappearing.
        width: Math.max(20, Math.floor(size.width * scale)),
        height: Math.max(4, Math.floor(size.height * scale)),
      };
    }
    // The endless preview (see `preview` below) keeps every block at its
    // own real size and instead scrolls the scene as the stack grows past
    // the field (see `cameraOffset`/`CONTINUOUS_SINK_PX`). The gated day
    // pages keep their original, simpler behaviour instead: since they
    // only ever need to fit exactly `winningBlockCount` blocks, the shared
    // scale is reduced up front so the full stack fits above the floor —
    // without changing any block's shape relative to the others — rather
    // than scrolling mid-game.
    if (!preview && sizes.length) {
      const availableHeight = fieldHeight - FLOOR_HEIGHT_PX;
      let totalHeight = 0;
      for (let i = 0; i < winningBlockCount; i += 1) totalHeight += dimsForIndex(i).height;
      if (totalHeight > availableHeight) {
        scale *= availableHeight / totalHeight;
      }
    }
    let blockWidth = dimsForIndex(0).width;
    // The carriage's own box (and the cable centered within it via
    // `::before`) is otherwise a fixed 80px in CSS — if the held block is
    // narrower or wider than that (its width can shrink above), it ends up
    // sitting flush against one edge of the carriage instead of hanging
    // centered under the cable. Matching the carriage's width to the
    // block's keeps it centered regardless of the block's own width.
    carriage.style.width = `${blockWidth}px`;
    let placed = 0;
    let attempt = 1;
    let waitingForRetry = false;
    const maxAttempts = Math.max(1, parseInt(game.dataset.craneMaxAttempts, 10) || 2);
    let x = (fieldWidth - blockWidth) / 2;
    let animationId;
    // Total height of the blocks already landed, used instead of
    // `placed * blockHeight` to place the next block correctly now that
    // blocks can have different heights.
    let stackedHeight = 0;

    // Moving-base setup: `base` sways on its own, slower rhythm than the
    // crane when `movingBase` is enabled. `baseX` is its current center,
    // kept live so both the alignment target (for the first block) and the
    // falling block's miss check can read it at any moment. Every block
    // already landed is remembered with its offset from `baseX` at the
    // instant it landed, so it can be dragged along with the base each
    // frame instead of staying wherever it was dropped.
    const movingBase = Boolean(base) && game.dataset.craneMovingBase === 'true';
    const baseWidth = base ? (base.offsetWidth || 180) : 0;
    const baseAmplitude = Math.max(0, (fieldWidth - baseWidth) * 0.42);
    let baseX = fieldWidth / 2;
    const landedBlocks = [];
    // How far (px) the whole scene has scrolled down so far — grows by
    // `CONTINUOUS_SINK_PX` on every single block placed (see below),
    // dragging every already-landed block and the base down with it, and
    // is only ever bumped further to guarantee clearance for an unusually
    // tall block (see `minDropTop`). Never shrinks.
    let cameraOffset = 0;

    // Shifts every landed block (and the base) down to the current
    // `cameraOffset`. Called whenever that offset grows, so blocks placed
    // before the scroll started still end up in the right spot relative to
    // the new one, instead of staying at their original (now stale) `top`.
    function applyCameraOffset() {
      landedBlocks.forEach(({ el, logicalTop }) => {
        el.style.top = `${logicalTop + cameraOffset}px`;
      });
      if (base) base.style.bottom = `${-cameraOffset}px`;
    }
    // Virtual animation clock for `sway` — see its own comment for why this
    // (rather than the raw rAF timestamp) is what drives the sine/cosine.
    let elapsed = 0;
    let lastFrameTime = 0;
    let skipNextDelta = false;
    // The crane's own current swing period (preview only — see
    // `SWAY_SPEEDUP_PER_BLOCK`) and the phase accumulator driven by it.
    // Kept separate from `elapsed` (which still drives the base's own
    // sway at a fixed period) because integrating `delta / craneSwayPeriod`
    // every frame — rather than dividing the raw elapsed time by whatever
    // the period happens to be right now — is what lets the period change
    // between frames without the crane's position jumping.
    let craneSwayPeriod = SWAY_PERIOD_MS;
    let cranePhase = 0;
    // True once `sway` has actually executed a frame — scheduling it via
    // `requestAnimationFrame` only queues the callback, and in this test
    // suite's mocked rAF (which never auto-fires), a drop can resolve and
    // call `resumeSway` before `sway` has run even once. Treating that as a
    // "resume" would wrongly skip the very first frame's delta instead of
    // consuming it like every frame before it, in real usage, already
    // would have.
    let hasRunFrame = false;

    // Sizes and paints `el` for block position `index`, cycling through the
    // images/sizes if there are fewer than blocks to place. Does nothing
    // when there are no images, leaving the plain CSS block as-is.
    function setBlockForIndex(el, index) {
      if (!blockImages.length) return;
      const dims = dimsForIndex(index);
      el.style.width = `${dims.width}px`;
      el.style.height = `${dims.height}px`;
      applyBlockImage(el, blockImages, index);
    }

    setBlockForIndex(held, placed);

    function sway(time) {
      // `time` is the raw rAF timestamp — real wall-clock time, which keeps
      // advancing even while the sway loop is paused (every drop cancels it
      // for FALL_DURATION_MS). Feeding that straight into the sine/cosine
      // below would make whatever it drives — the carriage, and with a
      // moving base, the base and the whole pile riding it — jump to
      // wherever the real-time phase landed the instant the loop resumed,
      // instead of continuing smoothly from where it was paused. `delta` is
      // the time actually elapsed since the last frame that ran: the very
      // first frame consumes the full timestamp (nothing came before it to
      // measure a delta against), and a later pause skips its one delta
      // (see `resumeSway`'s `skipNextDelta`, below), so neither costs the
      // clock anything it shouldn't.
      let delta;
      if (!hasRunFrame) {
        delta = time;
      } else if (!skipNextDelta) {
        delta = time - lastFrameTime;
      } else {
        delta = 0;
      }
      hasRunFrame = true;
      skipNextDelta = false;
      lastFrameTime = time;
      elapsed += delta;
      // The crane's own swing speeds up over a preview run (see
      // `SWAY_SPEEDUP_PER_BLOCK`), so its position is driven by `cranePhase`
      // — integrated frame by frame at whatever `craneSwayPeriod` currently
      // is — rather than `elapsed / SWAY_PERIOD_MS` directly, which would
      // jump the instant the period changed. Outside the preview, the
      // period never changes, so this is equivalent to the old formula.
      craneSwayPeriod = preview ? craneSwayPeriod : SWAY_PERIOD_MS;
      cranePhase += delta / craneSwayPeriod;
      x = (fieldWidth - blockWidth) / 2 + Math.sin(cranePhase) * Math.max(0, (fieldWidth - blockWidth) * 0.42);
      carriage.style.left = `${x}px`;
      held.style.transform = `rotate(${Math.cos(cranePhase) * SWING_ANGLE_DEG}deg)`;
      if (movingBase) {
        baseX = fieldWidth / 2 + Math.sin(elapsed / BASE_SWAY_PERIOD_MS) * baseAmplitude;
        base.style.left = `${baseX - baseWidth / 2}px`;
        // CSS centers the static base with `left: 50%; transform:
        // translateX(-50%)` — overriding `left` alone would leave that
        // translate shifting it an extra half-width off from `baseX`.
        base.style.transform = 'none';
        landedBlocks.forEach(({ el, offset, width }) => {
          el.style.left = `${baseX + offset - width / 2}px`;
        });
      }
      animationId = requestAnimationFrame(sway);
    }

    // Resumes the sway loop after a pause (a drop in flight cancels it) —
    // `skipNextDelta` makes the next `sway` call add a zero delta instead of
    // measuring the (pause-length) gap against `lastFrameTime`, which is
    // what keeps the resume from jumping.
    function resumeSway() {
      skipNextDelta = true;
      animationId = requestAnimationFrame(sway);
    }

    carriage.style.left = `${x}px`;
    animationId = requestAnimationFrame(sway);
    if (status) {
      status.textContent = preview
        ? `Empile le plus de jeux possible — record : ${record}.`
        : 'Tu as droit à 5 tentatives.';
    }

    button.addEventListener('click', () => {
      if (waitingForRetry) {
        waitingForRetry = false;
        game.classList.remove('is-hit');
        if (alert) alert.hidden = true;
        // The drop that triggered this retry hid the crane's carried-block
        // preview (see `held.hidden = true` below) and never un-hid it —
        // so without this, the new attempt's crane swings back and forth
        // with nothing visibly inside it, reading as if the blocks had
        // disappeared.
        held.hidden = false;
        button.textContent = 'Lâcher le bloc';
        x = (fieldWidth - blockWidth) / 2;
        carriage.style.left = `${x}px`;
        if (status) status.textContent = `Nouvel essai (${attempt} / ${maxAttempts}) : aligne le bloc ${placed + 1} !`;
        resumeSway();
        return;
      }
      button.disabled = true;
      cancelAnimationFrame(animationId);
      held.hidden = true;

      const block = held.cloneNode(true);
      block.hidden = false;
      block.removeAttribute('data-crane-held');
      block.setAttribute('data-crane-block', '');
      block.classList.remove('crane-held');
      block.classList.add('crane-block');
      block.style.left = `${x}px`;
      block.style.top = `${HELD_TOP_PX}px`;
      field.appendChild(block);
      const thisBlockHeight = dimsForIndex(placed).height;
      const logicalTop = fieldHeight - FLOOR_HEIGHT_PX - stackedHeight - thisBlockHeight;
      // Sinks the scene a little with every block, from the very first one
      // (see `CONTINUOUS_SINK_PX`) — and further still if that's not
      // enough to keep this block clear of the crane (see `minDropTop`).
      // Never scrolls back up: once it grows, it persists for every block
      // (and the base) already placed. The new offset is computed now but
      // not *applied* until the block's own fall starts, below — so the
      // already-landed stack and base scroll down in the very same
      // animation frame the new block starts falling, instead of jumping
      // to their new spot the instant the drop button was pressed.
      // Only the endless preview scrolls at all — the gated day pages fit
      // their fixed `winningBlockCount` blocks up front instead (see the
      // shrink-to-fit `scale` above), so `cameraOffset` simply never grows
      // for them and this is a no-op.
      const minDropTop = HELD_TOP_PX + thisBlockHeight + DROP_CLEARANCE_PX + FIELD_TOP_MARGIN_PX;
      const nextCameraOffset = preview ? Math.max(cameraOffset + CONTINUOUS_SINK_PX, minDropTop - logicalTop) : cameraOffset;
      const targetTop = logicalTop + nextCameraOffset;
      const targetX = placed ? parseFloat(stack.lastElementChild.style.left) : baseX - blockWidth / 2;
      const missed = Math.abs(x - targetX) > blockWidth * ALIGNMENT_TOLERANCE_RATIO;
      if (missed) {
        block.classList.add('is-falling');
      }
      // Start the vertical transition two frames after the block has been
      // painted at the crane's height — a single rAF can still coalesce
      // with the initial paint in some browsers, silently skipping the CSS
      // transition and making the block jump (or, past the field's
      // `overflow: hidden` edge on a miss, appear to just vanish) straight
      // to its end position instead of visibly falling.
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          if (nextCameraOffset > cameraOffset) {
            cameraOffset = nextCameraOffset;
            // Shifts the already-landed stack and base in this same frame
            // — their own `top`/`bottom` CSS transition (see
            // scss/components/_crane-game.scss) then animates that shift
            // over FALL_DURATION_MS, in lockstep with the new block's own
            // fall below, rather than jumping instantly.
            applyCameraOffset();
          }
          block.style.top = `${missed ? fieldHeight + thisBlockHeight : targetTop}px`;

        });
      });
      window.setTimeout(() => {
        if (missed) {
          block.remove();
          // The red "miss" flash is shown only now, once the block has
          // actually finished falling (past the floor and off-field) —
          // flashing it the instant the button was clicked made the game
          // look lost before the block had even started its drop.
          game.classList.add('is-hit');
          if (attempt < maxAttempts) {
            attempt += 1;
            waitingForRetry = true;
            const remaining = maxAttempts - attempt + 1;
            if (status) status.textContent = `Le bloc est tombé ! Il te reste ${remaining} essai${remaining > 1 ? 's' : ''}.`;
            if (alert) {
              alert.textContent = 'Perdu pour cet essai ! Tu peux réessayer.';
              alert.classList.add('is-lost');
              alert.hidden = false;
            }
            button.textContent = 'Réessayer';
            button.disabled = false;
          } else {
            game.classList.add('is-lost');
            if (status) status.textContent = 'Le bloc est tombé — tu as perdu cette fois-ci.';
            if (alert) {
              alert.textContent = 'Perdu ! Reviens un autre jour pour réessayer.';
              alert.classList.add('is-lost');
              alert.hidden = false;
            }
            game.dispatchEvent(new CustomEvent('crane-game:lost', { bubbles: true }));
            if (preview) {
              SiteGameUI.goToGameEnd('defeat');
            } else {
              SiteCookie.setGame(storageKey, { date: SiteDate.todaySlug(), failed: true });
              SitePageFade.fadeOut();
              SiteGameUI.goToDefeat();
            }
          }
          return;
        }
        stack.appendChild(block);
        block.classList.add('is-stacked');
        // Lands flat on the stack/floor — it fell at whatever tilt the
        // crane's swing left it with, and only straightens out now that
        // it's settled, not while it's still in the air.
        block.style.transform = 'none';
        if (movingBase) {
          landedBlocks.push({ el: block, offset: (x + blockWidth / 2) - baseX, width: blockWidth, logicalTop });
        } else {
          landedBlocks.push({ el: block, offset: 0, width: blockWidth, logicalTop });
        }
        stackedHeight += thisBlockHeight;
        placed += 1;
        if (preview) {
          // Endless mode: no win cap, just keep stacking — only the best
          // run ever reached (the "record") is remembered, across reloads,
          // via the shared SiteCookie.
          if (placed > record) {
            record = placed;
            SiteCookie.set(recordKey, record);
          }
          // Each landed block nudges the crane's own swing a little
          // faster (see `SWAY_SPEEDUP_PER_BLOCK`), capped at
          // `SWAY_PERIOD_MIN_MS` so it never outpaces the player entirely.
          // Emitting the new period as an event (same convention as
          // `crane-game:won`/`crane-game:lost` below) is what lets tests
          // observe the speedup without reaching into closure-private
          // state.
          craneSwayPeriod = Math.max(SWAY_PERIOD_MIN_MS, craneSwayPeriod * (1 - SWAY_SPEEDUP_PER_BLOCK));
          game.dispatchEvent(new CustomEvent('crane-game:speed', { detail: { period: craneSwayPeriod }, bubbles: true }));
          if (status) status.textContent = `${placed} jeux empilés — record : ${record}. Aligne le suivant !`;
          setBlockForIndex(held, placed);
          blockWidth = dimsForIndex(placed).width;
          carriage.style.width = `${blockWidth}px`;
          held.hidden = false;
          button.disabled = false;
          resumeSway();
          return;
        }
        if (placed === winningBlockCount) {
          game.classList.add('is-won');
          if (alert) {
            alert.textContent = `Gagné ! Tu as empilé les ${winningBlockCount} jeux.`;
            alert.classList.add('is-won');
            alert.hidden = false;
          }
          SiteGameUI.revealWinForm('crane');
          game.dispatchEvent(new CustomEvent('crane-game:won', { bubbles: true }));
          return;
        }
        if (status) status.textContent = `${placed} / ${winningBlockCount} jeux empilés. Aligne le suivant !`;
        setBlockForIndex(held, placed);
        // The next block can be a different width than the one just
        // placed — keep the carriage (and the crane's own swing range,
        // read from `blockWidth` in `sway`) matched to whichever block is
        // actually hanging from it now.
        blockWidth = dimsForIndex(placed).width;
        carriage.style.width = `${blockWidth}px`;
        held.hidden = false;
        button.disabled = false;
        resumeSway();
      }, FALL_DURATION_MS);
    });
  }));
}

document.addEventListener('DOMContentLoaded', initCraneGame);
