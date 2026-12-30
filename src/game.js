const DIFFICULTIES = {
  easy: { label: 'Fácil (9×9, 10 minas)', rows: 9, cols: 9, mines: 10 },
  medium: { label: 'Medio (16×16, 40 minas)', rows: 16, cols: 16, mines: 40 },
  hard: { label: 'Difícil (16×30, 99 minas)', rows: 16, cols: 30, mines: 99 },
};

function createEmptyMatrix(rows, cols, fillValue) {
  return Array.from({ length: rows }, () => Array(cols).fill(fillValue));
}

function getNeighbors(rows, cols, row, col) {
  const neighbors = [];
  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) {
      if (dr === 0 && dc === 0) continue;
      const nr = row + dr;
      const nc = col + dc;
      if (nr >= 0 && nr < rows && nc >= 0 && nc < cols) {
        neighbors.push([nr, nc]);
      }
    }
  }
  return neighbors;
}

/**
 * Generates a Minesweeper board where (safeRow, safeCol) and its 8 neighbors
 * are guaranteed to have no mines, giving both players a fair opening island.
 */
function createBoard(rows, cols, mines, safeRow, safeCol) {
  const grid = createEmptyMatrix(rows, cols, 0);
  const safeSet = new Set([`${safeRow},${safeCol}`]);
  for (const [nr, nc] of getNeighbors(rows, cols, safeRow, safeCol)) {
    safeSet.add(`${nr},${nc}`);
  }

  const candidates = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (!safeSet.has(`${r},${c}`)) {
        candidates.push([r, c]);
      }
    }
  }

  // Fisher-Yates shuffle on candidate cells
  for (let i = candidates.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
  }

  const actualMines = Math.min(mines, candidates.length);
  for (let i = 0; i < actualMines; i++) {
    const [mr, mc] = candidates[i];
    grid[mr][mc] = -1;
  }

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (grid[r][c] === -1) continue;
      let count = 0;
      for (const [nr, nc] of getNeighbors(rows, cols, r, c)) {
        if (grid[nr][nc] === -1) count++;
      }
      grid[r][c] = count;
    }
  }

  return {
    rows,
    cols,
    mines: actualMines,
    safeCellsTotal: rows * cols - actualMines,
    grid,
    startCell: { row: safeRow, col: safeCol },
  };
}

function createPlayerState(rows, cols) {
  return {
    revealed: createEmptyMatrix(rows, cols, false),
    flagged: createEmptyMatrix(rows, cols, false),
    revealedCount: 0,
    flagCount: 0,
    exploded: false,
    explodedAt: null,
    finished: false,
  };
}

function inBounds(board, row, col) {
  return (
    Number.isInteger(row) &&
    Number.isInteger(col) &&
    row >= 0 &&
    row < board.rows &&
    col >= 0 &&
    col < board.cols
  );
}

function revealCell(board, playerState, row, col) {
  if (!inBounds(board, row, col)) {
    return { changed: false, hitMine: false, newlyRevealed: [], won: false };
  }
  if (playerState.exploded || playerState.finished) {
    return { changed: false, hitMine: false, newlyRevealed: [], won: false };
  }
  if (playerState.revealed[row][col] || playerState.flagged[row][col]) {
    return { changed: false, hitMine: false, newlyRevealed: [], won: false };
  }

  if (board.grid[row][col] === -1) {
    playerState.exploded = true;
    playerState.explodedAt = { row, col };
    return {
      changed: true,
      hitMine: true,
      explodedAt: { row, col },
      newlyRevealed: [],
      won: false,
    };
  }

  const newlyRevealed = [];
  const queue = [[row, col]];
  playerState.revealed[row][col] = true;

  while (queue.length > 0) {
    const [cr, cc] = queue.shift();
    const val = board.grid[cr][cc];
    playerState.revealedCount++;
    newlyRevealed.push({ row: cr, col: cc, value: val });

    if (val === 0) {
      for (const [nr, nc] of getNeighbors(board.rows, board.cols, cr, cc)) {
        if (!playerState.revealed[nr][nc] && !playerState.flagged[nr][nc]) {
          playerState.revealed[nr][nc] = true;
          queue.push([nr, nc]);
        }
      }
    }
  }

  const won = playerState.revealedCount >= board.safeCellsTotal;
  if (won) {
    playerState.finished = true;
  }

  return {
    changed: true,
    hitMine: false,
    newlyRevealed,
    won,
  };
}

