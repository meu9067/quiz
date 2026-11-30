// Reusable "twin dots" labyrinth game — opt in with `data-js="labyrinth-game"`
// on any container. No page-specific JS is required.
//
// A single maze corridor is drawn on the field, from a start point (top-left)
// winding its way to the center. The player grabs the colored ball (dot A,
// at the start corner) and drags it — a second dot (dot B) tracks its mirror
// image (point-reflected through the center of the field), so it starts at
// the opposite corner and moves the opposite direction while dot A is
// dragged. Both dots must stay inside the (mirrored, for dot B) corridor at
// all times; wandering either dot into a wall counts as touching it.
// Reaching the center with dot A brings both dots to the middle at once
// (the mirror of the center is itself), which wins the game.
//
// Dot A only moves while actually held (pointerdown on the ball, released on
// pointerup) — it does not just teleport to wherever the cursor happens to
// be, so idly moving the mouse over the field does nothing. Dragging outside
// the corridor, or releasing the ball before the center, counts as touching
// a wall: both dots reset to their start corners and the ball must be
// grabbed again to retry, up to `data-labyrinth-max-attempts` misses before
// a final loss (same shared-miss-budget shape as data-crane-max-attempts).
//
// Expected markup inside the container:
//   data-labyrinth-field        positioned viewport for the maze and dots
//   data-labyrinth-dot-a        the grabbable ball (top-left start)
//   data-labyrinth-dot-b        dot following the mirrored ball (bottom-right start)
//   data-labyrinth-goal         the center target marker
//   data-labyrinth-status       text for instructions and the attempt count
//   data-labyrinth-alert        prominent win/loss message (initially hidden)
// The corridor itself (the walkable path) is drawn by this script, appended
// into the field — see scss/components/_labyrinth-game.scss for its sizing.
//
// Optional attributes on the container:
//   data-labyrinth-max-attempts  wall touches allowed before a final loss
//                                (default 3)
//   data-labyrinth-storage-key   remembers a final loss across refreshes
//                                (defaults to `labyrinth-<path>`, like the
//                                other day games). Uses the shared
//                                SiteCookie with `{ date, failed: true }`.
//
// On reaching the center, `SiteGameUI.revealWinForm('labyrinth')` unhides
// `#labyrinth-form-wrapper` (rendered by win-form-wrapper.hbs); no loss is
// saved on a win. After the last wall touch, the game records the loss,
// fades the page with SitePageFade and redirects via SiteGameUI.goToDefeat().
// An already-recorded loss immediately locks the game and redirects on load.
import { SiteCookie } from './site-cookie.js';
import { SiteDate } from './site-date.js';
import { SiteGameUI } from './site-game-ui.js';
import { SitePageFade } from './site-page-fade.js';

// Everything below is expressed in this fixed "design space" square, then
// scaled to whatever size the field is actually rendered at (so the same
// maze keeps its shape on a narrower, responsive field) — see `scale` below.
const DESIGN_SIZE = 380;
const CENTER = DESIGN_SIZE / 2;

// The single corridor the ball (dot A) must stay inside while dragged, as a
// polyline from the start corner to the center. Dot B's corridor is this
// same polyline, point-reflected through the center (see `mirrorPoint`) —
// it is not drawn/checked separately, it is this one. More waypoints (and a
// tighter CORRIDOR_RADIUS below) than a first pass at this maze, on purpose:
// several back-and-forth turns make it meaningfully harder to keep both the
// dragged ball and its mirror clear of every wall at once.
const WAYPOINTS = [
  { x: 20, y: 20 },
  { x: 20, y: 260 },
  { x: 80, y: 260 },
  { x: 80, y: 60 },
  { x: 140, y: 60 },
  { x: 140, y: 230 },
  { x: 100, y: 230 },
  { x: 100, y: 310 },
  { x: 220, y: 310 },
  { x: 220, y: 150 },
  { x: 190, y: 150 },
  { x: 190, y: 190 },
];

// Half-width of the walkable corridor and the radius around the center that
// counts as "reached the middle" — both in design-space px. Narrower than a
// first pass at this maze to match the added turns above.
const CORRIDOR_RADIUS = 20;
const GOAL_RADIUS = 26;
// How much slack a dot is allowed past the corridor's edge before it counts
// as touching a wall — a dot is a visible circle, not a point, so demanding
// its exact center stay within CORRIDOR_RADIUS would make its own rendered
// edge appear to clip through the wall right as it "fails".
const DOT_RADIUS = 9;

function mirrorPoint(point) {
  return { x: DESIGN_SIZE - point.x, y: DESIGN_SIZE - point.y };
}

function distanceToSegment(point, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSquared = dx * dx + dy * dy;
  let t = lengthSquared ? ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSquared : 0;
  t = Math.max(0, Math.min(1, t));
  const closestX = a.x + t * dx;
  const closestY = a.y + t * dy;
  return Math.hypot(point.x - closestX, point.y - closestY);
}

function distanceToPolyline(point, points) {
  let min = Infinity;
  for (let i = 0; i < points.length - 1; i += 1) {
    min = Math.min(min, distanceToSegment(point, points[i], points[i + 1]));
  }
  return min;
}

