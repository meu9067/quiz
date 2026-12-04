// Reusable image-jigsaw game — opt in with `data-js="puzzle-game"` on any
// container. No per-page JS is required: the photo named by `[data-puzzle-
// image]` is drawn once onto an offscreen canvas and carved into
// `data-puzzle-pieces` irregular pieces (default 7) by a Voronoi split —
// every pixel is assigned to whichever of a handful of seed points it's
// closest to, so pieces come out as organic, unevenly-shaped blobs rather
// than classic straight-edged jigsaw-tab pieces. No rotation is ever
// applied to a piece, so a player only ever needs to translate one into
// place, never spin it.
//
// The seed points (and so the exact shape of every piece) are generated
// from a seeded PRNG keyed off the storage key (see
// js/labyrinth-maze-generator.js's mulberry32/hashStringToSeed, reused
// here) — every player gets the same cut on the same day, rather than a
// different, possibly easier or harder, puzzle per reload.
//
// Expected markup inside the container:
//   data-puzzle-field     positioned area the board + tray live in
//   data-puzzle-board     empty target area pieces snap into, at the
//                         photo's own aspect ratio
//   data-puzzle-tray      area pieces are scattered into at the start
//   data-puzzle-start     button covering the field until clicked — hides
//                         itself and starts the countdown
//   data-puzzle-timer     seconds-remaining readout
//   data-puzzle-status    status text (instructions, win/loss)
//   data-puzzle-image     the photo to reconstruct — a plain, hidden <img>,
//                         used only as a pixel source, never shown itself
//
// Attributes on the container, all optional:
//   data-puzzle-pieces       how many pieces to cut the photo into (default 7)
//   data-puzzle-seconds      the countdown length in seconds (default 20)
//   data-puzzle-board-size   the board's rendered size in px (default 420)
//   data-puzzle-storage-key  remembers a final loss across refreshes
//                            (defaults to `puzzle-<path>`, like the other
//                            day games) via the shared SiteCookie.
//
// On placing every piece, `SiteGameUI.revealWinForm('puzzle')` unhides
// `#puzzle-form-wrapper`. On the countdown reaching zero before that, the
// loss is recorded, the page fades out and SiteGameUI.goToDefeat() sends
// the player on — exactly the same shared shape as js/drop-game.js and
// js/labyrinth-game.js. An already-recorded loss locks the game and
// redirects on load, without ever drawing the photo.
import { SiteCookie } from './site-cookie.js';
import { SiteDate } from './site-date.js';
import { SiteGameUI } from './site-game-ui.js';
import { SitePageFade } from './site-page-fade.js';
import { hashStringToSeed, mulberry32 } from './labyrinth-maze-generator.js';

const DEFAULT_PIECE_COUNT = 7;
const DEFAULT_SECONDS = 20;
const DEFAULT_BOARD_SIZE = 420;
// How close (in board px) a dropped piece needs to land to its correct
// position to snap into place — generous enough for a quick, imprecise
// drag to still count, tight enough that pieces can't be scattered
// anywhere on the board and still register.
const SNAP_THRESHOLD_RATIO = 0.09;

