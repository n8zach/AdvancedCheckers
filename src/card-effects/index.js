import nudge from './nudge.js';
import retreat from './retreat.js';
import revival from './revival.js';
import addArmor from './add-armor.js';
import instaKing from './insta-king.js';
import stockPile from './stock-pile.js';
import wallOff from './wall-off.js';
import brainWash from './brain-wash.js';
import bombCarcass from './bomb-carcass.js';
import kingFormula from './king-formula.js';
import banker from './banker.js';

const byName = new Map();
const byMoveKind = new Map();
const powers = new Map();
const powerCards = new Map();

export function registerCard(card) {
  if (!card.name || typeof card.targets !== 'function' || typeof card.apply !== 'function') throw new Error('Invalid card definition');
  if (byName.has(card.name)) throw new Error(`Duplicate card definition: ${card.name}`);
  if (card.moveKind && byMoveKind.has(card.moveKind)) throw new Error(`Duplicate move kind: ${card.moveKind}`);
  if (card.power) {
    const { scope, key, set } = card.power;
    if (!['piece', 'player', 'game'].includes(scope) || !key || typeof set !== 'function') throw new Error(`Invalid power definition: ${card.name}`);
    if (powers.has(`${scope}:${key}`)) throw new Error(`Duplicate power definition: ${scope}:${key}`);
    powers.set(`${scope}:${key}`, card.power);
    powerCards.set(`${scope}:${key}`, card);
  }
  byName.set(card.name, card);
  if (card.moveKind) byMoveKind.set(card.moveKind, card);
}

for (const card of [nudge, retreat, revival, addArmor, instaKing, stockPile, wallOff, brainWash, bombCarcass, kingFormula, banker]) registerCard(card);

export const cardDefinition = name => byName.get(name);
export const moveDefinition = kind => byMoveKind.get(kind);
export const powerDefinition = (scope, key) => powers.get(`${scope}:${key}`);
export const powerCardDefinition = (scope, key) => powerCards.get(`${scope}:${key}`);
