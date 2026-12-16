// Reusable Flappy-Bird-style game.
//
// Any element opting in with `data-js="flappy-game"` becomes playable — no
// per-page JS required. The game waits for a "Start" button press before
// anything moves; the bird is then flapped with a click/tap on the field,
// or the Space/Up Arrow keys. Gravity constantly pulls it down; flapping
// gives it a burst of upward velocity — classic "flappy" physics, driven by
// a requestAnimationFrame loop rather than CSS animations, since obstacles
// are spawned procedurally and collisions need to be checked every frame.
//
// Expected markup inside the container:
//   data-flappy-start   button that kicks off the first run
//   data-flappy-field   the fixed-size viewport everything is drawn in
//   data-flappy-bird     the bird element (flapped up, falls with gravity)
//   data-flappy-goal     the finish-line element revealed once in range
//   data-flappy-status  status text (progress / mid-run retry)
//   data-flappy-alert   a distinct, more prominent message shown only once
//                       the game is over for good (win or final loss) —
//                       kept separate from data-flappy-status so a loss is
//                       impossible to miss even if the status line is easy
//                       to skim past.
//
// Mountains (the obstacles to avoid) and clouds (purely decorative, no
// collision, drifting past slower than the mountains for a bit of depth)
// are created and removed by this script — no obstacle markup is needed on
// the page.
//
// A collision briefly freezes the bird in place and flashes it/the field
// red (`.is-hit`, see scss/components/_flappy-game.scss) before the run
// resets or the game locks for good — long enough (HIT_PAUSE_MS) to
// actually register as a hit rather than silently resetting.
//
// data-flappy-field gets an `.is-playing` class the moment the run actually
// starts (immediately if there's no start button, otherwise on that
// button's click) — a CSS hook for anything that should only apply once
// play has begun, e.g. hiding a "click to flap" hint.
//
// Optional attributes on the container:
//   data-flappy-max-losses     collisions allowed per attempt before that
//                              attempt is lost (default 5) — each one short
//                              of that resets the bird to the start to try
//                              the same attempt again.
//   data-flappy-max-attempts   how many full attempts (each with its own
//                              data-flappy-max-losses budget) the player
//                              gets before a loss is locked in for good
//                              (default 3) — losing an attempt with at
//                              least one left shows a "Réessayer" button
//                              instead of immediately failing the game.
//   data-flappy-goal-distance  world distance (px) to the goal/finish line
//                              (default 4000) — ignored by the standalone
//                              preview copy under views/pages/games/ (see
//                              SiteGameUI.isPreview()), which never ends at
//                              a goal: it just keeps flying for distance,
//                              tracking the current run's furthest point and
//                              an all-time record (see below) instead.
//   data-flappy-storage-key    key used to remember a loss so a page
//                              refresh can't be used to retry (defaults to
//                              `flappy-<path>`, derived from the URL,
//                              matching the `<game>-<date>` scheme used by
//                              js/hangman-game.js and js/drop-game.js) —
//                              stored via the shared SiteCookie (see
//                              js/site-cookie.js), so this game's result
//                              lives alongside every other field in the
//                              site's one cookie.
//
// The preview copy's best distance ever reached is kept as a "record" under
// `<storage-key>-record` in the same shared SiteCookie, and shown alongside
// the current run's own furthest point.
//
// On a win (the goal is reached), this shows `#flappy-form-wrapper` (if
// present on the page) — the same way js/memory-game.js, js/hangman-game.js
// and js/drop-game.js gate their "claim your win" form.
//
// On the configured number of collisions, the shared SiteCookie records
// `{ date, failed: true }` under this game's storage key. If that's already
// present on load, the game renders as already lost and the field stays
// frozen — refreshing the page does not grant a new attempt.
import { SiteCookie } from './site-cookie.js';
import { SiteDate } from './site-date.js';
import { SiteGameUI } from './site-game-ui.js';
import { SitePageFade } from './site-page-fade.js';

