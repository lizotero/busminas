const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');
const {
  DIFFICULTIES,
  createBoard,
  createPlayerState,
  revealCell,
  chordReveal,
  toggleFlag,
  getMinePositions,
  createConquestState,
  conquestRevealCell,
  conquestChordReveal,
  conquestToggleFlag,
} = require('./src/game');

const FREEZE_PENALTY_MS = 5000;
const ALLOWED_EMOTES = new Set(['😎', '😱', '🔥', '💣', '👏']);

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static(path.join(__dirname, 'public')));

// In-memory rooms keyed by 4-character room code
const rooms = new Map();

function generateRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 4; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return rooms.has(code) ? generateRoomCode() : code;
}

function sanitizeName(name, fallback) {
  const trimmed = typeof name === 'string' ? name.trim().slice(0, 18) : '';
  return trimmed || fallback;
}

function buildPublicRoomSummary(room) {
  const now = Date.now();
  return {
    code: room.code,
    difficulty: room.difficulty,
    mode: room.mode,
    status: room.status,
    safeCellsTotal: room.board ? room.board.safeCellsTotal : 0,
    revealedSafeCount:
      room.mode === 'conquest' && room.conquestState
        ? room.conquestState.revealedSafeCount
        : 0,
    players: room.players.map((p) => {
      const conquestScore =
        room.mode === 'conquest' && room.conquestState
          ? room.conquestState.scores[p.id] || 0
          : 0;
      return {
        id: p.id,
        name: p.name,
        isHost: p.isHost,
        rematchReady: p.rematchReady,
        seriesWins: p.seriesWins || 0,
        frozenRemainingMs: p.frozenUntil && p.frozenUntil > now ? p.frozenUntil - now : 0,
        conquestScore,
        progress:
          room.mode === 'conquest' && room.board
            ? Math.round((conquestScore / room.board.safeCellsTotal) * 100)
            : room.board && p.state
              ? Math.round((p.state.revealedCount / room.board.safeCellsTotal) * 100)
              : 0,
        revealedCount: p.state ? p.state.revealedCount : conquestScore,
        safeCellsTotal: room.board ? room.board.safeCellsTotal : 0,
        flagCount: p.flagCount || 0,
        exploded: p.state ? p.state.exploded : false,
        finished: p.state ? p.state.finished : false,
      };
    }),
  };
}

function startMatch(room) {
  const config = DIFFICULTIES[room.difficulty] || DIFFICULTIES.easy;
  const safeRow = Math.floor(config.rows / 2);
  const safeCol = Math.floor(config.cols / 2);
  const board = createBoard(config.rows, config.cols, config.mines, safeRow, safeCol);

  room.board = board;
  room.status = 'playing';
  room.startedAt = Date.now();
  room.winnerId = null;

  if (room.mode === 'conquest') {
    const playerIds = room.players.map((p) => p.id);
    room.conquestState = createConquestState(board.rows, board.cols, playerIds);
    const opening = conquestRevealCell(board, room.conquestState, 'neutral', safeRow, safeCol, true);

    for (const player of room.players) {
      player.rematchReady = false;
      player.frozenUntil = 0;
      player.flagCount = 0;
      player.state = null;
    }

    io.to(room.code).emit('match_started', {
      mode: 'conquest',
      rows: board.rows,
      cols: board.cols,
      mines: board.mines,
      safeCellsTotal: board.safeCellsTotal,
      initialCells: opening.newlyRevealed,
      startedAt: room.startedAt,
      room: buildPublicRoomSummary(room),
    });
    return;
  }

  // Race mode (parallel boards)
  room.conquestState = null;
  for (const player of room.players) {
    player.rematchReady = false;
    player.frozenUntil = 0;
    player.flagCount = 0;
    player.state = createPlayerState(board.rows, board.cols);
    const opening = revealCell(board, player.state, safeRow, safeCol);
    io.to(player.id).emit('match_started', {
      mode: 'race',
      rows: board.rows,
      cols: board.cols,
      mines: board.mines,
      safeCellsTotal: board.safeCellsTotal,
      initialCells: opening.newlyRevealed,
      startedAt: room.startedAt,
      room: buildPublicRoomSummary(room),
    });
  }
}

