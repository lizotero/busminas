const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  createBoard,
  createPlayerState,
  revealCell,
  chordReveal,
  toggleFlag,
  getMinePositions,
  createConquestState,
  conquestRevealCell,
  conquestToggleFlag,
} = require('../src/game');

describe('Minesweeper Game Engine', () => {
  it('creates a board with exact mine count and a safe 3x3 opening zone', () => {
    const board = createBoard(9, 9, 10, 4, 4);
    assert.equal(board.rows, 9);
    assert.equal(board.cols, 9);
    assert.equal(board.mines, 10);
    assert.equal(board.safeCellsTotal, 71);

    const mines = getMinePositions(board);
    assert.equal(mines.length, 10);

    for (let r = 3; r <= 5; r++) {
      for (let c = 3; c <= 5; c++) {
        assert.notEqual(board.grid[r][c], -1, `Cell (${r},${c}) should not be a mine`);
      }
    }
    assert.equal(board.grid[4][4], 0);
  });

  it('reveals flood-fill island on zero cell and detects victory when all safe cells are revealed', () => {
    // Deterministic 3x3 board with 1 mine at (2, 2)
    const board = {
      rows: 3,
      cols: 3,
      mines: 1,
      safeCellsTotal: 8,
      grid: [
        [0, 0, 0],
        [0, 1, 1],
        [0, 1, -1],
      ],
    };
    const state = createPlayerState(3, 3);

    const res = revealCell(board, state, 0, 0);
    assert.equal(res.changed, true);
    assert.equal(res.hitMine, false);
    assert.equal(res.won, true);
    assert.equal(res.newlyRevealed.length, 8);
    assert.equal(state.finished, true);
  });

  it('detects mine hit and blocks further moves', () => {
    const board = {
      rows: 2,
      cols: 2,
      mines: 1,
      safeCellsTotal: 3,
      grid: [
        [1, 1],
        [1, -1],
      ],
    };
    const state = createPlayerState(2, 2);

    const hit = revealCell(board, state, 1, 1);
    assert.equal(hit.hitMine, true);
    assert.deepEqual(hit.explodedAt, { row: 1, col: 1 });
    assert.equal(state.exploded, true);

    const after = revealCell(board, state, 0, 0);
    assert.equal(after.changed, false);
  });

  it('supports flagging and chord reveal', () => {
    const board = {
      rows: 2,
      cols: 2,
      mines: 1,
      safeCellsTotal: 3,
      grid: [
        [1, 1],
        [1, -1],
      ],
    };
    const state = createPlayerState(2, 2);

    revealCell(board, state, 0, 0);
    const flagRes = toggleFlag(board, state, 1, 1);
    assert.equal(flagRes.flagged, true);
    assert.equal(flagRes.flagCount, 1);

    const chordRes = chordReveal(board, state, 0, 0);
    assert.equal(chordRes.changed, true);
    assert.equal(chordRes.hitMine, false);
    assert.equal(chordRes.won, true);
    assert.equal(chordRes.newlyRevealed.length, 2);
  });

  it('tracks shared-board territory ownership and mine craters in Conquest mode', () => {
    const board = {
      rows: 3,
      cols: 3,
      mines: 1,
      safeCellsTotal: 8,
      grid: [
        [0, 1, -1],
        [0, 1, 1],
        [0, 0, 0],
      ],
    };
    const conquest = createConquestState(3, 3, ['p1', 'p2']);

    // p1 hits mine at (0, 2)
    const mineHit = conquestRevealCell(board, conquest, 'p1', 0, 2, false);
    assert.equal(mineHit.hitMine, true);
    assert.equal(conquest.explodedMines[0][2], true);

    // p2 flags (0, 2) -> blocked because mine already exploded there
    const flagExploded = conquestToggleFlag(board, conquest, 'p2', 0, 2);
    assert.equal(flagExploded, null);

    // p2 conquers all remaining safe cells from (0, 0)
    const capture = conquestRevealCell(board, conquest, 'p2', 0, 0, false);
    assert.equal(capture.hitMine, false);
    assert.equal(capture.finished, true);
    assert.equal(conquest.scores.p2, 8);
    assert.equal(conquest.scores.p1, 0);
  });
});