export function initFlappyGame() {
  const games = document.querySelectorAll('[data-js="flappy-game"]');

  const GRAVITY = 1400; // px/s^2
  const FLAP_VELOCITY = -440; // px/s, upward
  const MAX_FALL_SPEED = 700; // px/s
  const SPEED = 130; // world-scroll speed, px/s

  const MOUNTAIN_SPACING = 320; // px of world distance between mountains
  const MOUNTAIN_MIN_HEIGHT = 110; // px, measured up from the field's floor
  const MOUNTAIN_MAX_HEIGHT = 260; // px — wide range for varied obstacle sizes
  // Chance a given mountain hangs down from the top of the field instead of
  // rising up from the floor (see maybeSpawnMountain()/checkMountainCollision()
  // below) — purely for variety; each spawn is still a single obstacle
  // either way, never a floor + ceiling pair at the same spot, so there's
  // always room to fly past it.
  const MOUNTAIN_CEILING_CHANCE = 0.35;
  // Fallback set, used only when a page doesn't supply its own mountain
  // images via `[data-flappy-mountain-images]` (see getMountainImages below).
  // Each entry's `ratio` (natural width / natural height) keeps a mountain's
  // rendered width proportional to whatever height it's randomly given, so
  // resizing never stretches the image.
  const DEFAULT_MOUNTAIN_IMAGES = [
    { src: '/images/flappy/flappy-1.png', ratio: 390 / 538 },
    { src: '/images/flappy/flappy-2.png', ratio: 369 / 492 },
  ];

  // Reads the mountain images straight from the page's own markup — a
  // hidden `[data-flappy-mountain-images]` container holding one `<img>`
  // per variant, `width`/`height` attributes set to the image's natural
  // size (so the ratio can be read without waiting for the image to load).
  // Falls back to DEFAULT_MOUNTAIN_IMAGES when a page doesn't provide one,
  // so existing pages/tests keep working untouched.
  function getMountainImages(game) {
    const template = game.querySelector('[data-flappy-mountain-images]');
    if (!template) return DEFAULT_MOUNTAIN_IMAGES;

    const images = Array.from(template.querySelectorAll('img'))
      .map((img) => {
        const width = img.naturalWidth || parseInt(img.getAttribute('width'), 10);
        const height = img.naturalHeight || parseInt(img.getAttribute('height'), 10);
        if (!width || !height) return null;
        return { src: img.getAttribute('src'), ratio: width / height };
      })
      .filter(Boolean);

    return images.length ? images : DEFAULT_MOUNTAIN_IMAGES;
  }

  // Clouds drift at a fraction of the mountains' speed (parallax, like
  // they're further in the background) and never collide with the bird —
  // they're purely decorative.
  const CLOUD_PARALLAX = 0.4;
  const CLOUD_SPACING = 260; // px of (slowed) cloud-world distance apart
  const CLOUD_SPACING_JITTER = 160;

  // How long a hit "freezes" the game (bird stays put, field/bird flash)
  // before the run resets (or the final loss is locked in) — without this,
  // a collision resets everything in the very same frame it happens in,
  // which is too fast to actually notice.
  const HIT_PAUSE_MS = 500;

  games.forEach((game) => {
    const field = game.querySelector('[data-flappy-field]');
    const bird = game.querySelector('[data-flappy-bird]');
    const goal = game.querySelector('[data-flappy-goal]');
    const status = game.querySelector('[data-flappy-status]');
    const alertEl = game.querySelector('[data-flappy-alert]');
    const startButton = game.querySelector('[data-flappy-start]');
    if (!field || !bird) return;

    const mountainImages = getMountainImages(game);

    // A banner layered directly on top of the (now-frozen) field itself —
    // `alertEl`/`status` sit below the field in the markup and are easy to
    // miss, so the win message also gets shown right over the animation.
    const overlay = document.createElement('div');
    overlay.className = 'flappy-overlay';
    overlay.hidden = true;
    field.appendChild(overlay);

    const maxLosses = parseInt(game.dataset.flappyMaxLosses, 10) || 5;
    // How many full attempts (each good for up to maxLosses collisions) the
    // player gets before a loss is locked in for good.
    const maxAttempts = parseInt(game.dataset.flappyMaxAttempts, 10) || 3;
    const goalDistance = parseInt(game.dataset.flappyGoalDistance, 10) || 4000;
    const storageKey = game.dataset.flappyStorageKey || `flappy-${location.pathname}`;
    const recordKey = `${storageKey}-record`;
    // See SiteGameUI.isPreview() — the standalone games/ showcase copy of
    // this game skips the cookie-backed loss entirely and goes to
    // /game-end instead of /defeat or revealing a wrapped claim form. It
    // also never ends at the goal distance — see onWin()/loop() below.
    const preview = SiteGameUI.isPreview(game);

    // DISTANCE_UNIT turns the raw world-distance (px) into a friendlier,
    // smaller number for display — purely cosmetic, doesn't affect any
    // gameplay logic, which still works in px throughout.
    const DISTANCE_UNIT = 10;
    function formatDistance(px) {
      return Math.round(px / DISTANCE_UNIT);
    }

    let losses = 0;
    let attempt = 1;
    let over = false;
    let started = false;
    // The furthest distance reached so far in this playthrough — unlike
    // `distance` itself (reset to 0 every time a life is lost, see
    // startRun()), this only ever grows, so it reads like the run's own
    // current "score". Only used by the preview copy (see `preview` above).
    let runDistance = 0;
    let record = SiteCookie.get(recordKey) || 0;

    if (preview && goal) goal.hidden = true;

    if (!preview && SiteCookie.getGame(storageKey)) {
      over = true;
      setStatus("Tu as déjà perdu cette partie — reviens un autre jour pour réessayer.");
      showAlert('is-lost', 'Partie déjà perdue — reviens un autre jour pour réessayer.');
      if (startButton) startButton.disabled = true;
      SitePageFade.fadeOut();
      SiteGameUI.goToDefeat();
      return;
    }

    const birdX = parseInt(bird.style.left, 10) || 80;
    const birdSize = bird.offsetWidth || 36;

    let fieldWidth = field.clientWidth;
    let fieldHeight = field.clientHeight;

    let distance = 0;
    let cloudDistance = 0;
    let birdY = fieldHeight / 2;
    let velocity = 0;
    let mountains = []; // { worldX, height, el }
    let clouds = []; // { worldX, el, width }
    let nextMountainWorldX = MOUNTAIN_SPACING;
    let nextCloudWorldX = 0;
    let rafId = null;
    let lastTime = null;

    setStatus(
      preview
        ? `${maxLosses} vies, ${maxAttempts} essais. Record : ${formatDistance(record)} m.`
        : `${maxLosses} vies, ${maxAttempts} essais.`
    );

    if (startButton) {
      startButton.addEventListener('click', () => {
        if (over || started) return;
        started = true;
        startButton.disabled = true;
        startButton.hidden = true;
        field.classList.add('is-playing');
        setStatus(
          preview
            ? `Vole le plus loin possible ! ${maxLosses} vies.`
            : `Survole les montagnes et atteins le drapeau. ${maxLosses} vies.`
        );
        startRun();
      });
    } else {
      // No start button on the page: fall back to starting right away.
      started = true;
      field.classList.add('is-playing');
      startRun();
    }

    field.addEventListener('pointerdown', flap);
    document.addEventListener('keydown', onKeyDown);

    function onKeyDown(event) {
      if (event.code === 'Space' || event.code === 'ArrowUp') {
        event.preventDefault();
        flap();
      }
    }

    function flap() {
      if (over || !started) return;
      velocity = FLAP_VELOCITY;
    }

    function startRun() {
      distance = 0;
      cloudDistance = 0;
      birdY = fieldHeight / 2;
      velocity = 0;
      nextMountainWorldX = MOUNTAIN_SPACING;
      nextCloudWorldX = 0;
      mountains.forEach((mountain) => mountain.el.remove());
      mountains = [];
      clouds.forEach((cloud) => cloud.el.remove());
      clouds = [];
      if (goal) goal.style.transform = `translateX(${fieldWidth}px)`;
      field.classList.remove('is-hit');
      bird.classList.remove('is-hit');

      lastTime = null;
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(loop);
    }

    function loop(time) {
      if (over) return;

      if (lastTime === null) lastTime = time;
      const dt = Math.min((time - lastTime) / 1000, 0.05);
      lastTime = time;

      velocity = Math.min(velocity + GRAVITY * dt, MAX_FALL_SPEED);
      birdY += velocity * dt;
      distance += SPEED * dt;
      cloudDistance += SPEED * CLOUD_PARALLAX * dt;

      bird.style.top = `${birdY}px`;
      bird.style.transform = `rotate(${Math.max(-25, Math.min(75, velocity / 10))}deg)`;

      maybeSpawnMountain();
      updateMountains();
      maybeSpawnCloud();
      updateClouds();

      if (birdY <= 0 || birdY + birdSize >= fieldHeight) {
        onCollision();
        return;
      }

      if (checkMountainCollision()) {
        onCollision();
        return;
      }

      if (preview) {
        updateRunDistance();
      } else {
        updateGoal();

        // Win the instant the bird visually reaches the goal line, not when
        // `distance` reaches `goalDistance` — the goal is drawn at
        // `goalDistance - distance` (see updateGoal), so waiting for
        // `distance >= goalDistance` let the bird fly ~100px past the line
        // (its own position, `birdX`) before the win actually triggered.
        if (goalDistance - distance <= birdX) {
          onWin();
          return;
        }
      }

      rafId = requestAnimationFrame(loop);
    }

    // Tracks the run's furthest point and the all-time record (see
    // `runDistance`/`record` above), and keeps the status line showing both
    // — only called by the preview copy, which has no goal/win to reach.
    function updateRunDistance() {
      if (distance <= runDistance) return;
      runDistance = distance;
      if (runDistance > record) {
        record = runDistance;
        SiteCookie.set(recordKey, record);
      }
      setStatus(`Distance : ${formatDistance(runDistance)} m — record : ${formatDistance(record)} m.`);
    }

    function maybeSpawnMountain() {
      // The preview copy has no finish line to stop spawning ahead of (see
      // `preview` above) — mountains just keep coming forever.
      const spawnLimit = preview ? Infinity : goalDistance - MOUNTAIN_SPACING / 2;
      if (distance + fieldWidth < nextMountainWorldX || nextMountainWorldX > spawnLimit) return;

      const height = MOUNTAIN_MIN_HEIGHT + Math.random() * (MOUNTAIN_MAX_HEIGHT - MOUNTAIN_MIN_HEIGHT);
      const image = mountainImages[Math.floor(Math.random() * mountainImages.length)];
      const width = height * image.ratio;
      // Hangs down from the field's ceiling instead of rising up from its
      // floor (see MOUNTAIN_CEILING_CHANCE above) — `.flappy-mountain--ceiling`
      // (see scss/components/_flappy-game.scss) anchors it to `top: 0`
      // instead of `bottom: 0`; the vertical flip that makes the same
      // artwork actually look like it's hanging down is applied in
      // updateMountains() below, alongside the existing left/right one.
      const fromTop = Math.random() < MOUNTAIN_CEILING_CHANCE;

      const el = document.createElement('img');
      el.className = fromTop ? 'flappy-mountain flappy-mountain--ceiling' : 'flappy-mountain';
      el.src = image.src;
      el.alt = '';
      el.style.height = `${height}px`;
      el.style.width = `${width}px`;
      const flipped = Math.random() < 0.5;
      field.appendChild(el);

      mountains.push({ worldX: nextMountainWorldX, height, width, el, flipped, fromTop });
      nextMountainWorldX += MOUNTAIN_SPACING;
    }

    function updateMountains() {
      mountains = mountains.filter((mountain) => {
        const screenX = mountain.worldX - distance;
        if (screenX < -mountain.width) {
          mountain.el.remove();
          return false;
        }
        // scaleX mirrors the image left/right, scaleY flips it upside down
        // for a ceiling mountain (see fromTop in maybeSpawnMountain()) so
        // the same artwork reads as hanging down instead of rising up —
        // composed with (not replacing) the translateX used to scroll the
        // obstacle each frame.
        const scaleX = mountain.flipped ? -1 : 1;
        const scaleY = mountain.fromTop ? -1 : 1;
        mountain.el.style.transform = `translateX(${screenX}px) scale(${scaleX}, ${scaleY})`;
        return true;
      });
    }

    function maybeSpawnCloud() {
      if (cloudDistance + fieldWidth < nextCloudWorldX) return;

      const width = 60 + Math.random() * 60;
      const top = 10 + Math.random() * Math.max(fieldHeight * 0.4, 20);

      const el = document.createElement('div');
      el.className = 'flappy-cloud';
      el.style.width = `${width}px`;
      el.style.top = `${top}px`;
      field.insertBefore(el, field.firstChild); // stays behind mountains/bird

      clouds.push({ worldX: nextCloudWorldX, el, width });
      nextCloudWorldX += CLOUD_SPACING + Math.random() * CLOUD_SPACING_JITTER;
    }

    function updateClouds() {
      clouds = clouds.filter((cloud) => {
        const screenX = cloud.worldX - cloudDistance;
        if (screenX < -cloud.width) {
          cloud.el.remove();
          return false;
        }
        cloud.el.style.transform = `translateX(${screenX}px)`;
        return true;
      });
    }

    function updateGoal() {
      if (!goal) return;
      const screenX = goalDistance - distance;
      goal.style.transform = `translateX(${screenX}px)`;
    }

    // The visual mountain is a cat cutout (see getMountainImages above), which
    // like the old triangle is narrower near its edges than at its center —
    // so collision follows the same triangular slope approximation rather
    // than treating the whole width as if it were as tall as the peak —
    // otherwise the bird can "collide" well to the side of the mountain,
    // where it's visually nowhere near it.
    const MOUNTAIN_COLLISION_SAMPLES = 6;

    function mountainSurfaceHeightAt(mountain, localX) {
      const half = mountain.width / 2;
      const distanceFromPeak = Math.abs(localX - half);
      return Math.max(0, mountain.height * (1 - distanceFromPeak / half));
    }

    function checkMountainCollision() {
      return mountains.some((mountain) => {
        const screenX = mountain.worldX - distance;
        const overlapStart = Math.max(birdX, screenX);
        const overlapEnd = Math.min(birdX + birdSize, screenX + mountain.width);
        if (overlapStart >= overlapEnd) return false; // no horizontal overlap at all

        // Sample a few points across the bird/mountain overlap and check
        // the actual slope height at each, instead of assuming the full
        // peak height across the entire width. A ceiling mountain (see
        // fromTop in maybeSpawnMountain()) hangs its slope down from the
        // top instead of up from the floor, so the bird's top edge is
        // checked against it instead of its bottom edge.
        for (let i = 0; i <= MOUNTAIN_COLLISION_SAMPLES; i += 1) {
          const sampleX = overlapStart + ((overlapEnd - overlapStart) * i) / MOUNTAIN_COLLISION_SAMPLES;
          const localX = sampleX - screenX;
          const surfaceHeight = mountainSurfaceHeightAt(mountain, localX);
          if (mountain.fromTop ? birdY < surfaceHeight : birdY + birdSize > fieldHeight - surfaceHeight) {
            return true;
          }
        }

        return false;
      });
    }

    function onCollision() {
      cancelAnimationFrame(rafId);
      losses += 1;

      // Freeze the bird right where it hit, and make the hit itself
      // unmistakable (red flash across the field, a shake on the bird)
      // before anything else happens.
      field.classList.add('is-hit');
      bird.classList.add('is-hit');

      if (losses >= maxLosses) {
        if (attempt < maxAttempts) {
          setStatus('Touché ! Plus de vies pour cet essai...');
          window.setTimeout(onAttemptLost, HIT_PAUSE_MS);
        } else {
          setStatus('Touché ! Plus de vies...');
          window.setTimeout(onLose, HIT_PAUSE_MS);
        }
        return;
      }

      setStatus(`Touché ! ${maxLosses - losses} vies restantes — nouvelle tentative.`);
      window.setTimeout(startRun, HIT_PAUSE_MS);
    }

    // Unreachable for the preview copy — see the `preview` branch in loop()
    // above, which never checks the goal distance at all.
    function onWin() {
      over = true;
      cancelAnimationFrame(rafId);
      setStatus('Tu as atteint la ligne d\'arrivée ! 🎉');
      showAlert('is-won', 'Gagné !');
      showOverlay('Gagné ', { label: 'Rejouer', onClick: playAgain });

      SiteGameUI.revealWinForm('flappy');

      game.dispatchEvent(new CustomEvent('flappy-game:won', { bubbles: true }));
    }

    // An attempt runs out of lives, but there's at least one attempt left —
    // this is a softer stop than onLose: it freezes the game and offers a
    // "Réessayer" button instead of immediately locking the player out via
    // SiteCookie/goToDefeat (that only happens once maxAttempts is used up,
    // see onLose).
    function onAttemptLost() {
      over = true;
      attempt += 1;
      const attemptsLeft = maxAttempts - attempt + 1;
      const attemptsMessage = `Perdu ! Il te reste ${attemptsLeft} essai${attemptsLeft > 1 ? 's' : ''}.`;
      setStatus(
        preview
          ? `${attemptsMessage} Distance : ${formatDistance(runDistance)} m — record : ${formatDistance(record)} m.`
          : attemptsMessage
      );
      showAlert('is-lost', `Perdu ! Il te reste ${attemptsLeft} essai${attemptsLeft > 1 ? 's' : ''} sur ${maxAttempts}.`);
      showOverlay('Perdu !', { label: 'Réessayer', onClick: retryAttempt });
    }

    // Re-arms the game for a brand-new attempt (fresh lives) after
    // onAttemptLost — `attempt` itself was already incremented there.
    function retryAttempt() {
      over = false;
      losses = 0;
      overlay.hidden = true;
      if (alertEl) alertEl.hidden = true;
      field.classList.remove('is-hit');
      bird.classList.remove('is-hit');
      setStatus(
        preview
          ? `Vole le plus loin possible ! ${maxLosses} vies.`
          : `Survole les montagnes et atteins le drapeau. ${maxLosses} vies.`
      );
      startRun();
    }

    function onLose() {
      over = true;
      setStatus(
        preview
          ? `Plus de vies — distance : ${formatDistance(runDistance)} m (record : ${formatDistance(record)} m).`
          : 'Plus de vies — tu as perdu cette fois-ci.'
      );
      showAlert('is-lost', `Perdu ! Tu as utilisé tes ${maxAttempts} essais — reviens un autre jour pour réessayer.`);
      game.dispatchEvent(new CustomEvent('flappy-game:lost', { bubbles: true }));

      if (preview) {
        SiteGameUI.goToGameEnd('defeat');
        return;
      }

      SiteCookie.setGame(storageKey, { date: SiteDate.todaySlug(), failed: true });
      SitePageFade.fadeOut();
      SiteGameUI.goToDefeat();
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

    function showOverlay(message, button) {
      overlay.textContent = '';

      const text = document.createElement('p');
      text.textContent = message;
      overlay.appendChild(text);

      if (button) {
        const actionButton = document.createElement('button');
        actionButton.type = 'button';
        actionButton.className = 'btn flappy-overlay__replay';
        actionButton.textContent = button.label;
        actionButton.addEventListener('click', button.onClick);
        overlay.appendChild(actionButton);
      }

      overlay.hidden = false;
    }

    // Lets a won run be replayed for fun — a win never locks the game the
    // way a final loss does (see the SiteCookie check near the top), so
    // this just re-arms the same state a fresh start would: clear `over`,
    // reset the lives/attempts counters, hide the win banners, and kick off
    // a new run.
    function playAgain() {
      over = false;
      losses = 0;
      attempt = 1;
      overlay.hidden = true;
      if (alertEl) alertEl.hidden = true;
      field.classList.remove('is-hit');
      setStatus(`Survole les montagnes et atteins le drapeau. ${maxLosses} vies.`);
      startRun();
    }
  });
}

document.addEventListener('DOMContentLoaded', initFlappyGame);
