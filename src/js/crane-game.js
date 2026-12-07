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
//   data-crane-storage-key   remembers a final loss across refreshes (defaults
//                            to `crane-<path>`, derived from the URL, like
//                            the other day games). Uses the shared SiteCookie
//                            with `{ date: SiteDate.todaySlug(), failed: true }`.
//   data-crane-image         single image URL shown on every block, instead
//                            of the plain amber block (as a CSS background
//                            image, covering and centered). The block's
//                            width/height ratio matches this image exactly
//                            (width stays fixed, height follows the image).
//   data-crane-images        comma-separated list of image URLs, one per
//                            block position (1st block gets the 1st image,
//                            2nd block the 2nd, etc.); the list cycles if
//                            there are fewer images than blocks to place.
//                            Takes priority over data-crane-image. Each
//                            block keeps the shared block width but takes
//                            its own height from its own image's exact
//                            aspect ratio, so a tall image yields a tall
//                            block and a wide image a short one. If the
//                            full 5-block stack would be taller than the
//                            field, the shared block width (and so every
//                            block's height) is scaled down to fit —
//                            without changing any block's actual ratio.
//
// On five successful drops, `SiteGameUI.revealWinForm('crane')` unhides
// `#crane-form-wrapper` (rendered by win-form-wrapper.hbs); no loss is saved
// on a win. After the last failed attempt, the game records the loss, fades
// the page with SitePageFade and redirects via SiteGameUI.goToDefeat(). An
// already-recorded loss immediately locks the button and redirects on load.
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
// Blocks needed to win — also how many block heights the crane-image sizing
// has to fit into the field's available vertical space (see
// WINNING_BLOCK_COUNT usage below).
const WINNING_BLOCK_COUNT = 5;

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

// Resolves to the source image's width/height ratio, or null if it can't be
// loaded (missing file, network error, etc.) — callers fall back to the
// plain block's own square-ish proportions in that case.
function loadAspectRatio(url) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img.naturalWidth && img.naturalHeight ? img.naturalWidth / img.naturalHeight : null);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

// Turns an image's true width/height ratio into the block height to use for
// a fixed `blockWidth` — not clamped to any particular shape, so the block
// always matches its image exactly. Oversized stacks are instead handled
// by uniformly shrinking `blockWidth` (see the WINNING_BLOCK_COUNT check
// below), which scales every block's height down with it and so keeps
// each one's true ratio intact. Falls back to `defaultHeight` (the plain
// block's own shape) when there's no ratio.
function heightFromAspectRatio(aspectRatio, blockWidth, defaultHeight) {
  if (!aspectRatio) return defaultHeight;
  // Floors at a handful of px rather than 0, so a pathologically wide
  // image still leaves a visible (if thin) sliver instead of disappearing.
  return Math.max(4, Math.round(blockWidth / aspectRatio));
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
    if (!field || !carriage || !held || !stack || !button) return;

    const storageKey = game.dataset.craneStorageKey || `crane-${location.pathname}`;
    // See SiteGameUI.isPreview() — the standalone games/ showcase copy of
    // this game skips the cookie-backed loss entirely and goes to
    // /game-end instead of /defeat or revealing a wrapped claim form.
    const preview = SiteGameUI.isPreview(game);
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

    const blockImages = parseBlockImages(game);
    // Each block position gets its own height, taken from its own image's
    // aspect ratio (all blocks keep the same width) — so a tall image
    // produces a tall block and a wide image a short one, instead of every
    // block being forced into one shared size.
    const aspectRatios = blockImages.length ? await Promise.all(blockImages.map(loadAspectRatio)) : [];

    const fieldWidth = field.clientWidth || 360;
    const fieldHeight = field.clientHeight || 640; // .crane-field is `height: 80vh`; this is only a fallback for layouts without one (e.g. tests).
    let blockWidth = held.offsetWidth || 80;
    const defaultBlockHeight = held.offsetHeight || 40;
    // Height for block position `index` (0-based), cycling through
    // `aspectRatios` if there are fewer images than blocks to place.
    function blockHeightForIndex(index) {
      if (!aspectRatios.length) return defaultBlockHeight;
      return heightFromAspectRatio(aspectRatios[index % aspectRatios.length], blockWidth, defaultBlockHeight);
    }
    if (aspectRatios.length) {
      // A full stack of tall images (e.g. a near-square or portrait photo
      // at the full block width) can add up to more height than the field
      // has room for above the floor — the topmost blocks would then land
      // with a negative `top` and be clipped by the field's
      // `overflow: hidden`, looking like they'd vanished. Shrinking the
      // shared block width (and, with it, every block's height, which
      // stays proportional to its own image) keeps the full 5-block stack
      // within the field instead.
      const availableHeight = fieldHeight - FLOOR_HEIGHT_PX;
      let totalHeight = 0;
      for (let i = 0; i < WINNING_BLOCK_COUNT; i += 1) totalHeight += blockHeightForIndex(i);
      if (totalHeight > availableHeight) {
        blockWidth = Math.max(20, Math.floor(blockWidth * (availableHeight / totalHeight)));
      }
    }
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

    // Sizes and paints `el` for block position `index`, cycling through the
    // images/ratios if there are fewer than blocks to place. Does nothing
    // when there are no images, leaving the plain CSS block as-is.
    function setBlockForIndex(el, index) {
      if (!blockImages.length) return;
      el.style.width = `${blockWidth}px`;
      el.style.height = `${blockHeightForIndex(index)}px`;
      applyBlockImage(el, blockImages, index);
    }

    setBlockForIndex(held, placed);

    function sway(time) {
      x = (fieldWidth - blockWidth) / 2 + Math.sin(time / SWAY_PERIOD_MS) * Math.max(0, (fieldWidth - blockWidth) * 0.42);
      carriage.style.left = `${x}px`;
      held.style.transform = `rotate(${Math.cos(time / SWAY_PERIOD_MS) * SWING_ANGLE_DEG}deg)`;
      animationId = requestAnimationFrame(sway);
    }

    carriage.style.left = `${x}px`;
    animationId = requestAnimationFrame(sway);
    if (status) status.textContent = 'Tu as droit à 5 tentatives.';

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
        animationId = requestAnimationFrame(sway);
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
      block.style.top = '88px';
      field.appendChild(block);
      const thisBlockHeight = blockHeightForIndex(placed);
      const targetTop = fieldHeight - FLOOR_HEIGHT_PX - stackedHeight - thisBlockHeight;
      const targetX = placed ? parseFloat(stack.lastElementChild.style.left) : (fieldWidth - blockWidth) / 2;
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
        stackedHeight += thisBlockHeight;
        placed += 1;
        if (placed === WINNING_BLOCK_COUNT) {
          game.classList.add('is-won');
          if (status) status.textContent = 'Bravo ! Tes 5 blocs tiennent debout ! 🎉';
          if (alert) {
            alert.textContent = 'Gagné ! Tu as empilé les 5 blocs.';
            alert.classList.add('is-won');
            alert.hidden = false;
          }
          if (preview) {
            SiteGameUI.goToGameEnd('victory');
          } else {
            SiteGameUI.revealWinForm('crane');
          }
          game.dispatchEvent(new CustomEvent('crane-game:won', { bubbles: true }));
          return;
        }
        if (status) status.textContent = `${placed} / 5 blocs empilés. Aligne le suivant !`;
        setBlockForIndex(held, placed);
        held.hidden = false;
        button.disabled = false;
        animationId = requestAnimationFrame(sway);
      }, FALL_DURATION_MS);
    });
  }));
}

document.addEventListener('DOMContentLoaded', initCraneGame);
