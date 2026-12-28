import { CARD_CONFIG, introDeck, shuffle } from './cards.js';
import { DIFFICULTY_NAMES } from './computer-strategy.js';

export const CONFIG = Object.freeze({
  storageKey: 'advanced-checkers-v1',
  initialWallet: 0,
  captureReward: 1,
  sizes: [6, 8],
  defaults: Object.freeze({ size: 8, mandatoryCapture: false, multiJump: true, computerMayOfferDraw: false, computerDifficulty: 'medium' })
});

export function newProgress(cards) {
  const deck = introDeck(cards);
  return {
    settings: { ...CONFIG.defaults },
    stats: { wins: 0, losses: 0, draws: 0 },
    runStatsVersion: 1,
    players: Object.fromEntries(['dark', 'light'].map(side => [side, { deck: [...deck], wallet: CONFIG.initialWallet, bankerPurchases: 0 }]))
  };
}

export function loadProgress(storage, cards) {
  const fresh = newProgress(cards);
  const raw = storage.getItem(CONFIG.storageKey);
  if (!raw) return fresh;
  const saved = JSON.parse(raw);
  const names = new Set(cards.map(card => card.name));
  if (!saved.players || !saved.stats || !saved.settings) throw new Error('Saved progress has an invalid format.');
  if (['wins', 'losses', 'draws'].some(key => !Number.isInteger(saved.stats[key]) || saved.stats[key] < 0)) throw new Error('Saved settings or statistics are invalid.');
  if (saved.runStatsVersion === undefined) {
    saved.stats = { wins: 0, losses: 0, draws: 0 };
    saved.runStatsVersion = 1;
  } else if (saved.runStatsVersion !== 1) throw new Error('Saved run statistics version is unsupported.');
  if (saved.settings.computerDifficulty === undefined) saved.settings.computerDifficulty = CONFIG.defaults.computerDifficulty;
  if (saved.settings.computerDifficulty === 'normal') saved.settings.computerDifficulty = 'medium';
  for (const side of ['dark', 'light']) {
    const player = saved.players[side];
    if (!player || !Array.isArray(player.deck) || player.deck.some(name => !names.has(name)) || !Number.isFinite(player.wallet) || player.wallet < 0 || !Number.isInteger(player.bankerPurchases) || player.bankerPurchases < 0) throw new Error(`Saved ${side} progress is invalid or references missing cards.`);
  }
  if (!CONFIG.sizes.includes(saved.settings.size) || !DIFFICULTY_NAMES.includes(saved.settings.computerDifficulty) || ['mandatoryCapture', 'multiJump', 'computerMayOfferDraw'].some(key => typeof saved.settings[key] !== 'boolean')) throw new Error('Saved settings or statistics are invalid.');
  return saved;
}

export function saveProgress(storage, progress) {
  storage.setItem(CONFIG.storageKey, JSON.stringify(progress));
}

export function startHands(progress, random = Math.random) {
  return Object.fromEntries(['dark', 'light'].map(side => {
    const draw = shuffle(progress.players[side].deck, random);
    return [side, { draw, hand: draw.splice(0, CARD_CONFIG.handSize), discard: [], pendingDraws: 0 }];
  }));
}

export function playFromHand(piles, index) {
  const [card] = piles.hand.splice(index, 1);
  if (card === undefined) throw new Error('Card is not in hand.');
  piles.discard.push(card);
  piles.pendingDraws++;
  return card;
}

export function drawReplacements(piles) {
  while (piles.pendingDraws > 0) {
    if (piles.draw.length) piles.hand.push(piles.draw.shift());
    piles.pendingDraws--;
  }
}

export function finishGame(progress, cards, result) {
  if (result === 'dark') {
    progress.stats.wins++;
    progress.players.light.bankerPurchases = 0;
  }
  else if (result === 'light') {
    progress.stats.losses++;
    const deck = introDeck(cards);
    for (const side of ['dark', 'light']) {
      progress.players[side].deck = [...deck];
      progress.players[side].wallet = CONFIG.initialWallet;
    }
    progress.players.dark.bankerPurchases = 0;
  } else if (result === 'draw') progress.stats.draws++;
  else throw new Error('Unknown game result.');
}
