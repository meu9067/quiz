// Procedural maze generator for js/labyrinth-game.js — generates a fresh
// maze, carved with a standard recursive-backtracker algorithm, with its
// entrance always a gap in the left edge and its exit always a gap in the
// right edge.
//
// A recursive backtracker (randomized depth-first search over a grid,
// knocking down the wall between the current cell and a randomly chosen
// unvisited neighbour, backtracking when none are left) always produces a
// "perfect" maze: every cell reachable from every other cell by exactly one
// path, with zero loops and zero isolated areas. That guarantees a maze
// generated this way is solvable between *any* two cells — including
// whichever two the entrance/exit end up being — with no separate
// solvability check needed.
//
// `shape: 'triangle'` (see generateMaze() below) carves the same grid, but
// only within a triangular region of it — apex centered on the top row,
// widening row by row down to a full-width base — rather than every cell
// in the rectangle. Cells outside that region are simply never carved or
// drawn, leaving blank space that reads as a pyramid/mountain silhouette
// (a blocky, grid-stepped one — this is still a square-cell grid maze
// under the hood, not a true diagonal outline — but unmistakably
// triangular at any reasonable cell count). The entrance and exit always
// land on the base row's two bottom corners, since that's the one row
// guaranteed to reach both the left and right edges.
//
// Optional `braid` (0-1, default 0 — a no-op): a "perfect" maze has exactly
// one path between any two cells, which also means every dead end really is
// a dead end, and the route from entrance to exit is entirely fixed. After
// carving, braidDeadEnds() below walks every dead-end cell (one still
// standing on all but one of its walls) and, with probability `braid`,
// knocks down one more of its walls to a neighbour — turning that dead end
// into a loop (an alternate route) instead. This can never disconnect
// anything (every active cell is already reachable before this runs; it
// only ever adds shortcuts), so the maze stays solvable, but it stops being
// a strict spanning tree — there can be more than one way to actually reach
// the exit, and corridors that would otherwise go unused (e.g. a triangle's
// narrow apex, usually just a short dead-end spur off the main trunk — see
// js/labyrinth-game.js's doc comment) get an extra chance to loop back into
// the route the player actually takes. Left at its default 0, this runs
// zero extra rng() calls, so every existing caller keeps generating the
// exact same layout, cell for cell, as before this was added.

