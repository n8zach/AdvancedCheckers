import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createGame, applyGamePower, applyMove, applyPower, awardPoints, revive } from '../src/engine.js';
import { applyCard, targets } from '../src/effects.js';
import { cardDefinition, registerCard } from '../src/card-effects/index.js';
import { parseCards, purchasePrice, recordPurchase } from '../src/cards.js';

const piece = (id, side, row, col, powers = {}, king = false) => ({ id, side, row, col, powers, king });
const play = (game, name, pieceId, extra = {}) => applyCard(game, 'dark', { name, cost: 0 }, { kind: pieceId ? 'piece' : 'player', pieceId, ...extra });

function position() {
  const game = createGame();
  game.players.dark.wallet = 10;
  game.pieces = [piece('own', 'dark', 2, 1), piece('enemy', 'light', 5, 0), piece('other', 'light', 7, 0)];
  return game;
}

test('every CSV card has its own registered behavior', async () => {
  const cards = parseCards(await readFile(new URL('../data/cards.csv', import.meta.url), 'utf8'));
  for (const card of cards) {
    const definition = cardDefinition(card.name);
    assert.ok(definition, card.name);
    assert.equal(typeof definition.targets, 'function');
    assert.equal(typeof definition.apply, 'function');
  }
});

test('piece card modules apply their effects without changing unrelated rules', () => {
  for (const [name, power, value] of [['nudge', 'nudge', true], ['add armor', 'armor', 1], ['wall off', 'wall', true], ['bomb carcass', 'bomb', 1]]) {
    const game = position();
    play(game, name, 'own');
    assert.equal(game.pieces[0].powers[power], value, name);
  }
  const game = position();
  play(game, 'insta-king', 'own');
  assert.equal(game.pieces[0].king, true);
  play(game, 'brain wash', 'enemy');
  assert.equal(game.pieces.find(item => item.id === 'enemy').side, 'dark');
  play(game, 'retreat', 'own', { row: 0, col: 1 });
  assert.deepEqual([game.pieces[0].row, game.pieces[0].col], [0, 1]);
  game.captured.push(piece('dark-2', 'dark', 4, 3));
  applyCard(game, 'dark', { name: 'revival', cost: 0 }, { kind: 'captured', pieceId: 'dark-2' });
  assert.ok(game.pieces.some(item => item.id === 'dark-2'));
});

test('player card modules preserve rewards, promotion and purchase escalation', () => {
  const game = position();
  play(game, 'banker');
  play(game, 'stock pile');
  assert.equal(game.players.dark.wallet, 14);
  play(game, 'king formula');
  game.pieces[0].row = 2;
  game.pieces[0].col = 1;
  game.pieces[1].row = 3;
  game.pieces[1].col = 2;
  applyMove(game, 'own', 4, 3, 'capture');
  assert.equal(game.players.dark.wallet, 16);
  assert.equal(game.pieces.find(item => item.id === 'own').king, true);
  const banker = { name: 'banker', price: 7 };
  const player = { bankerPurchases: 0 };
  assert.equal(purchasePrice(banker, player.bankerPurchases), 7);
  recordPurchase(banker, player);
  assert.equal(purchasePrice(banker, player.bankerPurchases), 14);
  recordPurchase({ name: 'nudge' }, player);
  assert.equal(player.bankerPurchases, 1);
});

