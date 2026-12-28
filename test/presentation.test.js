import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createGame, applyMove, applyPlayerPower } from '../src/engine.js';
import { applyCard } from '../src/effects.js';
import { loadPresentation, savePresentation, presentationSnapshot, presentationEvents, resultPresentation, piecePowerIndicators, pieceVisualIndicators, showCaptureFeedback, createWalletDisplay, createSound, PRESENTATION_KEY } from '../src/presentation.js';
import { registerCard } from '../src/card-effects/index.js';

function storage(initial = {}) {
  const data = { ...initial };
  return { getItem: key => data[key] ?? null, setItem: (key, value) => { data[key] = value; } };
}

test('result banner is centered over the board', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const css = await readFile(new URL('../src/style.css', import.meta.url), 'utf8');
  assert.match(html, /<div class="board-frame">[\s\S]*?<div class="result-overlay" role="status" aria-live="polite" aria-atomic="true"><div id="game-result"/);
  const frame = css.match(/\.board-frame\s*{([^}]*)}/)?.[1];
  const overlay = css.match(/\.result-overlay\s*{([^}]*)}/)?.[1];
  const banner = css.match(/\.game-result\s*{([^}]*)}/)?.[1];
  assert.match(frame || '', /position:relative/);
  assert.match(overlay || '', /position:absolute/);
  assert.match(overlay || '', /inset:0/);
  assert.match(overlay || '', /place-items:center/);
  assert.match(overlay || '', /pointer-events:none/);
  assert.match(banner || '', /width:min\(90%,520px\)/);
});

test('appearance defaults preserve classic and migrate independently of saved game progress', () => {
  const store = storage({ 'advanced-checkers-v1': '{"old":"progress"}' });
  assert.deepEqual(loadPresentation(store), { skin: 'classic', sound: true, motion: true });
  const preferences = { skin: 'pixel', sound: false, motion: false };
  savePresentation(store, preferences);
  assert.deepEqual(loadPresentation(store), preferences);
  assert.equal(store.getItem('advanced-checkers-v1'), '{"old":"progress"}');
  store.setItem(PRESENTATION_KEY, '{"skin":"invalid","sound":false}');
  assert.deepEqual(loadPresentation(store), { skin: 'classic', sound: false, motion: true });
  store.setItem(PRESENTATION_KEY, '{broken');
  assert.deepEqual(loadPresentation(store), { skin: 'classic', sound: true, motion: true });
});

test('state changes yield distinct events, including repeated armor changes', () => {
  const game = createGame();
  const piece = game.pieces[0];
  const before = presentationSnapshot(game);
  piece.row++;
  piece.king = true;
  piece.powers.armor = 2;
  game.pieces.pop();
  game.turn = 'light';
  game.winner = 'dark';
  assert.deepEqual(presentationEvents(before, game, { type: 'move', kind: 'capture' }).map(event => event.type),
    ['move', 'king', 'armorGain', 'capture', 'turn']);
  const armored = presentationSnapshot(game);
  piece.powers.armor = 1;
  assert.deepEqual(presentationEvents(armored, game).map(event => event.type), ['armorLoss']);
  const damaged = presentationSnapshot(game);
  piece.powers.armor = 2;
  assert.deepEqual(presentationEvents(damaged, game).map(event => event.type), ['armorGain']);
});

test('power moves, revival, player effects and action fallback are presented', () => {
  const game = createGame();
  const before = presentationSnapshot(game);
  game.pieces[0].row += 2;
  assert.equal(presentationEvents(before, game, { type: 'move', kind: 'nudge' })[0].type, 'powerMove');
  const later = presentationSnapshot(game);
  game.pieces.push({ id: 'revived', side: 'dark', row: 3, col: 0, king: false, powers: {} });
  game.players.dark.powers.banker = true;
  assert.deepEqual(presentationEvents(later, game).map(event => event.type), ['revive', 'power']);
  assert.deepEqual(presentationEvents(game, game, { type: 'card' }), [{ type: 'power' }]);
});

test('Retreat produces an origin-aware movement event for local and guest snapshots', () => {
  const game = createGame();
  game.pieces = [
    { id: 'mover', side: 'dark', row: 3, col: 2, king: false, powers: {} },
    { id: 'opponent', side: 'light', row: 6, col: 1, king: false, powers: {} }
  ];
  const before = presentationSnapshot(game);
  applyCard(game, 'dark', { name: 'retreat', cost: 0 }, { kind: 'piece', pieceId: 'mover', row: 0, col: 1 });
  assert.deepEqual(presentationEvents(before, game, { type: 'card' }), [
    { type: 'powerMove', row: 0, col: 1, fromRow: 3, fromCol: 2 }
  ]);
  assert.deepEqual(presentationEvents(before, game), [
    { type: 'move', row: 0, col: 1, fromRow: 3, fromCol: 2 }
  ]);
});

