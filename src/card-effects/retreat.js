import { homeSquares, pieceTargets } from './helpers.js';

export default {
  name: 'retreat',
  targetKind: 'piece',
  destinations: homeSquares,
  destinationPrompt: 'Choose a highlighted empty square on your home row.',
  invalidDestination: 'Choose a highlighted empty square on your home row for Retreat.',
  targets: context => homeSquares(context.game, context.side).length ? pieceTargets(context, context.side) : [],
  noTargetsReason: context => !homeSquares(context.game, context.side).length ? 'Retreat needs an empty square on your home row.' : '',
  validate: ({ game, side, target }) => {
    if (!homeSquares(game, side).some(square => square.row === target.row && square.col === target.col)) throw new Error('Invalid retreat square.');
  },
  apply: ({ piece, target }) => { piece.row = target.row; piece.col = target.col; }
};
