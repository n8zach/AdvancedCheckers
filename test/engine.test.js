import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, getLegalMoves, applyMove, applyPower, endContinuation, getRevivalDestination, revive } from '../src/engine.js';

const man = (id, side, row, col, powers = {}, king = false) =>
  ({ id, side, row, col, king, powers });
function position(pieces, options = {}) {
  const game = createGame(options);
  game.pieces = pieces;
  return game;
}
const destinations = moves => moves.map(({ row, col, kind }) => `${row},${col}:${kind}`).sort();

test('initial positions, options, sides and independent state', () => {
  for (const [size, count, rows] of [[8, 12, 3], [6, 6, 2]]) {
    const game = createGame({ size });
    assert.equal(game.turn, 'dark');
    assert.equal(game.winner, null);
    assert.equal(game.mandatoryCapture, false);
    assert.equal(game.multiJump, true);
    for (const side of ['dark', 'light']) {
      const pieces = game.pieces.filter(piece => piece.side === side);
      assert.equal(pieces.length, count);
      assert.ok(pieces.every(p => (p.row + p.col) % 2 === 1 &&
        (side === 'dark' ? p.row < rows : p.row >= size - rows)));
      assert.equal(game.players[side].wallet, 0);
    }
    assert.equal(new Set(game.pieces.map(p => p.id)).size, 2 * count);
  }
  assert.throws(() => createGame({ size: 10 }));
  assert.throws(() => createGame({ multiJump: 1 }));
  const a = createGame(), b = createGame();
  a.pieces[0].powers.nudge = true;
  assert.deepEqual(b.pieces[0].powers, {});
});

test('normal movement, turn, edges, invalid moves and king directions', () => {
  const g = position([man('d', 'dark', 2, 1), man('l', 'light', 5, 0)]);
  assert.deepEqual(destinations(getLegalMoves(g, 'd')), ['3,0:move', '3,2:move']);
  assert.deepEqual(getLegalMoves(g, 'l'), []);
  const before = structuredClone(g);
  assert.throws(() => applyMove(g, 'd', 1, 0), /Illegal/);
  assert.deepEqual(g, before);
  assert.equal(applyMove(g, 'd', 3, 0), g);
  assert.equal(g.turn, 'light');
  assert.deepEqual(destinations(getLegalMoves(g, 'l')), ['4,1:move']);
  g.pieces[1].king = true;
  assert.deepEqual(destinations(getLegalMoves(g, 'l')), ['4,1:move', '6,1:move']);
});

test('mandatory capture is global and optional by default', () => {
  const pieces = [man('d', 'dark', 2, 1), man('d2', 'dark', 2, 5), man('l', 'light', 3, 2)];
  const g = position(structuredClone(pieces), { mandatoryCapture: true });
  assert.deepEqual(destinations(getLegalMoves(g, 'd')), ['4,3:capture']);
  assert.deepEqual(getLegalMoves(g, 'd2'), []);
  assert.throws(() => applyMove(g, 'd', 3, 0));
  const optional = position(structuredClone(pieces));
  assert.ok(destinations(getLegalMoves(optional, 'd')).includes('3,0:move'));
  assert.ok(getLegalMoves(optional, 'd2').length);
});

test('capture awards currency and bomb capture charges the attacker with a floor', () => {
  const normal = position([man('d', 'dark', 2, 1), man('l', 'light', 3, 2, { nudge: true }),
    man('l2', 'light', 7, 0)]);
  applyMove(normal, 'd', 4, 3);
  assert.equal(normal.players.dark.wallet, 1);
  assert.deepEqual(normal.captured[0].powers, {});

  const g = position([man('d', 'dark', 2, 1), man('l', 'light', 3, 2, { bomb: 1, nudge: true }),
    man('l2', 'light', 7, 0)]);
  g.players.light.wallet = 3;
  g.players.dark.wallet = 4;
  applyMove(g, 'd', 4, 3);
  assert.equal(g.players.dark.wallet, 3);
  assert.equal(g.players.light.wallet, 3);
  assert.deepEqual(g.captured.map(p => [p.id, p.side, p.powers]), [['l', 'light', {}]]);
  assert.equal(g.pieces.some(p => p.id === 'l'), false);
  assert.equal(g.turn, 'light');

  const empty = position([man('d', 'dark', 2, 1), man('l', 'light', 3, 2, { bomb: 1 })]);
  applyMove(empty, 'd', 4, 3);
  assert.equal(empty.players.dark.wallet, 0);
});