function chordReveal(board, playerState, row, col) {
  if (!inBounds(board, row, col)) {
    return { changed: false, hitMine: false, newlyRevealed: [], won: false };
  }
  if (playerState.exploded || playerState.finished) {
    return { changed: false, hitMine: false, newlyRevealed: [], won: false };
  }
  if (!playerState.revealed[row][col]) {
    return { changed: false, hitMine: false, newlyRevealed: [], won: false };
  }

  const targetVal = board.grid[row][col];
  if (targetVal <= 0) {
    return { changed: false, hitMine: false, newlyRevealed: [], won: false };
  }

  const neighbors = getNeighbors(board.rows, board.cols, row, col);
  let adjacentFlags = 0;
  for (const [nr, nc] of neighbors) {
    if (playerState.flagged[nr][nc]) adjacentFlags++;
  }

  if (adjacentFlags !== targetVal) {
    return { changed: false, hitMine: false, newlyRevealed: [], won: false };
  }

  const allRevealed = [];
  for (const [nr, nc] of neighbors) {
    if (!playerState.revealed[nr][nc] && !playerState.flagged[nr][nc]) {
      const res = revealCell(board, playerState, nr, nc);
      if (res.newlyRevealed.length > 0) {
        allRevealed.push(...res.newlyRevealed);
      }
      if (res.hitMine) {
        return {
          changed: true,
          hitMine: true,
          explodedAt: res.explodedAt,
          newlyRevealed: allRevealed,
          won: false,
        };
      }
      if (res.won) {
        return {
          changed: true,
          hitMine: false,
          newlyRevealed: allRevealed,
          won: true,
        };
      }
    }
  }

  return {
    changed: allRevealed.length > 0,
    hitMine: false,
    newlyRevealed: allRevealed,
    won: false,
  };
}

function toggleFlag(board, playerState, row, col) {
  if (!inBounds(board, row, col)) return null;
  if (playerState.exploded || playerState.finished) return null;
  if (playerState.revealed[row][col]) return null;

  const nextFlagged = !playerState.flagged[row][col];
  playerState.flagged[row][col] = nextFlagged;
  playerState.flagCount += nextFlagged ? 1 : -1;

  return {
    row,
    col,
    flagged: nextFlagged,
    flagCount: playerState.flagCount,
  };
}

function getMinePositions(board) {
  const mines = [];
  for (let r = 0; r < board.rows; r++) {
    for (let c = 0; c < board.cols; c++) {
      if (board.grid[r][c] === -1) {
        mines.push({ row: r, col: c });
      }
    }
  }
  return mines;
}

function createConquestState(rows, cols, playerIds) {
  const playerFlags = {};
  const scores = {};
  for (const id of playerIds) {
    playerFlags[id] = createEmptyMatrix(rows, cols, false);
    scores[id] = 0;
  }
  return {
    revealed: createEmptyMatrix(rows, cols, false),
    owner: createEmptyMatrix(rows, cols, null),
    explodedMines: createEmptyMatrix(rows, cols, false),
    playerFlags,
    scores,
    revealedSafeCount: 0,
  };
}

