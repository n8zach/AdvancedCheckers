import { getLegalMoves, applyMove, endContinuation } from './engine.js';
import { applyCard, targets, validCardChoice } from './effects.js';
import { cardDefinition, powerCardDefinition } from './card-effects/index.js';

export const DIFFICULTIES = Object.freeze({
  easy: Object.freeze({ depth: 1, timeMs: 20, nodes: 100 }),
  medium: Object.freeze({ depth: 2, timeMs: 40, nodes: 200 }),
  hard: Object.freeze({ depth: 3, timeMs: 120, nodes: 1000 }),
  expert: Object.freeze({ depth: 4, timeMs: 250, nodes: 3000 })
});
export const DIFFICULTY_NAMES = Object.freeze(['randumb', ...Object.keys(DIFFICULTIES)]);

export function levelLimits(level) {
  if (!Number.isSafeInteger(level) || level < 1) throw new Error('Invalid computer difficulty level');
  const step = Math.min(level - 1, 19);
  return {
    depth: 1 + Math.floor(6 * step / 19),
    timeMs: 20 + Math.floor(480 * step / 19),
    nodes: 100 + Math.floor(19900 * step / 19)
  };
}

const other = side => side === 'dark' ? 'light' : 'dark';
const clone = value => structuredClone(value);
const clock = () => performance.now();
const WIN = 100000;
const MAX_CARD_CHOICES = 24;

function moves(game) {
  return game.pieces.filter(piece => piece.side === game.turn)
    .flatMap(piece => getLegalMoves(game, piece.id).map(move => ({ type: 'move', pieceId: piece.id, ...move })))
    .sort((a, b) => Number(b.kind === 'capture') - Number(a.kind === 'capture'));
}

function mobility(game, side) {
  const position = clone(game);
  position.turn = side;
  position.continuation = null;
  return moves(position).length;
}

// Scores are from perspective's viewpoint, in centipawns (a man is 100).
export function evaluatePosition(game, perspective) {
  if (game.winner) return game.winner === perspective ? WIN : -WIN;
  let score = 0;
  const addPowers = (scope, owner, state, side) => {
    for (const [key, value] of Object.entries(state.powers || {})) {
      if (!value) continue;
      const definition = powerCardDefinition(scope, key);
      if (definition?.evaluate) {
        const adjustment = definition.evaluate({ game, perspective, scope, owner, side, value });
        if (!Number.isFinite(adjustment)) throw new Error(`Invalid evaluation for ${definition.name}`);
        score += adjustment;
      } else if (side) {
        score += (side === perspective ? 1 : -1) * 20;
      }
    }
  };
  for (const piece of game.pieces) {
    score += (piece.side === perspective ? 1 : -1) * (piece.king ? 175 : 100);
    addPowers('piece', piece.id, piece, piece.side);
  }
  for (const side of ['dark', 'light']) {
    const sign = side === perspective ? 1 : -1;
    score += sign * (game.players[side].wallet * 8 + mobility(game, side) * 3);
    addPowers('player', side, game.players[side], side);
  }
  addPowers('game', null, game, null);
  return Math.max(-WIN + 1, Math.min(WIN - 1, score));
}

function cardActions(game, hand, cardByName, expired) {
  if (game.continuation) return [];
  const result = [];
  for (let index = 0; index < hand.length && result.length < MAX_CARD_CHOICES && !expired(); index++) {
    const knownCard = cardByName(hand[index]);
    if (!knownCard) throw new Error(`Unknown card: ${hand[index]}`);
    const card = clone(knownCard);
    const definition = cardDefinition(card.name);
    if (!definition) throw new Error(`Missing card definition: ${card.name}`);
    if (game.players[game.turn].wallet < card.cost) continue;
    for (const target of targets(game, game.turn, card.name)) {
      const destinations = definition.destinations ? definition.destinations(game, game.turn, target) : [null];
      for (const destination of destinations) {
        if (expired() || result.length >= MAX_CARD_CHOICES) return result;
        const choice = { ...target, ...destination };
        if (validCardChoice(game, game.turn, card, choice)) result.push({ type: 'card', index, card, target: choice });
      }
    }
  }
  return result;
}