test('capture feedback uses real wallet deltas for local and guest views', () => {
  for (const side of ['dark', 'light']) for (const [powers, banker, wallet, expected] of [
    [{}, false, 0, 1], [{}, true, 0, 2], [{ bomb: 1 }, false, 3, -1],
    [{ bomb: 1 }, false, 0, 0], [{ armor: 1 }, false, 0, null]
  ]) {
    const game = createGame();
    const opponent = side === 'dark' ? 'light' : 'dark';
    const [fromRow, targetRow, toRow] = side === 'dark' ? [2, 3, 4] : [5, 4, 3];
    game.turn = side;
    game.pieces = [
      { id: 'm', side, row: fromRow, col: 1, king: false, powers: {} },
      { id: 'target', side: opponent, row: targetRow, col: 2, king: false, powers },
      { id: 'other', side: opponent, row: side === 'dark' ? 7 : 0, col: 7, king: false, powers: {} }
    ];
    game.players[side].wallet = wallet;
    if (banker) applyPlayerPower(game, side, 'banker');
    const before = presentationSnapshot(game);
    applyMove(game, 'm', toRow, 3, 'capture');
    for (const action of [{ type: 'move', kind: 'capture' }, null]) {
      const events = presentationEvents(before, game, action);
      const capture = events.find(event => event.type === 'capture');
      if (expected === null) assert.equal(capture, undefined);
      else assert.deepEqual(capture, { type: 'capture', row: targetRow, col: 2, side: opponent, walletSide: side, delta: expected });
      assert.equal(events.some(event => event.type === 'walletGain' && event.side === side), expected > 0);
  }
  }
});

test('successive jumps produce independent capture and wallet events', () => {
  const game = createGame();
  game.pieces = [
    { id: 'm', side: 'dark', row: 0, col: 1, king: false, powers: {} },
    { id: 'a', side: 'light', row: 1, col: 2, king: false, powers: {} },
    { id: 'b', side: 'light', row: 3, col: 4, king: false, powers: {} },
    { id: 'c', side: 'light', row: 7, col: 0, king: false, powers: {} }
  ];
  for (const [row, col, capturedRow, capturedCol] of [[2, 3, 1, 2], [4, 5, 3, 4]]) {
    const before = presentationSnapshot(game);
    applyMove(game, 'm', row, col, 'capture');
    const events = presentationEvents(before, game, null);
    assert.deepEqual(events.find(event => event.type === 'capture'), { type: 'capture', row: capturedRow, col: capturedCol, side: 'light', walletSide: 'dark', delta: 1 });
    assert.ok(events.some(event => event.type === 'walletGain' && event.side === 'dark'));
  }
});

test('wallet increases from non-capture actions also trigger a pulse event', () => {
  const game = createGame();
  const before = presentationSnapshot(game);
  game.players.light.wallet += 3;
  assert.ok(presentationEvents(before, game, { type: 'card' }).some(event => event.type === 'walletGain' && event.side === 'light'));
  assert.ok(!presentationEvents(before, game, { type: 'card' }).some(event => event.type === 'capture'));
});

test('capture markers survive overlapping events and use viewer-relative coordinates', () => {
  class Element {
    constructor() { this.children = []; this.style = {}; }
    append(...children) { this.children.push(...children); }
    remove() { this.removed = true; }
  }
  const original = globalThis.document;
  globalThis.document = { createElement: () => new Element() };
  try {
    const layer = new Element();
    const timers = [];
    const schedule = callback => timers.push(callback);
    showCaptureFeedback(layer, { row: 3, col: 2, side: 'light', walletSide: 'dark', delta: 1 }, 8, 'dark', schedule);
    showCaptureFeedback(layer, { row: 3, col: 2, side: 'dark', walletSide: 'light', delta: -1 }, 8, 'light', schedule);
    const [first, second] = layer.children;
    assert.equal(first.style.left, '68.75%');
    assert.equal(first.style.top, '56.25%');
    assert.equal(second.style.left, '31.25%');
    assert.equal(second.style.top, '43.75%');
    assert.equal(first.children[1].textContent, '+1');
    assert.equal(second.children[1].textContent, '-1');
    assert.equal(first.children[1].className, 'capture-amount capture-amount-dark');
    assert.equal(second.children[1].className, 'capture-amount capture-amount-light');
    showCaptureFeedback(layer, { row: 3, col: 2, side: 'dark', walletSide: 'light', delta: 0 }, 8, 'dark', schedule);
    assert.equal(layer.children[2].children[1].textContent, '0');
    assert.equal(layer.children[2].children[1].className, 'capture-amount capture-amount-light');
    showCaptureFeedback(layer, { row: 3, col: 2, side: 'light', walletSide: null, delta: null }, 8, 'light', schedule);
    assert.equal(layer.children[3].children.length, 1);
    timers[0]();
    assert.equal(first.removed, true);
    assert.equal(second.removed, undefined);
  } finally { globalThis.document = original; }
});

