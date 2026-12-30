const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { io: Client } = require('socket.io-client');
const { server, io, rooms, startServer } = require('../server');

function waitForEvent(socket, event) {
  return new Promise((resolve) => {
    socket.once(event, resolve);
  });
}

describe('Multiplayer 1v1 Socket.IO Server', () => {
  let baseUrl;

  before(async () => {
    const srv = await startServer(0);
    const { port } = srv.address();
    baseUrl = `http://localhost:${port}`;
  });

  after(async () => {
    await new Promise((resolve) => io.close(resolve));
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  });

  it('supports Race mode: pairs players and ends when one hits a mine', async () => {
    const p1 = Client(baseUrl, { transports: ['websocket'] });
    const p2 = Client(baseUrl, { transports: ['websocket'] });

    try {
      const joined1Promise = waitForEvent(p1, 'room_joined');
      p1.emit('create_room', { playerName: 'Ana', difficulty: 'easy', mode: 'race' });
      const joined1 = await joined1Promise;

      const roomCode = joined1.room.code;
      assert.equal(roomCode.length, 4);

      const start1Promise = waitForEvent(p1, 'match_started');
      const start2Promise = waitForEvent(p2, 'match_started');
      p2.emit('join_room', { code: roomCode, playerName: 'Luis' });

      const [start1, start2] = await Promise.all([start1Promise, start2Promise]);
      assert.equal(start1.mode, 'race');
      assert.deepEqual(start1.initialCells, start2.initialCells);

      const room = rooms.get(roomCode);
      let minePos = null;
      for (let r = 0; r < room.board.rows; r++) {
        for (let c = 0; c < room.board.cols; c++) {
          if (room.board.grid[r][c] === -1) {
            minePos = { row: r, col: c };
            break;
          }
        }
        if (minePos) break;
      }

      const end1Promise = waitForEvent(p1, 'match_ended');
      const end2Promise = waitForEvent(p2, 'match_ended');
      p1.emit('reveal_cell', minePos);

      const [end1, end2] = await Promise.all([end1Promise, end2Promise]);
      assert.equal(end1.reason, 'opponent_exploded');
      assert.equal(end1.winnerId, p2.id);
      assert.equal(end2.winnerId, p2.id);
    } finally {
      p1.close();
      p2.close();
    }
  });

  it('supports Conquest mode: freezes player on mine hit and broadcasts emotes', async () => {
    const p1 = Client(baseUrl, { transports: ['websocket'] });
    const p2 = Client(baseUrl, { transports: ['websocket'] });

    try {
      const joined1Promise = waitForEvent(p1, 'room_joined');
      p1.emit('create_room', { playerName: 'Ana', difficulty: 'easy', mode: 'conquest' });
      const joined1 = await joined1Promise;
      const roomCode = joined1.room.code;

      const start1Promise = waitForEvent(p1, 'match_started');
      const start2Promise = waitForEvent(p2, 'match_started');
      p2.emit('join_room', { code: roomCode, playerName: 'Luis' });
      const [start1] = await Promise.all([start1Promise, start2Promise]);
      assert.equal(start1.mode, 'conquest');

      // Test emote broadcast
      const emotePromise = waitForEvent(p2, 'emote_received');
      p1.emit('send_emote', { emoji: '🔥' });
      const emote = await emotePromise;
      assert.equal(emote.emoji, '🔥');
      assert.equal(emote.fromName, 'Ana');

      // Test freeze penalty on mine hit
      const room = rooms.get(roomCode);
      let minePos = null;
      for (let r = 0; r < room.board.rows; r++) {
        for (let c = 0; c < room.board.cols; c++) {
          if (room.board.grid[r][c] === -1) {
            minePos = { row: r, col: c };
            break;
          }
        }
        if (minePos) break;
      }

      const frozenPromise = waitForEvent(p1, 'player_frozen');
      p1.emit('reveal_cell', minePos);
      const frozen = await frozenPromise;
      assert.equal(frozen.playerId, p1.id);
      assert.equal(frozen.durationMs, 5000);
      assert.equal(room.status, 'playing'); // Match continues!
    } finally {
      p1.close();
      p2.close();
    }
  });
});
