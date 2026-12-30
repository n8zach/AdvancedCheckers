import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGame, getLegalMoves, applyMove, endContinuation } from '../src/engine.js';
import { registerCard } from '../src/card-effects/index.js';
import { applyCard } from '../src/effects.js';
import { computerStrategy, evaluatePosition, searchStrategy, DIFFICULTIES, DIFFICULTY_NAMES, levelLimits } from '../src/computer-strategy.js';
import { newProgress, loadProgress, saveProgress, playFromHand, drawReplacements, CONFIG } from '../src/progression.js';

const piece = (id, side, row, col, king = false) => ({ id, side, row, col, king, powers: {} });
const lookup = cards => name => cards.find(card => card.name === name);
const limits = { depth: 2, timeMs: 100000, nodes: 100000 };
const choose = (game, hand = [], cards = [], extra = {}) => searchStrategy({
  game, hand, cardByName: lookup(cards), limits, now: () => 0, ...extra
});

function position() {
  const game = createGame({ size: 6 });
  game.turn = 'light';
  game.pieces = [piece('l1', 'light', 4, 1), piece('l2', 'light', 4, 5),
    piece('d1', 'dark', 2, 1), piece('d2', 'dark', 1, 4)];
  return game;
}

function legalActions(game) {
  const result = game.pieces.filter(piece => piece.side === game.turn)
    .flatMap(piece => getLegalMoves(game, piece.id).map(move => ({ pieceId: piece.id, ...move })));
  if (game.continuation) result.push({ type: 'end' });
  return result;
}

function play(game, action) {
  const next = structuredClone(game);
  if (action.type === 'end') endContinuation(next);
  else applyMove(next, action.pieceId, action.row, action.col, action.kind);
  return next;
}

function exhaustive(game, depth, side) {
  if (game.winner || depth === 0) return evaluatePosition(game, side);
  const actions = legalActions(game);
  if (!actions.length) return game.turn === side ? -100000 : 100000;
  const scores = actions.map(action => {
    const next = play(game, action);
    return exhaustive(next, depth - (next.turn !== game.turn || next.winner ? 1 : 0), side);
  });
  return game.turn === side ? Math.max(...scores) : Math.min(...scores);
}

test('alpha-beta selects an exhaustive minimax-optimal move without modifying the position', () => {
  const game = position();
  const before = structuredClone(game);
  const expected = exhaustive(game, 2, 'light');
  const action = choose(game);
  const next = play(game, action);
  assert.equal(exhaustive(next, 2 - (next.turn !== game.turn || next.winner ? 1 : 0), 'light'), expected);
  assert.deepEqual(game, before);
  assert.deepEqual(choose(game), action);
});

test('terminal captures are preferred and optional jumps can be ended', () => {
  const game = position();
  game.pieces = [piece('l', 'light', 3, 2), piece('d', 'dark', 2, 3)];
  assert.equal(choose(game).kind, 'capture');
  const continuation = position();
  continuation.pieces = [piece('l', 'light', 3, 2), piece('d1', 'dark', 2, 3), piece('d2', 'dark', 0, 5)];
  continuation.continuation = { pieceId: 'l', jumped: [] };
  assert.ok(['move', 'end'].includes(choose(continuation).type));
});

test('registered cards, target destinations and evaluation hooks work without name switches', () => {
  const name = 'test-ai-reward-power';
  registerCard({
    name,
    targets: () => [{ kind: 'player' }],
    destinations: () => [{ row: 1, col: 0 }, { row: 3, col: 0 }],
    validate: ({ target }) => { if (target.row === 1) throw new Error('Rejected destination'); },
    apply: ({ game, side, operations }) => operations.applyPlayerPower(game, side, name),
    evaluate: ({ perspective, side }) => perspective === side ? 400 : -400,
    power: {
      scope: 'player', key: name,
      set: player => { player.powers[name] = true; },
      hooks: {}
    }
  });
  const game = position();
  game.players.light.wallet = 1;
  const card = { name, cost: 1 };
  const before = structuredClone(game);
  const action = choose(game, [name], [card], { limits: { ...limits, depth: 1 } });
  assert.equal(action.type, 'card');
  assert.equal(action.target.row, 3);
  assert.deepEqual(game, before);
  const piles = { hand: [name], draw: ['replacement'], discard: [], pendingDraws: 0 };
  applyCard(game, 'light', action.card, action.target);
  playFromHand(piles, action.index);
  assert.equal(game.players.light.wallet, 0);
  assert.deepEqual(piles.hand, []);
  assert.deepEqual(piles.discard, [name]);
  assert.equal(piles.pendingDraws, 1);
  drawReplacements(piles);
  assert.deepEqual(piles.hand, ['replacement']);
  const powered = structuredClone(game);
  delete powered.players.light.powers[name];
  assert.equal(evaluatePosition(game, 'light') - evaluatePosition(powered, 'light'), 400);
});

test('human hidden hand contents cannot influence decisions', () => {
  const game = position();
  game.hiddenHand = ['one'];
  const first = choose(game);
  game.hiddenHand = ['different', 'secret'];
  assert.deepEqual(choose(game), first);
});

