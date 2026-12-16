// Reusable "catch what falls" game.
//
// Any element opting in with `data-js="catch-game"` becomes playable — no
// per-page JS required. Candies and pieces of charcoal fall from the top of
// the field at random horizontal positions; the player slides a bag left
// and right along the bottom of the field (pointer drag or Left/Right arrow
// keys — the bag never moves vertically) to catch them.
//
// Catching a candy counts towards the goal. Catching a piece of charcoal
// counts as a mistake. Letting anything (candy or charcoal) simply fall
// past the bag is free — only a bad catch costs a mistake, the same
// "mistakes, not misses" convention js/drop-game.js uses for wrong drops.
//
// Expected markup inside the container:
//   data-catch-field    the fixed-size viewport everything falls inside
//   data-catch-bag      the bag element, moved horizontally only — holds a
//                       single <img> (the bag's own art) whose natural
//                       width/height is used to size the bag while keeping
//                       its real proportions (see fitWithinBox() below)
//   data-catch-status   status text (progress / mid-run messages)
//   data-catch-start    optional button that kicks off the first run (the
//                       game starts immediately if this is absent)
//   data-catch-images (hidden, holds the candy/charcoal candidate pool, one
//                      <img> each):
//     data-key            unique id for this image (purely informational)
//     data-catch-valid    "true" for a candy (must be caught), "false" for
//                         a piece of charcoal (must be avoided)
//     width/height        the image's natural pixel size, read without
//                         waiting for it to load (same convention as
//                         js/flappy-game.js's mountain images) — used to
//                         size each falling item so it keeps its own real
//                         proportions instead of being stretched/cropped
//                         into a fixed box.
//
// Optional attributes on the container:
//   data-catch-goal          candies to catch to win (default 15) — this
//                            still gates the "claim your win" form, but is
//                            no longer shown to the player as a visible cap;
//                            the status line instead shows the current run's
//                            score and the all-time record (see below)
//   data-catch-max-misses    pieces of charcoal allowed before losing
//                            (default 3)
//   data-catch-storage-key   key used to remember a loss so a page refresh
//                            can't be used to retry (defaults to
//                            `catch-<path>`, derived from the URL, matching
//                            the `<game>-<date>` scheme used by
//                            js/drop-game.js and js/flappy-game.js) — stored
//                            via the shared SiteCookie (see
//                            js/site-cookie.js), so this game's result lives
//                            alongside every other field in the site's one
//                            cookie.
//
// The best candy count ever reached on this storage key is kept as a
// "record" under `<storage-key>-record` in the same shared SiteCookie, and
// shown alongside the current run's own score instead of a fixed goal.
//
// On a win (goal candies caught, internally, without a visible limit), this
// shows `#catch-form-wrapper` (if present on the page) — the same way the
// other day-games gate their "claim your win" form. The standalone preview
// copy under views/pages/games/ (see SiteGameUI.isPreview()) never checks
// this goal at all — it just keeps running for score/record until a loss.
//
// On the configured number of bad catches, the shared SiteCookie records
// `{ date, failed: true }` under this game's storage key. If that's already
// present on load, the game renders as already lost and falling is
// disabled.
import { SiteCookie } from './site-cookie.js';
import { SiteDate } from './site-date.js';
import { SiteGameUI } from './site-game-ui.js';
import { SitePageFade } from './site-page-fade.js';

