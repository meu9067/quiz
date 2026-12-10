// Fishing game: a handful of "fish" (images) swim across a lane at the
// bottom of the field, each one a candidate drawn at random from a pool of
// 10 declared on the page — 5 "good" ones that must be caught and 5 "bad"
// ones that must be avoided. The hook only ever tracks the pointer/finger
// horizontally while resting near the surface (pointermove moves it left/
// right only); clicking/tapping casts its line straight down to the
// clicked/tapped y, catching whichever fish's actual rendered image the
// cast landed inside (with a small forgiving margin) before reeling back
// up to the surface.
//
// Any element opting in with `data-js="fishing-game"` becomes playable — no
// per-page JS required. The 10 candidate images (and which ones are valid)
// are declared right on the page as child elements (see markup below), so
// several pages can reuse this same script with different images.
//
// Expected markup inside the container:
//   data-fishing-field        the area the hook follows the pointer across
//                             and fish swim through
//   data-fishing-catches      (optional) a tray overlaid on the field that
//                             this script fills with a thumbnail of each
//                             good fish once it's caught — so the player
//                             can see at a glance which ones are already
//                             done and don't need chasing again
//   data-fishing-lane         the strip fish swim along (appended to by
//                             this script; any child nodes there on load
//                             are removed)
//   data-fishing-hook         the hook's container, tracking the pointer's
//                             x at all times (resting at a fixed depth near
//                             the surface — see js/fishing-game.js), with:
//     data-fishing-hook-line    stretched from the surface down to the
//                               hook's current depth on every cast
//     data-fishing-hook-dot     the hook itself, sitting at the bottom of
//                               the line
//   data-fishing-status       status text — always shows how many good fish
//                             are still missing and how many mistakes have
//                             been made so far (out of the configured
//                             max), on top of whatever just happened
//                             (progress / success / fail / win / lose)
//   data-fishing-images (hidden, holds the candidate pool, one <img> each):
//     data-key             unique id for this image (reused across however
//                           many lanes show it over the course of the game)
//     data-fishing-valid   "true" for a fish that must be caught, "false"
//                           for one that must be avoided
//
// Optional attributes on the container:
//   data-fishing-max-mistakes   wrong catches allowed before losing (default 3)
//   data-fishing-lanes          how many fish swim at once (default 4)
//   data-fishing-goal           how many good fish need to be caught to win
//                                (default: the number of good images declared
//                                in data-fishing-images — set this lower than
//                                that pool's size to let the page offer more
//                                variety than the player actually has to
//                                catch)
//   data-fishing-storage-key    key used to remember a loss so a page refresh
//                                can't be used to retry (defaults to
//                                `fishing-<path>`, derived from the URL,
//                                matching the `<game>-<date>` scheme used by
//                                js/drop-game.js and js/labyrinth-game.js) —
//                                stored via the shared SiteCookie (see
//                                js/site-cookie.js), so this game's result
//                                lives alongside every other field in the
//                                site's one cookie.
//
// On a win (data-fishing-goal good fish caught), this shows
// `#fishing-form-wrapper` (if present on the page) — the same way
// js/drop-game.js and js/labyrinth-game.js gate their "claim your win" form.
//
// On the configured number of wrong catches, the shared SiteCookie records
// `{ date, failed: true }` under this game's storage key. If that's already
// present on load, the game renders as already lost and casting is disabled.
import { SiteCookie } from './site-cookie.js';
import { SiteDate } from './site-date.js';
import { SiteGameUI } from './site-game-ui.js';
import { SitePageFade } from './site-page-fade.js';

const CATCH_PADDING = 10; // px — extra forgiveness around a fish's actual image box
const REST_DEPTH = 24; // px — how far the line hangs below the surface at rest
const REEL_DELAY_MS = 150; // how long the line stays cast before reeling back up
const CATCH_CLIMB_MS = 650; // how long a caught fish stops and climbs out of the water
// How much faster fish swim per good fish already caught (a 4% shorter
// swim duration each time, see randomizeSpeed()) — and the floor that
// speed-up stops at (60% of the original duration, i.e. never more than
// ~1.7x the starting pace), so the game ramps up gradually rather than
// becoming unplayably frantic well before the goal is reached.
const SPEED_UP_PER_CATCH = 0.04;
const MIN_SPEED_MULTIPLIER = 0.6;