function readNumber(dataset, key, fallback) {
  const parsed = Number(dataset[key]);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

// Splits a `size` x `size` source canvas into `pieceCount` irregular
// regions: every pixel is assigned to whichever of `pieceCount` random
// seed points it's nearest to (a Voronoi diagram), then each region's
// pixels are copied — masked to a transparent background outside the
// region — onto their own small canvas, cropped to that region's bounding
// box.
function cutPieces(sourceCanvas, size, pieceCount, rng) {
  const ctx = sourceCanvas.getContext('2d');
  const full = ctx.getImageData(0, 0, size, size);

  const seeds = [];
  for (let i = 0; i < pieceCount; i += 1) {
    seeds.push({
      x: size * 0.12 + rng() * size * 0.76,
      y: size * 0.12 + rng() * size * 0.76,
    });
  }

  const labels = new Uint8Array(size * size);
  const bboxes = Array.from({ length: pieceCount }, () => ({
    minX: size, minY: size, maxX: 0, maxY: 0,
  }));

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let best = 0;
      let bestDist = Infinity;
      for (let s = 0; s < pieceCount; s += 1) {
        const dx = x - seeds[s].x;
        const dy = y - seeds[s].y;
        const dist = dx * dx + dy * dy;
        if (dist < bestDist) {
          bestDist = dist;
          best = s;
        }
      }
      labels[y * size + x] = best;
      const box = bboxes[best];
      if (x < box.minX) box.minX = x;
      if (x > box.maxX) box.maxX = x;
      if (y < box.minY) box.minY = y;
      if (y > box.maxY) box.maxY = y;
    }
  }

  return bboxes.map((box, index) => {
    const w = Math.max(1, box.maxX - box.minX + 1);
    const h = Math.max(1, box.maxY - box.minY + 1);
    const pieceCanvas = document.createElement('canvas');
    pieceCanvas.width = w;
    pieceCanvas.height = h;
    const pieceCtx = pieceCanvas.getContext('2d');
    const out = pieceCtx.createImageData(w, h);

    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const srcX = box.minX + x;
        const srcY = box.minY + y;
        const srcIndex = srcY * size + srcX;
        if (labels[srcIndex] !== index) continue;
        const srcOffset = srcIndex * 4;
        const dstOffset = (y * w + x) * 4;
        out.data[dstOffset] = full.data[srcOffset];
        out.data[dstOffset + 1] = full.data[srcOffset + 1];
        out.data[dstOffset + 2] = full.data[srcOffset + 2];
        out.data[dstOffset + 3] = 255;
      }
    }
    pieceCtx.putImageData(out, 0, 0);
    return { canvas: pieceCanvas, x: box.minX, y: box.minY, width: w, height: h };
  });
}

function drawImageSquare(img, size) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  // Covers the square canvas with the source photo (cropping whichever
  // axis is longer), the same "cover" behaviour as CSS object-fit: cover —
  // so a non-square source photo is never squashed.
  const scale = Math.max(size / img.naturalWidth, size / img.naturalHeight);
  const drawWidth = img.naturalWidth * scale;
  const drawHeight = img.naturalHeight * scale;
  ctx.drawImage(
    img,
    (size - drawWidth) / 2,
    (size - drawHeight) / 2,
    drawWidth,
    drawHeight
  );
  return canvas;
}

