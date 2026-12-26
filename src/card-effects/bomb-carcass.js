import { pieceTargets } from './helpers.js';

export default {
  name: 'bomb carcass',
  targetKind: 'piece',
  targets: context => pieceTargets(context, context.side),
  apply: ({ game, piece, operations }) => operations.applyPower(game, piece.id, 'bomb', 1),
  power: {
    scope: 'piece', key: 'bomb',
    visual: { label: 'Bomb Carcass', icon: 'data/power-icons/bomb.svg' },
    set(piece, value) {
      if (value === true) value = 1;
      if (!Number.isSafeInteger(value) || value < 0) throw new Error('Power value must be a nonnegative integer');
      if (value) piece.powers.bomb = 1;
    },
    hooks: {
      afterCapture(event) {
        event.reward = 0;
        event.attacker.wallet = Math.max(0, event.attacker.wallet - 1);
      },
      captureNotice(event) {
        event.messages.push(view => event.side === view.viewer ? 'The captured bomb cost you a point, if available.' : `The captured bomb cost ${view.foe} a point, if available.`);
      }
    }
  }
};
