// Voice-Controlled Snake — /s/ biofeedback
// Author: ChatGPT (GPT-5 Thinking).
// Notes: This is a purely client-side web app (vanilla JS + Web Audio API).
// - Movement occurs ONLY when a "correct /s/" is detected in the mic signal.
// - We classify 4 categories each animation frame: 'silence' | 'correct' | 'interdental' | 'other'.
// - Heuristic detection logic below is intentionally conservative and uses spectral features
//   that distinguish [s] (~4–8 kHz emphasis) from interdental (θ-like, ~2–4 kHz).
// - All thresholds are adjustable at the CONFIG section.

(() => {
  const elCanvas = document.getElementById('gameCanvas');
  const ctx = elCanvas.getContext('2d');
  const elScore = document.getElementById('score');
  const elStart = document.getElementById('startBtn');
  const elMicDot = document.getElementById('micDot');
  const elMicLabel = document.getElementById('micLabel');
  const overlay = document.getElementById('overlayMsg');

  const arrows = {
    up: document.getElementById('btnUp'),
    down: document.getElementById('btnDown'),
    left: document.getElementById('btnLeft'),
    right: document.getElementById('btnRight'),
  };

  // ===== CONFIG =====
  const CONFIG = {
    // Gameplay
    tickMs: 140,             // base tick speed
    segmentSizeFactor: 0.10, // snake cell size = 1/10 of min viewport (kid-friendly big)
    pointsPerFood: 5,
    bgColor: '#ffffff',
    snakeColor: '#22c55e',   // green
    foodColor: '#f59e0b',    // yellow/orange

    // Audio detection
    fftSize: 2048,
    correctBandHz: [4000, 8000],    // classical /s/
    interdentalBandHz: [2000, 4000],// interdental /s/
    minSpeakingBoostDb: 5,          // above ambient to be considered non-silence
    minTotalDb: -60,                // floor in dBFS
    minCorrectBandDb: -45,
    hfVsMfDbGapForCorrect: 5,       // high (4–8k) should exceed mid (2–4k) by this
    centroidCorrectHz: 4000,        // centroid above -> likely /s/
    centroidInterdentalMaxHz: 3800, // centroid below -> likely interdental
    continuousWindowMs: 220,        // how long we consider "continuous" for smooth move
    burstWindowMs: 120,             // short burst window for one-step jump
    ambientCalibMs: 1000,           // ambient calibration duration on start
  };

  // ===== STATE =====
  let WIDTH = 0, HEIGHT = 0, CELL = 0, COLS = 0, ROWS = 0, BOARD_TOP = 0, BOARD_BOTTOM = 0;
  let score = 0;
  let snake = [{x: 5, y: 5}];
  let dir = {x: 1, y: 0};
  let queuedDir = null;
  let food = {x: 10, y: 5};
  let lastTick = 0;
  let gameInterval = null;

  // Audio
  let audioCtx = null;
  let analyser = null;
  let source = null;
  let freqData = null;
  let ambientDb = -90; // baseline ambient level (dBFS), calibrated at start
  let lastCorrectTs = 0;
  let lastNonSilenceTs = 0;
  let lastClassification = 'silence'; // for UI + logic

  // ===== Helpers =====
  function resize() {
    const top = document.querySelector('.topbar').getBoundingClientRect().height;
    const bottom = document.querySelector('.bottombar').getBoundingClientRect().height;

    const availW = window.innerWidth;
    const availH = window.innerHeight - top - bottom;
    const minDim = Math.min(availW, availH);

    CELL = Math.max(12, Math.floor(minDim * CONFIG.segmentSizeFactor)); // keep minimum size
    COLS = Math.max(6, Math.floor(availW / CELL));
    ROWS = Math.max(6, Math.floor(availH / CELL));

    WIDTH = COLS * CELL;
    HEIGHT = ROWS * CELL;

    elCanvas.width = WIDTH;
    elCanvas.height = HEIGHT;
    elCanvas.style.width = WIDTH + 'px';
    elCanvas.style.height = HEIGHT + 'px';
  }

  function randInt(max) { return Math.floor(Math.random() * max); }

  function placeFood() {
    let spot;
    do {
      spot = { x: randInt(COLS), y: randInt(ROWS) };
    } while (snake.some(s => s.x === spot.x && s.y === spot.y));
    food = spot;
  }

  function drawCell(x, y, color) {
    ctx.fillStyle = color;
    ctx.fillRect(x * CELL, y * CELL, CELL, CELL);
    // rounded effect for kid-friendly look
    ctx.strokeStyle = 'rgba(0,0,0,0.05)';
    ctx.lineWidth = 2;
    ctx.strokeRect(x * CELL + 1, y * CELL + 1, CELL - 2, CELL - 2);
  }

  function draw() {
    ctx.clearRect(0, 0, WIDTH, HEIGHT);
    ctx.fillStyle = CONFIG.bgColor;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);

    // Food
    drawCell(food.x, food.y, CONFIG.foodColor);

    // Snake
    for (let i = 0; i < snake.length; i++) {
      drawCell(snake[i].x, snake[i].y, CONFIG.snakeColor);
    }
  }

  function updateScore() {
    elScore.textContent = `Score: ${score}`;
  }

  function gameOver() {
    clearInterval(gameInterval);
    gameInterval = null;
    overlay.classList.remove('hidden');
    overlay.textContent = `Game Over! Final score: ${score}. Press Start to play again.`;
  }

  // Enforce direction change only when "correct /s/"
  function changeDirection(newDir) {
    if (lastClassification !== 'correct') {
      // Ignore direction changes when not producing /s/
      return;
    }
    // Prevent reversing
    if ((newDir.x === -dir.x && newDir.y === 0) || (newDir.y === -dir.y && newDir.x === 0)) {
      return;
    }
    dir = newDir;
  }

  function step() {
    // Movement policy:
    // - Move only when we have "correct /s/".
    // - Continuous: if lastCorrectTs within continuousWindow => move this tick.
    // - Burst: if lastCorrectTs within burstWindow => allow a single-step.
    const now = performance.now();
    const dtSinceCorrect = now - lastCorrectTs;

    let allowMove = false;
    if (dtSinceCorrect <= CONFIG.continuousWindowMs) {
      allowMove = true; // smooth continuous movement
    } else if (dtSinceCorrect <= CONFIG.burstWindowMs) {
      allowMove = true; // brief jump
    }

    if (!allowMove) {
      // No movement; snake keeps its last direction, but stands still.
      draw();
      return;
    }

    // Move the snake
    const head = { x: (snake[0].x + dir.x + COLS) % COLS, y: (snake[0].y + dir.y + ROWS) % ROWS };
    // Collision with self
    if (snake.some(s => s.x === head.x && s.y === head.y)) {
      gameOver();
      return;
    }
    snake.unshift(head);

    // Eat food
    if (head.x === food.x && head.y === food.y) {
      score += CONFIG.pointsPerFood;
      updateScore();
      placeFood();
    } else {
      snake.pop();
    }

    draw();
  }

  // ===== Audio setup & detection =====
  async function initAudio() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true
      }});
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      // Required by iOS/Safari: resume after a user gesture
      if (audioCtx.state === 'suspended') await audioCtx.resume();

      source = audioCtx.createMediaStreamSource(stream);
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = CONFIG.fftSize;
      analyser.smoothingTimeConstant = 0.8;
      source.connect(analyser);
      freqData = new Float32Array(analyser.frequencyBinCount);

      await calibrateAmbient();
      loopAudio();
      setMicUI('black', 'Mic: ready – make an /s/ to move');
    } catch (err) {
      console.error(err);
      setMicUI('red', 'Microphone error. Check permissions & HTTPS.');
      alert('Microphone access failed. Please allow mic permissions and use HTTPS.');
      throw err;
    }
  }

  function hzToIndex(hz) {
    const nyquist = audioCtx.sampleRate / 2;
    return Math.round(hz / nyquist * (analyser.frequencyBinCount - 1));
  }

  function dbAvgInBand(startHz, endHz) {
    const start = Math.max(0, hzToIndex(startHz));
    const end = Math.min(analyser.frequencyBinCount - 1, hzToIndex(endHz));
    if (end <= start) return -120;
    let sum = 0, n = 0;
    for (let i = start; i <= end; i++) {
      sum += freqData[i];
      n++;
    }
    return sum / (n || 1);
  }

  function spectralCentroidHz() {
    // Compute centroid over entire spectrum using linear magnitudes
    let num = 0, den = 0;
    const nyquist = audioCtx.sampleRate / 2;
    for (let i = 0; i < freqData.length; i++) {
      const db = freqData[i];
      const mag = Math.pow(10, db / 10); // linear approx
      const freq = i / (freqData.length - 1) * nyquist;
      num += mag * freq;
      den += mag;
    }
    return den > 0 ? (num / den) : 0;
  }

  async function calibrateAmbient() {
    // Collect average dB level for ambient noise to set a personalized silence threshold
    const start = performance.now();
    let sum = 0, n = 0;
    return new Promise((resolve) => {
      function collect() {
        analyser.getFloatFrequencyData(freqData);
        // Use overall mid band (500–4000 Hz) as representative ambient speech/noise
        const ambientMid = dbAvgInBand(500, 4000);
        sum += ambientMid; n++;
        if (performance.now() - start < CONFIG.ambientCalibMs) {
          requestAnimationFrame(collect);
        } else {
          ambientDb = sum / (n || 1);
          resolve();
        }
      }
      collect();
    });
  }

  function classifyFrame() {
    analyser.getFloatFrequencyData(freqData);

    const dbAll = dbAvgInBand(200, 8000);
    const dbCorrect = dbAvgInBand(CONFIG.correctBandHz[0], CONFIG.correctBandHz[1]);
    const dbInter = dbAvgInBand(CONFIG.interdentalBandHz[0], CONFIG.interdentalBandHz[1]);
    const centroid = spectralCentroidHz();

    const nonSilence = (dbAll > Math.max(CONFIG.minTotalDb, ambientDb + CONFIG.minSpeakingBoostDb));

    if (!nonSilence) {
      return 'silence';
    }

    // Is it likely a correct /s/? (high frequency emphasis & centroid high enough)
    const hfMinusMf = dbCorrect - dbInter;
    const likelyCorrect = (dbCorrect > CONFIG.minCorrectBandDb) &&
                          (hfMinusMf >= CONFIG.hfVsMfDbGapForCorrect) &&
                          (centroid >= CONFIG.centroidCorrectHz);

    if (likelyCorrect) return 'correct';

    // Likely interdental: more energy in 2–4k than in 4–8k and centroid low-ish
    const likelyInter = (dbInter >= dbCorrect) && (centroid <= CONFIG.centroidInterdentalMaxHz);
    if (likelyInter) return 'interdental';

    return 'other';
  }

  function setMicUI(colorKey, label) {
    elMicDot.className = `dot ${colorKey}`;
    elMicLabel.textContent = label;
  }

  function loopAudio() {
    function loop() {
      if (!analyser) return;
      const cls = classifyFrame();
      lastClassification = cls;
      const now = performance.now();

      switch (cls) {
        case 'correct':
          setMicUI('green', 'Correct /s/ – GO!');
          lastCorrectTs = now;
          break;
        case 'interdental':
          setMicUI('yellow', 'Interdental /s/ – try again');
          break;
        case 'other':
          setMicUI('red', 'Other sound – no move');
          break;
        case 'silence':
        default:
          setMicUI('black', 'Silence');
          break;
      }
      requestAnimationFrame(loop);
    }
    loop();
  }

  // ===== Game bootstrapping =====
  function resetGame() {
    score = 0;
    updateScore();
    snake = [{x: Math.floor(COLS/2), y: Math.floor(ROWS/2)}];
    dir = {x: 1, y: 0};
    placeFood();
    overlay.classList.add('hidden');
    draw();
  }

  function startGame() {
    if (gameInterval) clearInterval(gameInterval);
    resetGame();
    gameInterval = setInterval(step, CONFIG.tickMs);
  }

  // ===== Events =====
  window.addEventListener('resize', () => {
    const oldCols = COLS, oldRows = ROWS;
    resize();
    // keep snake & food within new bounds
    snake = snake.map(s => ({x: s.x % COLS, y: s.y % ROWS}));
    food.x %= COLS; food.y %= ROWS;
    draw();
  });

  document.addEventListener('keydown', (e) => {
    switch (e.key) {
      case 'ArrowUp': changeDirection({x:0,y:-1}); break;
      case 'ArrowDown': changeDirection({x:0,y:1}); break;
      case 'ArrowLeft': changeDirection({x:-1,y:0}); break;
      case 'ArrowRight': changeDirection({x:1,y:0}); break;
    }
  });

  arrows.up.addEventListener('click', () => changeDirection({x:0,y:-1}));
  arrows.down.addEventListener('click', () => changeDirection({x:0,y:1}));
  arrows.left.addEventListener('click', () => changeDirection({x:-1,y:0}));
  arrows.right.addEventListener('click', () => changeDirection({x:1,y:0}));

  elStart.addEventListener('click', async () => {
    elStart.disabled = true;
    elStart.textContent = 'Starting…';
    resize();
    await initAudio();
    startGame();
    elStart.textContent = 'Restart';
    elStart.disabled = false;
  });

  // Initial layout & splash
  resize();
  overlay.classList.remove('hidden');
  overlay.textContent = 'Press Start and say a long /ssssss/ to move the snake!';
  draw();
})();