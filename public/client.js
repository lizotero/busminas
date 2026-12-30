const socket = io();

// DOM elements
const lobbyView = document.getElementById('lobby-view');
const gameView = document.getElementById('game-view');
const roomControls = document.getElementById('room-controls');
const modePill = document.getElementById('mode-pill');
const roomCodeDisplay = document.getElementById('room-code-display');
const copyLinkBtn = document.getElementById('copy-link-btn');

const playerNameInput = document.getElementById('player-name');
const createRoomCard = document.getElementById('create-room-card');
const joinRoomCard = document.getElementById('join-room-card');
const joinCardTitle = document.getElementById('join-card-title');
const joinCardSubtitle = document.getElementById('join-card-subtitle');
const joinCodeGroup = document.getElementById('join-code-group');
const backToLobbyBtn = document.getElementById('back-to-lobby-btn');
const modeSelect = document.getElementById('mode-select');
const difficultySelect = document.getElementById('difficulty-select');
const createRoomBtn = document.getElementById('create-room-btn');
const joinCodeInput = document.getElementById('join-code-input');
const joinRoomBtn = document.getElementById('join-room-btn');
const lobbyError = document.getElementById('lobby-error');

const waitingBanner = document.getElementById('waiting-banner');
const waitingCode = document.getElementById('waiting-code');
const resultBanner = document.getElementById('result-banner');
const resultTitle = document.getElementById('result-title');
const resultSubtitle = document.getElementById('result-subtitle');
const rematchBtn = document.getElementById('rematch-btn');
const rematchStatus = document.getElementById('rematch-status');

const meNameEl = document.getElementById('me-name');
const meSeriesEl = document.getElementById('me-series');
const meStatusEl = document.getElementById('me-status');
const meProgressBar = document.getElementById('me-progress-bar');
const meProgressText = document.getElementById('me-progress-text');
const meMinesLeft = document.getElementById('me-mines-left');

const oppNameEl = document.getElementById('opp-name');
const oppSeriesEl = document.getElementById('opp-series');
const oppStatusEl = document.getElementById('opp-status');
const oppProgressBar = document.getElementById('opp-progress-bar');
const oppProgressText = document.getElementById('opp-progress-text');
const oppFlagsEl = document.getElementById('opp-flags');

const matchTimerEl = document.getElementById('match-timer');
const flagModeBtn = document.getElementById('flag-mode-btn');
const freezeBanner = document.getElementById('freeze-banner');
const freezeSecondsEl = document.getElementById('freeze-seconds');
const emoteToastContainer = document.getElementById('emote-toast-container');
const boardEl = document.getElementById('board');

// Client state
let myPlayerId = null;
let currentRoomCode = null;
let currentMode = 'conquest';
let totalMines = 0;
let flagMode = false;
let matchActive = false;
let timerInterval = null;
let freezeInterval = null;
let matchStartedAt = null;
let cellElements = [];
let cellState = []; // 'hidden' | 'revealed' | 'flagged'

// Pre-fill room code if present in URL (?room=ABCD) and simplify lobby for invited guest
const urlParams = new URLSearchParams(window.location.search);
const roomFromUrl = urlParams.get('room');
const cleanInviteCode = roomFromUrl ? roomFromUrl.trim().toUpperCase().slice(0, 4) : '';
if (cleanInviteCode.length === 4) {
  joinCodeInput.value = cleanInviteCode;
  createRoomCard.classList.add('hidden');
  joinCodeGroup.classList.add('hidden');
  joinCardTitle.textContent = `Invitación a la sala ${cleanInviteCode}`;
  joinCardSubtitle.textContent = 'Escribe tu apodo arriba y pulsa Entrar para comenzar la partida.';
  backToLobbyBtn.classList.remove('hidden');
  playerNameInput.focus();
}

backToLobbyBtn.addEventListener('click', () => {
  window.location.href = '/';
});

playerNameInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && cleanInviteCode.length === 4) {
    joinRoomBtn.click();
  }
});

function showError(msg) {
  lobbyError.textContent = msg;
  lobbyError.classList.remove('hidden');
}