// Simple, fast, seedable PRNG (mulberry32) — good enough for maze layout,
// not for anything security-sensitive. Seeding off the day's storage key
// (see js/labyrinth-game.js) means every player gets the same maze on the
// same day, rather than a different one per page load.
export function mulberry32(seed) {
  let state = seed >>> 0;
  return function random() {
    state |= 0;
    state = (state + 0x6D2B79F5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// FNV-1a — turns an arbitrary string (e.g. the day's storage key) into a
// well-distributed 32-bit integer to seed mulberry32() with.
export function hashStringToSeed(value) {
  let hash = 0x811C9DC5;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

// Returns an `isActive(row, col)` test for the given `shape` — which cells
// of the full `cols` x `rows` grid are actually part of the maze.
// 'rectangle' (default): every cell.
// 'triangle': a pyramid — row 0 (the apex) has only its single centermost
// column (or two, if `cols` is even) active; the active span widens evenly
// each row down to row `rows - 1` (the base), where every column is active.
function createShapeTest(shape, cols, rows) {
  if (shape !== 'triangle') return () => true;
  const center = (cols - 1) / 2;
  return (row, col) => {
    const t = rows > 1 ? row / (rows - 1) : 1;
    const halfWidth = center * t;
    return Math.abs(col - center) <= halfWidth + 0.5;
  };
}

// Carves a `cols` x `rows` grid of `cellSize`-px cells and returns:
//   width/height   the maze's total pixel size (cols/rows * cellSize) —
//                  for a triangle, this is its bounding rectangle, not the
//                  triangle's own (smaller) area
//   start/goal     pixel coordinates — start is inside the entrance cell on
//                  the left edge (column 0), goal inside the exit cell on
//                  the right edge (column cols - 1)
//   draw(context)  draws every remaining (uncarved) wall of every active
//                  cell as a line on a canvas 2D context, in the same pixel
//                  space as width/height
// `rng` defaults to Math.random but accepts any () => number in [0, 1) —
// pass mulberry32(seed) above for a reproducible layout. `shape` defaults
// to 'rectangle'; pass 'triangle' for a pyramid-shaped maze (see
// createShapeTest() above). `braid` defaults to 0 (no-op); see the doc
// comment above for what it does.
export function generateMaze({ cols, rows, cellSize, rng = Math.random, shape = 'rectangle', braid = 0 }) {
  const isActive = createShapeTest(shape, cols, rows);
  const cells = [];
  for (let row = 0; row < rows; row += 1) {
    const line = [];
    for (let col = 0; col < cols; col += 1) {
      line.push({ top: true, right: true, bottom: true, left: true, visited: false });
    }
    cells.push(line);
  }

  function neighborsOf(row, col) {
    const list = [];
    if (row > 0 && isActive(row - 1, col)) list.push([row - 1, col, 'top', 'bottom']);
    if (row < rows - 1 && isActive(row + 1, col)) list.push([row + 1, col, 'bottom', 'top']);
    if (col > 0 && isActive(row, col - 1)) list.push([row, col - 1, 'left', 'right']);
    if (col < cols - 1 && isActive(row, col + 1)) list.push([row, col + 1, 'right', 'left']);
    return list;
  }

  // The backtracker has to start somewhere active — (0, 0) is only
  // guaranteed active for a full rectangle; for a triangle, scan for the
  // first active cell (the apex, for the default centered triangle).
  let startRow = 0;
  let startCol = 0;
  let foundStart = false;
  for (let row = 0; row < rows && !foundStart; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      if (isActive(row, col)) {
        startRow = row;
        startCol = col;
        foundStart = true;
        break;
      }
    }
  }

  const stack = [[startRow, startCol]];
  cells[startRow][startCol].visited = true;
  while (stack.length) {
    const [row, col] = stack[stack.length - 1];
    const unvisited = neighborsOf(row, col).filter(([nr, nc]) => !cells[nr][nc].visited);
    if (!unvisited.length) {
      stack.pop();
      continue;
    }
    const [nextRow, nextCol, wallHere, wallThere] = unvisited[Math.floor(rng() * unvisited.length)];
    cells[row][col][wallHere] = false;
    cells[nextRow][nextCol][wallThere] = false;
    cells[nextRow][nextCol].visited = true;
    stack.push([nextRow, nextCol]);
  }

  braidDeadEnds();

  // See the `braid` doc comment above the top of the file. Only ever adds
  // walls to knock down (never removes a carved opening), so every active
  // cell carved above stays exactly as reachable as it already was.
  function braidDeadEnds() {
    if (braid <= 0) return;
    for (let row = 0; row < rows; row += 1) {
      for (let col = 0; col < cols; col += 1) {
        if (!isActive(row, col)) continue;
        const cell = cells[row][col];
        const openSides = ['top', 'right', 'bottom', 'left'].filter((side) => !cell[side]);
        if (openSides.length !== 1) continue; // not a dead end
        if (rng() >= braid) continue;

        // Any neighbouring active cell this dead end still has a standing
        // wall against — every active cell is already reachable at this
        // point (the carving above visits all of them), so picking any one
        // of these at random and knocking its wall down just adds a loop,
        // never a connection to something otherwise unreachable.
        const candidates = neighborsOf(row, col).filter(([, , side]) => cell[side]);
        if (!candidates.length) continue;

        const [nr, nc, wallHere, wallThere] = candidates[Math.floor(rng() * candidates.length)];
        cell[wallHere] = false;
        cells[nr][nc][wallThere] = false;
      }
    }
  }

  // A rectangle's every row spans the full width, so any row works for the
  // entrance/exit — randomized for variety. A triangle only reaches both
  // edges on its base (the last row), so that's the only valid choice
  // there — using its two bottom corners, like a real mountain maze.
  const entranceRow = shape === 'triangle' ? rows - 1 : Math.floor(rng() * rows);
  const exitRow = shape === 'triangle' ? rows - 1 : Math.floor(rng() * rows);
  cells[entranceRow][0].left = false;
  cells[exitRow][cols - 1].right = false;

  const width = cols * cellSize;
  const height = rows * cellSize;

  function draw(context) {
    for (let row = 0; row < rows; row += 1) {
      for (let col = 0; col < cols; col += 1) {
        if (!isActive(row, col)) continue;
        const cell = cells[row][col];
        const x = col * cellSize;
        const y = row * cellSize;
        context.beginPath();
        if (cell.top) { context.moveTo(x, y); context.lineTo(x + cellSize, y); }
        if (cell.right) { context.moveTo(x + cellSize, y); context.lineTo(x + cellSize, y + cellSize); }
        if (cell.bottom) { context.moveTo(x, y + cellSize); context.lineTo(x + cellSize, y + cellSize); }
        if (cell.left) { context.moveTo(x, y); context.lineTo(x, y + cellSize); }
        context.stroke();
      }
    }
  }

  return {
    width,
    height,
    start: { x: cellSize * 0.5, y: entranceRow * cellSize + cellSize * 0.5 },
    goal: { x: width - cellSize * 0.5, y: exitRow * cellSize + cellSize * 0.5 },
    draw,
  };
}