test('armor absorbs jumps without capture, rewards, or bomb detonation', () => {
  const g = position([man('d', 'dark', 2, 1), man('l', 'light', 3, 2, { armor: 2, bomb: 4 })]);
  g.players.light.wallet = 8;
  applyMove(g, 'd', 4, 3);
  assert.deepEqual(g.pieces.find(p => p.id === 'l').powers, { armor: 1, bomb: 4 });
  assert.equal(g.players.light.wallet, 8);
  assert.equal(g.players.dark.wallet, 0);
  assert.equal(g.captured.length, 0);
  assert.deepEqual([g.pieces[0].row, g.pieces[0].col], [4, 3]);
  g.turn = 'dark';
  g.pieces[0].row = 2; g.pieces[0].col = 1;
  applyMove(g, 'd', 4, 3);
  assert.deepEqual(g.pieces.find(p => p.id === 'l').powers, { bomb: 4 });
  g.turn = 'dark';
  g.pieces[0].row = 2; g.pieces[0].col = 1;
  applyMove(g, 'd', 4, 3);
  assert.equal(g.players.light.wallet, 8);
  assert.equal(g.players.dark.wallet, 0);
});

test('multi-jump locks the piece, prohibits repeat jumps and ends turn', () => {
  const g = position([man('d', 'dark', 0, 1), man('d2', 'dark', 0, 5),
    man('a', 'light', 1, 2, { armor: 1 }), man('b', 'light', 3, 4),
    man('c', 'light', 7, 0)], { multiJump: true });
  applyMove(g, 'd', 2, 3);
  assert.equal(g.turn, 'dark');
  assert.deepEqual(g.continuation, { pieceId: 'd', jumped: ['a'] });
  assert.deepEqual(getLegalMoves(g, 'd2'), []);
  assert.deepEqual(destinations(getLegalMoves(g, 'd')), ['4,5:capture']);
  assert.throws(() => applyPower(g, 'd', 'nudge'));
  applyMove(g, 'd', 4, 5);
  assert.equal(g.turn, 'light');
  assert.equal(g.continuation, null);
  assert.equal(g.pieces.find(p => p.id === 'a').powers.armor, undefined);
  assert.equal(g.captured[0].id, 'b');
});

test('multi-jump can be disabled and mandatory capture excludes nudge', () => {
  const pieces = [man('d', 'dark', 0, 1, { nudge: true }), man('a', 'light', 1, 2),
    man('b', 'light', 3, 4), man('c', 'light', 7, 0)];
  const g = position(structuredClone(pieces), { mandatoryCapture: true, multiJump: false });
  assert.deepEqual(destinations(getLegalMoves(g, 'd')), ['2,3:capture']);
  applyMove(g, 'd', 2, 3);
  assert.equal(g.turn, 'light');
  assert.equal(g.continuation, null);
});

test('either side may end an optional jump continuation', () => {
  const cases = [
    { side: 'dark', next: 'light', pieces: [man('m', 'dark', 0, 1), man('a', 'light', 1, 2), man('b', 'light', 3, 4), man('c', 'light', 7, 0)], first: [2, 3] },
    { side: 'light', next: 'dark', pieces: [man('m', 'light', 7, 0), man('a', 'dark', 6, 1), man('b', 'dark', 4, 3), man('c', 'dark', 0, 1)], first: [5, 2] }
  ];
  for (const { side, next, pieces, first } of cases) {
    const g = position(pieces);
    g.turn = side;
    assert.throws(() => endContinuation(g), /No jump/);
    applyMove(g, 'm', ...first);
    assert.equal(g.turn, side);
    assert.equal(getLegalMoves(g, 'm')[0].captureId, 'b');
    assert.equal(endContinuation(g), g);
    assert.equal(g.turn, next);
    assert.equal(g.continuation, null);
    assert.ok(g.pieces.some(piece => piece.id === 'b'));
    assert.equal(g.players[side].wallet, 1);
    assert.throws(() => endContinuation(g), /No jump/);
  }
});

test('men capture forward only, while kings can capture backwards', () => {
  const g = position([man('d', 'dark', 4, 3), man('l', 'light', 3, 2)]);
  assert.ok(!destinations(getLegalMoves(g, 'd')).includes('2,1:capture'));
  g.pieces[0].king = true;
  assert.ok(destinations(getLegalMoves(g, 'd')).includes('2,1:capture'));
  g.turn = 'light';
  g.pieces[0].row = 2; g.pieces[0].col = 1;
  assert.ok(destinations(getLegalMoves(g, 'l')).includes('1,0:capture'));
});

test('king cannot re-jump the same armored target in one continuation', () => {
  const g = position([man('d', 'dark', 2, 1, {}, true), man('l', 'light', 3, 2, { armor: 1 })],
    { multiJump: true });
  applyMove(g, 'd', 4, 3);
  assert.equal(g.continuation, null);
  assert.equal(g.turn, 'light');
});

test('promotion crowns a man and ends a jump sequence', () => {
  const g = position([man('d', 'dark', 5, 0), man('a', 'light', 6, 1), man('b', 'light', 6, 3)],
    { multiJump: true });
  applyMove(g, 'd', 7, 2);
  assert.equal(g.pieces[0].king, true);
  assert.equal(g.turn, 'light');
  assert.equal(g.continuation, null);
  assert.ok(g.pieces.some(p => p.id === 'b'));
  const h = position([man('d', 'dark', 6, 1), man('l', 'light', 4, 7)]);
  applyMove(h, 'd', 7, 0);
  assert.equal(h.pieces[0].king, true);
});

