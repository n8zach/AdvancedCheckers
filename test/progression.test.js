import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newProgress, loadProgress, startHands, playFromHand, drawReplacements, finishGame } from '../src/progression.js';

const cards = [{ name: 'one', level: 'intro', quantity: 3 }, { name: 'two', level: 'intro', quantity: 1 }];

test('played cards are replaced only after the move and discards never recycle', () => {
  const progress = newProgress(cards);
  const piles = startHands(progress, () => 0).dark;
  playFromHand(piles, 0);
  playFromHand(piles, 0);
  assert.equal(piles.hand.length, 0);
  drawReplacements(piles);
  assert.equal(piles.hand.length, 2);
  playFromHand(piles, 0);
  drawReplacements(piles);
  assert.equal(piles.hand.length, 1);
  assert.equal(piles.discard.length, 3);
});

test('loss only reduces the human wallet and draws preserve progress', () => {
  const progress = newProgress(cards);
  progress.players.dark.wallet = 9;
  progress.players.dark.deck.push('two');
  progress.players.dark.bankerPurchases = 3;
  progress.players.light.wallet = 17;
  progress.players.light.deck.push('one');
  progress.players.light.bankerPurchases = 2;
  finishGame(progress, cards, 'draw');
  assert.equal(progress.players.dark.wallet, 9);
  assert.equal(progress.players.light.deck.length, 5);
  assert.deepEqual(finishGame(progress, cards, 'light'), { walletLost: 1, advanced: false });
  assert.equal(progress.players.dark.wallet, 8);
  assert.equal(progress.players.dark.deck.length, 5);
  assert.equal(progress.players.dark.bankerPurchases, 3);
  assert.equal(progress.players.light.wallet, 17);
  assert.equal(progress.players.light.deck.length, 5);
  assert.equal(progress.players.light.bankerPurchases, 2);
  assert.deepEqual(progress.stats, { wins: 0, losses: 1, draws: 1 });
});

test('loss rounds down, with a minimum of one for a nonempty wallet', () => {
  for (const [wallet, lost] of [[0, 0], [1, 1], [4, 1], [5, 1], [9, 1], [10, 2], [19, 3], [0.5, 0.5]]) {
    const progress = newProgress(cards);
    progress.players.dark.wallet = wallet;
    assert.equal(finishGame(progress, cards, 'light').walletLost, lost);
    assert.equal(progress.players.dark.wallet, wallet - lost);
  }
});

test('auto difficulty advances every five wins, draws preserve streak, losses reset only the streak', () => {
  const progress = newProgress(cards);
  progress.settings.autoAdvanceDifficulty = true;
  for (let i = 0; i < 4; i++) finishGame(progress, cards, 'dark');
  finishGame(progress, cards, 'draw');
  assert.equal(progress.winStreak, 4);
  assert.deepEqual(finishGame(progress, cards, 'dark'), { walletLost: 0, advanced: true });
  assert.equal(progress.difficultyLevel, 2);
  assert.equal(progress.winStreak, 0);
  for (let i = 0; i < 4; i++) finishGame(progress, cards, 'dark');
  finishGame(progress, cards, 'light');
  assert.equal(progress.difficultyLevel, 2);
  assert.equal(progress.winStreak, 0);
  for (let i = 0; i < 5; i++) finishGame(progress, cards, 'dark');
  assert.equal(progress.difficultyLevel, 3);
  progress.difficultyLevel = 20;
  for (let i = 0; i < 5; i++) finishGame(progress, cards, 'dark');
  assert.equal(progress.difficultyLevel, 21);
  progress.settings.autoAdvanceDifficulty = false;
  for (let i = 0; i < 5; i++) finishGame(progress, cards, 'dark');
  assert.equal(progress.difficultyLevel, 21);
});

test('automatic difficulty and unfinished matches survive storage and migrate older saves', () => {
  const progress = newProgress(cards);
  delete progress.settings.autoAdvanceDifficulty;
  delete progress.difficultyLevel;
  delete progress.winStreak;
  delete progress.matchInProgress;
  const storage = { getItem: () => JSON.stringify(progress) };
  const migrated = loadProgress(storage, cards);
  assert.equal(migrated.settings.autoAdvanceDifficulty, false);
  assert.equal(migrated.difficultyLevel, 1);
  assert.equal(migrated.winStreak, 0);
  assert.equal(migrated.matchInProgress, false);

  migrated.settings.autoAdvanceDifficulty = true;
  migrated.difficultyLevel = 4;
  migrated.winStreak = 3;
  migrated.matchInProgress = true;
  const restored = loadProgress({ getItem: () => JSON.stringify(migrated) }, cards);
  assert.equal(restored.matchInProgress, true);
  finishGame(restored, cards, 'light');
  assert.equal(restored.matchInProgress, false);
  assert.equal(restored.difficultyLevel, 4);
  assert.equal(restored.winStreak, 0);
  assert.equal(restored.stats.losses, 1);
});

test('run records reset old match-only totals but persist across reloads', () => {
  const legacy = newProgress(cards);
  legacy.stats = { wins: 4, losses: 3, draws: 2 };
  delete legacy.runStatsVersion;
  const oldProgress = loadProgress({ getItem: () => JSON.stringify(legacy) }, cards);
  assert.deepEqual(oldProgress.stats, { wins: 0, losses: 0, draws: 0 });
  assert.equal(oldProgress.runStatsVersion, 1);

  oldProgress.stats.draws = 2;
  const currentProgress = loadProgress({ getItem: () => JSON.stringify(oldProgress) }, cards);
  assert.deepEqual(currentProgress.stats, { wins: 0, losses: 0, draws: 2 });
});
