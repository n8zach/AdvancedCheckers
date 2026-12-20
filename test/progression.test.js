import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newProgress, startHands, playFromHand, drawReplacements, finishGame } from '../src/progression.js';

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

test('loss resets both players while draws preserve progress', () => {
  const progress = newProgress(cards);
  progress.players.dark.wallet = 9;
  progress.players.light.deck.push('one');
  progress.players.light.bankerPurchases = 2;
  finishGame(progress, cards, 'draw');
  assert.equal(progress.players.dark.wallet, 9);
  assert.equal(progress.players.light.deck.length, 5);
  finishGame(progress, cards, 'light');
  assert.equal(progress.players.dark.wallet, 0);
  assert.equal(progress.players.light.deck.length, 4);
  assert.equal(progress.players.light.bankerPurchases, 2);
  assert.deepEqual(progress.stats, { wins: 0, losses: 1, draws: 1 });
});