export function initFishingGame() {
  const games = document.querySelectorAll('[data-js="fishing-game"]');

  games.forEach((game) => {
    const field = game.querySelector('[data-fishing-field]');
    const lane = game.querySelector('[data-fishing-lane]');
    const hook = game.querySelector('[data-fishing-hook]');
    const hookLine = game.querySelector('[data-fishing-hook-line]');
    const hookDot = game.querySelector('[data-fishing-hook-dot]');
    const catches = game.querySelector('[data-fishing-catches]');
    const status = game.querySelector('[data-fishing-status]');
    const templates = [...game.querySelectorAll('[data-fishing-images] img')];
    if (!field || !lane || !hook || !hookLine || !hookDot || templates.length === 0) return;

    const maxMistakes = parseInt(game.dataset.fishingMaxMistakes, 10) || 3;
    const laneCount = parseInt(game.dataset.fishingLanes, 10) || 4;
    const storageKey = game.dataset.fishingStorageKey || `fishing-${location.pathname}`;

    const pool = templates.map((img) => ({
      key: img.dataset.key,
      src: img.getAttribute('src'),
      alt: img.getAttribute('alt') || '',
      valid: img.dataset.fishingValid === 'true',
      caught: false,
    }));
    const totalValid = pool.filter((item) => item.valid).length;
    // How many good fish actually need to be caught to win — distinct from
    // `totalValid` (the size of the "good fish" pool declared on the page),
    // which can be larger so the same catch isn't guaranteed to show up
    // every lap. Defaults to `totalValid` so pages that don't set this
    // attribute keep the old "catch every declared good fish" behaviour.
    const goal = parseInt(game.dataset.fishingGoal, 10) || totalValid;
    // See SiteGameUI.isPreview() — the standalone games/ showcase copy of
    // this game skips the cookie-backed loss entirely and goes to
    // /game-end instead of /defeat or revealing a wrapped claim form.
    const preview = SiteGameUI.isPreview(game);

    let caught = 0;
    let mistakes = 0;
    let over = false;
    let busy = false;

    lane.innerHTML = '';
    const fish = [];
    for (let i = 0; i < laneCount; i += 1) {
      fish.push(createFish(i));
    }

    if (!preview && SiteCookie.getGame(storageKey)) {
      over = true;
      lockFish();
      setStatus('Tu as déjà perdu cette partie — reviens un autre jour pour réessayer.');
      SitePageFade.fadeOut();
      SiteGameUI.goToDefeat();
      return;
    }

    setStatus(`Attrape les ${goal} bons poissons avec ta canne à pêche.`);

    setDepth(REST_DEPTH);

    field.addEventListener('pointermove', onFieldPointerMove);
    field.addEventListener('pointerdown', onFieldPointerMove);
    field.addEventListener('click', onFieldClick);

    function createFish(index) {
      const el = document.createElement('img');
      el.className = 'fishing-fish';
      // Belt-and-suspenders alongside the CSS `user-select`/
      // `-webkit-user-drag` rules on .fishing-fish/.fishing-field — this
      // is what actually stops the browser's native drag-and-drop on an
      // `<img>` (the CSS property isn't honoured by every browser), which
      // is what that blue selection-style overlay on a fish really was:
      // a quick click-drag starting a native image drag instead of just
      // moving the hook.
      el.draggable = false;
      assignRandomImage(el);
      randomizeSwim(el, index);
      el.addEventListener('animationiteration', () => {
        if (!over) restartSwim(el);
      });
      lane.appendChild(el);
      return el;
    }

    // Picks a still-uncaught image at random from the pool for this fish to
    // display next — called on load and every time its swim animation loops
    // (and right after a successful catch), which is what keeps "which
    // image shows up where" unpredictable rather than fixed per lane.
    //
    // Once only a handful of good fish are left uncaught (`laneCount` or
    // fewer), a uniform pick across every remaining fish — good AND bad —
    // would make any one specific good fish increasingly unlikely to come
    // up at all, since it's competing against a pool still full of bad
    // ones; the last one or two could realistically take dozens of swim
    // loops to randomly resurface. In that home stretch, this instead
    // guarantees every remaining good fish not already swimming in another
    // lane gets priority, so none of them go missing for long. Earlier in
    // the game (still plenty of good fish left), it stays a fully random
    // mix as before.
    function assignRandomImage(el) {
      const uncaughtGood = pool.filter((item) => item.valid && !item.caught);
      const uncaughtBad = pool.filter((item) => !item.valid && !item.caught);

      if (uncaughtGood.length > 0 && uncaughtGood.length <= laneCount) {
        const shownElsewhere = new Set(
          fish.filter((other) => other !== el).map((other) => other.dataset.key)
        );
        const missingGood = uncaughtGood.filter((item) => !shownElsewhere.has(item.key));
        if (missingGood.length > 0) {
          const item = missingGood[Math.floor(Math.random() * missingGood.length)];
          el.src = item.src;
          el.alt = item.alt;
          el.dataset.key = item.key;
          el.dataset.valid = String(item.valid);
          return;
        }
      }

      const available = [...uncaughtGood, ...uncaughtBad];
      if (available.length === 0) return;
      const item = available[Math.floor(Math.random() * available.length)];
      el.src = item.src;
      el.alt = item.alt;
      el.dataset.key = item.key;
      el.dataset.valid = String(item.valid);
    }

    // Restarts a fish's swim animation from the right edge with a freshly
    // randomized image and speed — used both when a fish loops back around
    // and when one respawns after a catch (see respawnFish below).
    //
    // Changing --swim-duration on an element whose animation is still
    // running (as a bare `randomizeSpeed(el)` call would, mid-flight) can
    // leave some browsers' animation timing confused, visually freezing the
    // fish right where it was — toggling `animation` off and back on forces
    // a clean restart instead, so a new duration always takes effect from a
    // known, stopped state.
    //
    // --swim-delay is reset to 0 here: randomizeSwim() below sets a
    // negative delay only once, purely so fish don't all bunch up at the
    // right edge the instant the page loads (each one starts already
    // mid-swim). Leaving that same negative delay in place on every later
    // restart would replay it each time, making the animation jump straight
    // into the middle of its timeline instead of actually starting from the
    // right edge — i.e. the fish visibly popping up mid-screen instead of
    // swimming in from the side.
    function restartSwim(el) {
      el.style.animation = 'none';
      void el.offsetWidth; // force reflow so re-enabling restarts the animation
      assignRandomImage(el);
      randomizeSpeed(el);
      el.style.setProperty('--swim-delay', '0s');
      el.style.animation = '';
    }

    // Replaces a just-caught fish with a fresh one swimming in from the
    // right edge again, rather than resuming mid-lane from wherever the
    // catch froze it — restarting its swim animation (so it jumps back to
    // the keyframe's 0% position) before handing it a new random image and
    // a freshly randomized speed, so the replacement doesn't keep swimming
    // at the exact same pace as the fish it replaced.
    function respawnFish(el) {
      restartSwim(el);
    }

    // Drops a small thumbnail of a just-caught fish into the catches tray
    // overlaid on the field, so the player can see which good fish are
    // already done (and stop chasing them) instead of having to remember.
    function addCatchThumbnail(item) {
      if (!catches) return;
      const thumb = document.createElement('img');
      thumb.className = 'fishing-catch';
      thumb.src = item.src;
      thumb.alt = item.alt;
      catches.appendChild(thumb);
    }

    function randomizeSwim(el, index) {
      const delay = (-(Math.random() * 7)).toFixed(2); // negative = starts mid-swim
      const top = ((index + 0.5) / laneCount) * 100;
      randomizeSpeed(el);
      el.style.setProperty('--swim-delay', `${delay}s`);
      el.style.top = `${top.toFixed(1)}%`;
    }

    // Gives a fish a freshly randomized swim duration — a wide enough range
    // (2.5s–8s at the very start) that slow and fast fish are clearly
    // distinguishable from one another, not just a subtle variation.
    // Called on creation, every time a fish loops back around, and
    // whenever one respawns after a catch, so speeds keep shuffling
    // throughout the game instead of each fish being locked into whatever
    // pace it started at. The whole range is scaled down a little for
    // every good fish already caught (see SPEED_UP_PER_CATCH/
    // MIN_SPEED_MULTIPLIER below) — fish gradually swim faster as the
    // player gets closer to the goal, instead of staying at a flat pace
    // for the whole game.
    function randomizeSpeed(el) {
      const multiplier = Math.max(MIN_SPEED_MULTIPLIER, 1 - caught * SPEED_UP_PER_CATCH);
      const duration = ((2.5 + Math.random() * 5.5) * multiplier).toFixed(2); // 2.5s–8s at the start
      el.style.setProperty('--swim-duration', `${duration}s`);
    }

    function onFieldPointerMove(event) {
      if (over) return;
      const fieldRect = field.getBoundingClientRect();
      moveHookTo(event.clientX - fieldRect.left);
    }

    function onFieldClick(event) {
      if (over || busy) return;

      const fieldRect = field.getBoundingClientRect();
      const x = event.clientX - fieldRect.left;
      const y = Math.max(REST_DEPTH, Math.min(event.clientY - fieldRect.top, fieldRect.height));

      moveHookTo(x);
      setDepth(y);

      busy = true;
      setTimeout(() => {
        busy = false;
        // Hit-test against where the hook is actually drawn (its barb tip,
        // the bottommost point of `.fishing-hook__dot`), not the raw click
        // coordinates — the hook's shape isn't a dot centered on the click
        // anymore, so using the click position directly caused catches to
        // land short of or past the visible hook.
        const liveFieldRect = field.getBoundingClientRect();
        const hookPoint = getHookTipPosition(liveFieldRect);
        const target = findClosestFish(liveFieldRect, hookPoint.x, hookPoint.y);
        if (target) resolveCatch(target);
        else setStatus(`Raté ! Essaie encore.`);
        setDepth(REST_DEPTH);
      }, REEL_DELAY_MS);
    }

    // The hook's hit-test point: the center/bottom of its actual rendered
    // shape (`.fishing-hook__dot`'s barb), in field-relative coordinates —
    // kept in sync with CSS tweaks to that shape automatically, since it's
    // read straight from the live layout rather than assumed from the
    // cast's raw x/y.
    function getHookTipPosition(fieldRect) {
      const dotRect = hookDot.getBoundingClientRect();
      return {
        x: dotRect.left + dotRect.width / 2 - fieldRect.left,
        y: dotRect.bottom - fieldRect.top,
      };
    }

    function moveHookTo(x) {
      hook.style.left = `${x}px`;
    }

    // Stretches the line (and moves the hook down to the bottom of it)
    // straight down to `depth` pixels below the surface — called on every
    // cast, with a CSS transition on both making it glide there rather than
    // jump, and again afterwards to reel it back up to REST_DEPTH.
    function setDepth(depth) {
      hookLine.style.height = `${depth}px`;
      hookDot.style.top = `${depth}px`;
    }

    // A cast catches whichever fish's actual rendered image box (plus a
    // small CATCH_PADDING margin for forgiveness) the hook landed inside —
    // matching the hit area to what's visually on screen, rather than a
    // circular radius around each fish's center (which could call a click
    // just outside the image a catch, or miss one near its edges).
    function findClosestFish(fieldRect, x, y) {
      let best = null;
      let bestDistance = Infinity;

      fish.forEach((el) => {
        const rect = el.getBoundingClientRect();
        const left = rect.left - fieldRect.left - CATCH_PADDING;
        const right = rect.right - fieldRect.left + CATCH_PADDING;
        const top = rect.top - fieldRect.top - CATCH_PADDING;
        const bottom = rect.bottom - fieldRect.top + CATCH_PADDING;

        if (x < left || x > right || y < top || y > bottom) return;

        const centerX = rect.left + rect.width / 2 - fieldRect.left;
        const centerY = rect.top + rect.height / 2 - fieldRect.top;
        const distance = Math.hypot(centerX - x, centerY - y);

        if (distance < bestDistance) {
          best = el;
          bestDistance = distance;
        }
      });

      return best;
    }

    function resolveCatch(el) {
      const item = pool.find((candidate) => candidate.key === el.dataset.key);

      if (!item || item.caught) {
        // Another fish already caught this same image since it last
        // looped — nothing left to catch here right now.
        setStatus('Ce poisson est déjà attrapé, essaie-en un autre !');
        return;
      }

      if (item.valid) {
        item.caught = true;
        caught += 1;
        setStatus(`Attrapé !`);
        addCatchThumbnail(item);
        // That same good fish's image might be swimming in another lane
        // at this exact moment (assignRandomImage doesn't guarantee each
        // currently-displayed image is unique, only that newly-assigned
        // ones skip already-caught items) — without this, that duplicate
        // would keep showing (and look catchable, even though resolveCatch
        // would just reject it as already caught) until its own animation
        // happened to loop back around on its own. Swapping it out for a
        // fresh image right away instead means a caught fish truly never
        // shows again anywhere on the field.
        fish.forEach((other) => {
          if (other !== el && other.dataset.key === item.key) {
            assignRandomImage(other);
          }
        });

        // Freeze the fish in place (its swim animation pauses, via the
        // is-correct CSS rule) and let it climb up and out of the water
        // before either winning or respawning a fresh fish from the right
        // edge in its place — rather than swapping its image out from
        // under it mid-animation.
        el.classList.add('is-correct');
        setTimeout(() => {
          el.classList.remove('is-correct');
          if (caught >= goal) {
            onWin();
          } else {
            respawnFish(el);
          }
        }, CATCH_CLIMB_MS);
      } else {
        mistakes += 1;
        el.classList.add('is-wrong');
        setTimeout(() => el.classList.remove('is-wrong'), 400);
        setStatus(`Ce n'est pas un bon poisson !`);

        if (mistakes >= maxMistakes) {
          onLose();
        }
      }
    }

    function onWin() {
      over = true;
      setStatus(`Bravo, tu as attrapé les ${goal} bons poissons ! 🎉`);
      lockFish();
      showOverlay(`Gagné ! 🎉`);
      if (preview) {
        SiteGameUI.goToGameEnd('victory');
      } else {
        SiteGameUI.revealWinForm('fishing');
      }
      game.dispatchEvent(new CustomEvent('fishing-game:won', { bubbles: true }));
    }

    // Covers the whole field with a message once the game is won — the
    // status line above the field (and the alert text under it on other
    // games) is easy to miss, especially once `lockFish()` has already
    // frozen everything else in place.
    function showOverlay(message) {
      const overlay = document.createElement('div');
      overlay.className = 'fishing-overlay';
      const text = document.createElement('p');
      text.textContent = message;
      overlay.appendChild(text);
      field.appendChild(overlay);
    }

    function onLose() {
      over = true;
      setStatus(`Perdu !`);
      lockFish();
      game.dispatchEvent(new CustomEvent('fishing-game:lost', { bubbles: true }));

      if (preview) {
        SiteGameUI.goToGameEnd('defeat');
        return;
      }

      SiteCookie.setGame(storageKey, { date: SiteDate.todaySlug(), failed: true });
      SitePageFade.fadeOut();
      SiteGameUI.goToDefeat();
    }

    function lockFish() {
      field.removeEventListener('click', onFieldClick);
      field.removeEventListener('pointermove', onFieldPointerMove);
      field.removeEventListener('pointerdown', onFieldPointerMove);
      fish.forEach((el) => el.classList.add('is-locked'));
    }

    // Renders the status as two lines: the message describing whatever
    // just happened, and below it the running score (how many good fish
    // are still missing and how many mistakes have been made so far) —
    // kept visible at all times rather than folded into the same sentence
    // as the message above it.
    function setStatus(message) {
      if (!status) return;
      const remaining = Math.max(goal - caught, 0);
      const scoreLine = `Il manque ${remaining} poisson${remaining > 1 ? 's' : ''}, tu as fait ${mistakes} erreur${mistakes > 1 ? 's' : ''} sur ${maxMistakes}.`;
      status.innerHTML = '';

      const messageLine = document.createElement('span');
      messageLine.className = 'fishing-status__message';
      messageLine.textContent = message;

      const scoreEl = document.createElement('span');
      scoreEl.className = 'fishing-status__score';
      scoreEl.textContent = scoreLine;

      status.append(messageLine, document.createElement('br'), scoreEl);
    }
  });
}

document.addEventListener('DOMContentLoaded', initFishingGame);
