import { powerDefinition } from './card-effects/index.js';
import { runModifierHooks, updateModifierOrder } from './modifiers.js';

// The engine mutates the supplied game and returns it from every command.
// Rows increase from dark's home edge towards light's; playable cells have odd parity.
const SIDES = ['dark', 'light'];
const opposite = side => side === 'dark' ? 'light' : 'dark';
const inside = (game, row, col) =>
  Number.isInteger(row) && Number.isInteger(col) &&
  row >= 0 && col >= 0 && row < game.size && col < game.size;
const playable = (row, col) => (row + col) % 2 === 1;
const pieceAt = (game, row, col) =>
  game.pieces.find(piece => piece.row === row && piece.col === col);
const free = (game, row, col) =>
  inside(game, row, col) && !pieceAt(game, row, col);

function assertSide(side) {
  if (!SIDES.includes(side)) throw new Error('Invalid side');
}

export function createGame({ size = 8, mandatoryCapture = false, multiJump = true } = {}) {
  if (size !== 6 && size !== 8) throw new Error('Size must be 6 or 8');
  if (typeof mandatoryCapture !== 'boolean' || typeof multiJump !== 'boolean') {
    throw new Error('Rule options must be boolean');
  }
  const game = {
    size, mandatoryCapture, multiJump,
    players: { dark: { wallet: 0, powers: {} }, light: { wallet: 0, powers: {} } },
    pieces: [], captured: [], powers: {}, modifierOrder: [],
    turn: 'dark', winner: null, continuation: null,
    captureReward: 1,
  };
  const homeRows = size === 8 ? 3 : 2;
  for (const side of SIDES) {
    let number = 0;
    for (let row = 0; row < size; row++) {
      if (side === 'dark' ? row >= homeRows : row < size - homeRows) continue;
      for (let col = 0; col < size; col++) {
        if (playable(row, col)) {
          game.pieces.push({ id: `${side}-${++number}`, side, row, col, king: false, powers: {} });
        }
      }
    }
  }
  return game;
}

function movesFor(game, piece, capturesOnly = false) {
  const owner = [{ scope: 'piece', owner: piece.id }];
  if (!runModifierHooks(game, 'canMove', { game, piece, allowed: true }, owner).allowed) return [];
  const moves = [];
  const directions = piece.king ? [-1, 1] : [piece.side === 'dark' ? 1 : -1];
  for (const dr of directions) {
    for (const dc of [-1, 1]) {
      const row = piece.row + dr;
      const col = piece.col + dc;
      if (!capturesOnly && free(game, row, col)) moves.push({ row, col, kind: 'move' });
      if (!inside(game, row, col)) continue;
      const target = pieceAt(game, row, col);
      const endRow = piece.row + 2 * dr;
      const endCol = piece.col + 2 * dc;
      const targetAllowed = target && runModifierHooks(game, 'canCapture', { game, piece, target, allowed: true }, [{ scope: 'piece', owner: target.id }]).allowed;
      if (target && target.side !== piece.side && targetAllowed && free(game, endRow, endCol) &&
          !game.continuation?.jumped.includes(target.id)) {
        moves.push({ row: endRow, col: endCol, kind: 'capture', captureId: target.id });
      }
    }
  }
  if (!capturesOnly) runModifierHooks(game, 'extraMoves', { game, piece, moves, free: (row, col) => free(game, row, col) }, owner);
  return moves;
}

export function moveBlockReason(game, piece) {
  return runModifierHooks(game, 'canMove', { game, piece, allowed: true, reason: '' }, [{ scope: 'piece', owner: piece.id }]).reason;
}

export function getLegalMoves(game, pieceId) {
  if (game.winner) return [];
  const piece = game.pieces.find(item => item.id === pieceId);
  if (!piece || piece.side !== game.turn ||
      (game.continuation && game.continuation.pieceId !== pieceId)) return [];
  if (game.continuation) return movesFor(game, piece, true);
  if (game.mandatoryCapture &&
      game.pieces.some(item => item.side === game.turn &&
        movesFor(game, item, true).length > 0)) return movesFor(game, piece, true);
  return movesFor(game, piece);
}

function updateWinner(game) {
  const canMove = game.pieces.some(piece => piece.side === game.turn &&
    movesFor(game, piece).length > 0);
  game.winner = canMove ? null : opposite(game.turn);
}

function finishTurn(game) {
  game.continuation = null;
  game.turn = opposite(game.turn);
  updateWinner(game);
}

export function endContinuation(game) {
  if (!game.continuation || game.winner) throw new Error('No jump continuation to end');
  finishTurn(game);
  return game;
}

