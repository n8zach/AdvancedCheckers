import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseCards, parseCSV, introDeck, offers, purchasePrice } from '../src/cards.js';

test('supplied CSV produces the intended intro deck and valid weighted offers', async () => {
  const cards = parseCards(await readFile(new URL('../data/cards.csv', import.meta.url), 'utf8'));
  assert.equal(introDeck(cards).length, 11);
  assert.equal(cards.some(card => card.name === 'immortal'), false);
  assert.equal(cards.find(card => card.name === 'banker').cost, 2);
  const selected = offers(cards, 3, () => 0);
  assert.equal(new Set(selected.map(card => card.name)).size, 3);
  assert.equal(purchasePrice(cards.find(card => card.name === 'banker'), 2), 28);
});

test('CSV supports quoted commas and rejects malformed quoted fields', () => {
  assert.deepEqual(parseCSV('name,effect\r\nx,"one, two"\r\n'), [['name', 'effect'], ['x', 'one, two']]);
  assert.throws(() => parseCSV('x,"unterminated'), /Unclosed/);
});