test('unknown powers get a generic owner bonus and terminal wins outrank material', () => {
  const game = position();
  const before = evaluatePosition(game, 'light');
  game.players.light.powers['future-power'] = true;
  assert.equal(evaluatePosition(game, 'light') - before, 20);
  game.players.light.wallet = 100000;
  const nonterminal = evaluatePosition(game, 'light');
  game.winner = 'light';
  assert.ok(evaluatePosition(game, 'light') > nonterminal);
});

test('unexpected validation errors are surfaced instead of silently skipped', () => {
  const name = 'test-ai-broken-validation';
  registerCard({
    name,
    targets: () => [{ kind: 'player' }],
    validate: () => { throw new TypeError('broken validator'); },
    apply: () => {}
  });
  assert.throws(() => choose(position(), [name], [{ name, cost: 0 }]), /broken validator/);
});

test('budget exhaustion returns a legal fallback and presets increase limits', () => {
  const game = position();
  let time = 0;
  const result = choose(game, [], [], { limits: { depth: 3, timeMs: 1, nodes: 1 }, now: () => time++ });
  assert.ok(legalActions(game).some(action => action.pieceId === result.pieceId && action.row === result.row && action.col === result.col));
  assert.deepEqual(DIFFICULTIES, {
    easy: { depth: 1, timeMs: 20, nodes: 100 },
    medium: { depth: 2, timeMs: 40, nodes: 200 },
    hard: { depth: 3, timeMs: 120, nodes: 1000 },
    expert: { depth: 4, timeMs: 250, nodes: 3000 }
  });
  assert.throws(() => choose(game, [], [], { limits: { depth: 0, timeMs: 1, nodes: 1 } }), /difficulty/);
});

test('automatic levels scale all search budgets from Easy to a responsive level 20 plateau', () => {
  assert.deepEqual(levelLimits(1), DIFFICULTIES.easy);
  assert.deepEqual(levelLimits(20), { depth: 7, timeMs: 500, nodes: 20000 });
  assert.deepEqual(levelLimits(21), levelLimits(20));
  for (let level = 2; level <= 20; level++) {
    const previous = levelLimits(level - 1);
    const current = levelLimits(level);
    assert.ok(current.depth >= previous.depth);
    assert.ok(current.timeMs > previous.timeMs);
    assert.ok(current.nodes > previous.nodes);
  }
  for (const level of [0, -1, 1.5, Infinity]) assert.throws(() => levelLimits(level), /difficulty/);
  const game = position();
  const action = computerStrategy({ game, hand: [], cardByName: lookup([]), level: 1, now: () => 0 });
  assert.ok(legalActions(game).some(move => move.pieceId === action.pieceId && move.row === action.row && move.col === action.col));
});

test('RanDumb randomly chooses moves, card actions and continuation actions', () => {
  const game = position();
  const card = { name: 'stock pile', cost: 0 };
  const options = { game, hand: [card.name], cardByName: lookup([card]), difficulty: 'randumb' };
  const first = computerStrategy({ ...options, random: () => 0 });
  const last = computerStrategy({ ...options, random: () => 0.999 });
  assert.equal(first.type, 'move');
  assert.equal(last.type, 'card');
  assert.equal(last.card.name, card.name);
  game.pieces = [piece('l', 'light', 3, 2), piece('d1', 'dark', 2, 3), piece('d2', 'dark', 0, 5)];
  game.continuation = { pieceId: 'l', jumped: [] };
  assert.equal(computerStrategy({ ...options, random: () => 0 }).kind, 'capture');
  assert.equal(computerStrategy({ ...options, random: () => 0.999 }).type, 'end');
});

test('all other difficulty levels use search rather than randomness', () => {
  const game = position();
  game.pieces = [piece('l', 'light', 3, 2), piece('d', 'dark', 2, 3)];
  for (const difficulty of ['easy', 'medium', 'hard', 'expert']) {
    let clockCalls = 0;
    const action = computerStrategy({
      game, hand: [], cardByName: lookup([]), difficulty,
      random: () => { throw new Error('random strategy used'); },
      now: () => { clockCalls++; return 0; }
    });
    assert.equal(action.kind, 'capture', difficulty);
    assert.ok(clockCalls > 0, difficulty);
  }
  assert.throws(() => computerStrategy({ game, hand: [], cardByName: lookup([]), difficulty: 'unknown' }), /difficulty/);
});

test('difficulty persists and legacy Normal or missing settings migrate to Medium', () => {
  const cards = [{ name: 'one', level: 'intro', quantity: 1 }];
  const data = new Map();
  const storage = { getItem: key => data.get(key), setItem: (key, value) => data.set(key, value) };
  const progress = newProgress(cards);
  for (const difficulty of DIFFICULTY_NAMES) {
    progress.settings.computerDifficulty = difficulty;
    saveProgress(storage, progress);
    assert.equal(loadProgress(storage, cards).settings.computerDifficulty, difficulty);
  }
  progress.settings.computerDifficulty = 'normal';
  saveProgress(storage, progress);
  assert.equal(loadProgress(storage, cards).settings.computerDifficulty, 'medium');
  delete progress.settings.computerDifficulty;
  saveProgress(storage, progress);
  assert.equal(loadProgress(storage, cards).settings.computerDifficulty, 'medium');
  assert.equal(CONFIG.defaults.computerDifficulty, 'medium');
  progress.settings.computerDifficulty = 'impossible';
  saveProgress(storage, progress);
  assert.throws(() => loadProgress(storage, cards), /settings/);
});