function finishMatch(room, winnerId, reason) {
  room.status = 'finished';
  room.winnerId = winnerId;

  if (winnerId) {
    const winner = room.players.find((p) => p.id === winnerId);
    if (winner) {
      winner.seriesWins = (winner.seriesWins || 0) + 1;
    }
  }

  const mines = getMinePositions(room.board);
  const elapsedMs = Date.now() - room.startedAt;

  io.to(room.code).emit('match_ended', {
    mode: room.mode,
    winnerId,
    reason,
    elapsedMs,
    mines,
    room: buildPublicRoomSummary(room),
  });
}

io.on('connection', (socket) => {
  function handleRaceRevealResult(room, player, result) {
    if (!result.changed) return;

    if (result.hitMine) {
      socket.emit('board_update', {
        newlyRevealed: result.newlyRevealed,
        explodedAt: result.explodedAt,
        flagCount: player.flagCount,
      });
      const opponent = room.players.find((p) => p.id !== socket.id);
      finishMatch(room, opponent ? opponent.id : null, 'opponent_exploded');
      return;
    }

    socket.emit('board_update', {
      newlyRevealed: result.newlyRevealed,
      flagCount: player.flagCount,
    });

    io.to(room.code).emit('room_updated', buildPublicRoomSummary(room));

    if (result.won) {
      finishMatch(room, player.id, 'cleared');
    }
  }

  function handleConquestRevealResult(room, player, result) {
    if (!result.changed) return;

    if (result.hitMine) {
      player.frozenUntil = Date.now() + FREEZE_PENALTY_MS;
      io.to(room.code).emit('board_update', {
        newlyRevealed: result.newlyRevealed,
        explodedAt: result.explodedAt,
        mode: 'conquest',
      });
      io.to(room.code).emit('player_frozen', {
        playerId: player.id,
        durationMs: FREEZE_PENALTY_MS,
      });
      io.to(room.code).emit('room_updated', buildPublicRoomSummary(room));
      return;
    }

    io.to(room.code).emit('board_update', {
      newlyRevealed: result.newlyRevealed,
      mode: 'conquest',
    });
    io.to(room.code).emit('room_updated', buildPublicRoomSummary(room));

    if (result.finished) {
      const [p1, p2] = room.players;
      const s1 = room.conquestState.scores[p1.id] || 0;
      const s2 = p2 ? room.conquestState.scores[p2.id] || 0 : -1;
      let winnerId = null;
      let reason = 'conquest_tie';
      if (s1 > s2) {
        winnerId = p1.id;
        reason = 'conquest_complete';
      } else if (s2 > s1 && p2) {
        winnerId = p2.id;
        reason = 'conquest_complete';
      }
      finishMatch(room, winnerId, reason);
    }
  }

  socket.on('create_room', ({ playerName, difficulty, mode } = {}) => {
    const code = generateRoomCode();
    const diff = DIFFICULTIES[difficulty] ? difficulty : 'easy';
    const gameMode = mode === 'race' ? 'race' : 'conquest';

    const host = {
      id: socket.id,
      name: sanitizeName(playerName, 'Jugador 1'),
      isHost: true,
      rematchReady: false,
      seriesWins: 0,
      frozenUntil: 0,
      flagCount: 0,
      state: null,
    };

    const room = {
      code,
      difficulty: diff,
      mode: gameMode,
      status: 'waiting',
      players: [host],
      board: null,
      conquestState: null,
      startedAt: null,
      winnerId: null,
    };

    rooms.set(code, room);
    socket.join(code);
    socket.data.roomCode = code;

    socket.emit('room_joined', {
      playerId: socket.id,
      room: buildPublicRoomSummary(room),
    });
  });

  socket.on('join_room', ({ code, playerName } = {}) => {
    const cleanCode = typeof code === 'string' ? code.trim().toUpperCase() : '';
    const room = rooms.get(cleanCode);

    if (!room) {
      socket.emit('room_error', { message: 'La sala no existe o ya cerró.' });
      return;
    }
    if (room.players.length >= 2) {
      socket.emit('room_error', { message: 'La sala ya está llena (2/2 jugadores).' });
      return;
    }

    const guest = {
      id: socket.id,
      name: sanitizeName(playerName, 'Jugador 2'),
      isHost: false,
      rematchReady: false,
      seriesWins: 0,
      frozenUntil: 0,
      flagCount: 0,
      state: null,
    };

    room.players.push(guest);
    socket.join(cleanCode);
    socket.data.roomCode = cleanCode;

    socket.emit('room_joined', {
      playerId: socket.id,
      room: buildPublicRoomSummary(room),
    });

    io.to(cleanCode).emit('room_updated', buildPublicRoomSummary(room));
    startMatch(room);
  });

  socket.on('reveal_cell', ({ row, col } = {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!room || room.status !== 'playing') return;
    const player = room.players.find((p) => p.id === socket.id);
    if (!player) return;
    if (player.frozenUntil && Date.now() < player.frozenUntil) return;

    if (room.mode === 'conquest') {
      handleConquestRevealResult(
        room,
        player,
        conquestRevealCell(room.board, room.conquestState, player.id, row, col, false)
      );
    } else {
      handleRaceRevealResult(room, player, revealCell(room.board, player.state, row, col));
    }
  });

  socket.on('chord_cell', ({ row, col } = {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!room || room.status !== 'playing') return;
    const player = room.players.find((p) => p.id === socket.id);
    if (!player) return;
    if (player.frozenUntil && Date.now() < player.frozenUntil) return;

    if (room.mode === 'conquest') {
      handleConquestRevealResult(
        room,
        player,
        conquestChordReveal(room.board, room.conquestState, player.id, row, col)
      );
    } else {
      handleRaceRevealResult(room, player, chordReveal(room.board, player.state, row, col));
    }
  });

  socket.on('toggle_flag', ({ row, col } = {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!room || room.status !== 'playing') return;
    const player = room.players.find((p) => p.id === socket.id);
    if (!player) return;
    if (player.frozenUntil && Date.now() < player.frozenUntil) return;

    const result =
      room.mode === 'conquest'
        ? conquestToggleFlag(room.board, room.conquestState, player.id, row, col)
        : toggleFlag(room.board, player.state, row, col);

    if (!result) return;
    player.flagCount = result.flagCount;
    socket.emit('flag_updated', result);
    io.to(room.code).emit('room_updated', buildPublicRoomSummary(room));
  });

  socket.on('send_emote', ({ emoji } = {}) => {
    const room = rooms.get(socket.data.roomCode);
    if (!room || !ALLOWED_EMOTES.has(emoji)) return;
    const player = room.players.find((p) => p.id === socket.id);
    if (!player) return;

    io.to(room.code).emit('emote_received', {
      fromId: player.id,
      fromName: player.name,
      emoji,
    });
  });

  socket.on('request_rematch', () => {
    const room = rooms.get(socket.data.roomCode);
    if (!room || room.status !== 'finished' || room.players.length < 2) return;
    const player = room.players.find((p) => p.id === socket.id);
    if (!player) return;

    player.rematchReady = true;
    io.to(room.code).emit('room_updated', buildPublicRoomSummary(room));

    if (room.players.every((p) => p.rematchReady)) {
      startMatch(room);
    }
  });

  socket.on('disconnect', () => {
    const code = socket.data.roomCode;
    if (!code) return;
    const room = rooms.get(code);
    if (!room) return;

    const wasPlaying = room.status === 'playing';
    room.players = room.players.filter((p) => p.id !== socket.id);

    if (room.players.length === 0) {
      rooms.delete(code);
      return;
    }

    room.players[0].isHost = true;
    room.players[0].rematchReady = false;

    if (wasPlaying) {
      finishMatch(room, room.players[0].id, 'opponent_disconnected');
      room.status = 'waiting';
      io.to(code).emit('room_updated', buildPublicRoomSummary(room));
    } else {
      room.status = 'waiting';
      io.to(code).emit('room_updated', buildPublicRoomSummary(room));
    }
  });
});

function startServer(port = process.env.PORT || 3000) {
  return new Promise((resolve) => {
    server.listen(port, () => {
      resolve(server);
    });
  });
}

if (require.main === module) {
  startServer().then((srv) => {
    const addr = srv.address();
    console.log(`Buscaminas 1v1 corriendo en http://localhost:${addr.port}`);
  });
}

module.exports = { app, server, io, rooms, startServer, FREEZE_PENALTY_MS };
