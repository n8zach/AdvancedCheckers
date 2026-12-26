import { cardDefinition } from './card-effects/index.js';

export const CARD_CONFIG = Object.freeze({
  handSize: 2,
  offerCount: 3,
  bankerInitialPrice: 7,
  bankerPriceMultiplier: 2
});

export function parseCSV(text) {
  const rows = [];
  let row = [], field = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field.trim()); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field.trim()); rows.push(row); row = []; field = '';
    } else field += c;
  }
  if (quoted) throw new Error('Unclosed quoted field in card CSV.');
  if (field || row.length) { row.push(field.trim()); rows.push(row); }
  return rows;
}

export function parseCards(text) {
  const rows = parseCSV(text);
  const header = rows.shift()?.map(value => value.toLowerCase().replace(/^\uFEFF/, ''));
  const required = ['game level', 'name', 'effects', 'target interaction rules', 'purchase prices', 'play costs', 'intro deck quantities', 'appearance/drop-rates'];
  if (!header || required.some(name => !header.includes(name))) throw new Error('Card CSV is missing required columns.');
  const index = Object.fromEntries(required.map(name => [name, header.indexOf(name)]));
  const cards = rows.filter(row => row[index.name] && row[index.name].toLowerCase() !== 'immortal').map(row => {
    const name = row[index.name].trim().toLowerCase();
    const number = (column, fallback = 0) => {
      const value = row[index[column]]?.trim();
      if (!value) return fallback;
      const parsed = Number(value);
      if (!Number.isFinite(parsed) || parsed < 0) throw new Error(`Invalid ${column} for ${name}.`);
      return parsed;
    };
    const price = cardDefinition(name)?.basePrice?.(CARD_CONFIG) ?? number('purchase prices');
    const artworkIndex = header.indexOf('artwork');
    const artwork = artworkIndex < 0 ? '' : (row[artworkIndex] || '').trim();
    if (artwork && !/^data\/card-art\/[a-z0-9][a-z0-9_-]*\.(?:png|webp|jpe?g|svg)$/i.test(artwork)) throw new Error(`Invalid artwork path for ${name}.`);
    return { name, level: row[index['game level']]?.toLowerCase(), effect: row[index.effects], interaction: row[index['target interaction rules']], price, cost: number('play costs'), quantity: number('intro deck quantities'), weight: number('appearance/drop-rates'), artwork };
  });
  if (new Set(cards.map(card => card.name)).size !== cards.length) throw new Error('Card CSV contains duplicate names.');
  if (cards.reduce((sum, card) => sum + card.weight, 0) !== 100) throw new Error('Card offer weights must sum to 100.');
  if (cards.filter(card => card.level === 'intro').reduce((sum, card) => sum + card.quantity, 0) === 0) throw new Error('Card CSV has no intro deck.');
  return cards;
}

export function shuffle(items, random = Math.random) {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

export function introDeck(cards) {
  return cards.filter(card => card.level === 'intro').flatMap(card => Array.from({ length: card.quantity }, () => card.name));
}

export function offers(cards, count = CARD_CONFIG.offerCount, random = Math.random) {
  const pool = cards.filter(card => card.weight > 0);
  const result = [];
  while (pool.length && result.length < count) {
    const total = pool.reduce((sum, card) => sum + card.weight, 0);
    let value = random() * total;
    let index = 0;
    while (index < pool.length - 1 && value >= pool[index].weight) value -= pool[index++].weight;
    result.push(pool.splice(index, 1)[0]);
  }
  return result;
}

export function purchasePrice(card, bankerPurchases) {
  return cardDefinition(card.name)?.purchasePrice?.(bankerPurchases, CARD_CONFIG) ?? card.price;
}

export function recordPurchase(card, player) {
  cardDefinition(card.name)?.onPurchase?.(player);
}
