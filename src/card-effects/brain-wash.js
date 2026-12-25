import { otherSide, pieceTargets } from './helpers.js';

export default {
  name: 'brain wash',
  targetKind: 'piece',
  targetSide: 'opponent',
  targets: context => pieceTargets(context, otherSide(context.side)),
  apply: ({ game, side, piece, operations }) => operations.applyPower(game, piece.id, 'brainwash', side),
  power: {
    scope: 'piece', key: 'brainwash',
    set(piece, value) {
      if (value !== 'dark' && value !== 'light') throw new Error('Invalid side');
      piece.side = value;
    }
  }
};
