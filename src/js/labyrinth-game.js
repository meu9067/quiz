// Reusable labyrinth game — opt in with `data-js="labyrinth-game"` on any
// container. No page-specific JS is required.
//
// Unlike a first pass at this game (an invented, abstract corridor with a
// twin mirrored dot), this one plays the actual maze artwork at
// public/images/labyrinth.png: collision is sampled for real from the
// image's pixels (drawn once to an offscreen canvas, see `createMazeSampler`
// below) rather than against a hand-picked polyline — any dark/black pixel
// is a wall, anything else is open corridor. The image has its own single
// entrance (left side, marked with an arrow) and exit (bottom-right, also
// arrow-marked) baked in, so the ball starts at the entrance and the goal is
// the exit, in the artwork's own pixel coordinates (see MAZE_IMAGE_WIDTH/
// HEIGHT/START/GOAL below — measured directly from the PNG).
//
// The player grabs the colored ball (pointerdown on it) and drags it through
// the maze — it only moves while actually held, so idly moving the mouse
// over the field does nothing. Letting go of it is safe: the ball simply
// stays wherever it was dropped, ready to be grabbed again from there (handy
// to pause partway, or to back out of a wrong turn one grab at a time rather
// than losing all progress). Only dragging it into a wall counts as a miss:
// the ball snaps back to the entrance and must be grabbed again to retry,
// up to `data-labyrinth-max-attempts` misses before a final loss (same
// shared-miss-budget shape as data-crane-max-attempts).
//
// The ball can also be moved with the keyboard instead of the mouse: once
// focused (it's a real, tabbable element), the arrow keys nudge it by
// KEYBOARD_STEP image-space px per press, checked against the same wall
// collision and exit goal as a mouse drag. There's no separate "grab" step
// for the keyboard — any arrow key press while focused moves it, including
// from a position the mouse dropped it at.
//
// Expected markup inside the container:
//   data-labyrinth-field    positioned viewport showing the maze artwork as
//                           its background (see scss/components/_labyrinth-game.scss)
//   data-labyrinth-dot      the grabbable ball (starts at the maze's entrance;
//                           needs tabindex="0" to be keyboard-focusable)
//   data-labyrinth-goal     marker shown at the maze's exit once it's known
//   data-labyrinth-status   text for instructions and the attempt count
//   data-labyrinth-alert    prominent win/loss message (initially hidden)
//
// Optional attributes on the container:
//   data-labyrinth-max-attempts  wall touches allowed before a final loss
//                                (default 3)
//   data-labyrinth-storage-key   remembers a final loss across refreshes
//                                (defaults to `labyrinth-<path>`, like the
//                                other day games). Uses the shared
//                                SiteCookie with `{ date, failed: true }`.
//
// On reaching the exit, `SiteGameUI.revealWinForm('labyrinth')` unhides
// `#labyrinth-form-wrapper` (rendered by win-form-wrapper.hbs); no loss is
// saved on a win. After the last wall touch, the game records the loss,
// fades the page with SitePageFade and redirects via SiteGameUI.goToDefeat().
// An already-recorded loss immediately locks the game and redirects on load.
import { SiteCookie } from './site-cookie.js';
import { SiteDate } from './site-date.js';
import { SiteGameUI } from './site-game-ui.js';
import { SitePageFade } from './site-page-fade.js';

const MAZE_IMAGE_SRC = '/images/labyrinth.png';
// The artwork's real pixel dimensions, and the entrance/exit coordinates
// within it — measured directly from public/images/labyrinth.png (the gaps
// in its outer frame where the two arrows point), not guessed. The field is
// rendered at this exact aspect ratio (see .labyrinth-field in
// scss/components/_labyrinth-game.scss) so these line up with the real
// artwork regardless of how large the field is actually displayed.
const MAZE_IMAGE_WIDTH = 593;
const MAZE_IMAGE_HEIGHT = 518;
const START = { x: 75, y: 38 };
const GOAL = { x: 530, y: 468 };
const GOAL_RADIUS = 34;
// How far, in the image's own pixels, the ball reaches around its center
// when checking for a wall — a handful of points around its circumference,
// not just its exact center, so its visibly-drawn edge can't clip through a
// wall right as a collision is missed.
const DOT_RADIUS = 5;
// A pixel below this average brightness (0-255) counts as a wall line;
// comfortably above the near-black maze lines but below the near-white
// corridors, with enough margin for anti-aliased edges in between.
const WALL_LUMINANCE = 180;
// How far one arrow-key press moves the ball, in the same image-space px as
// everything else here.
const KEYBOARD_STEP = 6;

