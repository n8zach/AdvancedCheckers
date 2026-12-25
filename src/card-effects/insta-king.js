import { pieceTargets } from './helpers.js';

export default {
  name: 'insta-king',
  targetKind: 'piece',
  targets: context => pieceTargets(context, context.side, piece => !piece.king),
  noTargetsReason: "Insta-king can't be applied to kings or walled pieces; no eligible target is available.",
  targetReason: piece => piece.king ? "Insta-king can't be applied to a king." : '',
  apply: ({ piece }) => { piece.king = true; }
};
