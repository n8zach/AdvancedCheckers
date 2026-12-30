import { CARD_CONFIG, introDeck, shuffle } from './cards.js';
import { DIFFICULTY_NAMES } from './computer-strategy.js';

export const CONFIG = Object.freeze({
  storageKey: 'advanced-checkers-v1',
  initialWallet: 0,
  captureReward: 1,
  sizes: [6, 8],
  defaults: Object.freeze({ size: 8, mandatoryCapture: false, multiJump: true, computerMayOfferDraw: false, computerDifficulty: 'medium', autoAdvanceDifficulty: false })
});

export function newProgress(cards) {
  const deck = introDeck(cards);
  return {
    settings: { ...CONFIG.defaults },
    stats: { wins: 0, losses: 0, draws: 0 },
    runStatsVersion: 1,
    difficultyLevel: 1,
    winStreak: 0,
    matchInProgress: false,
    currentMatch: null,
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
  if (saved.settings.autoAdvanceDifficulty === undefined) saved.settings.autoAdvanceDifficulty = false;
  if (saved.difficultyLevel === undefined) saved.difficultyLevel = 1;
  if (saved.winStreak === undefined) saved.winStreak = 0;
  if (saved.matchInProgress === undefined) saved.matchInProgress = false;
  if (saved.currentMatch === undefined) saved.currentMatch = null;
  for (const side of ['dark', 'light']) {
    const player = saved.players[side];
    if (!player || !Array.isArray(player.deck) || player.deck.some(name => !names.has(name)) || !Number.isFinite(player.wallet) || player.wallet < 0 || !Number.isInteger(player.bankerPurchases) || player.bankerPurchases < 0) throw new Error(`Saved ${side} progress is invalid or references missing cards.`);
  }
  if (!CONFIG.sizes.includes(saved.settings.size) || !DIFFICULTY_NAMES.includes(saved.settings.computerDifficulty) || ['mandatoryCapture', 'multiJump', 'computerMayOfferDraw', 'autoAdvanceDifficulty'].some(key => typeof saved.settings[key] !== 'boolean') || !Number.isSafeInteger(saved.difficultyLevel) || saved.difficultyLevel < 1 || !Number.isInteger(saved.winStreak) || saved.winStreak < 0 || saved.winStreak > 4 || typeof saved.matchInProgress !== 'boolean') throw new Error('Saved settings or statistics are invalid.');
  if (saved.currentMatch !== null) {
    const { game, piles, computerDifficulty, computerLevel } = saved.currentMatch;
    if (!game || !CONFIG.sizes.includes(game.size) || !['dark', 'light'].includes(game.turn) || game.winner ||
        !Array.isArray(game.pieces) || !Array.isArray(game.captured) || !Array.isArray(game.modifierOrder) ||
        !game.players || !game.powers || !DIFFICULTY_NAMES.includes(computerDifficulty) ||
        (computerLevel !== null && (!Number.isSafeInteger(computerLevel) || computerLevel < 1)) ||
        ['dark', 'light'].some(side => {
          const player = game.players[side];
          const pile = piles?.[side];
          return !player || player.wallet !== saved.players[side].wallet || !player.powers || !pile ||
            ['draw', 'hand', 'discard'].some(key => !Array.isArray(pile[key]) || pile[key].some(name => !names.has(name))) ||
            !Number.isInteger(pile.pendingDraws) || pile.pendingDraws < 0;
        })) throw new Error('Saved computer match is invalid or references missing cards.');
  }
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
  let walletLost = 0;
  let advanced = false;
  if (result === 'dark') {
    progress.stats.wins++;
    progress.players.light.bankerPurchases = 0;
    if (progress.settings.autoAdvanceDifficulty && ++progress.winStreak === 5) {
      progress.difficultyLevel++;
      progress.winStreak = 0;
      advanced = true;
    }
  } else if (result === 'light') {
    progress.stats.losses++;
    const wallet = progress.players.dark.wallet;
    walletLost = wallet > 0 ? Math.min(wallet, Math.max(1, Math.floor(wallet * 0.2))) : 0;
    progress.players.dark.wallet -= walletLost;
    progress.winStreak = 0;
  } else if (result === 'draw') progress.stats.draws++;
  else throw new Error('Unknown game result.');
  progress.matchInProgress = false;
  progress.currentMatch = null;
  return { walletLost, advanced };
}