// Draws the maze artwork to an offscreen canvas once, and returns a sampler
// that can tell whether a given point (in the image's own pixel space) is a
// wall — used for every drag collision check instead of re-reading the DOM.
function createMazeSampler() {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext('2d');
      context.drawImage(image, 0, 0);
      const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
      const { width, height } = canvas;
      resolve({
        width,
        height,
        isWall(x, y) {
          const px = Math.round(x);
          const py = Math.round(y);
          if (px < 0 || py < 0 || px >= width || py >= height) return true;
          const i = (py * width + px) * 4;
          // A fully transparent pixel (outside the drawn artwork, if any)
          // counts as open rather than a wall.
          if (data[i + 3] < 128) return false;
          const luminance = (data[i] + data[i + 1] + data[i + 2]) / 3;
          return luminance < WALL_LUMINANCE;
        },
      });
    };
    image.onerror = reject;
    image.src = MAZE_IMAGE_SRC;
  });
}

function dotTouchesWall(sampler, point) {
  if (sampler.isWall(point.x, point.y)) return true;
  const rimPoints = 8;
  for (let i = 0; i < rimPoints; i += 1) {
    const angle = (i / rimPoints) * Math.PI * 2;
    const x = point.x + Math.cos(angle) * DOT_RADIUS;
    const y = point.y + Math.sin(angle) * DOT_RADIUS;
    if (sampler.isWall(x, y)) return true;
  }
  return false;
}

