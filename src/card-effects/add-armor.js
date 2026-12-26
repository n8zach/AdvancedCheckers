import { pieceTargets } from './helpers.js';

export default {
  name: 'add armor',
  targetKind: 'piece',
  targets: context => pieceTargets(context, context.side),
  apply: ({ game, piece, operations }) => operations.applyPower(game, piece.id, 'armor', (piece.powers.armor || 0) + 1),
  power: {
    scope: 'piece', key: 'armor',
    visual: { label: 'Armor', icon: 'data/power-icons/armor.svg', count: true },
    set(piece, value) {
      if (!Number.isSafeInteger(value) || value < 0) throw new Error('Power value must be a nonnegative integer');
      if (value) piece.powers.armor = value;
      else delete piece.powers.armor;
    },
    hooks: {
      beforeCapture(event, piece) {
        if (piece.powers.armor > 0) {
          piece.powers.armor--;
          if (!piece.powers.armor) delete piece.powers.armor;
          event.blocked = true;
        }
      }
    }
  }
};
