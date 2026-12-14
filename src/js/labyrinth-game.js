// Reusable labyrinth game — opt in with `data-js="labyrinth-game"` on any
// container. No page-specific JS is required: the maze is always a fresh
// one, procedurally carved at load time by js/labyrinth-maze-generator.js's
// recursive backtracker (see that file's doc comment) — always solvable by
// construction, with its entrance always on the left edge and its exit
// always on the right edge. There is no image/artwork to supply or
// calibrate: every maze is generated, and the exact entrance/exit pixel
// coordinates are known upfront since this script draws the maze itself.
//
// Collision is sampled for real from the pixels drawn to an offscreen
// canvas (see `samplerFromCanvas` below) rather than against a hand-picked
// polyline — any opaque pixel (the drawn wall strokes) is a wall, anything
// else (fully transparent, the rest of the canvas) is open corridor.
//
// The player grabs the colored ball (pointerdown on it) and drags it through
// the maze — it only moves while actually held, so idly moving the mouse
// over the field does nothing. Letting go of it is safe: the ball simply
// stays wherever it was dropped, ready to be grabbed again from there (handy
// to pause partway, or to back out of a wrong turn one grab at a time rather
// than losing all progress). Only dragging it into a wall counts as a miss:
// the ball never actually moves onto the wall itself (it simply stops at
// its last safe position, not sent all the way back to the entrance), a
// brief shake plays (see triggerHitEffect()), and one of
// `data-labyrinth-max-attempts` misses is spent — once they're all used, the
// game is a final loss (same shared-miss-budget shape as
// data-crane-max-attempts).
//
// The ball can also be moved with the keyboard instead of the mouse: once
// focused (it's a real, tabbable element), the arrow keys nudge it by
// KEYBOARD_STEP image-space px per press, checked against the same wall
// collision and exit goal as a mouse drag. There's no separate "grab" step
// for the keyboard — any arrow key press while focused moves it, including
// from a position the mouse dropped it at.
//
// Expected markup inside the container:
//   data-labyrinth-field    positioned viewport the generated maze draws
//                           itself into (see scss/components/_labyrinth-game.scss) —
//                           its aspect-ratio is set here, in JS, from the
//                           attributes below, not in CSS
//   data-labyrinth-start    button covering the field until clicked — hides
//                           itself and focuses the ball on click, so
//                           keyboard play can start immediately
//   data-labyrinth-dot      the grabbable ball (starts at the maze's entrance;
//                           needs tabindex="0" to be keyboard-focusable)
//   data-labyrinth-goal     marker shown at the maze's exit once it's known
//   data-labyrinth-win-overlay  optional full-field green "Gagné !" cover,
//                           revealed on a win (see scss/components/
//                           _labyrinth-game.scss) — purely visual, safe to
//                           omit from a page's markup entirely
//   data-labyrinth-status   text for instructions and the attempt count
//   data-labyrinth-alert    prominent win/loss message (initially hidden)
//
// Attributes on the container itself, all optional:
//   data-labyrinth-cols/rows      maze grid size in cells (default 14 x 10)
//   data-labyrinth-cell-size      maze cell size in px (default 36 —
//                                 comfortably wider than the ball)
//   data-labyrinth-shape          "rectangle" (default) or "triangle" — a
//                                 triangle carves a pyramid out of the same
//                                 grid (apex centered on the top row,
//                                 widening to a full-width base), with the
//                                 entrance/exit on the base's two bottom
//                                 corners. See js/labyrinth-maze-generator.js.
//   data-labyrinth-walls-weight   wall stroke thickness in px (default 4) —
//                                 thicker walls narrow the usable corridor
//                                 (cell-size minus this), so raising it a
//                                 lot without also raising cell-size makes
//                                 the maze harder to navigate precisely
//   data-labyrinth-braid          0-1, default 0 (off) — chance for each
//                                 dead end to grow one extra opening into a
//                                 loop, so there can be more than one way to
//                                 reach the exit instead of the single
//                                 forced path a plain carved maze has. See
//                                 the `braid` doc comment in
//                                 js/labyrinth-maze-generator.js.
//   data-labyrinth-top-detour     "true" to force the entrance/exit onto the
//                                 bottom row and block any direct crossing
//                                 between its left and right halves down
//                                 there — the only way across is up through
//                                 the top two-thirds of the maze and back
//                                 down the other side. See the `topDetour`
//                                 doc comment in js/labyrinth-maze-generator.js.
//   data-labyrinth-seed           text seeded into the maze's layout (any
//                                 string) — defaults to the storage key
//                                 (see data-labyrinth-storage-key below),
//                                 so a given day always generates the same
//                                 maze for every player, but a different
//                                 one than any other day. Set it to the
//                                 literal value "random" instead for a
//                                 different maze on every page load/reload
//                                 — generated client-side (new Math.random()
//                                 call each time this script runs), not
//                                 baked in at render/build time, so it
//                                 still varies per reload even once the
//                                 site is built to static HTML (see
//                                 scripts/build-static.js) for deployment,
//                                 where a value computed server-side would
//                                 otherwise get frozen into the page forever.
//   data-labyrinth-goal-radius    how close to the goal point counts as
//                                 reaching the exit (default 30% of cell
//                                 size — kept tight on purpose, see
//                                 handleWin() below)
//   data-labyrinth-max-attempts   wall touches allowed before a final loss
//                                 (default 3)
//   data-labyrinth-storage-key    remembers a final loss across refreshes
//                                 (defaults to `labyrinth-<path>`, like the
//                                 other day games). Uses the shared
//                                 SiteCookie with `{ date, failed: true }`.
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
import { generateMaze, hashStringToSeed, mulberry32 } from './labyrinth-maze-generator.js';