export function initLabyrinthGame() {
  document.querySelectorAll('[data-js="labyrinth-game"]').forEach((game) => {
    const field = game.querySelector('[data-labyrinth-field]');
    const dot = game.querySelector('[data-labyrinth-dot]');
    const goal = game.querySelector('[data-labyrinth-goal]');
    const status = game.querySelector('[data-labyrinth-status]');
    const alert = game.querySelector('[data-labyrinth-alert]');
    if (!field || !dot) return;

    const storageKey = game.dataset.labyrinthStorageKey || `labyrinth-${location.pathname}`;
    if (SiteCookie.getGame(storageKey)) {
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

    const maxAttempts = Math.max(1, parseInt(game.dataset.labyrinthMaxAttempts, 10) || 3);
    let misses = 0;
    let dragging = false;
    let finished = false;
    let sampler = null;
    let currentPoint = { ...START };

    if (status) status.textContent = 'Chargement du labyrinthe...';

    // Converts a point in the image's own pixel space (where collision is
    // checked) to the field's actual on-screen CSS pixels (where the ball is
    // drawn) — the field is always rendered at the same aspect ratio as the
    // artwork (see .labyrinth-field), so a single scale covers both axes.
    function toScreen(point) {
      const scale = field.clientWidth / MAZE_IMAGE_WIDTH || 1;
      return { x: point.x * scale, y: point.y * scale };
    }

    function placeDot(point) {
      currentPoint = point;
      const screen = toScreen(point);
      dot.style.left = `${screen.x}px`;
      dot.style.top = `${screen.y}px`;
    }

    function resetToStart() {
      placeDot(START);
    }

    resetToStart();

    createMazeSampler().then((loadedSampler) => {
      sampler = loadedSampler;
      if (goal) {
        const screen = toScreen(GOAL);
        goal.style.left = `${screen.x}px`;
        goal.style.top = `${screen.y}px`;
      }
      if (status && !finished) {
        status.textContent = `Attrape la boule et fais-la glisser de l'entrée (flèche de gauche) jusqu'à la sortie (flèche en bas à droite), sans toucher les murs. Tu as droit à ${maxAttempts} essais.`;
      }
    }).catch(() => {
      if (status) status.textContent = "Le labyrinthe n'a pas pu être chargé — recharge la page.";
    });

    function recordLoss() {
      finished = true;
      game.classList.add('is-lost');
      if (status) status.textContent = 'La boule a touché un mur — tu as perdu cette fois-ci.';
      if (alert) {
        alert.textContent = 'Perdu ! Reviens un autre jour pour réessayer.';
        alert.classList.add('is-lost');
        alert.hidden = false;
      }
      SiteCookie.setGame(storageKey, { date: SiteDate.todaySlug(), failed: true });
      SitePageFade.fadeOut();
      game.dispatchEvent(new CustomEvent('labyrinth-game:lost', { bubbles: true }));
      SiteGameUI.goToDefeat();
    }

    function stopDragging(pointerId) {
      dragging = false;
      game.classList.remove('is-dragging');
      if (pointerId !== undefined && dot.hasPointerCapture?.(pointerId)) {
        dot.releasePointerCapture(pointerId);
      }
    }

    function handleMiss(pointerId) {
      if (finished) return;
      stopDragging(pointerId);
      misses += 1;
      resetToStart();
      if (misses >= maxAttempts) {
        recordLoss();
        return;
      }
      const remaining = maxAttempts - misses;
      game.classList.add('is-hit');
      if (status) status.textContent = `La boule a touché un mur ! Il te reste ${remaining} essai${remaining > 1 ? 's' : ''}. Reprends-la à l'entrée.`;
      if (alert) {
        alert.textContent = 'Touché ! Tu peux réessayer.';
        alert.classList.add('is-lost');
        alert.hidden = false;
      }
    }

    function handleWin(pointerId) {
      finished = true;
      stopDragging(pointerId);
      game.classList.add('is-won');
      placeDot(GOAL);
      if (status) status.textContent = 'Bravo ! Tu as traversé le labyrinthe ! 🎉';
      if (alert) {
        alert.hidden = false;
        alert.classList.remove('is-lost');
        alert.classList.add('is-won');
        alert.textContent = 'Gagné ! Tu as atteint la sortie.';
      }
      SiteGameUI.revealWinForm('labyrinth');
      game.dispatchEvent(new CustomEvent('labyrinth-game:won', { bubbles: true }));
    }

    // Converts a pointer event's screen position to the image's own pixel
    // space — the inverse of toScreen() above, used for every collision
    // check since the maze sampler only understands those coordinates.
    function pointFromEvent(event) {
      const rect = field.getBoundingClientRect();
      const scale = MAZE_IMAGE_WIDTH / rect.width || 1;
      return {
        x: Math.max(0, Math.min(MAZE_IMAGE_WIDTH, (event.clientX - rect.left) * scale)),
        y: Math.max(0, Math.min(MAZE_IMAGE_HEIGHT, (event.clientY - rect.top) * scale)),
      };
    }

    // Moves the ball to `point` if that's safe, handling a wall touch or
    // reaching the exit — shared by both the mouse drag (pointermove) and
    // the keyboard (keydown) controls below.
    function attemptMove(point, pointerId) {
      placeDot(point);

      if (dotTouchesWall(sampler, point)) {
        handleMiss(pointerId);
        return;
      }

      if (Math.hypot(point.x - GOAL.x, point.y - GOAL.y) <= GOAL_RADIUS) {
        handleWin(pointerId);
      }
    }

    dot.addEventListener('pointerdown', (event) => {
      if (finished || !sampler) return;
      event.preventDefault();
      dragging = true;
      game.classList.remove('is-hit');
      if (alert) alert.hidden = true;
      if (status) status.textContent = "C'est parti ! Fais glisser la boule doucement dans le labyrinthe.";
      dot.setPointerCapture?.(event.pointerId);
      game.classList.add('is-dragging');
    });

    dot.addEventListener('pointermove', (event) => {
      if (!dragging || finished || !sampler) return;
      attemptMove(pointFromEvent(event), event.pointerId);
    });

    function endDrag(event) {
      if (!dragging) return;
      // Dropping the ball partway is not a miss — it just stays put,
      // wherever it was released, ready to be grabbed again from there.
      stopDragging(event.pointerId);
      if (status && !finished) status.textContent = 'Boule posée. Attrape-la à nouveau pour continuer.';
    }

    dot.addEventListener('pointerup', endDrag);
    dot.addEventListener('pointercancel', endDrag);

    const ARROW_DELTAS = {
      ArrowUp: { x: 0, y: -KEYBOARD_STEP },
      ArrowDown: { x: 0, y: KEYBOARD_STEP },
      ArrowLeft: { x: -KEYBOARD_STEP, y: 0 },
      ArrowRight: { x: KEYBOARD_STEP, y: 0 },
    };

    dot.addEventListener('keydown', (event) => {
      if (finished || !sampler) return;
      const delta = ARROW_DELTAS[event.key];
      if (!delta) return;
      event.preventDefault();
      game.classList.remove('is-hit');
      if (alert) alert.hidden = true;
      const point = {
        x: Math.max(0, Math.min(MAZE_IMAGE_WIDTH, currentPoint.x + delta.x)),
        y: Math.max(0, Math.min(MAZE_IMAGE_HEIGHT, currentPoint.y + delta.y)),
      };
      attemptMove(point, undefined);
    });
  });
}

document.addEventListener('DOMContentLoaded', initLabyrinthGame);
