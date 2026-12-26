// The generic 16×16 fallback is used when a card has no usable image.
const colors = Object.freeze({ s: '#68788e', c: '#b7d9e8', y: '#f5d76e' });

const fallback = [
  '................', '....ssssssss....', '...sccccccccs...', '..sc........cs..',
  '..sc..yyyy..cs..', '..sc.y....y.cs..', '..sc......y.cs..', '..sc....yy..cs..',
  '..sc....y...cs..', '..sc........cs..', '..sc....y...cs..', '..sc........cs..',
  '...sccccccccs...', '....ssssssss....', '................', '................'
];

export function cardArtwork() {
  const pixels = fallback.flatMap((row, y) => Array.from(row, (color, x) =>
    color === '.' ? '' : `<rect x="${x}" y="${y}" width="1" height="1" fill="${colors[color]}"/>`
  )).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" role="img" aria-label="Unknown card artwork" shape-rendering="crispEdges"><rect width="16" height="16" fill="#26354a"/>${pixels}</svg>`;
}