// Defaults for a generated maze — a 14 x 10 grid of 36px cells comfortably
// fills the field's 900px max-width (see .labyrinth-field in
// scss/components/_labyrinth-game.scss) while staying well wider than the
// ball.
const DEFAULT_COLS = 14;
const DEFAULT_ROWS = 10;
const DEFAULT_CELL_SIZE = 36;
// Default stroke width walls are drawn with, in the same px space as cell
// size — thick enough to read clearly at the field's displayed size.
// Overridable per instance with data-labyrinth-walls-weight.
const DEFAULT_WALLS_WEIGHT = 4;

// How far, in the maze's own pixels, the ball reaches around its center
// when checking for a wall — a handful of points around its circumference,
// not just its exact center, so its visibly-drawn edge can't clip through a
// wall right as a collision is missed.
const DOT_RADIUS = 4;
// How far one arrow-key press moves the ball, in the same px space as
// everything else here — intentionally small (smaller than DOT_RADIUS) for
// precise, deliberate steps through the narrow corridors rather than
// overshooting into a wall.
const KEYBOARD_STEP = 40;
// How long the wall-hit shake animation runs for — see .is-hit-shake in
// scss/components/_labyrinth-game.scss; kept in sync with its `animation`
// duration so the class can be removed (and so is re-triggerable on the
// very next hit) right as it finishes.
const HIT_SHAKE_DURATION_MS = 350;

function readNumber(dataset, key, fallback) {
  const parsed = Number(dataset[key]);
  return Number.isFinite(parsed) ? parsed : fallback;
}

// Resolves this instance's seed string: an explicit data-labyrinth-seed, the
// literal value "random" (a fresh one each time this runs — see "Attributes
// on the container" doc above), or the day's storage key as a stable
// per-day fallback.
function resolveSeedString(dataset, storageKey) {
  if (dataset.labyrinthSeed === 'random') {
    return `random-${Math.random()}`;
  }
  return dataset.labyrinthSeed || storageKey;
}

