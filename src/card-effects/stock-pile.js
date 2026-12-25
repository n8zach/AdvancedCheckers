import { playerTargets } from './helpers.js';

export default {
  name: 'stock pile',
  targetKind: 'player',
  targets: playerTargets,
  apply: ({ game, side, operations, config }) => operations.awardPoints(game, side, config.stockPileGain)
};