function clearError() {
  lobbyError.classList.add('hidden');
}

function formatTime(ms) {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const mins = String(Math.floor(totalSeconds / 60)).padStart(2, '0');
  const secs = String(totalSeconds % 60).padStart(2, '0');
  return `${mins}:${secs}`;
}

function startTimer(startedAt) {
  stopTimer();
  matchStartedAt = startedAt;
  matchTimerEl.textContent = '00:00';
  timerInterval = setInterval(() => {
    matchTimerEl.textContent = formatTime(Date.now() - matchStartedAt);
  }, 250);
}

function stopTimer() {
  if (timerInterval) {
    clearInterval(timerInterval);
    timerInterval = null;
  }
}

function startFreezeCountdown(durationMs) {
  stopFreezeCountdown();
  const frozenUntil = Date.now() + durationMs;
  boardEl.classList.add('frozen');
  freezeBanner.classList.remove('hidden');

  const updateFreeze = () => {
    const remaining = frozenUntil - Date.now();
    if (remaining <= 0) {
      stopFreezeCountdown();
      return;
    }
    freezeSecondsEl.textContent = Math.ceil(remaining / 1000);
  };

  updateFreeze();
  freezeInterval = setInterval(updateFreeze, 200);
}

function stopFreezeCountdown() {
  if (freezeInterval) {
    clearInterval(freezeInterval);
    freezeInterval = null;
  }
  boardEl.classList.remove('frozen');
  freezeBanner.classList.add('hidden');
}

function buildEmptyBoard(rows, cols) {
  boardEl.innerHTML = '';
  boardEl.style.setProperty('--cols', cols);
  cellElements = Array.from({ length: rows }, () => Array(cols));
  cellState = Array.from({ length: rows }, () => Array(cols).fill('hidden'));

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cell';
      btn.dataset.row = r;
      btn.dataset.col = c;
      btn.addEventListener('click', () => handleCellLeftClick(r, c));
      btn.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        handleCellRightClick(r, c);
      });
      cellElements[r][c] = btn;
      boardEl.appendChild(btn);
    }
  }
}

function handleCellLeftClick(row, col) {
  if (!matchActive) return;
  const state = cellState[row][col];

  if (state === 'revealed') {
    socket.emit('chord_cell', { row, col });
    return;
  }

  if (flagMode) {
    socket.emit('toggle_flag', { row, col });
    return;
  }

  if (state === 'hidden') {
    socket.emit('reveal_cell', { row, col });
  }
}

function handleCellRightClick(row, col) {
  if (!matchActive) return;
  if (cellState[row][col] === 'revealed') return;
  socket.emit('toggle_flag', { row, col });
}

function applyRevealedCells(newlyRevealed) {
  for (const { row, col, value, owner } of newlyRevealed) {
    const btn = cellElements[row]?.[col];
    if (!btn) continue;
    cellState[row][col] = 'revealed';
    btn.classList.remove('flagged');
    btn.classList.add('revealed');
    if (currentMode === 'conquest' && owner && owner !== 'neutral') {
      btn.classList.add(owner === myPlayerId ? 'owner-me' : 'owner-opp');
    }
    if (value > 0) {
      btn.textContent = value;
      btn.classList.add(`n${value}`, 'has-number');
    } else {
      btn.textContent = '';
    }
  }
}

