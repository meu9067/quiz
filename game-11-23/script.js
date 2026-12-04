(() => {
  const SIZE = 480; // internal resolution of the puzzle image
  const PIECE_COUNT = 7;
  const SNAP_THRESHOLD = 28; // px (scaled space)
  const GAME_SECONDS = 20;

  const boardCanvas = document.getElementById('boardCanvas');
  const boardWrap = document.getElementById('boardWrap');
  const gameArea = document.getElementById('gameArea');
  const tray = document.getElementById('tray');
  const piecesLayer = document.getElementById('piecesLayer');
  const timerEl = document.getElementById('timer');
  const statusEl = document.getElementById('status');
  const startBtn = document.getElementById('startBtn');
  const retryBtn = document.getElementById('retryBtn');
  const winOverlay = document.getElementById('winOverlay');
  const overlayTitle = document.getElementById('overlayTitle');
  const overlayMsg = document.getElementById('overlayMsg');

  boardCanvas.width = SIZE;
  boardCanvas.height = SIZE;
  const boardCtx = boardCanvas.getContext('2d');

  let scene = null;        // offscreen canvas with the full artwork
  let pieces = [];         // {canvas, bbox:{x,y,w,h}}
  let placedCount = 0;
  let timeLeft = GAME_SECONDS;
  let timerHandle = null;
  let running = false;
  let scale = 1;
  let boardRectInArea = { left: 0, top: 0 };

  // ---------- Procedural artwork ----------
  function drawScene() {
    const c = document.createElement('canvas');
    c.width = SIZE;
    c.height = SIZE;
    const ctx = c.getContext('2d');

    // sky
    const sky = ctx.createLinearGradient(0, 0, 0, SIZE * 0.65);
    sky.addColorStop(0, '#ffb347');
    sky.addColorStop(0.5, '#ff7a59');
    sky.addColorStop(1, '#8a4a6b');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, SIZE, SIZE * 0.65);

    // sun
    ctx.fillStyle = '#fff3c4';
    ctx.beginPath();
    ctx.arc(SIZE * 0.72, SIZE * 0.28, SIZE * 0.1, 0, Math.PI * 2);
    ctx.fill();

    // far hills
    ctx.fillStyle = '#6b3f54';
    ctx.beginPath();
    ctx.moveTo(0, SIZE * 0.5);
    ctx.quadraticCurveTo(SIZE * 0.25, SIZE * 0.38, SIZE * 0.5, SIZE * 0.48);
    ctx.quadraticCurveTo(SIZE * 0.75, SIZE * 0.56, SIZE, SIZE * 0.42);
    ctx.lineTo(SIZE, SIZE * 0.65);
    ctx.lineTo(0, SIZE * 0.65);
    ctx.closePath();
    ctx.fill();

    // lake
    const water = ctx.createLinearGradient(0, SIZE * 0.6, 0, SIZE);
    water.addColorStop(0, '#2b6e7a');
    water.addColorStop(1, '#13323a');
    ctx.fillStyle = water;
    ctx.fillRect(0, SIZE * 0.6, SIZE, SIZE * 0.4);

    // sun reflection
    ctx.fillStyle = 'rgba(255, 220, 160, 0.5)';
    ctx.fillRect(SIZE * 0.68, SIZE * 0.62, SIZE * 0.08, SIZE * 0.35);

    // trees (autumn colours)
    const treeColors = ['#d9622b', '#e8a23a', '#c73e3e', '#b5802e', '#e0652f'];
    let seed = 42;
    function rnd() {
      seed = (seed * 9301 + 49297) % 233280;
      return seed / 233280;
    }
    for (let i = 0; i < 26; i++) {
      const x = rnd() * SIZE;
      const baseY = SIZE * 0.6 - rnd() * SIZE * 0.08;
      const r = SIZE * (0.035 + rnd() * 0.05);
      ctx.fillStyle = '#3a2416';
      ctx.fillRect(x - r * 0.1, baseY, r * 0.2, r * 0.9);
      ctx.fillStyle = treeColors[i % treeColors.length];
      ctx.beginPath();
      ctx.arc(x, baseY - r * 0.3, r, 0, Math.PI * 2);
      ctx.fill();
    }

    // cabin
    const cx = SIZE * 0.22, cy = SIZE * 0.52, cw = SIZE * 0.16, ch = SIZE * 0.1;
    ctx.fillStyle = '#5a3a2a';
    ctx.fillRect(cx, cy, cw, ch);
    ctx.fillStyle = '#7a2e2e';
    ctx.beginPath();
    ctx.moveTo(cx - 6, cy);
    ctx.lineTo(cx + cw / 2, cy - ch * 0.7);
    ctx.lineTo(cx + cw + 6, cy);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#ffd98a';
    ctx.fillRect(cx + cw * 0.4, cy + ch * 0.35, cw * 0.2, ch * 0.55);

    // falling leaves
    ctx.fillStyle = 'rgba(255, 200, 90, 0.8)';
    for (let i = 0; i < 18; i++) {
      const x = rnd() * SIZE;
      const y = SIZE * 0.68 + rnd() * SIZE * 0.3;
      ctx.beginPath();
      ctx.ellipse(x, y, 4, 2.4, rnd() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }

    return c;
  }

  // ---------- Voronoi-based irregular pieces ----------
  function buildPieces(sceneCanvas) {
    const ctx = sceneCanvas.getContext('2d');
    const full = ctx.getImageData(0, 0, SIZE, SIZE);

    const seeds = [];
    while (seeds.length < PIECE_COUNT) {
      const x = 40 + Math.random() * (SIZE - 80);
      const y = 40 + Math.random() * (SIZE - 80);
      if (seeds.every(s => Math.hypot(s.x - x, s.y - y) > SIZE / 5)) {
        seeds.push({ x, y });
      } else if (seeds.length < 2) {
        seeds.push({ x, y }); // relax constraint if stuck early
      }
    }

    const labels = new Uint8Array(SIZE * SIZE);
    const bboxes = Array.from({ length: PIECE_COUNT }, () => ({
      minX: SIZE, minY: SIZE, maxX: 0, maxY: 0
    }));

    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        let best = 0, bestD = Infinity;
        for (let s = 0; s < PIECE_COUNT; s++) {
          const dx = x - seeds[s].x, dy = y - seeds[s].y;
          const d = dx * dx + dy * dy;
          if (d < bestD) { bestD = d; best = s; }
        }
        const idx = y * SIZE + x;
        labels[idx] = best;
        const b = bboxes[best];
        if (x < b.minX) b.minX = x;
        if (x > b.maxX) b.maxX = x;
        if (y < b.minY) b.minY = y;
        if (y > b.maxY) b.maxY = y;
      }
    }

    const result = [];
    for (let s = 0; s < PIECE_COUNT; s++) {
      const b = bboxes[s];
      const w = b.maxX - b.minX + 1;
      const h = b.maxY - b.minY + 1;
      const pc = document.createElement('canvas');
      pc.width = w;
      pc.height = h;
      const pctx = pc.getContext('2d');
      const imgData = pctx.createImageData(w, h);

      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const srcX = b.minX + x, srcY = b.minY + y;
          const srcIdx = srcY * SIZE + srcX;
          const dstI = (y * w + x) * 4;
          if (labels[srcIdx] === s) {
            const srcI = srcIdx * 4;
            imgData.data[dstI] = full.data[srcI];
            imgData.data[dstI + 1] = full.data[srcI + 1];
            imgData.data[dstI + 2] = full.data[srcI + 2];
            imgData.data[dstI + 3] = 255;
          }
        }
      }
      pctx.putImageData(imgData, 0, 0);
      result.push({ canvas: pc, bbox: { x: b.minX, y: b.minY, w, h } });
    }
    return result;
  }

  // ---------- Layout helpers ----------
  function computeScale() {
    const rect = boardWrap.getBoundingClientRect();
    const areaRect = gameArea.getBoundingClientRect();
    scale = rect.width / SIZE;
    boardRectInArea = {
      left: rect.left - areaRect.left,
      top: rect.top - areaRect.top
    };
  }

  function correctPos(piece) {
    return {
      left: boardRectInArea.left + piece.bbox.x * scale,
      top: boardRectInArea.top + piece.bbox.y * scale
    };
  }

  function scatterPositions() {
    const trayRect = tray.getBoundingClientRect();
    const areaRect = gameArea.getBoundingClientRect();
    const trayLeft = trayRect.left - areaRect.left;
    const trayTop = trayRect.top - areaRect.top;
    return pieces.map(p => {
      const w = p.bbox.w * scale, h = p.bbox.h * scale;
      const maxX = Math.max(8, trayRect.width - w - 8);
      const maxY = Math.max(8, trayRect.height - h - 8);
      return {
        left: trayLeft + 8 + Math.random() * maxX,
        top: trayTop + 8 + Math.random() * maxY
      };
    });
  }

  // ---------- Build DOM pieces & dragging ----------
  let pieceEls = [];

  function renderPieces() {
    piecesLayer.innerHTML = '';
    pieceEls = [];
    computeScale();
    const scatter = scatterPositions();

    pieces.forEach((p, i) => {
      const el = document.createElement('canvas');
      el.width = p.bbox.w;
      el.height = p.bbox.h;
      el.getContext('2d').drawImage(p.canvas, 0, 0);
      el.className = 'piece';
      el.style.width = (p.bbox.w * scale) + 'px';
      el.style.height = (p.bbox.h * scale) + 'px';
      el.style.left = scatter[i].left + 'px';
      el.style.top = scatter[i].top + 'px';
      el.dataset.index = i;
      el.dataset.placed = 'false';
      piecesLayer.appendChild(el);
      pieceEls.push(el);
      attachDrag(el, i);
    });
  }

  function attachDrag(el, index) {
    let dragging = false;
    let offsetX = 0, offsetY = 0;

    el.addEventListener('pointerdown', (e) => {
      if (!running || el.dataset.placed === 'true') return;
      dragging = true;
      el.classList.add('dragging');
      el.setPointerCapture(e.pointerId);
      const r = el.getBoundingClientRect();
      offsetX = e.clientX - r.left;
      offsetY = e.clientY - r.top;
    });

    el.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const areaRect = gameArea.getBoundingClientRect();
      el.style.left = (e.clientX - areaRect.left - offsetX) + 'px';
      el.style.top = (e.clientY - areaRect.top - offsetY) + 'px';
    });

    el.addEventListener('pointerup', (e) => {
      if (!dragging) return;
      dragging = false;
      el.classList.remove('dragging');

      const target = correctPos(pieces[index]);
      const curLeft = parseFloat(el.style.left);
      const curTop = parseFloat(el.style.top);
      const dist = Math.hypot(curLeft - target.left, curTop - target.top);

      if (dist <= SNAP_THRESHOLD) {
        el.style.left = target.left + 'px';
        el.style.top = target.top + 'px';
        el.dataset.placed = 'true';
        el.classList.add('placed');
        placedCount++;
        if (placedCount === PIECE_COUNT) endGame(true);
      }
    });
  }

  // ---------- Game flow ----------
  function newPuzzle() {
    scene = drawScene();
    boardCtx.clearRect(0, 0, SIZE, SIZE);
    boardCtx.drawImage(scene, 0, 0);
    pieces = buildPieces(scene);
    placedCount = 0;
    renderPieces();
  }

  function startGame() {
    winOverlay.hidden = true;
    newPuzzle();
    timeLeft = GAME_SECONDS;
    timerEl.textContent = timeLeft;
    timerEl.classList.remove('warn');
    running = true;
    statusEl.textContent = 'Drag the pieces onto the board!';
    startBtn.disabled = true;

    clearInterval(timerHandle);
    timerHandle = setInterval(() => {
      timeLeft--;
      timerEl.textContent = timeLeft;
      if (timeLeft <= 5) timerEl.classList.add('warn');
      if (timeLeft <= 0) {
        timerEl.textContent = '0';
        endGame(false);
      }
    }, 1000);
  }

  function endGame(won) {
    running = false;
    clearInterval(timerHandle);
    startBtn.disabled = false;
    statusEl.textContent = won ? 'Solved! 🎉' : "Time's up!";
    overlayTitle.textContent = won ? 'You did it! 🎉' : "Time's up!";
    overlayMsg.textContent = won
      ? `You placed all ${PIECE_COUNT} pieces with ${timeLeft}s left to spare.`
      : `You placed ${placedCount} of ${PIECE_COUNT} pieces. Give it another shot!`;
    winOverlay.hidden = false;
  }

  startBtn.addEventListener('click', startGame);
  retryBtn.addEventListener('click', () => {
    winOverlay.hidden = true;
    startGame();
  });

  window.addEventListener('resize', () => {
    if (pieces.length === 0) return;
    const wasPlacedFlags = pieceEls.map(el => el.dataset.placed === 'true');
    computeScale();
    pieces.forEach((p, i) => {
      const el = pieceEls[i];
      el.style.width = (p.bbox.w * scale) + 'px';
      el.style.height = (p.bbox.h * scale) + 'px';
      if (wasPlacedFlags[i]) {
        const target = correctPos(p);
        el.style.left = target.left + 'px';
        el.style.top = target.top + 'px';
      }
    });
  });

  // initial idle preview
  scene = drawScene();
  boardCtx.drawImage(scene, 0, 0);
})();