export function initCatchGame() {
  const games = document.querySelectorAll('[data-js="catch-game"]');

  const FALL_SPEED_MIN = 150; // px/s — starting (slow) speed, at the beginning of a run
  const FALL_SPEED_MAX = 560; // px/s — fastest speed, reached as a run goes on
  const SPEED_RAMP_DURATION = 30000; // ms — time spent playing for the fall speed to go from FALL_SPEED_MIN to FALL_SPEED_MAX
  const FALL_SPEED_JITTER = 0.15; // +/- this fraction of randomness around the current ramped speed, per item, so items don't all fall at the exact same pace
  const SPAWN_INTERVAL = 700; // ms between spawns
  const CANDY_CHANCE = 0.65; // the rest fall as charcoal
  const ITEM_MAX_SIZE = 50; // px — longer side of each falling item's box
  const BAG_MAX_SIZE = 120; // px — longer side of the bag's box
  const BAG_CATCH_MARGIN = -35; // px — lets an item be caught this far above the bag image's own top edge, so it visually "enters" the bag's opening instead of needing to reach its drawn top
  const ROTATION_SPEED_MIN = 10; // deg/s
  const ROTATION_SPEED_MAX = 200; // deg/s

  // Scales `width`/`height` down (or up) so the longer side exactly fits
  // `maxSize`, without distorting the image's actual aspect ratio — used
  // for both the bag and every falling item, so every image renders at its
  // own real proportions instead of being stretched or cropped into a
  // fixed square.
  function fitWithinBox(width, height, maxSize) {
    if (!width || !height) return { width: maxSize, height: maxSize };
    const ratio = width / height;
    return ratio >= 1
      ? { width: maxSize, height: maxSize / ratio }
      : { width: maxSize * ratio, height: maxSize };
  }

  // Reads an <img>'s natural size — from the image itself if it's already
  // loaded, otherwise falling back to its width/height attributes (the
  // same convention js/flappy-game.js uses for its mountain images), so
  // sizing never has to wait on a load event.
  function naturalSize(img) {
    const width = img.naturalWidth || parseInt(img.getAttribute('width'), 10) || 0;
    const height = img.naturalHeight || parseInt(img.getAttribute('height'), 10) || 0;
    return { width, height };
  }

  // Reads the candy/charcoal candidate pool straight from the page's own
  // hidden `[data-catch-images]` markup — see the doc comment above.
  function getItemPool(game) {
    const container = game.querySelector('[data-catch-images]');
    if (!container) return [];

    return [...container.querySelectorAll('img')].map((img) => {
      const { width, height } = naturalSize(img);
      return {
        src: img.getAttribute('src'),
        alt: img.getAttribute('alt') || '',
        valid: img.dataset.catchValid === 'true',
        width,
        height,
      };
    });
  }

  games.forEach((game) => {
    const field = game.querySelector('[data-catch-field]');
    const bag = game.querySelector('[data-catch-bag]');
    const status = game.querySelector('[data-catch-status]');
    const startButton = game.querySelector('[data-catch-start]');
    if (!field || !bag) return;

    const goal = parseInt(game.dataset.catchGoal, 10) || 15;
    const maxMisses = parseInt(game.dataset.catchMaxMisses, 10) || 3;
    const storageKey = game.dataset.catchStorageKey || `catch-${location.pathname}`;
    const recordKey = `${storageKey}-record`;
    // See SiteGameUI.isPreview() — the standalone games/ showcase copy of
    // this game skips the cookie-backed loss entirely and goes to
    // /game-end instead of /defeat or revealing a wrapped claim form.
    const preview = SiteGameUI.isPreview(game);

    const itemPool = getItemPool(game);
    const candyPool = itemPool.filter((item) => item.valid);
    const charcoalPool = itemPool.filter((item) => !item.valid);

    let score = 0;
    let record = SiteCookie.get(recordKey) || 0;
    let misses = 0;
    let over = false;
    let started = false;

    let fieldWidth = field.clientWidth;
    let fieldHeight = field.clientHeight;

    // Size the bag from its own <img>'s real proportions, rather than a
    // fixed square — falls back to a square box if the page didn't give
    // the bag an image.
    const bagImg = bag.querySelector('img');
    const bagNaturalSize = bagImg ? naturalSize(bagImg) : { width: 0, height: 0 };
    const bagSize = fitWithinBox(bagNaturalSize.width, bagNaturalSize.height, BAG_MAX_SIZE);
    bag.style.width = `${bagSize.width}px`;
    bag.style.height = `${bagSize.height}px`;

    const bagWidth = bag.offsetWidth || bagSize.width;
    let bagX = (fieldWidth - bagWidth) / 2;

    let items = []; // { y, x, width, height, el, valid }
    let rafId = null;
    let lastTime = null;
    let nextSpawnIn = 0;
    // Time spent actually falling, in ms — drives the speed ramp (see
    // currentFallSpeed() below). Only reset by a fresh run (startRun()), not
    // by a wrong catch — a mistake clears what's currently falling (see
    // clearFallingItems()) but keeps the speed the run had already reached.
    let elapsed = 0;

    bag.style.left = `${bagX}px`;

    if (!preview && SiteCookie.getGame(storageKey)) {
      over = true;
      lockGame();
      setStatus('Tu as déjà perdu cette partie — reviens un autre jour pour réessayer.');
      SitePageFade.fadeOut();
      SiteGameUI.goToDefeat();
      return;
    }

    setStatus(`Attrape un maximum de bonbons avec la boîte — ${maxMisses} erreurs de charbon autorisées seulement ! Record : ${record} bonbon${record > 1 ? 's' : ''}.`);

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

    field.addEventListener('pointermove', onPointerMove);
    field.addEventListener('pointerdown', onPointerMove);
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', () => {
      keysPressed.left = false;
      keysPressed.right = false;
    });

    function onPointerMove(event) {
      if (over || !started) return;
      const fieldRect = field.getBoundingClientRect();
      moveBagTo(event.clientX - fieldRect.left - bagWidth / 2);
    }

    const BAG_KEY_SPEED = 650; // px/s — how fast held arrow keys slide the bag
    const keysPressed = { left: false, right: false };

    function onKeyDown(event) {
      if (over || !started) return;
      if (event.code === 'ArrowLeft') {
        event.preventDefault();
        keysPressed.left = true;
      } else if (event.code === 'ArrowRight') {
        event.preventDefault();
        keysPressed.right = true;
      }
    }

    function onKeyUp(event) {
      if (event.code === 'ArrowLeft') keysPressed.left = false;
      else if (event.code === 'ArrowRight') keysPressed.right = false;
    }

    // Moves the bag continuously for as long as an arrow key stays held,
    // instead of jumping a fixed step per keydown — smoother, and not at
    // the mercy of the browser's own key-repeat timing/rate.
    function applyKeyMovement(dt) {
      if (!keysPressed.left && !keysPressed.right) return;
      const direction = (keysPressed.right ? 1 : 0) - (keysPressed.left ? 1 : 0);
      if (direction !== 0) moveBagTo(bagX + direction * BAG_KEY_SPEED * dt);
    }

    function moveBagTo(left) {
      bagX = Math.max(0, Math.min(left, fieldWidth - bagWidth));
      bag.style.left = `${bagX}px`;
    }

    function startRun() {
      items.forEach((item) => item.el.remove());
      items = [];
      nextSpawnIn = 0;
      lastTime = null;
      elapsed = 0;
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(loop);
    }

    // Clears whatever's currently falling after a wrong catch, so the
    // player gets a clean field again, but — unlike startRun() — leaves
    // `elapsed` untouched, so the fall speed stays at whatever the run had
    // already ramped up to instead of dropping back to the slow start.
    function clearFallingItems() {
      items.forEach((item) => item.el.remove());
      items = [];
      nextSpawnIn = SPAWN_INTERVAL;
    }

    // The fall speed ramps up the longer a run goes on, from FALL_SPEED_MIN
    // at the start to FALL_SPEED_MAX after SPEED_RAMP_DURATION ms of actual
    // falling (see `elapsed`).
    function currentFallSpeed() {
      const progress = Math.min(elapsed / SPEED_RAMP_DURATION, 1);
      return FALL_SPEED_MIN + (FALL_SPEED_MAX - FALL_SPEED_MIN) * progress;
    }

    function loop(time) {
      if (over) return;

      if (lastTime === null) lastTime = time;
      const dt = Math.min((time - lastTime) / 1000, 0.05);
      lastTime = time;
      elapsed += dt * 1000;

      applyKeyMovement(dt);

      nextSpawnIn -= dt * 1000;
      if (nextSpawnIn <= 0) {
        spawnItem();
        nextSpawnIn = SPAWN_INTERVAL + (Math.random() - 0.5) * 300;
      }

      updateItems(dt);

      rafId = requestAnimationFrame(loop);
    }

    function spawnItem() {
      const valid = Math.random() < CANDY_CHANCE;
      const candidates = valid ? candyPool : charcoalPool;
      if (candidates.length === 0) return;

      const choice = candidates[Math.floor(Math.random() * candidates.length)];
      const size = fitWithinBox(choice.width, choice.height, ITEM_MAX_SIZE);

      const el = document.createElement('img');
      el.className = `catch-item ${valid ? 'is-candy' : 'is-charcoal'}`;
      el.src = choice.src;
      el.alt = choice.alt;
      el.style.width = `${size.width}px`;
      el.style.height = `${size.height}px`;
      field.appendChild(el);

      const x = Math.random() * Math.max(fieldWidth - size.width, 0);
      el.style.left = `${x}px`;
      el.style.top = '0px';

      // A random spin speed and direction per item, and a fall speed derived
      // from the run's current ramped speed (see currentFallSpeed()) plus a
      // little per-item jitter, so items don't all fall at the exact same
      // pace but still track the run's overall speed-up over time.
      const rotationSpeed =
        (ROTATION_SPEED_MIN + Math.random() * (ROTATION_SPEED_MAX - ROTATION_SPEED_MIN)) *
        (Math.random() < 0.5 ? -1 : 1);
      const baseFallSpeed = currentFallSpeed();
      const jitter = 1 + (Math.random() * 2 - 1) * FALL_SPEED_JITTER;
      const fallSpeed = Math.min(
        FALL_SPEED_MAX,
        Math.max(FALL_SPEED_MIN, baseFallSpeed * jitter)
      );

      items.push({ x, y: 0, width: size.width, height: size.height, el, valid, rotation: 0, rotationSpeed, fallSpeed });
    }

    function updateItems(dt) {
      // The bag's own top edge, minus BAG_CATCH_MARGIN — the hit zone
      // starts that much higher, so an item is caught while it's still
      // visually above the bag's drawn edge, rather than only once it's
      // level with it (which, with the bag's pocket drawn inset from the
      // top of its image, looked like items were bouncing off the bag
      // instead of landing inside it).
      const bagTop = fieldHeight - (bag.offsetHeight || bagSize.height) - BAG_CATCH_MARGIN;

      items = items.filter((item) => {
        item.y += item.fallSpeed * dt;
        item.rotation += item.rotationSpeed * dt;
        item.el.style.top = `${item.y}px`;
        item.el.style.transform = `rotate(${item.rotation}deg)`;

        if (item.y + item.height >= bagTop) {
          const overlapStart = Math.max(item.x, bagX);
          const overlapEnd = Math.min(item.x + item.width, bagX + bagWidth);

          if (overlapStart < overlapEnd) {
            item.el.remove();
            if (item.valid) {
              onCatchCandy();
            } else {
              onCatchCharcoal();
            }
            return false;
          }
        }

        if (item.y >= fieldHeight) {
          item.el.remove();
          return false;
        }

        return true;
      });
    }

    function onCatchCandy() {
      score += 1;
      if (score > record) {
        record = score;
        SiteCookie.set(recordKey, record);
      }
      setStatus(`Miam ! ${score} bonbon${score > 1 ? 's' : ''} attrapés — record : ${record}.`);

      bag.classList.add('is-correct-flash');
      setTimeout(() => bag.classList.remove('is-correct-flash'), 300);

      // The preview copy (/game/<name>, see SiteGameUI.isPreview()) just
      // keeps playing for score/record — only the real day pages gate a
      // win behind the goal.
      if (!preview && score >= goal) {
        onWin();
      }
    }

    function onCatchCharcoal() {
      misses += 1;
      setStatus(`Pouah, du charbon ! ${Math.max(maxMisses - misses, 0)} erreurs restantes.`);

      bag.classList.remove('is-wrong');
      void bag.offsetWidth; // force reflow so the shake restarts even on back-to-back misses
      bag.classList.add('is-wrong');
      setTimeout(() => bag.classList.remove('is-wrong'), 400);

      if (misses >= maxMisses) {
        onLose();
      } else {
        clearFallingItems();
      }
    }

    function onWin() {
      over = true;
      cancelAnimationFrame(rafId);
      setStatus('Bravo, la boîte est pleine !');
      lockGame();
      SiteGameUI.revealWinForm('catch');

      game.dispatchEvent(new CustomEvent('catch-game:won', { bubbles: true }));
    }

    function onLose() {
      over = true;
      cancelAnimationFrame(rafId);
      setStatus(`Plus de chances — tu as perdu cette fois-ci, avec ${score} bonbon${score > 1 ? 's' : ''} attrapés (record : ${record}).`);
      lockGame();
      game.dispatchEvent(new CustomEvent('catch-game:lost', { bubbles: true }));

      if (preview) {
        SiteGameUI.goToGameEnd('defeat');
        return;
      }

      SiteCookie.setGame(storageKey, { date: SiteDate.todaySlug(), failed: true });
      SitePageFade.fadeOut();
      SiteGameUI.goToDefeat();
    }

    function lockGame() {
      field.classList.add('is-locked');
      if (startButton) startButton.disabled = true;
    }

    function setStatus(message) {
      if (status) status.textContent = message;
    }
  });
}

document.addEventListener('DOMContentLoaded', initCatchGame);
