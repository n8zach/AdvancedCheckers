import { applyPower, revive } from './engine.js';

export const EFFECT_CONFIG = Object.freeze({ stockPileGain: 2, revivalPenalty: 1 });
const own = (game, side) => game.pieces.filter(piece => piece.side === side);
const opponent = side => side === 'dark' ? 'light' : 'dark';
const targetable = (game, side) => own(game, side).filter(piece => !piece.powers.wall);
const pieceTargets = pieces => pieces.map(piece => ({ kind: 'piece', pieceId: piece.id }));

export function homeSquares(game, side) {
  const row = side === 'dark' ? 0 : game.size - 1;
  return Array.from({ length: game.size }, (_, col) => ({ row, col }))
    .filter(square => (square.row + square.col) % 2 === 1 && !game.pieces.some(piece => piece.row === square.row && piece.col === square.col));
}

export function targets(game, side, name) {
  switch (name) {
    case 'stock pile': case 'king formula': case 'banker': return [{ kind: 'player' }];
    case 'revival': return game.captured.filter(piece => piece.side === side).map(piece => ({ kind: 'captured', pieceId: piece.id }));
    case 'brain wash': return pieceTargets(targetable(game, opponent(side)));
    case 'retreat': return homeSquares(game, side).length ? pieceTargets(targetable(game, side)) : [];
    case 'nudge': return pieceTargets(targetable(game, side).filter(piece => !piece.powers.nudge));
    case 'insta-king': return pieceTargets(targetable(game, side).filter(piece => !piece.king));
    case 'add armor': case 'wall off': case 'bomb carcass':
      return pieceTargets(targetable(game, side));
    default: return [];
  }
}

export function applyCard(game, side, card, target) {
  if (game.turn !== side || game.continuation || game.winner) throw new Error('Cards can only be played before your move.');
  if (game.players[side].wallet < card.cost) throw new Error('Not enough currency.');
  if (!targets(game, side, card.name).some(item => item.kind === target.kind && item.pieceId === target.pieceId)) throw new Error('Invalid card target.');
  const player = game.players[side];
  const piece = game.pieces.find(item => item.id === target.pieceId);
  if (card.name === 'retreat' && !homeSquares(game, side).some(square => square.row === target.row && square.col === target.col)) throw new Error('Invalid retreat square.');
  switch (card.name) {
    case 'nudge': applyPower(game, piece.id, 'nudge'); break;
    case 'add armor': applyPower(game, piece.id, 'armor', (piece.powers.armor || 0) + 1); break;
    case 'wall off': applyPower(game, piece.id, 'wall'); break;
    case 'bomb carcass': applyPower(game, piece.id, 'bomb', 1); break;
    case 'brain wash': applyPower(game, piece.id, 'brainwash', side); break;
    case 'insta-king': piece.king = true; break;
    case 'retreat': piece.row = target.row; piece.col = target.col; break;
    case 'revival': revive(game, side, target.pieceId, EFFECT_CONFIG.revivalPenalty); break;
    case 'stock pile': player.wallet += EFFECT_CONFIG.stockPileGain * (player.powers.banker ? 2 : 1); break;
    case 'king formula': player.powers.kingFormula = true; break;
    case 'banker': player.powers.banker = true; break;
    default: throw new Error('This card has no implemented effect.');
  }
  player.wallet -= card.cost;
}