function conquestRevealCell(board, conquestState, playerId, row, col, isOpening = false) {
  if (!inBounds(board, row, col)) {
    return { changed: false, hitMine: false, newlyRevealed: [], finished: false };
  }
  if (conquestState.revealed[row][col] || conquestState.explodedMines[row][col]) {
    return { changed: false, hitMine: false, newlyRevealed: [], finished: false };
  }
  const flags = conquestState.playerFlags[playerId];
  if (!isOpening && flags && flags[row][col]) {
    return { changed: false, hitMine: false, newlyRevealed: [], finished: false };
  }

  if (board.grid[row][col] === -1) {
    conquestState.explodedMines[row][col] = true;
    return {
      changed: true,
      hitMine: true,
      explodedAt: { row, col, byPlayerId: playerId },
      newlyRevealed: [],
      finished: false,
    };
  }

  const newlyRevealed = [];
  const queue = [[row, col]];
  conquestState.revealed[row][col] = true;
  const cellOwner = isOpening ? 'neutral' : playerId;

  while (queue.length > 0) {
    const [cr, cc] = queue.shift();
    const val = board.grid[cr][cc];
    conquestState.owner[cr][cc] = cellOwner;
    conquestState.revealedSafeCount++;
    if (!isOpening) {
      conquestState.scores[playerId] = (conquestState.scores[playerId] || 0) + 1;
    }
    newlyRevealed.push({ row: cr, col: cc, value: val, owner: cellOwner });

    if (val === 0) {
      for (const [nr, nc] of getNeighbors(board.rows, board.cols, cr, cc)) {
        const flaggedByPlayer = !isOpening && flags && flags[nr][nc];
        if (!conquestState.revealed[nr][nc] && !conquestState.explodedMines[nr][nc] && !flaggedByPlayer) {
          conquestState.revealed[nr][nc] = true;
          queue.push([nr, nc]);
        }
      }
    }
  }

  const finished = conquestState.revealedSafeCount >= board.safeCellsTotal;
  return {
    changed: true,
    hitMine: false,
    newlyRevealed,
    finished,
  };
}

function conquestChordReveal(board, conquestState, playerId, row, col) {
  if (!inBounds(board, row, col) || !conquestState.revealed[row][col]) {
    return { changed: false, hitMine: false, newlyRevealed: [], finished: false };
  }
  const targetVal = board.grid[row][col];
  if (targetVal <= 0) {
    return { changed: false, hitMine: false, newlyRevealed: [], finished: false };
  }

  const flags = conquestState.playerFlags[playerId];
  const neighbors = getNeighbors(board.rows, board.cols, row, col);
  let adjacentMarkers = 0;
  for (const [nr, nc] of neighbors) {
    if ((flags && flags[nr][nc]) || conquestState.explodedMines[nr][nc]) {
      adjacentMarkers++;
    }
  }

  if (adjacentMarkers !== targetVal) {
    return { changed: false, hitMine: false, newlyRevealed: [], finished: false };
  }

  const allRevealed = [];
  for (const [nr, nc] of neighbors) {
    if (!conquestState.revealed[nr][nc] && !conquestState.explodedMines[nr][nc] && !(flags && flags[nr][nc])) {
      const res = conquestRevealCell(board, conquestState, playerId, nr, nc, false);
      if (res.newlyRevealed.length > 0) {
        allRevealed.push(...res.newlyRevealed);
      }
      if (res.hitMine) {
        return {
          changed: true,
          hitMine: true,
          explodedAt: res.explodedAt,
          newlyRevealed: allRevealed,
          finished: false,
        };
      }
      if (res.finished) {
        return {
          changed: true,
          hitMine: false,
          newlyRevealed: allRevealed,
          finished: true,
        };
      }
    }
  }

  return {
    changed: allRevealed.length > 0,
    hitMine: false,
    newlyRevealed: allRevealed,
    finished: false,
  };
}

function conquestToggleFlag(board, conquestState, playerId, row, col) {
  if (!inBounds(board, row, col)) return null;
  if (conquestState.revealed[row][col] || conquestState.explodedMines[row][col]) return null;
  const flags = conquestState.playerFlags[playerId];
  if (!flags) return null;

  flags[row][col] = !flags[row][col];
  let flagCount = 0;
  for (let r = 0; r < board.rows; r++) {
    for (let c = 0; c < board.cols; c++) {
      if (flags[r][c]) flagCount++;
    }
  }

  return {
    row,
    col,
    flagged: flags[row][col],
    flagCount,
  };
}

module.exports = {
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
};