function updateScoreboard(room) {
  currentMode = room.mode || 'conquest';
  modePill.textContent = currentMode === 'conquest' ? '⚔️ Conquista' : '🏁 Carrera';

  const me = room.players.find((p) => p.id === myPlayerId);
  const opp = room.players.find((p) => p.id !== myPlayerId);

  if (me) {
    meNameEl.textContent = `${me.name} (Tú)`;
    meSeriesEl.textContent = `🏆 ${me.seriesWins || 0}`;
    meProgressBar.style.width = `${me.progress}%`;
    meProgressText.textContent =
      currentMode === 'conquest'
        ? `${me.conquestScore} casillas (${me.progress}%)`
        : `${me.progress}%`;
    meMinesLeft.textContent = `💣 ${Math.max(0, totalMines - me.flagCount)}`;

    if (me.frozenRemainingMs > 0) meStatusEl.textContent = '🧊 Congelado';
    else if (me.exploded) meStatusEl.textContent = '💥 Explotó';
    else if (me.finished) meStatusEl.textContent = '🏆 ¡Ganó!';
    else if (room.status === 'playing') meStatusEl.textContent = 'Jugando';
    else meStatusEl.textContent = 'Listo';
  }

  if (opp) {
    oppNameEl.textContent = opp.name;
    oppSeriesEl.textContent = `🏆 ${opp.seriesWins || 0}`;
    oppProgressBar.style.width = `${opp.progress}%`;
    oppProgressText.textContent =
      currentMode === 'conquest'
        ? `${opp.conquestScore} casillas (${opp.progress}%)`
        : `${opp.progress}%`;
    oppFlagsEl.textContent = `🚩 ${opp.flagCount}`;

    if (opp.frozenRemainingMs > 0) oppStatusEl.textContent = '🧊 Congelado';
    else if (opp.exploded) oppStatusEl.textContent = '💥 Explotó';
    else if (opp.finished) oppStatusEl.textContent = '🏆 ¡Ganó!';
    else if (room.status === 'playing') oppStatusEl.textContent = 'Jugando';
    else oppStatusEl.textContent = 'Listo';
  } else {
    oppNameEl.textContent = 'Esperando rival...';
    oppSeriesEl.textContent = '🏆 0';
    oppProgressBar.style.width = '0%';
    oppProgressText.textContent = '0%';
    oppFlagsEl.textContent = '🚩 0';
    oppStatusEl.textContent = 'Desconectado';
  }

  waitingBanner.classList.toggle('hidden', room.status !== 'waiting');

  if (room.status === 'finished') {
    const readyCount = room.players.filter((p) => p.rematchReady).length;
    rematchStatus.textContent = readyCount > 0 ? `${readyCount}/2 listos` : '';
  }
}

// UI Event Listeners
createRoomBtn.addEventListener('click', () => {
  clearError();
  socket.emit('create_room', {
    playerName: playerNameInput.value,
    difficulty: difficultySelect.value,
    mode: modeSelect.value,
  });
});

joinRoomBtn.addEventListener('click', () => {
  clearError();
  const code = joinCodeInput.value.trim().toUpperCase();
  if (code.length !== 4) {
    showError('Ingresa un código de sala válido de 4 caracteres.');
    return;
  }
  socket.emit('join_room', {
    code,
    playerName: playerNameInput.value,
  });
});

copyLinkBtn.addEventListener('click', async () => {
  if (!currentRoomCode) return;
  const inviteUrl = `${window.location.origin}/?room=${currentRoomCode}`;
  try {
    await navigator.clipboard.writeText(inviteUrl);
    copyLinkBtn.textContent = '¡Enlace copiado!';
    setTimeout(() => {
      copyLinkBtn.textContent = 'Copiar enlace';
    }, 2000);
  } catch {
    window.prompt('Copia este enlace para invitar a tu rival:', inviteUrl);
  }
});

flagModeBtn.addEventListener('click', () => {
  flagMode = !flagMode;
  flagModeBtn.classList.toggle('active', flagMode);
  flagModeBtn.textContent = flagMode ? '🚩 Bandera: ON' : '🚩 Bandera: OFF';
});

document.querySelectorAll('.btn-emote').forEach((btn) => {
  btn.addEventListener('click', () => {
    socket.emit('send_emote', { emoji: btn.dataset.emote });
  });
});

rematchBtn.addEventListener('click', () => {
  rematchBtn.disabled = true;
  socket.emit('request_rematch');
});

// Socket Events
socket.on('room_error', ({ message }) => {
  showError(message);
});

socket.on('room_joined', ({ playerId, room }) => {
  myPlayerId = playerId;
  currentRoomCode = room.code;

  lobbyView.classList.add('hidden');
  gameView.classList.remove('hidden');
  roomControls.classList.remove('hidden');

  roomCodeDisplay.textContent = room.code;
  waitingCode.textContent = room.code;

  const url = new URL(window.location.href);
  url.searchParams.set('room', room.code);
  window.history.replaceState({}, '', url);

  updateScoreboard(room);
});

