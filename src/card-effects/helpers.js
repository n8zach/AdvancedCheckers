export const otherSide = side => side === 'dark' ? 'light' : 'dark';
export const playerTargets = () => [{ kind: 'player' }];

export function pieceTargets(context, side, predicate = () => true) {
  return context.game.pieces
    .filter(piece => piece.side === side && context.canTarget(piece) && predicate(piece))
    .map(piece => ({ kind: 'piece', pieceId: piece.id }));
}

export function homeSquares(game, side) {
  const row = side === 'dark' ? 0 : game.size - 1;
  return Array.from({ length: game.size }, (_, col) => ({ row, col }))
    .filter(square => (square.row + square.col) % 2 === 1 && !game.pieces.some(piece => piece.row === square.row && piece.col === square.col));
}