// Reads this instance's maze configuration from its data-labyrinth-*
// attributes, falling back to DEFAULT_* for anything left unset, and
// generates the maze itself — see the "Attributes on the container" doc
// above. `storageKey` seeds the maze's layout when no explicit
// data-labyrinth-seed is given, so it stays the same for everyone on a
// given day without needing its own attribute set on every page.
function readMazeConfig(dataset, storageKey) {
  const cols = readNumber(dataset, 'labyrinthCols', DEFAULT_COLS);
  const rows = readNumber(dataset, 'labyrinthRows', DEFAULT_ROWS);
  const cellSize = readNumber(dataset, 'labyrinthCellSize', DEFAULT_CELL_SIZE);
  const wallsWeight = readNumber(dataset, 'labyrinthWallsWeight', DEFAULT_WALLS_WEIGHT);
  const shape = dataset.labyrinthShape === 'triangle' ? 'triangle' : 'rectangle';
  const braid = readNumber(dataset, 'labyrinthBraid', 0);
  const topDetour = dataset.labyrinthTopDetour === 'true';
  const seed = hashStringToSeed(resolveSeedString(dataset, storageKey));
  const generated = generateMaze({ cols, rows, cellSize, rng: mulberry32(seed), shape, braid, topDetour });
  // A canvas stroke straddles its path, half the lineWidth on each side —
  // so the outer boundary walls (drawn exactly along the maze's own edges,
  // at x/y 0 and width/height) would have their outward half clipped off
  // by the canvas bounds, making them look like they ignore wallsWeight
  // while the interior walls (with room on both sides) get visibly
  // thicker. Padding the canvas by wallsWeight (half on each side) and
  // shifting the whole drawing into it (see createMazeSampler()) gives
  // every wall, including the outer ones, the same room to render in full.
  const padding = wallsWeight;
  return {
    cellSize,
    width: generated.width + padding,
    height: generated.height + padding,
    start: { x: generated.start.x + padding / 2, y: generated.start.y + padding / 2 },
    goal: { x: generated.goal.x + padding / 2, y: generated.goal.y + padding / 2 },
    // Tight on purpose relative to cellSize: this is a Euclidean distance
    // check with no awareness of walls in between, so too generous a
    // radius can trigger a win — and the sudden snap to the exact goal
    // center that follows (see handleWin()) — while the ball is still
    // visibly a well short of the actual exit, reading as it "jumping" to
    // the end rather than arriving there.
    goalRadius: readNumber(dataset, 'labyrinthGoalRadius', cellSize * 0.3),
    wallsWeight,
    draw: generated.draw,
  };
}

// Builds the collision sampler from an already-drawn canvas.
function samplerFromCanvas(canvas, context) {
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
  const { width, height } = canvas;
  return {
    width,
    height,
    isWall(x, y) {
      const px = Math.round(x);
      const py = Math.round(y);
      if (px < 0 || py < 0 || px >= width || py >= height) return true;
      const i = (py * width + px) * 4;
      // Only the maze's own wall strokes are ever drawn onto this canvas
      // (see createMazeSampler() below) — everywhere else stays fully
      // transparent. So any opaque pixel is a wall and any transparent one
      // is open corridor, regardless of what color the walls are drawn in
      // (no luminance/color check needed, unlike an approach that had to
      // assume walls were always darker than their surroundings).
      return data[i + 3] >= 128;
    },
  };
}

// Draws the maze's walls onto a visible canvas (appended into the field)
// and builds a collision sampler from it — used for every drag/keyboard
// collision check instead of re-reading the DOM. `maze.width`/`height`/
// `start`/`goal` are already padded by half `wallsWeight` on every side
// (see readMazeConfig()) — translating the context by that same amount
// before calling maze.draw() (which still draws in its own unpadded
// 0-based coordinates) lines the drawing back up with that padding, so
// every wall, including the maze's own outer boundary, has room for its
// full stroke width without being clipped by the canvas edge.
function createMazeSampler(maze, field) {
  const canvas = document.createElement('canvas');
  canvas.className = 'labyrinth-canvas';
  canvas.width = maze.width;
  canvas.height = maze.height;
  const context = canvas.getContext('2d');
  context.translate(maze.wallsWeight / 2, maze.wallsWeight / 2);
  context.strokeStyle = '#ffffff';
  context.lineWidth = maze.wallsWeight;
  context.lineCap = 'square';
  maze.draw(context);
  field.prepend(canvas);
  return samplerFromCanvas(canvas, context);
}

