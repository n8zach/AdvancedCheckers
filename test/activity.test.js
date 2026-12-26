import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createGame, applyMove } from '../src/engine.js';
import { cardUnavailableReason, targetRejection, moveSnapshot, moveMessages } from '../src/activity.js';

const piece = (id, side, row, col, powers = {}, king = false) => ({ id, side, row, col, powers, king });

test('card rejection messages explain target restrictions and affordability', () => {
  const game = createGame();
  game.players.dark.wallet = 5;
  assert.match(targetRejection('dark', 'nudge', piece('x', 'dark', 0, 1, { nudge: true })), /pieces with Nudge/);
  assert.match(targetRejection('dark', 'insta-king', piece('x', 'dark', 0, 1, {}, true)), /king/);
  assert.match(targetRejection('dark', 'brain wash', piece('x', 'light', 0, 1, { wall: true })), /walled/);
  assert.match(targetRejection('dark', 'nudge', piece('x', 'light', 0, 1)), /your pieces/);
  assert.match(cardUnavailableReason(game, 'dark', { name: 'nudge', cost: 6 }, 'playing'), /Not enough points/);
  game.pieces.filter(p => p.side === 'dark').forEach(p => { p.powers.nudge = true; });
  assert.match(cardUnavailableReason(game, 'dark', { name: 'nudge', cost: 1 }, 'playing'), /pieces with Nudge/);
});

test('move activity distinguishes capture, armor, nudge and promotion', () => {
  for (const [side, armor] of [['dark', false], ['light', false], ['dark', true]]) {
    const game = createGame();
    game.turn = side;
    game.pieces = side === 'dark'
      ? [piece('m', 'dark', 2, 1), piece('target', 'light', 3, 2, armor ? { armor: 1 } : {}), piece('other', 'light', 7, 0)]
      : [piece('m', 'light', 5, 0), piece('target', 'dark', 4, 1), piece('other', 'dark', 0, 1)];
    const move = { pieceId: 'm', row: side === 'dark' ? 4 : 3, col: side === 'dark' ? 3 : 2, kind: 'capture', captureId: 'target' };
    const before = moveSnapshot(game, move);
    applyMove(game, move.pieceId, move.row, move.col, move.kind);
    const messages = moveMessages(game, side, move, before).join(' ');
    assert.match(messages, armor ? /armor absorbed/ : side === 'dark' ? /You captured a piece/ : /Your piece was captured/);
  }
  const game = createGame();
  game.pieces = [piece('m', 'dark', 5, 0, { nudge: true }), piece('other', 'light', 4, 7)];
  const move = { pieceId: 'm', row: 7, col: 0, kind: 'nudge' };
  const before = moveSnapshot(game, move);
  applyMove(game, move.pieceId, move.row, move.col, move.kind);
  assert.match(moveMessages(game, 'dark', move, before).join(' '), /using Nudge.*became a king/);
});