test('wallet display restarts a pulse on each increase without restarting on other renders', () => {
  class Element {
    constructor() { this.children = []; this.listeners = {}; this.classList = { remove() {} }; }
    replaceChildren(...children) { this.children = children; }
    addEventListener(name, callback) { this.listeners[name] = callback; }
  }
  const wallet = createWalletDisplay({ createElement: () => new Element() });
  wallet.update(1, ' details', true);
  const first = wallet.element.children[1];
  assert.equal(first.textContent, '1');
  assert.match(first.className, /wallet-increase/);
  wallet.update(1, ' details', false);
  assert.equal(wallet.element.children[1], first);
  wallet.update(2, ' details', true);
  assert.notEqual(wallet.element.children[1], first);
  assert.equal(wallet.element.children[1].textContent, '2');
});

test('outcomes use player perspective and distinct sounds', () => {
  for (const side of ['dark', 'light']) {
    const other = side === 'dark' ? 'light' : 'dark';
    assert.deepEqual(resultPresentation(side, side), { text: 'You won!', sound: 'win' });
    assert.deepEqual(resultPresentation(other, side), { text: 'Your opponent won.', sound: 'loss' });
    assert.deepEqual(resultPresentation('draw', side), { text: 'Match drawn.', sound: 'draw' });
    assert.equal(resultPresentation(other, side, 'The computer').text, 'The computer won.');
  }
});

test('game sounds are distinct and respect the mute preference', () => {
  const original = globalThis.window;
  let enabled = true;
  const frequencies = [];
  class AudioContext {
    state = 'running'; currentTime = 0; destination = {};
    createOscillator() {
      return { frequency: { set value(value) { frequencies.push(value); } }, connect() {}, start() {}, stop() {} };
    }
    createGain() { return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} }; }
  }
  globalThis.window = { AudioContext };
  try {
    const sound = createSound(() => enabled);
    sound.unlock();
    sound.play('coin');
    assert.deepEqual(frequencies, [988, 1319, 1976]);
    for (const type of ['win', 'loss', 'draw']) {
      const start = frequencies.length;
      sound.play(type);
      assert.deepEqual(frequencies.slice(start), { win: [523, 659, 784, 1047], loss: [392, 330, 262], draw: [440, 392] }[type]);
    }
    enabled = false;
    const count = frequencies.length;
    sound.play('coin');
    sound.play('loss');
    assert.equal(frequencies.length, count);
  } finally { globalThis.window = original; }
});

test('power indicators reflect stacked armor, other powers, removal and extensible metadata', () => {
  const powers = { nudge: true, armor: 2, bomb: 1, wall: true, unknownPower: true };
  let indicators = piecePowerIndicators(powers);
  assert.deepEqual(indicators.map(item => item.label), ['Nudge', 'Armor 2', 'Bomb Carcass', 'Wall Off', 'unknown Power']);
  assert.deepEqual(indicators.map(item => item.icon), ['data/power-icons/nudge.svg', 'data/power-icons/armor.svg', 'data/power-icons/bomb.svg', 'data/power-icons/wall.svg', '']);
  powers.armor = 1;
  assert.equal(piecePowerIndicators(powers)[1].label, 'Armor 1');
  delete powers.armor;
  assert.ok(!piecePowerIndicators(powers).some(item => item.key === 'armor'));
  registerCard({
    name: 'future-visual', targets: () => [], apply() {},
    power: { scope: 'piece', key: 'future-visual', set() {}, visual: { label: 'Spark', icon: 'data/power-icons/spark.svg', count: true } }
  });
  indicators = piecePowerIndicators({ 'future-visual': 3 });
  assert.deepEqual(indicators, [{ key: 'future-visual', label: 'Spark 3', icon: 'data/power-icons/spark.svg', count: 3 }]);
  assert.deepEqual(pieceVisualIndicators({ king: true, powers: { armor: 2 } }).map(item => item.label), ['King', 'Armor 2']);
  assert.deepEqual(pieceVisualIndicators({ king: false, powers: {} }), []);
});