function dotTouchesWall(sampler, point) {
  if (sampler.isWall(point.x, point.y)) return true;
  const rimPoints = 8;
  for (let i = 0; i < rimPoints; i += 1) {
    const angle = (i / rimPoints) * Math.PI * 2;
    // Clamped into the canvas instead of left to drift past its edge —
    // isWall() treats anything off-canvas as a wall (see its own doc
    // comment), which is correct for the ball's own center (always kept
    // in bounds by pointFromEvent/the keyboard handler) but wrong for a
    // rim sample: a ball centered within DOT_RADIUS of the canvas edge
    // (easy to reach right at the entrance/exit gaps, which sit on that
    // same edge) would otherwise always have at least one rim point
    // land outside the canvas and get auto-flagged as touching a wall,
    // even over an actually-open gap — and once the ball is parked at
    // such a spot, every further move re-checks that same false
    // positive first and is rejected, making the ball look stuck.
    // Clamping instead reads the real pixel at the canvas edge, which is
    // only ever a genuine wall where one is actually drawn (the outer
    // boundary stroke occupies a solid band well inside the canvas, not
    // just its mathematical edge — see createMazeSampler()'s padding).
    const x = Math.min(sampler.width - 1, Math.max(0, point.x + Math.cos(angle) * DOT_RADIUS));
    const y = Math.min(sampler.height - 1, Math.max(0, point.y + Math.sin(angle) * DOT_RADIUS));
    if (sampler.isWall(x, y)) return true;
  }
  return false;
}

// Distance, in maze-space px, between each point sampled along a move by
// pathTouchesWall() below — small enough that a fast mouse drag (one
// pointermove event can easily jump 50+ px) can't skip clean over a thin
// wall between its start and end position without ever landing on it.
const PATH_CHECK_STEP = 2;

// Checking only the endpoint of a move (as a plain dotTouchesWall(point)
// would) misses anything the ball passed through to get there — a fast
// enough mouse movement can jump from one side of a wall straight past it
// to open space on the other side, "teleporting" through it without either
// position ever touching it. This instead walks the whole straight-line
// path from `from` to `to` in PATH_CHECK_STEP steps and checks every one of
// them, so a wall anywhere along the way still counts as a miss even if
// both ends of the move happen to be in open space.
function pathTouchesWall(sampler, from, to) {
  const distance = Math.hypot(to.x - from.x, to.y - from.y);
  const steps = Math.max(1, Math.ceil(distance / PATH_CHECK_STEP));
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    const point = { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t };
    if (dotTouchesWall(sampler, point)) return true;
  }
  return false;
}

