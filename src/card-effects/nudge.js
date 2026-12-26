import { pieceTargets } from './helpers.js';

export default {
  name: 'nudge',
  moveKind: 'nudge',
  moveSuffix: ' using Nudge',
  choicePrompt: 'Capture the jumped piece? Choose Cancel to use Nudge without capturing.',
  targetKind: 'piece',
  targets: context => pieceTargets(context, context.side, piece => !piece.powers.nudge),
  noTargetsReason: "Nudge can't be applied to pieces with Nudge or Wall off; no eligible target is available.",
  targetReason: piece => piece.powers.nudge ? "Nudge can't be applied to pieces with Nudge." : '',
  apply: ({ game, piece, operations }) => operations.applyPower(game, piece.id, 'nudge'),
  power: {
    scope: 'piece', key: 'nudge',
    visual: { label: 'Nudge', icon: 'data/power-icons/nudge.svg' },
    set(piece, value) {
      if (typeof value !== 'boolean') throw new Error('Nudge must be boolean');
      if (value) piece.powers.nudge = true;
      else delete piece.powers.nudge;
    },
    hooks: {
      extraMoves({ piece, moves, free }) {
        for (const [dr, dc] of [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]]) {
          if (free(piece.row + 2 * dr, piece.col + 2 * dc)) moves.push({ row: piece.row + 2 * dr, col: piece.col + 2 * dc, kind: 'nudge' });
        }
      }
    }
  }
};