export function applyMove(game, pieceId, toRow, toCol, kind) {
  const move = getLegalMoves(game, pieceId).find(item => item.row === toRow && item.col === toCol &&
    (kind === undefined || item.kind === kind));
  if (!move) throw new Error('Illegal move');
  const piece = game.pieces.find(item => item.id === pieceId);
  const jumped = game.continuation ? [...game.continuation.jumped] : [];
  if (move.kind === 'capture') {
    const target = game.pieces.find(item => item.id === move.captureId);
    jumped.push(target.id);
    const owner = [{ scope: 'piece', owner: target.id }];
    const event = runModifierHooks(game, 'beforeCapture', { game, piece, target, blocked: false }, owner);
    if (!event.blocked) {
      const capturer = game.players[piece.side];
      const capture = runModifierHooks(game, 'afterCapture', { game, piece, target, attacker: capturer, reward: game.captureReward }, owner);
      awardPoints(game, piece.side, capture.reward);
      game.pieces.splice(game.pieces.indexOf(target), 1);
      game.captured.push({ ...target, powers: {} });
    }
    updateModifierOrder(game);
  }
  piece.row = move.row;
  piece.col = move.col;
  const promotedOnRow = !piece.king &&
    piece.row === (piece.side === 'dark' ? game.size - 1 : 0);
  const promotion = runModifierHooks(game, 'promotion', { game, piece, move, promote: promotedOnRow }, [{ scope: 'player', owner: piece.side }, { scope: 'piece', owner: piece.id }]);
  if (promotion.promote) {
    piece.king = true;
  }
  game.continuation = null;
  if (move.kind === 'capture' && game.multiJump && !promotedOnRow) {
    game.continuation = { pieceId, jumped };
    if (movesFor(game, piece, true).length) return game;
    game.continuation = null;
  }
  finishTurn(game);
  return game;
}

export function applyPower(game, pieceId, power, value = true) {
  if (game.continuation) throw new Error('Cannot apply powers during a continuation');
  const piece = game.pieces.find(item => item.id === pieceId);
  if (!piece) throw new Error('Unknown piece');
  const definition = powerDefinition('piece', power);
  if (!definition) throw new Error('Unknown power');
  definition.set(piece, value, game);
  updateModifierOrder(game, { scope: 'piece', owner: piece.id, key: power });
  updateWinner(game);
  return game;
}

export function applyPlayerPower(game, side, power) {
  assertSide(side);
  if (game.continuation) throw new Error('Cannot apply powers during a continuation');
  const definition = powerDefinition('player', power);
  if (!definition) throw new Error('Unknown player power');
  definition.set(game.players[side], true, game);
  updateModifierOrder(game, { scope: 'player', owner: side, key: power });
  return game;
}

export function applyGamePower(game, power, value = true) {
  if (game.continuation) throw new Error('Cannot apply powers during a continuation');
  const definition = powerDefinition('game', power);
  if (!definition) throw new Error('Unknown game power');
  definition.set(game, value, game);
  updateModifierOrder(game, { scope: 'game', owner: null, key: power });
  return game;
}

// Use for all positive gains, including stock pile awards.
export function awardPoints(game, side, amount) {
  assertSide(side);
  if (!Number.isSafeInteger(amount) || amount < 0) throw new Error('Amount must be a nonnegative integer');
  const player = game.players[side];
  const points = runModifierHooks(game, 'points', { game, side, amount }, [{ scope: 'player', owner: side }]);
  player.wallet += points.amount;
  return game;
}

export function getRevivalDestination(game, side, pieceId) {
  assertSide(side);
  const captured = game.captured.find(piece => piece.id === pieceId && piece.side === side);
  if (!captured) throw new Error('Unknown captured piece');
  // IDs encode the original side and row-major starting position, even after brainwashing.
  const match = /^(dark|light)-([1-9]\d*)$/.exec(captured.id);
  const homeRows = game.size === 8 ? 3 : 2;
  const index = match ? Number(match[2]) - 1 : -1;
  const perRow = game.size / 2;
  if (!match || !Number.isSafeInteger(index) || index >= homeRows * perRow) {
    throw new Error('Invalid original piece ID');
  }
  const row = (match[1] === 'dark' ? 0 : game.size - homeRows) + Math.floor(index / perRow);
  return { row, col: 2 * (index % perRow) + (row % 2 === 0 ? 1 : 0) };
}

export function isRevivalSquareAvailable(game, side, pieceId) {
  const { row, col } = getRevivalDestination(game, side, pieceId);
  return free(game, row, col);
}

// Cost is paid by the revived piece's opponent.
export function revive(game, side, pieceId, cost = 1) {
  assertSide(side);
  if (game.continuation) throw new Error('Cannot revive during a continuation');
  if (!Number.isSafeInteger(cost) || cost < 0) throw new Error('Cost must be a nonnegative integer');
  const index = game.captured.findIndex(piece => piece.id === pieceId && piece.side === side);
  if (index < 0) throw new Error('Unknown captured piece');
  const captured = game.captured[index];
  const destination = getRevivalDestination(game, side, pieceId);
  if (!free(game, destination.row, destination.col)) throw new Error('Original revival square is occupied');
  game.captured.splice(index, 1);
  game.pieces.push({ id: captured.id, side, ...destination, king: false, powers: {} });
  const opponent = game.players[opposite(side)];
  opponent.wallet = Math.max(0, opponent.wallet - cost);
  updateWinner(game);
  return game;
}
