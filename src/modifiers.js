import { powerDefinition } from './card-effects/index.js';

const sameBinding = (a, b) => a.scope === b.scope && a.owner === b.owner && a.key === b.key;

function activeBindings(game) {
  const bindings = [];
  const collect = (scope, owner, state) => {
    for (const key of Object.keys(state.powers || {})) {
      if (state.powers[key] && powerDefinition(scope, key)?.hooks) bindings.push({ scope, owner, key, state });
    }
  };
  collect('game', null, game);
  for (const side of ['dark', 'light']) collect('player', side, game.players[side]);
  for (const piece of game.pieces) collect('piece', piece.id, piece);
  return bindings;
}

export function updateModifierOrder(game, added) {
  const active = activeBindings(game);
  game.modifierOrder = (game.modifierOrder || []).filter(entry => active.some(binding => sameBinding(entry, binding)));
  for (const binding of active) {
    if (added && sameBinding(binding, added)) continue;
    if (!game.modifierOrder.some(entry => sameBinding(entry, binding))) {
      game.modifierOrder.push({ scope: binding.scope, owner: binding.owner, key: binding.key });
    }
  }
  if (added && active.some(binding => sameBinding(binding, added)) && !game.modifierOrder.some(entry => sameBinding(entry, added))) {
    game.modifierOrder.push(added);
  }
}

export function runModifierHooks(game, hook, event, owners = []) {
  const order = game.modifierOrder || [];
  const bindings = activeBindings(game)
    .filter(binding => binding.scope === 'game' || owners.some(owner => owner.scope === binding.scope && owner.owner === binding.owner))
    .map((binding, index) => {
      const position = order.findIndex(entry => sameBinding(entry, binding));
      return { binding, index, position: position < 0 ? Infinity : position };
    })
    .sort((a, b) => a.position - b.position || a.index - b.index);
  for (const { binding } of bindings) {
    powerDefinition(binding.scope, binding.key).hooks[hook]?.(event, binding.state);
  }
  return event;
}