// Draws the corridor (and its mirror image) as a run of rotated rectangles
// with rounded joints at each waypoint — purely cosmetic, collision uses
// distanceToPolyline() above instead of anything measured from these nodes.
function renderCorridor(field, points, modifierClass) {
  for (let i = 0; i < points.length - 1; i += 1) {
    const a = points[i];
    const b = points[i + 1];
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    const angle = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
    const segment = document.createElement('div');
    segment.className = `labyrinth-corridor ${modifierClass}`;
    segment.style.left = `${a.x}px`;
    segment.style.top = `${a.y - CORRIDOR_RADIUS}px`;
    segment.style.width = `${length}px`;
    segment.style.height = `${CORRIDOR_RADIUS * 2}px`;
    segment.style.transform = `rotate(${angle}deg)`;
    field.appendChild(segment);
  }
  points.forEach((point) => {
    const joint = document.createElement('div');
    joint.className = `labyrinth-corridor-joint ${modifierClass}`;
    joint.style.left = `${point.x - CORRIDOR_RADIUS}px`;
    joint.style.top = `${point.y - CORRIDOR_RADIUS}px`;
    joint.style.width = `${CORRIDOR_RADIUS * 2}px`;
    joint.style.height = `${CORRIDOR_RADIUS * 2}px`;
    field.appendChild(joint);
  });
}

export function initLabyrinthGame() {
  document.querySelectorAll('[data-js="labyrinth-game"]').forEach((game) => {
    const field = game.querySelector('[data-labyrinth-field]');
    const dotA = game.querySelector('[data-labyrinth-dot-a]');
    const dotB = game.querySelector('[data-labyrinth-dot-b]');
    const goal = game.querySelector('[data-labyrinth-goal]');
    const status = game.querySelector('[data-labyrinth-status]');
    const alert = game.querySelector('[data-labyrinth-alert]');
    if (!field || !dotA || !dotB) return;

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

    const mirrorWaypoints = WAYPOINTS.map(mirrorPoint);
    renderCorridor(field, WAYPOINTS, 'labyrinth-corridor--a');
    renderCorridor(field, mirrorWaypoints, 'labyrinth-corridor--b');
    if (goal) {
      goal.style.left = `${CENTER - GOAL_RADIUS}px`;
      goal.style.top = `${CENTER - GOAL_RADIUS}px`;
      goal.style.width = `${GOAL_RADIUS * 2}px`;
      goal.style.height = `${GOAL_RADIUS * 2}px`;
    }

    const maxAttempts = Math.max(1, parseInt(game.dataset.labyrinthMaxAttempts, 10) || 3);
    let misses = 0;
    let dragging = false;
    let finished = false;

    function placeDots(point) {
      const mirrored = mirrorPoint(point);
      dotA.style.left = `${point.x}px`;
      dotA.style.top = `${point.y}px`;
      dotB.style.left = `${mirrored.x}px`;
      dotB.style.top = `${mirrored.y}px`;
    }

    function resetToStart() {
      placeDots(WAYPOINTS[0]);
    }

    resetToStart();
    if (status) status.textContent = `Attrape la boule de couleur et fais-la glisser jusqu'au centre sans toucher les murs. Tu as droit à ${maxAttempts} essais.`;

    function recordLoss() {
      finished = true;
      game.classList.add('is-lost');
      if (status) status.textContent = 'Un des deux points a touché un mur — tu as perdu cette fois-ci.';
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
      if (pointerId !== undefined && dotA.hasPointerCapture?.(pointerId)) {
        dotA.releasePointerCapture(pointerId);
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
      if (status) status.textContent = `Un des deux points a touché un mur ! Il te reste ${remaining} essai${remaining > 1 ? 's' : ''}. Reprends la boule au départ.`;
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
      placeDots({ x: CENTER, y: CENTER });
      if (status) status.textContent = 'Bravo ! Tu as amené les deux points au centre ! 🎉';
      if (alert) {
        alert.hidden = false;
        alert.classList.remove('is-lost');
        alert.classList.add('is-won');
        alert.textContent = 'Gagné ! Les deux points se sont retrouvés au centre.';
      }
      SiteGameUI.revealWinForm('labyrinth');
      game.dispatchEvent(new CustomEvent('labyrinth-game:won', { bubbles: true }));
    }

    function pointFromEvent(event) {
      const rect = field.getBoundingClientRect();
      const scale = rect.width / DESIGN_SIZE || 1;
      return {
        x: Math.max(0, Math.min(DESIGN_SIZE, (event.clientX - rect.left) / scale)),
        y: Math.max(0, Math.min(DESIGN_SIZE, (event.clientY - rect.top) / scale)),
      };
    }

    dotA.addEventListener('pointerdown', (event) => {
      if (finished) return;
      event.preventDefault();
      dragging = true;
      game.classList.remove('is-hit');
      if (alert) alert.hidden = true;
      if (status) status.textContent = "C'est parti ! Fais glisser la boule doucement vers le centre, sans toucher les murs.";
      dotA.setPointerCapture?.(event.pointerId);
      game.classList.add('is-dragging');
    });

    dotA.addEventListener('pointermove', (event) => {
      if (!dragging || finished) return;
      const point = pointFromEvent(event);
      placeDots(point);

      const mirrored = mirrorPoint(point);
      const safe = distanceToPolyline(point, WAYPOINTS) <= CORRIDOR_RADIUS - DOT_RADIUS
        && distanceToPolyline(mirrored, mirrorWaypoints) <= CORRIDOR_RADIUS - DOT_RADIUS;

      if (!safe) {
        handleMiss(event.pointerId);
        return;
      }

      if (Math.hypot(point.x - CENTER, point.y - CENTER) <= GOAL_RADIUS) {
        handleWin(event.pointerId);
      }
    });

    function endDrag(event) {
      if (!dragging) return;
      // Releasing the ball before it reaches the center counts as letting go
      // in the maze — it doesn't keep its spot, it snaps back to the start,
      // same as touching a wall.
      handleMiss(event.pointerId);
    }

    dotA.addEventListener('pointerup', endDrag);
    dotA.addEventListener('pointercancel', endDrag);
  });
}

document.addEventListener('DOMContentLoaded', initLabyrinthGame);
