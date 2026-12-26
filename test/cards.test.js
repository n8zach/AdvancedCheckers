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

test('optional local artwork metadata supports future cards and rejects invalid paths', async () => {
  const csv = await readFile(new URL('../data/cards.csv', import.meta.url), 'utf8');
  const rows = csv.trim().split(/\r?\n/);
  rows[1] = rows[1].replace(',nudge,', ',future card,').replace('data/card-art/nudge.svg', 'data/card-art/future-card.webp');
  rows[2] = rows[2].replace('data/card-art/retreat.svg', '');
  const cards = parseCards(rows.join('\n'));
  assert.equal(cards.find(card => card.name === 'future card').artwork, 'data/card-art/future-card.webp');
  assert.equal(cards.find(card => card.name === 'retreat').artwork, '');
  rows[1] = rows[1].replace('data/card-art/future-card.webp', '../outside.png');
  assert.throws(() => parseCards(rows.join('\n')), /Invalid artwork path/);
});