socket.on('room_updated', (room) => {
  updateScoreboard(room);
});

socket.on('match_started', ({ mode, rows, cols, mines, initialCells, startedAt, room }) => {
  currentMode = mode || 'conquest';
  totalMines = mines;
  matchActive = true;
  stopFreezeCountdown();
  resultBanner.classList.add('hidden');
  resultBanner.classList.remove('win', 'lose');
  rematchBtn.disabled = false;
  rematchStatus.textContent = '';

  buildEmptyBoard(rows, cols);
  applyRevealedCells(initialCells);
  startTimer(startedAt);
  updateScoreboard(room);
});

socket.on('board_update', ({ newlyRevealed, explodedAt }) => {
  if (newlyRevealed && newlyRevealed.length > 0) {
    applyRevealedCells(newlyRevealed);
  }
  if (explodedAt) {
    const btn = cellElements[explodedAt.row]?.[explodedAt.col];
    if (btn) {
      cellState[explodedAt.row][explodedAt.col] = 'revealed';
      btn.classList.remove('flagged');
      btn.classList.add('mine-exploded');
      btn.textContent = '💥';
    }
  }
});

socket.on('player_frozen', ({ playerId, durationMs }) => {
  if (playerId === myPlayerId) {
    startFreezeCountdown(durationMs);
  }
});

socket.on('flag_updated', ({ row, col, flagged }) => {
  const btn = cellElements[row]?.[col];
  if (!btn || cellState[row][col] === 'revealed') return;
  cellState[row][col] = flagged ? 'flagged' : 'hidden';
  btn.classList.toggle('flagged', flagged);
  btn.textContent = flagged ? '🚩' : '';
});

socket.on('emote_received', ({ fromName, emoji }) => {
  const toast = document.createElement('div');
  toast.className = 'emote-toast';
  toast.textContent = `${fromName}: ${emoji}`;
  emoteToastContainer.appendChild(toast);
  setTimeout(() => toast.remove(), 2200);
});

socket.on('match_ended', ({ winnerId, reason, elapsedMs, mines, room }) => {
  matchActive = false;
  stopTimer();
  stopFreezeCountdown();
  matchTimerEl.textContent = formatTime(elapsedMs);

  for (const { row, col } of mines) {
    const btn = cellElements[row]?.[col];
    if (!btn) continue;
    if (!btn.classList.contains('mine-exploded')) {
      btn.classList.add('mine');
      if (cellState[row][col] !== 'flagged') {
        btn.textContent = '💣';
      }
    }
  }

  const isTie = winnerId === null && reason === 'conquest_tie';
  const iWon = winnerId === myPlayerId;
  resultBanner.classList.remove('hidden');
  resultBanner.classList.toggle('win', iWon);
  resultBanner.classList.toggle('lose', !iWon && !isTie);

  if (isTie) {
    resultTitle.textContent = '🤝 ¡Empate!';
    resultSubtitle.textContent = 'Ambos conquistaron exactamente la misma cantidad de casillas.';
  } else if (iWon) {
    resultTitle.textContent = '🏆 ¡Victoria!';
    if (reason === 'conquest_complete') {
      resultSubtitle.textContent = `Conquistaste la mayoría del tablero en ${formatTime(elapsedMs)}.`;
    } else if (reason === 'cleared') {
      resultSubtitle.textContent = `Despejaste el tablero en ${formatTime(elapsedMs)}.`;
    } else if (reason === 'opponent_exploded') {
      resultSubtitle.textContent = 'Tu rival pisó una mina.';
    } else {
      resultSubtitle.textContent = 'Tu rival se desconectó.';
    }
  } else {
    resultTitle.textContent = '💥 ¡Derrota!';
    if (reason === 'conquest_complete') {
      resultSubtitle.textContent = 'Tu rival conquistó más casillas.';
    } else if (reason === 'cleared') {
      resultSubtitle.textContent = 'Tu rival completó el tablero primero.';
    } else {
      resultSubtitle.textContent = 'Pisaste una mina.';
    }
  }

  updateScoreboard(room);
});