export function initLabyrinthGame() {
  document.querySelectorAll('[data-js="labyrinth-game"]').forEach((game) => {
    const field = game.querySelector('[data-labyrinth-field]');
    const startButton = game.querySelector('[data-labyrinth-start]');
    const dot = game.querySelector('[data-labyrinth-dot]');
    const goal = game.querySelector('[data-labyrinth-goal]');
    const status = game.querySelector('[data-labyrinth-status]');
    const alert = game.querySelector('[data-labyrinth-alert]');
    const winOverlay = game.querySelector('[data-labyrinth-win-overlay]');
    if (!field || !dot) return;

    const storageKey = game.dataset.labyrinthStorageKey || `labyrinth-${location.pathname}`;
    let maze = readMazeConfig(game.dataset, storageKey);
    // The field's own aspect ratio comes from the maze config (not fixed in
    // CSS) — so this file never needs editing to show a differently-sized
    // maze, only the page's data-labyrinth-* attributes do.
    field.style.aspectRatio = `${maze.width} / ${maze.height}`;

    // See SiteGameUI.isPreview() — the standalone games/ showcase copy of
    // this game skips the cookie-backed loss entirely and goes to
    // /game-end instead of /defeat or revealing a wrapped claim form.
    const preview = SiteGameUI.isPreview(game);

    if (!preview && SiteCookie.getGame(storageKey)) {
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
    let currentPoint = { ...maze.start };

    // Converts a point in the maze's own pixel space (where collision is
    // checked) to the field's actual on-screen CSS pixels (where the ball is
    // drawn) — the field is always rendered at the same aspect ratio as the
    // maze (see field.style.aspectRatio above), so a single scale covers
    // both axes.
    function toScreen(point) {
      const scale = field.clientWidth / maze.width || 1;
      return { x: point.x * scale, y: point.y * scale };
    }

    function placeDot(point) {
      currentPoint = point;
      const screen = toScreen(point);
      dot.style.left = `${screen.x}px`;
      dot.style.top = `${screen.y}px`;
    }

    // Shared with reloadMaze() below and the resize handling further down —
    // re-reads maze.goal every time rather than caching its screen position,
    // so it can be called again whenever the field's own on-screen size
    // changes.
    function placeGoal() {
      if (!goal) return;
      const screen = toScreen(maze.goal);
      goal.style.left = `${screen.x}px`;
      goal.style.top = `${screen.y}px`;
    }

    // How much bigger than normal both the ball and the goal marker are
    // drawn before the run starts (grabbing attention/introducing both
    // ends of the maze) and again once they actually meet on a win — see
    // setMeetScale() below, which is what actually applies this via a
    // shared CSS variable (see scss/components/_labyrinth-game.scss) so
    // both elements transition together instead of popping instantly.
    const INTRO_MEET_SCALE = 2.2;

    function setMeetScale(scale) {
      dot.style.setProperty('--labyrinth-meet-scale', scale);
      if (goal) goal.style.setProperty('--labyrinth-meet-scale', scale);
    }

    setMeetScale(INTRO_MEET_SCALE);

    placeDot(maze.start);

    let sampler = createMazeSampler(maze, field);
    placeGoal();
    if (status) {
      status.textContent = `Tu as droit à ${maxAttempts} essais.`;
    }

    // The field has no fixed pixel size of its own (see .labyrinth-field in
    // scss/components/_labyrinth-game.scss — width: 100%, no max-width), so
    // its actual on-screen size can change at any time: a window resize, a
    // devtools panel opening, a zoom level change, a responsive breakpoint
    // reflowing the page around it. toScreen()/placeDot()/placeGoal() all
    // read field.clientWidth fresh every time they're called, so the *math*
    // always stays correct — what doesn't happen on its own is calling them
    // again. Without this, the ball and goal would stay painted at the
    // pixel position computed for whatever size the field happened to be
    // the last time either moved, silently drifting out of alignment with
    // the (always freshly fluid) canvas underneath — on a big enough
    // mismatch, visually right on top of a wall it isn't actually
    // logically touching (currentPoint, the authoritative maze-space
    // position, never itself changes from a resize). ResizeObserver (not a
    // plain window 'resize' listener) so it also catches the field's own
    // box changing for reasons that have nothing to do with the window
    // itself, like a layout reflow from content elsewhere on the page.
    new ResizeObserver(() => {
      placeDot(currentPoint);
      placeGoal();
    }).observe(field);

    // Preview-only controls (columns, rows, shape, and a "reload" button) —
    // see views/pages/games/labyrinth.hbs. Day pages (views/pages/days/)
    // never render `[data-labyrinth-controls]`, so `controls` is null there
    // and none of this runs — their maze config stays exactly whatever
    // data-labyrinth-* attributes the day's own template sets.
    const controls = preview ? game.querySelector('[data-labyrinth-controls]') : null;

    // The ball's base size is tuned for the page's own starting board (see
    // --labyrinth-dot-scale in scss/components/_labyrinth-game.scss, default
    // 1 = unchanged) — growing the board via the controls below shrinks the
    // ball relative to that starting size instead of letting it look
    // oversized against much smaller cells. Captured once, before the
    // controls can change game.dataset.labyrinthCols/Rows, so later reloads
    // always scale relative to this page's original board, not whatever the
    // previous reload happened to leave behind. Only ever applied when
    // `controls` exist (i.e. never on day pages — see applyDotScale() calls
    // below).
    const MIN_DOT_SCALE = 0.4; // never shrinks below this, so it stays grabbable
    const baselineCellCount =
      readNumber(game.dataset, 'labyrinthCols', DEFAULT_COLS) *
      readNumber(game.dataset, 'labyrinthRows', DEFAULT_ROWS);

    function applyDotScale() {
      const cols = readNumber(game.dataset, 'labyrinthCols', DEFAULT_COLS);
      const rows = readNumber(game.dataset, 'labyrinthRows', DEFAULT_ROWS);
      const totalCells = Math.max(1, cols * rows);
      // Cell size on screen roughly shrinks with sqrt(cell count) for a
      // fixed-width field (both dimensions grow together), so the ball
      // scales the same way to stay proportional to the cells around it.
      const scale = Math.min(1, Math.max(MIN_DOT_SCALE, Math.sqrt(baselineCellCount / totalCells)));
      dot.style.setProperty('--labyrinth-dot-scale', scale.toFixed(3));
    }

    if (controls) {
      applyDotScale();

      const colsInput = controls.querySelector('[data-labyrinth-cols-input]');
      const rowsInput = controls.querySelector('[data-labyrinth-rows-input]');
      const shapeInput = controls.querySelector('[data-labyrinth-shape-input]');
      const topDetourInput = controls.querySelector('[data-labyrinth-top-detour-input]');
      const reloadButton = controls.querySelector('[data-labyrinth-reload]');

      // Prefill the controls with whatever this maze actually started with,
      // so they reflect the current layout before the first reload.
      if (colsInput) colsInput.value = String(readNumber(game.dataset, 'labyrinthCols', DEFAULT_COLS));
      if (rowsInput) rowsInput.value = String(readNumber(game.dataset, 'labyrinthRows', DEFAULT_ROWS));
      if (shapeInput) shapeInput.value = game.dataset.labyrinthShape === 'triangle' ? 'triangle' : 'rectangle';
      if (topDetourInput) topDetourInput.checked = game.dataset.labyrinthTopDetour === 'true';

      reloadButton?.addEventListener('click', () => {
        // Clamped to sane bounds — an empty or wildly out-of-range input
        // shouldn't be able to generate a degenerate (or absurdly huge)
        // maze.
        if (colsInput) {
          game.dataset.labyrinthCols = String(Math.min(40, Math.max(4, parseInt(colsInput.value, 10) || DEFAULT_COLS)));
        }
        if (rowsInput) {
          game.dataset.labyrinthRows = String(Math.min(40, Math.max(4, parseInt(rowsInput.value, 10) || DEFAULT_ROWS)));
        }
        if (shapeInput) game.dataset.labyrinthShape = shapeInput.value;
        if (topDetourInput) game.dataset.labyrinthTopDetour = String(topDetourInput.checked);
        // A reload always carves a brand-new layout, even if the size/shape
        // selected is unchanged — that's the whole point of the button.
        game.dataset.labyrinthSeed = 'random';
        reloadMaze();
      });
    }

    // Regenerates the maze from the container's current data-labyrinth-*
    // attributes (just updated by the controls above) and resets the run —
    // used only by the reload button, never called on day pages.
    function reloadMaze() {
      maze = readMazeConfig(game.dataset, storageKey);
      field.style.aspectRatio = `${maze.width} / ${maze.height}`;
      if (controls) applyDotScale();

      const oldCanvas = field.querySelector('.labyrinth-canvas');
      if (oldCanvas) oldCanvas.remove();
      sampler = createMazeSampler(maze, field);

      misses = 0;
      finished = false;
      dragging = false;
      game.classList.remove('is-lost', 'is-won', 'is-hit', 'is-dragging');
      if (alert) alert.hidden = true;
      if (winOverlay) winOverlay.hidden = true;
      if (status) status.textContent = `Tu as droit à ${maxAttempts} essais.`;
      setMeetScale(INTRO_MEET_SCALE);

      placeDot(maze.start);
      placeGoal();

      if (startButton) {
        startButton.hidden = false;
        field.classList.remove('started');
      }
    }

    function recordLoss() {
      finished = true;
      game.classList.add('is-lost');
      if (status) status.textContent = 'La boule a touché un mur — tu as perdu cette fois-ci.';
      if (alert) {
        alert.textContent = 'Perdu ! Reviens un autre jour pour réessayer.';
        alert.classList.add('is-lost');
        alert.hidden = false;
      }
      game.dispatchEvent(new CustomEvent('labyrinth-game:lost', { bubbles: true }));

      if (preview) {
        SiteGameUI.goToGameEnd('defeat');
        return;
      }

      SiteCookie.setGame(storageKey, { date: SiteDate.todaySlug(), failed: true });
      SitePageFade.fadeOut();
      SiteGameUI.goToDefeat();
    }

    function stopDragging(pointerId) {
      dragging = false;
      game.classList.remove('is-dragging');
      if (pointerId !== undefined && dot.hasPointerCapture?.(pointerId)) {
        dot.releasePointerCapture(pointerId);
      }
    }

    // Briefly shakes the field so touching a wall reads as a clear, physical
    // "bump" rather than just the status text changing — re-triggerable on
    // back-to-back hits since the class is removed again once the animation
    // finishes (restarting it on an element that already has the class
    // wouldn't otherwise replay the animation).
    function triggerHitEffect() {
      field.classList.remove('is-hit-shake');
      // eslint-disable-next-line no-unused-expressions -- forces a reflow so
      // the class removal above actually takes effect before it's re-added.
      void field.offsetWidth;
      field.classList.add('is-hit-shake');
      window.setTimeout(() => field.classList.remove('is-hit-shake'), HIT_SHAKE_DURATION_MS);
    }

    function handleMiss(pointerId) {
      if (finished) return;
      stopDragging(pointerId);
      triggerHitEffect();
      misses += 1;
      // Stays exactly where it was (see attemptMove(), which never moves it
      // onto a point that touches a wall in the first place) — a hit only
      // costs an attempt, it doesn't send the ball all the way back to the
      // entrance.
      if (misses >= maxAttempts) {
        recordLoss();
        return;
      }
      const remaining = maxAttempts - misses;
      game.classList.add('is-hit');
      if (status) status.textContent = `La boule a touché un mur ! Il te reste ${remaining} essai${remaining > 1 ? 's' : ''}.`;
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
      // Now safe to move the ball the rest of the way to dead-center on
      // the goal — .is-won gives it a smooth position transition (see
      // scss/components/_labyrinth-game.scss), so it reads as a deliberate
      // little hop into place rather than a disorienting instant jump.
      placeDot(maze.goal);
      // They grow back to the same size they started at (see
      // setMeetScale()/INTRO_MEET_SCALE above) right as they actually
      // meet, echoing the intro and giving the meeting itself some visual
      // weight — on top of (not instead of) the ball's own bounce below.
      setMeetScale(INTRO_MEET_SCALE);
      // Replays even on repeated calls (shouldn't happen since `finished`
      // guards it, but matches the same remove/reflow/add shape as
      // triggerHitEffect() for consistency) — the bounce and color change
      // are both driven by this one class.
      dot.classList.remove('labyrinth-win-bounce');
      void dot.offsetWidth;
      dot.classList.add('labyrinth-win-bounce');
      // Covers the whole field with a green wash and "Gagné !" (see
      // .labyrinth-win-overlay in scss/components/_labyrinth-game.scss),
      // on top of (not instead of) the status text/alert below.
      if (winOverlay) winOverlay.hidden = false;
      if (alert) {
        alert.hidden = false;
        alert.classList.remove('is-lost');
        alert.classList.add('is-won');
        alert.textContent = 'Gagné ! Tu as atteint la sortie.';
      }
      if (preview) {
        SiteGameUI.goToGameEnd('victory');
      } else {
        SiteGameUI.revealWinForm('labyrinth');
      }
      game.dispatchEvent(new CustomEvent('labyrinth-game:won', { bubbles: true }));
    }

    // Converts a pointer event's screen position to the maze's own pixel
    // space — the inverse of toScreen() above, used for every collision
    // check since the maze sampler only understands those coordinates.
    function pointFromEvent(event) {
      const rect = field.getBoundingClientRect();
      const scale = maze.width / rect.width || 1;
      return {
        x: Math.max(0, Math.min(maze.width, (event.clientX - rect.left) * scale)),
        y: Math.max(0, Math.min(maze.height, (event.clientY - rect.top) * scale)),
      };
    }

    // Moves the ball to `point` if that's safe, handling a wall touch or
    // reaching the exit — shared by both the mouse drag (pointermove) and
    // the keyboard (keydown) controls below.
    function attemptMove(point, pointerId) {
      // Checks the whole path from the ball's current position, not just
      // `point` itself (see pathTouchesWall()) — a fast mouse drag can
      // easily jump clean over a thin wall between two otherwise-open
      // points in a single pointermove event, which checking only `point`
      // would completely miss, letting the ball "teleport" through it.
      // Either way, the ball never gets placed at a point that touches a
      // wall, so it can't be seen overlapping (or having passed through)
      // one — it just stays at its last position, already confirmed safe.
      if (pathTouchesWall(sampler, currentPoint, point)) {
        handleMiss(pointerId);
        return;
      }

      placeDot(point);

      if (Math.hypot(point.x - maze.goal.x, point.y - maze.goal.y) <= maze.goalRadius) {
        handleWin(pointerId);
      }
    }

    dot.addEventListener('pointerdown', (event) => {
      if (finished) return;
      event.preventDefault();
      dragging = true;
      game.classList.remove('is-hit');
      if (alert) alert.hidden = true;
      if (status) status.textContent = "C'est parti ! Fais glisser la boule doucement dans le labyrinthe.";
      dot.setPointerCapture?.(event.pointerId);
      game.classList.add('is-dragging');
    });

    dot.addEventListener('pointermove', (event) => {
      if (!dragging || finished) return;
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

    // The button covers the whole field (see .labyrinth-start in
    // scss/components/_labyrinth-game.scss) until clicked, both to hide the
    // maze/ball behind a deliberate "start" step and to make sure the ball
    // doesn't get grabbed before the player means to — clicking it just
    // removes it and hands keyboard focus straight to the ball, ready to
    // move with the arrow keys with no further click needed. Also zooms
    // both the ball and the goal back down to their normal size (see
    // setMeetScale()/INTRO_MEET_SCALE above) — they're shown larger than
    // normal up to this point, introducing both ends of the maze before the
    // run actually begins.
    startButton?.addEventListener('click', () => {
      startButton.hidden = true;
      field.classList.add('started');
      setMeetScale(1);
      dot.focus();
    });

    const ARROW_DELTAS = {
      ArrowUp: { x: 0, y: -KEYBOARD_STEP },
      ArrowDown: { x: 0, y: KEYBOARD_STEP },
      ArrowLeft: { x: -KEYBOARD_STEP, y: 0 },
      ArrowRight: { x: KEYBOARD_STEP, y: 0 },
    };

    dot.addEventListener('keydown', (event) => {
      if (finished) return;
      const delta = ARROW_DELTAS[event.key];
      if (!delta) return;
      event.preventDefault();
      game.classList.remove('is-hit');
      if (alert) alert.hidden = true;
      const point = {
        x: Math.max(0, Math.min(maze.width, currentPoint.x + delta.x)),
        y: Math.max(0, Math.min(maze.height, currentPoint.y + delta.y)),
      };
      attemptMove(point, undefined);
    });
  });
}

document.addEventListener('DOMContentLoaded', initLabyrinthGame);
