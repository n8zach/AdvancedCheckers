import { isRevivalSquareAvailable } from '../engine.js';

export default {
  name: 'revival',
  targetKind: 'captured',
  selectionPrompt: 'Choose a captured piece to revive.',
  boardMessage: 'Choose a captured piece from your hand area to revive.',
  targetLabel: id => `Revive ${id}`,
  capturedMessage: actor => `${actor} played Revival to revive a captured piece.`,
  targets: ({ game, side }) => game.captured
    .filter(piece => piece.side === side && isRevivalSquareAvailable(game, side, piece.id))
    .map(piece => ({ kind: 'captured', pieceId: piece.id })),
  noTargetsReason: ({ game, side }) => game.captured.some(piece => piece.side === side)
    ? 'All original revival squares are occupied.'
    : 'There are no captured pieces to revive.',
  apply: ({ game, side, target, operations, config }) => operations.revive(game, side, target.pieceId, config.revivalPenalty)
};