for (const size of [6, 8]) test(`${size}x${size} board places dark below light and maps moves and card targets correctly`, async () => {
  class Element {
    constructor(id = '') {
      this.id = id;
      this.children = [];
      this.attributes = {};
      this.listeners = {};
      this.style = {};
      this.classList = { values: new Set(), add(name) { this.values.add(name); }, contains(name) { return this.values.has(name); } };
      this.scrollTop = 0;
      this.clientHeight = 40;
    }
    get scrollHeight() { return this.children.length * 20; }
    append(...children) { this.children.push(...children); }
    replaceChildren(...children) { this.children = children; }
    setAttribute(name, value) { this.attributes[name] = value; }
    addEventListener(name, callback) { this.listeners[name] = callback; }
    click() { if (!this.disabled) this.listeners.click?.(); }
  }
  const ids = ['activity-log', 'notice', 'rewards', 'record', 'turn-label', 'turn-indicator', 'end-jump',
    'draw', 'new-game', 'board', 'human-info', 'computer-info', 'human-deck', 'computer-deck',
    'human-hand', 'computer-hand', 'debug-output', 'instruction', 'settings-form', 'settings-toggle',
    'debug-toggle', 'settings', 'debug'];
  const elements = Object.fromEntries(ids.map(id => [id, new Element(id)]));
  elements['settings-form'].elements = { mandatoryCapture: {}, multiJump: {}, size: {}, computerDifficulty: {} };
  const csv = await readFile(new URL('../data/cards.csv', import.meta.url), 'utf8');
  const saved = {
    settings: { size, mandatoryCapture: false, multiJump: true, computerMayOfferDraw: false, computerDifficulty: size === 6 ? 'randumb' : 'normal' },
    stats: { wins: 0, losses: 0, draws: 0 },
    players: {
      dark: { deck: ['nudge', 'nudge'], wallet: 10, bankerPurchases: 0 },
      light: { deck: ['nudge'], wallet: 10, bankerPurchases: 0 }
    }
  };
  const originals = { document: globalThis.document, fetch: globalThis.fetch, localStorage: globalThis.localStorage, setTimeout: globalThis.setTimeout };
  const originalRandom = Math.random;
  const timers = [];
  globalThis.document = { getElementById: id => elements[id], createElement: () => new Element() };
  globalThis.fetch = async () => ({ ok: true, text: async () => csv });
  globalThis.localStorage = { getItem: () => JSON.stringify(saved), setItem() {} };
  globalThis.setTimeout = callback => { timers.push(callback); };
  let randomCalls = 0;
  Math.random = () => { randomCalls++; return 0; };
  try {
    await import(`../src/app.js?board-size=${size}`);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(elements['settings-form'].elements.computerDifficulty.value, size === 6 ? 'randumb' : 'medium');
    const clickCard = () => elements['human-hand'].children[0].click();
    const square = (row, col) => elements.board.children[(size - 1 - row) * size + size - 1 - col];
    const clickSquare = (row, col) => square(row, col).click();
    assert.equal(elements.board.children[0].attributes['aria-label'], `Row ${size}, column ${size}`);
    assert.match(elements.board.children[1].attributes['aria-label'], /light man/);
    assert.match(elements.board.children[size * size - 2].attributes['aria-label'], /dark man/);
    clickCard();
    assert.ok(square(0, 1).classList.contains('destination'));
    assert.ok(!square(size - 1, 0).classList.contains('destination'));
    clickSquare(0, 1);
    clickCard();
    clickSquare(0, 1);
    const state = JSON.parse(elements['debug-output'].textContent);
    assert.equal(state.game.players.dark.wallet, 9);
    assert.equal(state.game.pieces.find(piece => piece.row === 0 && piece.col === 1).powers.nudge, true);
    assert.deepEqual(state.piles.dark.hand, ['nudge']);
    assert.deepEqual(state.piles.dark.discard, ['nudge']);
    const messages = () => elements['activity-log'].children.map(entry => entry.textContent);
    assert.ok(messages().some(message => message.includes('You applied Nudge')));
    assert.ok(messages().some(message => message.includes("Nudge can't be applied to pieces with Nudge")));
    clickCard();
    const [fromRow, fromCol, toRow, toCol] = size === 8 ? [2, 1, 3, 0] : [1, 0, 2, 1];
    clickSquare(fromRow, fromCol);
    assert.ok(square(toRow, toCol).classList.contains('destination'));
    clickSquare(toRow, toCol);
    const afterMove = JSON.parse(elements['debug-output'].textContent);
    assert.ok(afterMove.game.pieces.some(piece => piece.side === 'dark' && piece.row === toRow && piece.col === toCol));
    assert.ok(messages().some(message => message.startsWith('You moved')));
    assert.equal(timers.length, 1);
    randomCalls = 0;
    timers.shift()();
    assert.equal(randomCalls > 0, size === 6);
    for (let count = 0; timers.length && count < 10; count++) timers.shift()();
    assert.ok(messages().some(message => message.startsWith('Computer moved')));
    const afterComputer = JSON.parse(elements['debug-output'].textContent);
    assert.equal(afterComputer.game.turn, 'dark');
    assert.equal(afterComputer.piles.light.pendingDraws, 0);
  } finally {
    Object.assign(globalThis, originals);
    Math.random = originalRandom;
  }
});