test('nudge persists and can pass an occupied cell without capturing', () => {
  const g = position([man('d', 'dark', 2, 3), man('l', 'light', 3, 4), man('l2', 'light', 7, 0)]);
  applyPower(g, 'd', 'nudge');
  const moves = destinations(getLegalMoves(g, 'd'));
  assert.ok(moves.includes('2,5:nudge'));
  assert.ok(moves.includes('4,5:capture'));
  assert.ok(moves.includes('4,5:nudge'));
  applyMove(g, 'd', 4, 5, 'nudge');
  assert.equal(g.pieces.find(p => p.id === 'd').powers.nudge, true);
  assert.equal(g.captured.length, 0);
  assert.equal(g.players.dark.wallet, 0);
});

test('wall protects an own piece from movement and capture', () => {
  const g = position([man('d', 'dark', 2, 1), man('d2', 'dark', 0, 5), man('l', 'light', 3, 2)]);
  assert.throws(() => applyPower(g, 'l', 'wall'), /own piece/);
  applyPower(g, 'd', 'wall');
  assert.deepEqual(getLegalMoves(g, 'd'), []);
  g.turn = 'light';
  assert.ok(!getLegalMoves(g, 'l').some(move => move.captureId === 'd'));
  assert.throws(() => applyPower(g, 'missing', 'wall'), /Unknown piece/);
});

test('brainwashing retains powers and subsequent capture uses current side', () => {
  const g = position([man('d', 'dark', 0, 1), man('l', 'light', 3, 2, { armor: 1, bomb: 3 }),
    man('other', 'light', 4, 3)]);
  applyPower(g, 'l', 'brainwash', 'dark');
  assert.deepEqual(g.pieces[1].powers, { armor: 1, bomb: 3 });
  assert.equal(g.pieces[1].side, 'dark');
  g.players.dark.wallet = 5;
  g.players.light.wallet = 2;
  g.turn = 'light';
  applyMove(g, 'other', 2, 1);
  assert.deepEqual(g.pieces.find(p => p.id === 'l').powers, { bomb: 3 });
  g.turn = 'light';
  const other = g.pieces.find(p => p.id === 'other');
  other.row = 4; other.col = 3;
  applyMove(g, 'other', 2, 1);
  assert.equal(g.captured[0].side, 'dark');
  assert.equal(g.players.dark.wallet, 5);
  assert.equal(g.players.light.wallet, 1);
});

test('revival resets the piece at its original square and charges the opponent', () => {
  const g = position([man('d', 'dark', 0, 1), man('l', 'light', 7, 0)]);
  g.captured.push(man('dark-5', 'dark', 4, 5, { nudge: true }, true));
  g.players.light.wallet = 2;
  assert.equal(revive(g, 'dark', 'dark-5', 5), g);
  assert.deepEqual(g.pieces.find(p => p.id === 'dark-5'), man('dark-5', 'dark', 1, 0));
  assert.equal(g.players.light.wallet, 0);
  assert.equal(g.captured.length, 0);
  assert.throws(() => revive(g, 'dark', 'dark-5'));
});

test('all pieces return to their starting squares, including after brainwashing and repeated revival', () => {
  for (const size of [6, 8]) {
    const game = createGame({ size });
    const startingPieces = structuredClone(game.pieces);
    game.pieces = [];
    for (const piece of startingPieces) {
      const side = piece.side === 'dark' ? 'light' : 'dark';
      game.captured.push({ ...piece, side, row: 3, col: 2 });
      assert.deepEqual(getRevivalDestination(game, side, piece.id), { row: piece.row, col: piece.col });
      revive(game, side, piece.id, 0);
      assert.deepEqual([game.pieces.at(-1).row, game.pieces.at(-1).col], [piece.row, piece.col]);
      game.captured.push({ ...game.pieces.pop(), row: 4, col: 3 });
      revive(game, side, piece.id, 0);
      assert.deepEqual([game.pieces.at(-1).row, game.pieces.at(-1).col], [piece.row, piece.col]);
      game.pieces.pop();
    }
  }
});

test('revival fails atomically when the original square is occupied', () => {
  const game = position([man('blocker', 'light', 1, 0)]);
  game.captured.push(man('dark-5', 'dark', 4, 5));
  const before = structuredClone(game);
  assert.throws(() => revive(game, 'dark', 'dark-5'), /Original revival square is occupied/);
  assert.deepEqual(game, before);
});

test('winner is opponent when next side has no pieces or moves', () => {
  const g = position([man('d', 'dark', 2, 1), man('light-1', 'light', 3, 2)]);
  applyMove(g, 'd', 4, 3);
  assert.equal(g.winner, 'dark');
  assert.deepEqual(getLegalMoves(g, 'd'), []);
  revive(g, 'light', 'light-1', 0);
  assert.equal(g.winner, null);
  const h = position([man('d', 'dark', 0, 1), man('l', 'light', 0, 3)]);
  applyMove(h, 'd', 1, 0);
  assert.equal(h.winner, 'dark');
});