function applyAction(game, hand, action) {
  const next = clone(game);
  const remaining = [...hand];
  if (action.type === 'card') {
    applyCard(next, next.turn, action.card, action.target);
    remaining.splice(action.index, 1);
  } else if (action.type === 'end') {
    endContinuation(next);
  } else {
    applyMove(next, action.pieceId, action.row, action.col, action.kind);
  }
  return { game: next, hand: remaining };
}

// A strategy receives only its own hand, never opponent piles or unseen draws.
export function searchStrategy({ game, hand, cardByName, difficulty = 'medium', limits, now = clock }) {
  const preset = limits || DIFFICULTIES[difficulty];
  if (!preset || !Number.isInteger(preset.depth) || preset.depth < 1 ||
      !Number.isFinite(preset.timeMs) || preset.timeMs < 0 ||
      !Number.isInteger(preset.nodes) || preset.nodes < 1) throw new Error('Invalid computer difficulty');
  game = clone(game);
  const side = game.turn;
  const initialMoves = moves(game);
  const deadline = now() + preset.timeMs;
  let visited = 0;
  let stopped = false;
  const expired = () => {
    if (visited >= preset.nodes || now() >= deadline) stopped = true;
    return stopped;
  };
  const fallback = game.continuation ? { type: 'end' } :
    initialMoves[0] || cardActions(game, hand, cardByName, expired)[0];
  if (!fallback) return null;
  const visit = (position, knownHand, depth, alpha, beta) => {
    if (expired()) return 0;
    visited++;
    if (position.winner || depth === 0) return evaluatePosition(position, side);
    const maximizing = position.turn === side;
    const choices = moves(position);
    if (position.continuation) choices.push({ type: 'end' });
    if (maximizing) choices.push(...cardActions(position, knownHand, cardByName, expired));
    if (stopped) return 0;
    if (!choices.length) return maximizing ? -WIN : WIN;
    let best = maximizing ? -Infinity : Infinity;
    for (const action of choices) {
      if (expired()) return 0;
      const next = applyAction(position, knownHand, action);
      const nextDepth = depth - (next.game.turn !== position.turn || next.game.winner ? 1 : 0);
      const value = visit(next.game, next.hand, nextDepth, alpha, beta);
      if (stopped) return 0;
      if (maximizing) {
        best = Math.max(best, value);
        alpha = Math.max(alpha, best);
      } else {
        best = Math.min(best, value);
        beta = Math.min(beta, best);
      }
      if (beta <= alpha) break;
    }
    return best;
  };
  let selected = fallback;
  for (let depth = 1; depth <= preset.depth && !expired(); depth++) {
    const choices = [...initialMoves];
    if (game.continuation) choices.push({ type: 'end' });
    choices.push(...cardActions(game, hand, cardByName, expired));
    if (stopped) break;
    let best = -Infinity;
    let candidate = selected;
    for (const action of choices) {
      if (expired()) break;
      const next = applyAction(game, hand, action);
      const remainingDepth = depth - (next.game.turn !== side || next.game.winner ? 1 : 0);
      const value = visit(next.game, next.hand, remainingDepth, best, Infinity);
      if (stopped) break;
      if (value > best) {
        best = value;
        candidate = action;
        if (depth === 1) selected = action;
      }
    }
    if (!stopped) selected = candidate;
  }
  return selected;
}

export function randomStrategy({ game, hand, cardByName, random = Math.random }) {
  game = clone(game);
  const choices = moves(game);
  if (game.continuation) choices.push({ type: 'end' });
  choices.push(...cardActions(game, hand, cardByName, () => false));
  return choices.length ? choices[Math.floor(random() * choices.length)] : null;
}

export function computerStrategy(options) {
  if (options.level !== undefined) return searchStrategy({ ...options, limits: levelLimits(options.level) });
  const difficulty = options.difficulty ?? 'medium';
  if (!DIFFICULTY_NAMES.includes(difficulty)) throw new Error('Invalid computer difficulty');
  return difficulty === 'randumb' ? randomStrategy(options) : searchStrategy({ ...options, difficulty });
}