export function initPuzzleGame() {
  document.querySelectorAll('[data-js="puzzle-game"]').forEach((game) => {
    const field = game.querySelector('[data-puzzle-field]');
    const board = game.querySelector('[data-puzzle-board]');
    const tray = game.querySelector('[data-puzzle-tray]');
    const startButton = game.querySelector('[data-puzzle-start]');
    const timerEl = game.querySelector('[data-puzzle-timer]');
    const status = game.querySelector('[data-puzzle-status]');
    const sourceImage = game.querySelector('[data-puzzle-image]');
    if (!field || !board || !tray || !sourceImage) return;

    const storageKey = game.dataset.puzzleStorageKey || `puzzle-${location.pathname}`;
    const pieceCount = Math.round(readNumber(game.dataset, 'puzzlePieces', DEFAULT_PIECE_COUNT));
    const totalSeconds = Math.round(readNumber(game.dataset, 'puzzleSeconds', DEFAULT_SECONDS));
    const boardSize = readNumber(game.dataset, 'puzzleBoardSize', DEFAULT_BOARD_SIZE);

    board.style.width = `${boardSize}px`;
    board.style.height = `${boardSize}px`;

    function setStatus(message) {
      if (status) status.textContent = message;
    }

    if (SiteCookie.getGame(storageKey)) {
      game.classList.add('is-lost');
      setStatus('Tu as déjà perdu cette partie — reviens un autre jour pour réessayer.');
      SitePageFade.fadeOut();
      SiteGameUI.goToDefeat();
      return;
    }

    let placed = 0;
    let finished = false;
    let timeLeft = totalSeconds;
    let timerHandle = null;

    function recordLoss() {
      finished = true;
      clearInterval(timerHandle);
      game.classList.add('is-lost');
      setStatus("Le temps est écoulé — tu as perdu cette fois-ci.");
      SiteCookie.setGame(storageKey, { date: SiteDate.todaySlug(), failed: true });
      SitePageFade.fadeOut();
      game.dispatchEvent(new CustomEvent('puzzle-game:lost', { bubbles: true }));
      SiteGameUI.goToDefeat();
    }

    function handleWin() {
      finished = true;
      clearInterval(timerHandle);
      game.classList.add('is-won');
      setStatus('Bravo ! Puzzle reconstitué ! 🎉');
      SiteGameUI.revealWinForm('puzzle');
      game.dispatchEvent(new CustomEvent('puzzle-game:won', { bubbles: true }));
    }

    function startTimer() {
      if (timerEl) timerEl.textContent = String(timeLeft);
      timerHandle = setInterval(() => {
        timeLeft -= 1;
        if (timerEl) timerEl.textContent = String(Math.max(timeLeft, 0));
        game.classList.toggle('is-urgent', timeLeft <= 5 && timeLeft > 0);
        if (timeLeft <= 0) recordLoss();
      }, 1000);
    }

    function buildGame() {
      const rng = mulberry32(hashStringToSeed(storageKey));
      const sourceCanvas = drawImageSquare(sourceImage, boardSize);
      const pieces = cutPieces(sourceCanvas, boardSize, pieceCount, rng);

      tray.innerHTML = '';
      const trayRect = tray.getBoundingClientRect();
      const snapThreshold = boardSize * SNAP_THRESHOLD_RATIO;

      pieces.forEach((piece) => {
        const el = document.createElement('canvas');
        el.width = piece.width;
        el.height = piece.height;
        el.getContext('2d').drawImage(piece.canvas, 0, 0);
        el.className = 'puzzle-piece';
        el.style.width = `${piece.width}px`;
        el.style.height = `${piece.height}px`;

        const maxLeft = Math.max(8, trayRect.width - piece.width - 8);
        const maxTop = Math.max(8, trayRect.height - piece.height - 8);
        el.style.left = `${8 + rng() * maxLeft}px`;
        el.style.top = `${8 + rng() * maxTop}px`;

        tray.appendChild(el);
        attachDrag(el, piece, snapThreshold);
      });
    }

    function attachDrag(el, piece, snapThreshold) {
      let dragging = false;
      let offsetX = 0;
      let offsetY = 0;

      el.addEventListener('pointerdown', (event) => {
        if (finished || el.classList.contains('is-placed')) return;
        dragging = true;
        el.classList.add('is-dragging');
        el.setPointerCapture(event.pointerId);
        const rect = el.getBoundingClientRect();
        offsetX = event.clientX - rect.left;
        offsetY = event.clientY - rect.top;
        // Reparent into the field itself so the piece can be dragged
        // freely across both the tray and the board, rather than being
        // clipped to whichever one it started in.
        field.appendChild(el);
        placeAt(el, event.clientX - offsetX, event.clientY - offsetY);
      });

      el.addEventListener('pointermove', (event) => {
        if (!dragging) return;
        placeAt(el, event.clientX - offsetX, event.clientY - offsetY);
      });

      function onRelease(event) {
        if (!dragging) return;
        dragging = false;
        el.classList.remove('is-dragging');
        el.releasePointerCapture(event.pointerId);

        const boardRect = board.getBoundingClientRect();
        const elRect = el.getBoundingClientRect();
        const target = {
          left: boardRect.left + piece.x,
          top: boardRect.top + piece.y,
        };
        const dist = Math.hypot(elRect.left - target.left, elRect.top - target.top);

        if (dist <= snapThreshold) {
          placeAt(el, target.left, target.top);
          el.classList.add('is-placed');
          placed += 1;
          setStatus(`${placed} / ${pieceCount} pièces posées.`);
          if (placed === pieceCount) handleWin();
        }
      }

      el.addEventListener('pointerup', onRelease);
      el.addEventListener('pointercancel', onRelease);

      function placeAt(target, clientX, clientY) {
        const fieldRect = field.getBoundingClientRect();
        target.style.left = `${clientX - fieldRect.left}px`;
        target.style.top = `${clientY - fieldRect.top}px`;
      }
    }

    function ready() {
      buildGame();
      setStatus(`Fais glisser les ${pieceCount} pièces sur le plateau avant la fin du chrono !`);

      startButton?.addEventListener('click', () => {
        startButton.hidden = true;
        field.classList.add('started');
        startTimer();
      }, { once: true });
    }

    if (sourceImage.complete && sourceImage.naturalWidth > 0) {
      ready();
    } else {
      sourceImage.addEventListener('load', ready, { once: true });
    }
  });
}

document.addEventListener('DOMContentLoaded', initPuzzleGame);
