import { playerTargets } from './helpers.js';

export default {
  name: 'banker',
  targetKind: 'player',
  targets: playerTargets,
  basePrice: config => config.bankerInitialPrice,
  purchasePrice: (purchases, config) => config.bankerInitialPrice * config.bankerPriceMultiplier ** purchases,
  onPurchase: player => { player.bankerPurchases++; },
  apply: ({ game, side, operations }) => operations.applyPlayerPower(game, side, 'banker'),
  power: {
    scope: 'player', key: 'banker',
    set(player) { player.powers.banker = true; },
    hooks: {
      points(event) { event.amount *= 2; }
    }
  }
};
