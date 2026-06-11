// Simple Pong game with sounds and game-over at target score
(() => {
  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d');

  const w = canvas.width;
  const h = canvas.height;

  // DOM score elements
  const playerScoreEl = document.getElementById('playerScore');
  const computerScoreEl = document.getElementById('computerScore');

  // Overlay elements
  const gameOverEl = document.getElementById('gameOver');
  const winnerTextEl = document.getElementById('winnerText');
  const playAgainBtn = document.getElementById('playAgainBtn');
  const closeBtn = document.getElementById('closeBtn');

  // Game configuration
  const TARGET_SCORE = 5;

  // Audio setup (Web Audio API)
  let audioCtx = null;
  function ensureAudioContext() {
    if (!audioCtx) {
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      // Many browsers require a user gesture to start audio; resume if suspended.
      if (audioCtx.state === 'suspended') {
        const resume = () => {
          audioCtx.resume();
          window.removeEventListener('pointerdown', resume);
          window.removeEventListener('keydown', resume);
        };
        window.addEventListener('pointerdown', resume);
        window.addEventListener('keydown', resume);
      }
    }
  }

  function playTone({freq = 440, type = 'sine', duration = 0.08, gain = 0.12, decay = 0.02}) {
    ensureAudioContext();
    const ctx = audioCtx;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, ctx.currentTime);
    g.gain.setValueAtTime(gain, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + duration + decay);
    o.connect(g);
    g.connect(ctx.destination);
    o.start();
    o.stop(ctx.currentTime + duration + decay);
  }

  function playPaddleSound() {
    // short click-like tone
    playTone({freq: 900, type: 'square', duration: 0.06, gain: 0.12, decay: 0.02});
  }
  function playWallSound() {
    playTone({freq: 440, type: 'sine', duration: 0.08, gain: 0.08, decay: 0.03});
  }
  function playScoreSound() {
    // two-note ascending for scoring
    playTone({freq: 520, type: 'sawtooth', duration: 0.09, gain: 0.12});
    setTimeout(() => playTone({freq: 660, type: 'sine', duration: 0.09, gain: 0.12}), 100);
  }
  function playWinFanfare() {
    // small fanfare
    ensureAudioContext();
    playTone({freq: 880, type: 'sawtooth', duration: 0.12, gain: 0.13});
    setTimeout(() => playTone({freq: 1040, type: 'sine', duration: 0.12, gain: 0.13}), 120);
    setTimeout(() => playTone({freq: 1240, type: 'sine', duration: 0.14, gain: 0.14}), 260);
  }

  // Game state
  let paused = false;
  let lastTime = 0;
  let playerScore = 0;
  let computerScore = 0;
  let gameEnded = false;

  // Paddle
  const paddle = {
    width: 12,
    height: 110,
    speed: 420, // px/sec for keyboard
  };

  const leftPaddle = {
    x: 18,
    y: (h - paddle.height) / 2,
    dy: 0,
  };

  const rightPaddle = {
    x: w - 18 - paddle.width,
    y: (h - paddle.height) / 2,
    dy: 0
  };

  // Mouse control
  let lastMouseY = null;
  let lastMouseMoveTime = 0;

  // Ball
  const ball = {
    x: w / 2,
    y: h / 2,
    r: 9,
    speed: 420, // magnitude px/sec
    vx: 300,
    vy: 0
  };

  // AI
  const ai = {
    speed: 300, // max px/sec
    reaction: 0.12 // how quickly it moves toward target
  };

  // Helper clamp
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

  // Reset ball to center and set a random direction
  function resetBall(towardsPlayer=false) {
    ball.x = w / 2;
    ball.y = h / 2;
    // Slightly randomize initial speed and angle
    ball.speed = 420;
    const angle = (Math.random() * Math.PI / 3) - (Math.PI / 6); // -30deg .. +30deg
    const dir = towardsPlayer ? -1 : 1;
    ball.vx = dir * Math.abs(Math.cos(angle) * ball.speed);
    ball.vy = Math.sin(angle) * ball.speed;
  }

  // Start with random direction
  resetBall(Math.random() < 0.5);

  // Keyboard control
  const keys = { ArrowUp: false, ArrowDown: false };
  window.addEventListener('keydown', e => {
    if (e.key === 'ArrowUp' || e.key === 'Up') keys.ArrowUp = true;
    if (e.key === 'ArrowDown' || e.key === 'Down') keys.ArrowDown = true;

    if (e.code === 'Space') {
      if (!gameEnded) paused = !paused;
    }
    if (e.key.toLowerCase() === 'r') {
      // If game ended, restart; otherwise just reset scores
      if (gameEnded) {
        restartGame();
      } else {
        playerScore = 0; computerScore = 0; updateScore();
        resetBall(Math.random() < 0.5);
      }
    }
  });
  window.addEventListener('keyup', e => {
    if (e.key === 'ArrowUp' || e.key === 'Up') keys.ArrowUp = false;
    if (e.key === 'ArrowDown' || e.key === 'Down') keys.ArrowDown = false;
  });

  // Mouse control over the canvas
  canvas.addEventListener('mousemove', e => {
    const rect = canvas.getBoundingClientRect();
    const y = e.clientY - rect.top;
    lastMouseY = y;
    lastMouseMoveTime = performance.now();
    // set left paddle centered on mouse
    leftPaddle.y = clamp(y - paddle.height / 2, 0, h - paddle.height);
  });

  // Make sure clicking canvas resumes audio context (user gesture)
  canvas.addEventListener('pointerdown', () => {
    ensureAudioContext();
    if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
  });

  // Collision detection between circle (ball) and paddle (rect)
  function ballIntersectsPaddle(b, p) {
    // find closest point on rect to circle center
    const closestX = clamp(b.x, p.x, p.x + paddle.width);
    const closestY = clamp(b.y, p.y, p.y + paddle.height);
    const dx = b.x - closestX;
    const dy = b.y - closestY;
    return dx * dx + dy * dy <= b.r * b.r;
  }

  // End game when someone reaches target score
  function endGame(winner) {
    gameEnded = true;
    paused = true;
    winnerTextEl.textContent = winner === 'player' ? 'You Win!' : 'Computer Wins';
    winnerTextEl.style.color = (winner === 'player') ? '#56F0C4' : '#ffb3b3';
    // Show overlay
    gameOverEl.classList.remove('hidden');
    gameOverEl.setAttribute('aria-hidden', 'false');
    playWinFanfare();
  }

  // Restart / play again
  function restartGame() {
    gameOverEl.classList.add('hidden');
    gameOverEl.setAttribute('aria-hidden', 'true');
    playerScore = 0;
    computerScore = 0;
    updateScore();
    gameEnded = false;
    paused = false;
    resetBall(Math.random() < 0.5);
  }

  // Update loop
  function update(dt) {
    if (paused || gameEnded) return;

    // Keyboard movement for left paddle (if no recent mouse move)
    const mouseIsActive = (performance.now() - lastMouseMoveTime) < 120;
    if (!mouseIsActive) {
      leftPaddle.dy = 0;
      if (keys.ArrowUp) leftPaddle.dy = -paddle.speed;
      if (keys.ArrowDown) leftPaddle.dy = paddle.speed;
      leftPaddle.y += leftPaddle.dy * dt;
      leftPaddle.y = clamp(leftPaddle.y, 0, h - paddle.height);
    }

    // AI for right paddle: follow ball center with limited speed
    const targetY = ball.y - paddle.height / 2;
    const delta = targetY - rightPaddle.y;
    const move = clamp(delta * ai.reaction, -ai.speed * dt, ai.speed * dt);
    rightPaddle.y += move;
    rightPaddle.y = clamp(rightPaddle.y, 0, h - paddle.height);

    // Move ball
    ball.x += ball.vx * dt;
    ball.y += ball.vy * dt;

    // Wall collisions (top/bottom)
    if (ball.y - ball.r <= 0) {
      ball.y = ball.r;
      ball.vy = Math.abs(ball.vy);
      playWallSound();
    } else if (ball.y + ball.r >= h) {
      ball.y = h - ball.r;
      ball.vy = -Math.abs(ball.vy);
      playWallSound();
    }

    // Paddle collisions
    // Left paddle
    if (ball.vx < 0 && ballIntersectsPaddle(ball, leftPaddle)) {
      // Move ball out to avoid sticking
      ball.x = leftPaddle.x + paddle.width + ball.r + 0.1;

      // compute hit position relative to paddle center
      const relative = (ball.y - (leftPaddle.y + paddle.height / 2)) / (paddle.height / 2);
      // max bounce angle ~ 60 degrees
      const bounceAngle = relative * (Math.PI * 2 / 5);
      const speed = Math.min(ball.speed * 1.05, 900); // small speed increase up to cap
      ball.speed = speed;
      ball.vx = Math.abs(Math.cos(bounceAngle) * speed);
      ball.vy = Math.sin(bounceAngle) * speed;
      playPaddleSound();
    }

    // Right paddle
    if (ball.vx > 0 && ballIntersectsPaddle(ball, rightPaddle)) {
      ball.x = rightPaddle.x - ball.r - 0.1;
      const relative = (ball.y - (rightPaddle.y + paddle.height / 2)) / (paddle.height / 2);
      const bounceAngle = relative * (Math.PI * 2 / 5);
      const speed = Math.min(ball.speed * 1.05, 900);
      ball.speed = speed;
      ball.vx = -Math.abs(Math.cos(bounceAngle) * speed);
      ball.vy = Math.sin(bounceAngle) * speed;
      playPaddleSound();
    }

    // Scoring: ball past left or right
    if (ball.x + ball.r < 0) {
      // computer scored
      computerScore++;
      updateScore();
      playScoreSound();
      if (computerScore >= TARGET_SCORE) {
        endGame('computer');
      } else {
        resetBall(towardsPlayer = true); // send ball toward player next
      }
    } else if (ball.x - ball.r > w) {
      // player scored
      playerScore++;
      updateScore();
      playScoreSound();
      if (playerScore >= TARGET_SCORE) {
        endGame('player');
      } else {
        resetBall(towardsPlayer = false); // send ball toward computer next
      }
    }
  }

  // Draw loop
  function draw() {
    // clear
    ctx.clearRect(0, 0, w, h);

    // center dashed line
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.lineWidth = 2;
    ctx.setLineDash([10, 14]);
    ctx.beginPath();
    ctx.moveTo(w / 2, 0);
    ctx.lineTo(w / 2, h);
    ctx.stroke();
    ctx.setLineDash([]);

    // paddles
    ctx.fillStyle = '#ffffff';
    // left paddle
    roundRect(ctx, leftPaddle.x, leftPaddle.y, paddle.width, paddle.height, 6);
    ctx.fill();
    // right paddle
    roundRect(ctx, rightPaddle.x, rightPaddle.y, paddle.width, paddle.height, 6);
    ctx.fill();

    // ball
    ctx.fillStyle = '#c62805ff';
    ctx.beginPath();
    ctx.arc(ball.x, ball.y, ball.r, 0, Math.PI * 2);
    ctx.fill();

    // optionally small shadow/glow
    ctx.fillStyle = 'rgba(255,221,87,0.06)';
    ctx.beginPath();
    ctx.arc(ball.x, ball.y, ball.r * 2.3, 0, Math.PI * 2);
    ctx.fill();
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  // Score update
  function updateScore() {
    playerScoreEl.textContent = playerScore;
    computerScoreEl.textContent = computerScore;
  }

  // Main animation frame
  function frame(ts) {
    if (!lastTime) lastTime = ts;
    const dt = Math.min((ts - lastTime) / 1000, 1 / 15); // clamp dt
    lastTime = ts;

    update(dt);
    draw();

    requestAnimationFrame(frame);
  }

  // Start loop
  requestAnimationFrame(frame);

  // Overlay button handlers
  playAgainBtn.addEventListener('click', () => {
    restartGame();
  });
  closeBtn.addEventListener('click', () => {
    // Just hide overlay; game remains paused/ended. Use Play Again or R to restart.
    gameOverEl.classList.add('hidden');
    gameOverEl.setAttribute('aria-hidden', 'true');
  });

  // Expose simple controls in console for debugging
  window.pong = {
    resetBall,
    resetScores() { playerScore = 0; computerScore = 0; updateScore(); },
    pause() { if (!gameEnded) paused = true; },
    resume() { if (!gameEnded) paused = false; }
  };

})();