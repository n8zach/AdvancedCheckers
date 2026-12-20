import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGame } from '../src/engine.js';
import { applyCard, targets } from '../src/effects.js';
import { playFromHand } from '../src/progression.js';

const piece = (id, side, row, col, powers = {}, king = false) =>
  ({ id, side, row, col, powers, king });

function position(side) {
  const game = createGame();
  const other = side === 'dark' ? 'light' : 'dark';
  game.turn = side;
  game.players[side].wallet = 10;
  game.pieces = [
    piece('eligible', side, 2, 1),
    piece('nudged', side, 2, 3, { nudge: true }),
    piece('king', side, 2, 5, {}, true),
    piece('wall', side, 2, 7, { wall: true }),
    piece('enemy', other, 5, 0),
    piece('enemy-wall', other, 5, 2, { wall: true })
  ];
  return game;
}

for (const side of ['dark', 'light']) {
  test(`${side} card targets follow nudge, king, and wall rules`, () => {
    const game = position(side);
    const ids = name => targets(game, side, name).map(target => target.pieceId);
    assert.deepEqual(ids('nudge'), ['eligible', 'king']);
    assert.deepEqual(ids('insta-king'), ['eligible', 'nudged']);
    for (const name of ['retreat', 'add armor', 'wall off', 'bomb carcass']) {
      assert.deepEqual(ids(name), ['eligible', 'nudged', 'king']);
    }
    assert.deepEqual(ids('brain wash'), ['enemy']);
    assert.deepEqual(targets(game, side, 'stock pile'), [{ kind: 'player' }]);
  });

  test(`${side} rejected plays preserve game, wallet, and hand`, () => {
    const cases = [
      ['nudge', 'nudged'], ['insta-king', 'king'],
      ...['nudge', 'insta-king', 'retreat', 'add armor', 'wall off', 'bomb carcass'].map(name => [name, 'wall']),
      ['brain wash', 'enemy-wall']
    ];
    for (const [name, pieceId] of cases) {
      const game = position(side);
      const piles = { hand: [name], discard: [], pendingDraws: 0 };
      const before = structuredClone({ game, piles });
      assert.throws(() => {
        applyCard(game, side, { name, cost: 1 }, { kind: 'piece', pieceId, row: 0, col: 1 });
        playFromHand(piles, 0);
      }, /Invalid card target/);
      assert.deepEqual({ game, piles }, before);
    }
  });

  test(`${side} can play on eligible targets and armor still stacks`, () => {
    const game = position(side);
    game.pieces[0].powers.armor = 1;
    const piles = { hand: ['add armor'], discard: [], pendingDraws: 0 };
    applyCard(game, side, { name: 'add armor', cost: 2 }, { kind: 'piece', pieceId: 'eligible' });
    playFromHand(piles, 0);
    assert.equal(game.pieces[0].powers.armor, 2);
    assert.equal(game.players[side].wallet, 8);
    assert.deepEqual(piles, { hand: [], discard: ['add armor'], pendingDraws: 1 });
  });

  test(`${side} has no targets when every piece is ineligible`, () => {
    const game = position(side);
    game.pieces = game.pieces.filter(piece => piece.id === 'nudged' || piece.id === 'enemy-wall');
    game.pieces[0].king = true;
    for (const name of ['nudge', 'insta-king', 'brain wash']) {
      assert.deepEqual(targets(game, side, name), []);
    }
  });
}
