import { applyGamePower, applyPlayerPower, applyPower, awardPoints, revive } from './engine.js';
import { cardDefinition } from './card-effects/index.js';
import { homeSquares } from './card-effects/helpers.js';
import { runModifierHooks } from './modifiers.js';

export { homeSquares, cardDefinition };
export const EFFECT_CONFIG = Object.freeze({ stockPileGain: 2, revivalPenalty: 1 });
const operations = { applyGamePower, applyPlayerPower, applyPower, awardPoints, revive };

export function targetBlockReason(game, side, name, piece) {
  const event = { game, side, name, piece, reason: '' };
  return runModifierHooks(game, 'canTarget', event, [{ scope: 'piece', owner: piece.id }]).reason;
}

function contextFor(game, side, name) {
  return { game, side, canTarget: piece => !targetBlockReason(game, side, name, piece) };
}

export function targets(game, side, name) {
  const definition = cardDefinition(name);
  return definition ? definition.targets(contextFor(game, side, name)) : [];
}

// Validation may reject individual target/destination combinations returned by a module.
export function validCardChoice(game, side, card, target) {
  const definition = cardDefinition(card.name);
  if (!definition?.validate) return true;
  const context = {
    game, side, target, card, operations, config: EFFECT_CONFIG,
    player: game.players[side], piece: game.pieces.find(item => item.id === target.pieceId)
  };
  try {
    definition.validate(context);
    return true;
  } catch (error) {
    if (!(error instanceof Error) || error.name !== 'Error') throw error;
    return false;
  }
}

export function applyCard(game, side, card, target) {
  if (game.turn !== side || game.continuation || game.winner) throw new Error('Cards can only be played before your move.');
  if (game.players[side].wallet < card.cost) throw new Error('Not enough currency.');
  if (!targets(game, side, card.name).some(item => item.kind === target.kind && item.pieceId === target.pieceId)) throw new Error('Invalid card target.');
  const definition = cardDefinition(card.name);
  const context = {
    game, side, target, card, operations, config: EFFECT_CONFIG,
    player: game.players[side], piece: game.pieces.find(item => item.id === target.pieceId)
  };
  definition.validate?.(context);
  definition.apply(context);
  context.player.wallet -= card.cost;
}
