import { targets, cardDefinition, targetBlockReason } from './effects.js';
import { moveDefinition } from './card-effects/index.js';
import { runModifierHooks } from './modifiers.js';

const label = name => name.charAt(0).toUpperCase() + name.slice(1);
const square = (row, col) => `row ${row + 1}, column ${col + 1}`;

export function cardUnavailableReason(game, side, card, phase) {
  if (phase !== 'playing' || game.winner) return 'Cards can only be played during a game.';
  if (game.turn !== side) return "Wait for your turn to play a card.";
  if (game.continuation) return 'Finish your jump before playing a card.';
  if (game.players[side].wallet < card.cost) return `Not enough points to play ${label(card.name)}.`;
  if (targets(game, side, card.name).length) return '';
  const reason = cardDefinition(card.name)?.noTargetsReason;
  const detail = typeof reason === 'function' ? reason({ game, side }) : reason;
  if (detail) return detail;
  return `There are no eligible targets for ${label(card.name)}.`;
}

export function targetRejection(side, name, piece, game) {
  if (!piece) return 'Choose a piece for the selected card.';
  const state = game || { pieces: [piece], players: { dark: { powers: {} }, light: { powers: {} } }, powers: {} };
  const blocked = targetBlockReason(state, side, name, piece);
  if (blocked) return blocked;
  const definition = cardDefinition(name);
  const opponent = definition?.targetSide === 'opponent';
  if (opponent ? piece.side === side : piece.side !== side) {
    return opponent ? `${label(name)} requires an opposing piece.` : `${label(name)} requires one of your pieces.`;
  }
  const reason = definition?.targetReason?.(piece);
  if (reason) return reason;
  return `That piece is not a valid target for ${label(name)}.`;
}

export const DEFAULT_VIEW = Object.freeze({ viewer: 'dark', foe: 'Computer' });

export function cardMessage(game, side, card, target, view = DEFAULT_VIEW) {
  const actor = side === view.viewer ? 'You' : view.foe;
  const piece = game.pieces.find(item => item.id === target.pieceId);
  const location = piece ? ` at ${square(piece.row, piece.col)}` : '';
  if (target.kind === 'piece') return `${actor} applied ${label(card.name)} to a piece${location}.`;
  if (target.kind === 'captured') return cardDefinition(card.name)?.capturedMessage?.(actor) || `${actor} played ${label(card.name)} on a captured piece.`;
  return `${actor} played ${label(card.name)}.`;
}

export function moveSnapshot(game, move) {
  const piece = game.pieces.find(item => item.id === move.pieceId);
  const target = game.pieces.find(item => item.id === move.captureId);
  const notice = { side: piece.side, messages: [] };
  if (target) runModifierHooks(game, 'captureNotice', notice, [{ scope: 'piece', owner: target.id }]);
  return { row: piece.row, col: piece.col, king: piece.king, target: target ? { id: target.id, messages: notice.messages } : null };
}

export function moveMessages(game, side, move, before, view = DEFAULT_VIEW) {
  const mine = side === view.viewer;
  const actor = mine ? 'You' : view.foe;
  const messages = [`${actor} moved a piece from ${square(before.row, before.col)} to ${square(move.row, move.col)}${moveDefinition(move.kind)?.moveSuffix || ''}.`];
  if (before.target) {
    if (game.pieces.some(piece => piece.id === before.target.id)) {
      messages.push(mine ? `${view.foe}'s armor absorbed your jump.` : `Your armor absorbed ${view.foe}’s jump.`);
    } else {
      messages.push(mine ? 'You captured a piece.' : 'Your piece was captured.');
      messages.push(...before.target.messages.map(message => typeof message === 'function' ? message(view) : message));
    }
  }
  const piece = game.pieces.find(item => item.id === move.pieceId);
  if (!before.king && piece?.king) messages.push(mine ? 'Your piece became a king.' : `${view.foe}’s piece became a king.`);
  return messages;
}
