import { playerTargets } from './helpers.js';

export default {
  name: 'king formula',
  targetKind: 'player',
  targets: playerTargets,
  apply: ({ game, side, operations }) => operations.applyPlayerPower(game, side, 'kingFormula'),
  power: {
    scope: 'player', key: 'kingFormula',
    set(player) { player.powers.kingFormula = true; },
    hooks: {
      promotion(event) { if (event.move.kind === 'capture') event.promote = true; }
    }
  }
};
