import { pieceTargets } from './helpers.js';

export default {
  name: 'wall off',
  targetKind: 'piece',
  targets: context => pieceTargets(context, context.side),
  apply: ({ game, piece, operations }) => operations.applyPower(game, piece.id, 'wall'),
  power: {
    scope: 'piece', key: 'wall',
    visual: { label: 'Wall Off', icon: 'data/power-icons/wall.svg' },
    set(piece, value, game) {
      if (piece.side !== game.turn || value !== true) throw new Error('Wall requires an own piece');
      piece.powers.wall = true;
    },
    hooks: {
      canMove(event) { event.allowed = false; event.reason = "Walled pieces can't move."; },
      canCapture(event) { event.allowed = false; },
      canTarget(event) { event.reason = "Power cards can't be applied to walled pieces."; }
    }
  }
};
