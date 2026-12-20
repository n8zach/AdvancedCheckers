import { targets, homeSquares } from './effects.js';

const label = name => name.charAt(0).toUpperCase() + name.slice(1);
const square = (row, col) => `row ${row + 1}, column ${col + 1}`;

export function cardUnavailableReason(game, side, card, phase) {
  if (phase !== 'playing' || game.winner) return 'Cards can only be played during a game.';
  if (game.turn !== side) return "Wait for your turn to play a card.";
  if (game.continuation) return 'Finish your jump before playing a card.';
  if (game.players[side].wallet < card.cost) return `Not enough points to play ${label(card.name)}.`;
  if (targets(game, side, card.name).length) return '';
  if (card.name === 'nudge') return "Nudge can't be applied to pieces with Nudge or Wall off; no eligible target is available.";
  if (card.name === 'insta-king') return "Insta-king can't be applied to kings or walled pieces; no eligible target is available.";
  if (card.name === 'retreat' && !homeSquares(game, side).length) return 'Retreat needs an empty square on your home row.';
  if (card.name === 'revival') return 'There are no captured pieces to revive.';
  return `There are no eligible targets for ${label(card.name)}.`;
}

export function targetRejection(side, name, piece) {
  if (!piece) return 'Choose a piece for the selected card.';
  if (piece.powers.wall) return "Power cards can't be applied to walled pieces.";
  if (name === 'brain wash' ? piece.side === side : piece.side !== side) {
    return name === 'brain wash' ? 'Brain wash requires an opposing piece.' : `${label(name)} requires one of your pieces.`;
  }
  if (name === 'nudge' && piece.powers.nudge) return "Nudge can't be applied to pieces with Nudge.";
  if (name === 'insta-king' && piece.king) return "Insta-king can't be applied to a king.";
  return `That piece is not a valid target for ${label(name)}.`;
}

export function cardMessage(game, side, card, target) {
  const actor = side === 'dark' ? 'You' : 'Computer';
  const piece = game.pieces.find(item => item.id === target.pieceId);
  const location = piece ? ` at ${square(piece.row, piece.col)}` : '';
  if (target.kind === 'piece') return `${actor} applied ${label(card.name)} to a piece${location}.`;
  if (target.kind === 'captured') return `${actor} played ${label(card.name)} to revive a captured piece.`;
  return `${actor} played ${label(card.name)}.`;
}

export function moveSnapshot(game, move) {
  const piece = game.pieces.find(item => item.id === move.pieceId);
  const target = game.pieces.find(item => item.id === move.captureId);
  return { row: piece.row, col: piece.col, king: piece.king, target: target ? { id: target.id, bomb: !!target.powers.bomb } : null };
}

export function moveMessages(game, side, move, before) {
  const actor = side === 'dark' ? 'You' : 'Computer';
  const messages = [`${actor} moved a piece from ${square(before.row, before.col)} to ${square(move.row, move.col)}${move.kind === 'nudge' ? ' using Nudge' : ''}.`];
  if (before.target) {
    if (game.pieces.some(piece => piece.id === before.target.id)) {
      messages.push(side === 'dark' ? "The computer's armor absorbed your jump." : 'Your armor absorbed the computer’s jump.');
    } else {
      messages.push(side === 'dark' ? 'You captured a piece.' : 'Your piece was captured.');
      if (before.target.bomb) messages.push(side === 'dark' ? 'The captured bomb cost you a point, if available.' : 'The captured bomb cost the computer a point, if available.');
    }
  }
  const piece = game.pieces.find(item => item.id === move.pieceId);
  if (!before.king && piece?.king) messages.push(side === 'dark' ? 'Your piece became a king.' : 'A computer piece became a king.');
  return messages;
}