test('game and player modifiers run in application order and expire with the game', () => {
  const key = 'test-order-bonus';
  registerCard({
    name: key, targetKind: 'player',
    targets: () => [{ kind: 'player' }],
    apply: ({ game, operations }) => operations.applyGamePower(game, key),
    power: {
      scope: 'game', key,
      set(game, value) { if (value) game.powers[key] = true; else delete game.powers[key]; },
      hooks: { points(event) { event.amount += 1; } }
    }
  });
  for (const [first, second, expected] of [['banker', key, 3], [key, 'banker', 4]]) {
    const game = position();
    game.players.dark.wallet = 0;
    play(game, first);
    play(game, second);
    awardPoints(game, 'dark', 1);
    assert.equal(game.players.dark.wallet, expected);
    assert.deepEqual(game.modifierOrder.map(entry => entry.key), [first, second]);
    applyGamePower(game, key, false);
    assert.ok(!game.modifierOrder.some(entry => entry.key === key));
    applyGamePower(game, key);
    assert.equal(game.modifierOrder.at(-1).key, key);
  }
  const fresh = createGame();
  awardPoints(fresh, 'dark', 1);
  assert.equal(fresh.players.dark.wallet, 1);
  assert.deepEqual(fresh.modifierOrder, []);
});

test('piece modifiers follow brainwashing, then expire on capture and revival', () => {
  const game = position();
  game.pieces.find(item => item.id === 'enemy').id = 'light-1';
  game.pieces.find(item => item.id === 'light-1').col = 2;
  applyPower(game, 'light-1', 'nudge');
  play(game, 'brain wash', 'light-1');
  assert.ok(game.modifierOrder.some(entry => entry.owner === 'light-1' && entry.key === 'nudge'));
  assert.equal(game.pieces.find(item => item.id === 'light-1').powers.nudge, true);
  game.turn = 'light';
  const attacker = game.pieces.find(item => item.id === 'other');
  attacker.row = 6;
  attacker.col = 1;
  applyMove(game, 'other', 4, 3, 'capture');
  assert.ok(!game.modifierOrder.some(entry => entry.owner === 'light-1'));
  revive(game, 'dark', 'light-1', 0);
  assert.deepEqual(game.pieces.find(item => item.id === 'light-1').powers, {});
  assert.ok(!game.modifierOrder.some(entry => entry.owner === 'light-1'));
});

test('armor prevents bomb detonation regardless of application order', () => {
  for (const order of [['armor', 'bomb'], ['bomb', 'armor']]) {
    const game = position();
    const target = game.pieces.find(item => item.id === 'enemy');
    target.row = 3;
    target.col = 2;
    for (const power of order) applyPower(game, target.id, power, 1);
    applyMove(game, 'own', 4, 3, 'capture');
    assert.equal(game.players.dark.wallet, 10);
    assert.ok(game.pieces.some(item => item.id === 'enemy'));
    assert.equal(target.powers.armor, undefined);
    assert.equal(target.powers.bomb, 1);
  }
});

test('card-specific restrictions still reject without spending', () => {
  const game = position();
  play(game, 'nudge', 'own');
  const before = structuredClone(game);
  assert.deepEqual(targets(game, 'dark', 'nudge'), []);
  assert.throws(() => applyCard(game, 'dark', { name: 'nudge', cost: 1 }, { kind: 'piece', pieceId: 'own' }), /Invalid card target/);
  assert.deepEqual(game, before);
});

test('invalid destination and unplaceable revival fail before payment', () => {
  const game = position();
  const before = structuredClone(game);
  assert.throws(() => applyCard(game, 'dark', { name: 'retreat', cost: 1 }, { kind: 'piece', pieceId: 'own', row: 3, col: 0 }), /Invalid retreat square/);
  assert.deepEqual(game, before);

  const full = createGame({ size: 6 });
  full.pieces = [];
  for (let row = 0; row < full.size; row++) {
    for (let col = 0; col < full.size; col++) {
      if ((row + col) % 2) full.pieces.push(piece(`${row}-${col}`, 'dark', row, col));
    }
  }
  full.players.dark.wallet = 3;
  full.captured.push(piece('dark-1', 'dark', 4, 3));
  const snapshot = structuredClone(full);
  assert.deepEqual(targets(full, 'dark', 'revival'), []);
  assert.throws(() => applyCard(full, 'dark', { name: 'revival', cost: 2 }, { kind: 'captured', pieceId: 'dark-1' }), /Invalid card target/);
  assert.deepEqual(full, snapshot);
});
