import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseCards } from '../src/cards.js';
import { newProgress, startHands, playFromHand } from '../src/progression.js';
import { createGame, applyMove, getRevivalDestination } from '../src/engine.js';
import { applyCard } from '../src/effects.js';

class Element {
  constructor(id = '') {
    this.id = id;
    this.children = [];
    this.attributes = {};
    this.listeners = {};
    this.style = { setProperty() {} };
    this.dataset = {};
    this.classList = { values: new Set(), add(name) { this.values.add(name); }, contains(name) { return this.values.has(name); } };
    this.scrollTop = 0;
    this.clientHeight = 40;
  }
  get scrollHeight() { return this.children.length * 20; }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; }
  setAttribute(name, value) { this.attributes[name] = value; }
  addEventListener(name, callback) { this.listeners[name] = callback; }
  querySelector(selector) { this.queries ||= {}; return this.queries[selector] ||= new Element(); }
  showModal() { queueMicrotask(() => this.querySelector('[data-dialog-actions]').children[1].click()); }
  close() { this.listeners.close?.(); }
  focus() {}
  click() { if (!this.disabled) this.listeners.click?.(); }
}

const ids = ['activity-log', 'notice', 'rewards', 'record', 'game-result', 'match-difficulty', 'turn-label', 'turn-indicator', 'end-jump', 'draw', 'new-game', 'new-run', 'board', 'capture-effects',
  'human-info', 'computer-info', 'human-deck', 'computer-deck', 'human-hand', 'computer-hand', 'debug-output', 'instruction',
  'settings-form', 'settings-toggle', 'debug-toggle', 'settings', 'debug', 'online', 'online-toggle', 'online-host', 'online-join',
  'online-code', 'online-leave', 'online-status', 'opponent-name', 'my-side', 'my-avatar', 'opponent-avatar', 'opponent-hand-title',
  'decision-dialog', 'sound-toggle', 'selected-card-detail'];

function makeDocument() {
  const elements = Object.fromEntries(ids.map(id => [id, new Element(id)]));
  elements['settings-form'].elements = Object.fromEntries(['mandatoryCapture', 'multiJump', 'size', 'computerDifficulty', 'autoAdvanceDifficulty', 'skin', 'sound', 'motion'].map(name => [name, new Element()]));
  elements['online-code'].value = '';
  return { elements, documentElement: { dataset: {} }, addEventListener() {}, getElementById: id => elements[id], createElement: () => new Element() };
}

test('computer strategy executes through the shared action flow', async () => {
  const csv = await readFile(new URL('../data/cards.csv', import.meta.url), 'utf8');
  const cards = parseCards(csv);
  const initialProgress = newProgress(cards);
  initialProgress.stats = { wins: 4, losses: 3, draws: 2 };
  delete initialProgress.runStatsVersion;
  initialProgress.players.dark.deck.push(cards.find(card => card.level !== 'intro').name);
  initialProgress.players.dark.wallet = 8;
  initialProgress.players.light.wallet = 5;
  let savedProgress;
  const doc = makeDocument();
  const timers = [];
  const originals = { document: globalThis.document, fetch: globalThis.fetch, localStorage: globalThis.localStorage, setTimeout: globalThis.setTimeout };
  globalThis.document = doc;
  globalThis.fetch = async () => ({ ok: true, text: async () => csv });
  globalThis.localStorage = {
    getItem: key => key === 'advanced-checkers-v1' ? JSON.stringify(initialProgress) : null,
    setItem(key, value) { if (key === 'advanced-checkers-v1') savedProgress = JSON.parse(value); }
  };
  globalThis.setTimeout = callback => { timers.push(callback); return timers.length; };
  try {
    await import('../src/app.js?computer-integration');
    for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve));
    assert.equal(doc.elements.record.textContent, 'Computer run: 0 wins · 0 losses · 0 draws');
    assert.equal(doc.elements['match-difficulty'].textContent, 'Current match difficulty: Medium');
    assert.deepEqual(savedProgress.stats, { wins: 0, losses: 0, draws: 0 });
    assert.deepEqual(savedProgress.players.dark.deck, initialProgress.players.dark.deck);
    assert.equal(savedProgress.players.dark.wallet, 8);
    assert.equal(savedProgress.players.light.wallet, 5);
    const form = doc.elements['settings-form'];
    form.elements.computerDifficulty.value = 'expert';
    form.listeners.submit({ preventDefault() {} });
    assert.equal(doc.elements['match-difficulty'].textContent, 'Current match difficulty: Medium');
    const square = (row, col) => doc.elements.board.children[(7 - row) * 8 + 7 - col];
    assert.equal(savedProgress.matchInProgress, false);
    square(2, 1).click();
    square(3, 0).click();
    assert.equal(savedProgress.matchInProgress, true);
    assert.equal(doc.elements['turn-label'].textContent, 'Computer’s turn');
    for (let i = 0; i < 100 && timers.length; i++) timers.shift()();
    assert.equal(doc.elements['turn-label'].textContent, 'Your turn');
    assert.ok(doc.elements['activity-log'].children.some(entry => entry.textContent.startsWith('Computer moved')));
    assert.ok(!doc.elements['notice'].textContent.includes('Computer turn failed'));
    assert.equal(doc.elements.record.textContent, 'Computer run: 0 wins · 0 losses · 0 draws');
    doc.elements.draw.click();
    assert.equal(doc.elements.record.textContent, 'Computer run: 0 wins · 0 losses · 1 draws');
    assert.equal(savedProgress.matchInProgress, false);
    assert.equal(doc.elements['game-result'].textContent, 'Match drawn.');
    assert.match(doc.elements['game-result'].children[0].textContent, /Run record: 0 wins · 0 losses · 1 draws/);
    assert.equal(doc.elements['game-result'].hidden, false);
    doc.elements.rewards.children.at(-1).click();
    assert.equal(doc.elements.record.textContent, 'Computer run: 0 wins · 0 losses · 1 draws');
    assert.equal(doc.elements['game-result'].hidden, true);
    assert.equal(doc.elements['match-difficulty'].textContent, 'Current match difficulty: Expert');
    assert.deepEqual(savedProgress.stats, { wins: 0, losses: 0, draws: 1 });
    assert.deepEqual(savedProgress.players.dark.deck, initialProgress.players.dark.deck);
    assert.ok(savedProgress.players.dark.wallet > 0 || savedProgress.players.light.wallet > 0);
    doc.elements.draw.click();
    assert.equal(doc.elements.record.textContent, 'Computer run: 0 wins · 0 losses · 2 draws');
    doc.elements['new-run'].click();
    assert.equal(doc.elements.record.textContent, 'Computer run: 0 wins · 0 losses · 0 draws');
    assert.deepEqual(savedProgress.stats, { wins: 0, losses: 0, draws: 0 });
    assert.equal(savedProgress.runStatsVersion, 1);
    assert.deepEqual(savedProgress.players.dark.deck, newProgress(cards).players.dark.deck);
    assert.equal(savedProgress.players.dark.wallet, 0);
  } finally {
    Object.assign(globalThis, originals);
  }
});

test('reloading restores the computer turn and its original match difficulty', async () => {
  const csv = await readFile(new URL('../data/cards.csv', import.meta.url), 'utf8');
  const cards = parseCards(csv);
  const initial = newProgress(cards);
  initial.players.dark.wallet = 9;
  initial.players.light.wallet = 7;
  initial.players.dark.deck.push('nudge');
  initial.stats = { wins: 3, losses: 1, draws: 2 };
  initial.settings.autoAdvanceDifficulty = true;
  initial.difficultyLevel = 3;
  initial.winStreak = 4;
  const data = new Map([['advanced-checkers-v1', JSON.stringify(initial)]]);
  const storage = { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) };
  const originals = { document: globalThis.document, fetch: globalThis.fetch, localStorage: globalThis.localStorage, setTimeout: globalThis.setTimeout };
  const timers = [];
  globalThis.fetch = async () => ({ ok: true, text: async () => csv });
  globalThis.localStorage = storage;
  globalThis.setTimeout = callback => { timers.push(callback); return timers.length; };
  const settle = async () => { for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve)); };
  try {
    const first = makeDocument();
    globalThis.document = first;
    await import('../src/app.js?reload-before');
    await settle();
    const initialMatch = JSON.parse(data.get('advanced-checkers-v1'));
    const resumed = makeDocument();
    globalThis.document = resumed;
    await import('../src/app.js?reload-unstarted');
    await settle();
    assert.deepEqual(JSON.parse(data.get('advanced-checkers-v1')), initialMatch);
    const square = (row, col) => resumed.elements.board.children[(7 - row) * 8 + 7 - col];
    square(2, 1).click();
    square(3, 0).click();
    const before = JSON.parse(data.get('advanced-checkers-v1'));
    assert.equal(before.currentMatch.game.turn, 'light');
    assert.equal(before.currentMatch.computerLevel, 3);
    assert.equal(timers.length, 1);
    timers.length = 0;

    const second = makeDocument();
    globalThis.document = second;
    await import('../src/app.js?reload-after');
    await settle();
    assert.deepEqual(JSON.parse(data.get('advanced-checkers-v1')), before);
    const restored = JSON.parse(second.elements['debug-output'].textContent);
    assert.deepEqual(restored.game, before.currentMatch.game);
    assert.deepEqual(restored.piles, before.currentMatch.piles);
    assert.equal(second.elements['match-difficulty'].textContent, 'Current match difficulty: Level 3 · 4/5 wins');
    assert.equal(second.elements['turn-label'].textContent, 'Computer’s turn');
    assert.equal(timers.length, 1);
    timers.shift()();
    assert.notDeepEqual(JSON.parse(data.get('advanced-checkers-v1')).currentMatch, before.currentMatch);
  } finally {
    Object.assign(globalThis, originals);
  }
});

test('older unfinished saves without a board resume the run without a penalty', async () => {
  const csv = await readFile(new URL('../data/cards.csv', import.meta.url), 'utf8');
  const progress = newProgress(parseCards(csv));
  progress.players.dark.wallet = 9;
  progress.winStreak = 4;
  progress.matchInProgress = true;
  delete progress.currentMatch;
  const data = new Map([['advanced-checkers-v1', JSON.stringify(progress)]]);
  const originals = { document: globalThis.document, fetch: globalThis.fetch, localStorage: globalThis.localStorage };
  const doc = makeDocument();
  globalThis.document = doc;
  globalThis.fetch = async () => ({ ok: true, text: async () => csv });
  globalThis.localStorage = { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) };
  try {
    await import('../src/app.js?legacy-unfinished-match');
    for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve));
    const saved = JSON.parse(data.get('advanced-checkers-v1'));
    assert.equal(saved.players.dark.wallet, 9);
    assert.equal(saved.winStreak, 4);
    assert.equal(saved.stats.losses, 0);
    assert.equal(saved.matchInProgress, false);
    assert.ok(saved.currentMatch);
    assert.match(doc.elements.notice.textContent, /could not be restored.*not penalized/);
  } finally {
    Object.assign(globalThis, originals);
  }
});

test('reloading preserves card effects, pending draws and an interrupted jump', async () => {
  const csv = await readFile(new URL('../data/cards.csv', import.meta.url), 'utf8');
  const cards = parseCards(csv);
  const progress = newProgress(cards);
  progress.players.dark.wallet = 10;
  progress.players.light.wallet = 6;
  progress.stats = { wins: 4, losses: 1, draws: 2 };
  progress.settings.computerDifficulty = 'expert';
  const game = createGame(progress.settings);
  game.players.dark.wallet = 10;
  game.players.light.wallet = 6;
  game.pieces = [
    { id: 'd', side: 'dark', row: 2, col: 1, king: false, powers: {} },
    { id: 'l1', side: 'light', row: 3, col: 2, king: false, powers: {} },
    { id: 'l2', side: 'light', row: 5, col: 4, king: false, powers: {} }
  ];
  const piles = startHands(progress, () => 0);
  piles.dark = { hand: ['add armor'], draw: ['nudge'], discard: [], pendingDraws: 0 };
  applyCard(game, 'dark', cards.find(card => card.name === 'add armor'), { kind: 'piece', pieceId: 'd' });
  playFromHand(piles.dark, 0);
  applyMove(game, 'd', 4, 3, 'capture');
  progress.players.dark.wallet = game.players.dark.wallet;
  progress.matchInProgress = true;
  progress.currentMatch = { game, piles, computerDifficulty: 'easy', computerLevel: null };
  const data = new Map([['advanced-checkers-v1', JSON.stringify(progress)]]);
  const before = JSON.parse(data.get('advanced-checkers-v1'));
  const originals = { document: globalThis.document, fetch: globalThis.fetch, localStorage: globalThis.localStorage, setTimeout: globalThis.setTimeout };
  const doc = makeDocument();
  globalThis.document = doc;
  globalThis.fetch = async () => ({ ok: true, text: async () => csv });
  globalThis.localStorage = { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) };
  globalThis.setTimeout = () => 0;
  try {
    await import('../src/app.js?reload-jump');
    for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve));
    const restored = JSON.parse(doc.elements['debug-output'].textContent);
    assert.deepEqual(restored.game, before.currentMatch.game);
    assert.deepEqual(restored.piles, before.currentMatch.piles);
    assert.deepEqual(JSON.parse(data.get('advanced-checkers-v1')), before);
    assert.equal(doc.elements['match-difficulty'].textContent, 'Current match difficulty: Easy');
    assert.equal(doc.elements['end-jump'].hidden, false);
    assert.ok(doc.elements.board.children[(7 - 4) * 8 + 7 - 3].classList.contains('selected'));
    doc.elements['end-jump'].click();
    const after = JSON.parse(data.get('advanced-checkers-v1'));
    assert.equal(after.currentMatch.game.turn, 'light');
    assert.deepEqual(after.currentMatch.piles.dark.hand, ['nudge']);
    assert.equal(after.currentMatch.piles.dark.pendingDraws, 0);
    assert.deepEqual(after.stats, before.stats);
  } finally {
    Object.assign(globalThis, originals);
  }
});

test('Revival buttons and board markers use the same piece number and destination', async () => {
  const csv = await readFile(new URL('../data/cards.csv', import.meta.url), 'utf8');
  const cards = parseCards(csv);
  for (const [scenario, captured, blockers, labels] of [
    ['distinct', ['dark-5', 'dark-9'], [], ['5', '9']],
    ['brainwashed', ['dark-5', 'light-5'], [], ['dark-5', 'light-5']],
    ['one-blocked', ['dark-5', 'dark-9'], [['dark-1', 'dark-5']], ['9']],
    ['all-blocked', ['dark-5', 'dark-9'], [['dark-1', 'dark-5'], ['dark-4', 'dark-9']], []]
  ]) {
    const progress = newProgress(cards);
    progress.players.dark.wallet = 5;
    const game = createGame(progress.settings);
    game.players.dark.wallet = 5;
    const starts = Object.fromEntries(game.pieces.map(piece => [piece.id, { row: piece.row, col: piece.col }]));
    game.pieces = game.pieces.filter(piece => !captured.includes(piece.id));
    for (const [id, blocked] of blockers) {
      Object.assign(game.pieces.find(piece => piece.id === id), starts[blocked]);
    }
    game.captured = captured.map(id => ({ id, side: 'dark', row: 4, col: 3, king: false, powers: {} }));
    const piles = startHands(progress);
    piles.dark = { draw: [], hand: ['revival'], discard: [], pendingDraws: 0 };
    progress.matchInProgress = true;
    progress.currentMatch = { game, piles, computerDifficulty: 'medium', computerLevel: null };
    const data = new Map([['advanced-checkers-v1', JSON.stringify(progress)]]);
    const originals = { document: globalThis.document, fetch: globalThis.fetch, localStorage: globalThis.localStorage };
    const doc = makeDocument();
    globalThis.document = doc;
    globalThis.fetch = async () => ({ ok: true, text: async () => csv });
    globalThis.localStorage = { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) };
    try {
      await import(`../src/app.js?revival-numbered-options-${scenario}`);
      for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve));
      const destinations = game.captured.map(piece => getRevivalDestination(game, 'dark', piece.id));
      assert.deepEqual(destinations, captured.map(id => starts[id]));
      const card = doc.elements['human-hand'].children.find(child => child.className === 'card');
      if (!labels.length) {
        assert.equal(card.attributes['aria-disabled'], 'true');
        assert.equal(card.title, 'All original revival squares are occupied.');
      }
      card.click();
      const options = doc.elements['human-hand'].children.filter(child => child.className.includes('button'));
      assert.deepEqual(options.map(option => option.textContent), labels.map(label => `Revive ${label}`));
      const square = destination => doc.elements.board.children[(7 - destination.row) * 8 + 7 - destination.col];
      for (const [index, destination] of destinations.entries()) {
        const marker = square(destination).children.find(child => child.className === 'revival-marker');
        if (blockers.some(([, id]) => id === captured[index])) {
          assert.equal(marker, undefined);
        } else {
          const label = scenario === 'brainwashed' ? captured[index] : captured[index].split('-')[1];
          assert.equal(marker.textContent, label);
          assert.match(square(destination).attributes['aria-label'], new RegExp(`Revival options ${label}`));
        }
      }
      if (!options.length) continue;
      options.at(-1).click();
      const restoredGame = JSON.parse(doc.elements['debug-output'].textContent).game;
      assert.deepEqual(
        { row: restoredGame.pieces.find(piece => piece.id === captured[1]).row, col: restoredGame.pieces.find(piece => piece.id === captured[1]).col },
        destinations[1]
      );
    } finally {
      Object.assign(globalThis, originals);
    }
  }
});

test('host and guest play a synchronized online game with hidden hands', async () => {
  const csv = await readFile(new URL('../data/cards.csv', import.meta.url), 'utf8');
  const hostDoc = makeDocument();
  const guestDoc = makeDocument();
  const registry = new Map();
  const savedKeys = [];
  // Runs `fn` with the given document installed, so each app instance sees its own DOM.
  const within = (doc, fn) => {
    const previous = globalThis.document;
    globalThis.document = doc;
    try { return fn(); } finally { globalThis.document = previous; }
  };
  class FakePeer {
    constructor(id) {
      this.doc = globalThis.document;
      this.handlers = {};
      if (id) registry.set(id, this);
      queueMicrotask(() => this.emit('open'));
    }
    on(name, callback) { this.handlers[name] = callback; }
    emit(name, ...args) { within(this.doc, () => this.handlers[name]?.(...args)); }
    connect(id) {
      const host = registry.get(id);
      const make = (peer, handlers = {}) => ({
        open: true,
        on(name, callback) { handlers[name] = callback; },
        send(data) {
          const deliver = () => within(this.remote.doc, () => this.remote.handlers.data?.(JSON.parse(JSON.stringify(data))));
          setImmediate(deliver);
          if (data.type === 'state' && data.state.result) setImmediate(deliver);
        },
        close() {
          this.open = false;
          this.remote.open = false;
          setImmediate(() => within(this.remote.doc, () => this.remote.handlers.close?.()));
        },
        handlers, doc: peer.doc
      });
      const toHost = make(this);
      const toGuest = make(host);
      toHost.remote = toGuest;
      toGuest.remote = toHost;
      setImmediate(() => host.emit('connection', toGuest));
      return toHost;
    }
    destroy() {}
  }
  const originals = { document: globalThis.document, fetch: globalThis.fetch, localStorage: globalThis.localStorage, setTimeout: globalThis.setTimeout, Peer: globalThis.Peer, confirm: globalThis.confirm };
  globalThis.fetch = async () => ({ ok: true, text: async () => csv });
  let saved;
  globalThis.localStorage = {
    getItem: key => key === 'advanced-checkers-presentation-v1' ? JSON.stringify({ skin: 'pixel', sound: false, motion: true }) : null,
    setItem(key, value) { savedKeys.push(key); saved = JSON.parse(value); }
  };
  globalThis.setTimeout = () => 0;
  globalThis.Peer = FakePeer;
  globalThis.confirm = () => true;
  const settle = async () => { for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve)); };
  try {
    globalThis.document = hostDoc;
    await import('../src/app.js?online-host');
    await settle();
    globalThis.document = guestDoc;
    await import('../src/app.js?online-guest');
    await settle();
    globalThis.document = hostDoc;

    within(hostDoc, () => hostDoc.elements['online-host'].click());
    await settle();
    const code = /: (\w{5})\./.exec(hostDoc.elements['online-status'].textContent)?.[1];
    assert.ok(code, hostDoc.elements['online-status'].textContent);
    globalThis.document = guestDoc;
    guestDoc.elements['online-code'].value = code;
    guestDoc.elements['online-join'].click();
    await settle();
    globalThis.document = hostDoc;

    const text = doc => doc.elements['turn-label'].textContent;
    assert.equal(text(hostDoc), 'Your turn');
    assert.equal(text(guestDoc), 'Opponent’s turn');
    for (const doc of [hostDoc, guestDoc]) {
      assert.equal(doc.elements.record.textContent, 'PvP session: 0 wins · 0 losses · 0 draws');
      assert.equal(doc.elements['match-difficulty'].hidden, true);
      assert.equal(doc.elements['game-result'].hidden, true);
    }
    assert.equal(guestDoc.elements['my-side'].textContent, 'Light');
    assert.ok(guestDoc.elements['human-hand'].children.every(child => child.children.length === 3));
    assert.ok(guestDoc.elements['computer-hand'].children.every(child => child.textContent === 'Hidden card'));

    within(hostDoc, () => {
      const form = hostDoc.elements['settings-form'];
      form.elements.computerDifficulty.value = 'expert';
      form.listeners.submit({ preventDefault() {} });
    });
    assert.equal(saved.settings.computerDifficulty, 'expert');
    assert.equal(JSON.parse(hostDoc.elements['debug-output'].textContent).progress.settings.computerDifficulty, 'medium');

    const square = (doc, row, col, size = 8) => doc.elements.board.children[doc === hostDoc ? (size - 1 - row) * size + size - 1 - col : row * size + col];
    within(hostDoc, () => { square(hostDoc, 2, 1).click(); square(hostDoc, 3, 0).click(); });
    await settle();
    assert.equal(text(hostDoc), 'Opponent’s turn');
    assert.equal(text(guestDoc), 'Your turn');
    assert.ok(guestDoc.elements['activity-log'].children.some(entry => entry.textContent.startsWith('Opponent moved')));
    assert.ok(hostDoc.elements['activity-log'].children.some(entry => entry.textContent.startsWith('You moved')));

    within(hostDoc, () => square(hostDoc, 2, 3).click());
    await settle();
    assert.ok(hostDoc.elements['activity-log'].children.some(entry => entry.textContent === 'Wait for your turn to move or play a card.'));

    within(guestDoc, () => { square(guestDoc, 5, 0).click(); square(guestDoc, 4, 1).click(); });
    await settle();
    assert.equal(text(hostDoc), 'Your turn');
    assert.equal(text(guestDoc), 'Opponent’s turn');
    assert.ok(hostDoc.elements['activity-log'].children.some(entry => entry.textContent.startsWith('Opponent moved')));

    // Play random legal moves until someone wins, then both players must see the free-pick step.
    const { getLegalMoves } = await import('../src/engine.js');
    let captureChecked = false;
    for (let turns = 0; turns < 3000 && hostDoc.elements.rewards.hidden; turns++) {
      const { game } = JSON.parse(hostDoc.elements['debug-output'].textContent);
      const doc = game.turn === 'dark' ? hostDoc : guestDoc;
      const pieces = game.continuation ? game.pieces.filter(item => item.id === game.continuation.pieceId) : game.pieces.filter(item => item.side === game.turn);
      const options = pieces.flatMap(item => getLegalMoves(game, item.id).map(move => ({ item, move })));
      globalThis.document = doc;
      if (!options.length) { doc.elements['end-jump'].click(); await settle(); continue; }
      const { item, move } = options[Math.floor(Math.random() * options.length)];
      square(doc, item.row, item.col).click();
      square(doc, move.row, move.col).click();
      await settle();
      const after = JSON.parse(hostDoc.elements['debug-output'].textContent).game;
      if (!captureChecked && after.captured.length > game.captured.length) {
        const target = game.pieces.find(piece => piece.id === move.captureId);
        assert.ok(target);
        for (const [view, viewer] of [[hostDoc, 'dark'], [guestDoc, 'light']]) {
          const marker = view.elements['capture-effects'].children.at(-1);
          assert.equal(marker.children[1].textContent, '+1');
          assert.equal(marker.children[1].className, `capture-amount capture-amount-${game.turn}`);
          assert.equal(marker.style.left, `${((viewer === 'dark' ? 7 - target.col : target.col) + 0.5) * 12.5}%`);
          assert.equal(marker.style.top, `${((viewer === 'dark' ? 7 - target.row : target.row) + 0.5) * 12.5}%`);
          const info = view.elements[viewer === game.turn ? 'human-info' : 'computer-info'];
          assert.match(info.children[0].children[1].className, /wallet-increase/);
        }
        captureChecked = true;
      }
    }
    assert.ok(captureChecked, 'an online capture was presented to both players');
    globalThis.document = hostDoc;
    for (const doc of [hostDoc, guestDoc]) {
      assert.equal(doc.elements.rewards.hidden, false);
      assert.equal(doc.elements.rewards.children[1].textContent, 'Choose one free card');
    }
    const winner = JSON.parse(hostDoc.elements['debug-output'].textContent).game.winner;
    const sessionRecord = (side, draws = 0) => `PvP session: ${Number(winner === side)} wins · ${Number(winner !== side)} losses · ${draws} draws`;
    for (const [doc, side] of [[hostDoc, 'dark'], [guestDoc, 'light']]) {
      assert.equal(doc.elements.record.textContent, sessionRecord(side));
      assert.equal(doc.elements['game-result'].textContent, winner === side ? 'You won!' : 'Your opponent won.');
      assert.match(doc.elements['game-result'].children[0].textContent, /^PvP session:/);
      assert.equal(doc.elements['game-result'].hidden, false);
    }
    const pick = doc => doc.elements.rewards.children[2].children[0];
    globalThis.document = guestDoc;
    pick(guestDoc).click();
    await settle();
    globalThis.document = hostDoc;
    assert.match(guestDoc.elements.rewards.children[1].textContent, /^Purchase offers/);
    pick(hostDoc).click();
    await settle();
    assert.match(hostDoc.elements.rewards.children[1].textContent, /^Purchase offers/);
    globalThis.document = guestDoc;
    guestDoc.elements.rewards.children[3].click();
    await settle();
    globalThis.document = hostDoc;
    hostDoc.elements.rewards.children[3].click();
    await settle();
    assert.equal(hostDoc.elements.rewards.hidden, true);
    assert.equal(guestDoc.elements.rewards.hidden, true);
    assert.equal(hostDoc.elements['game-result'].hidden, true);
    assert.equal(guestDoc.elements['game-result'].hidden, true);
    for (const [doc, side] of [[hostDoc, 'dark'], [guestDoc, 'light']]) assert.equal(doc.elements.record.textContent, sessionRecord(side));

    // A draw skips the free pick; both players shop, then the next match starts once both are done.
    within(hostDoc, () => hostDoc.elements.draw.click());
    await settle();
    for (const doc of [hostDoc, guestDoc]) {
      assert.equal(text(doc), 'Match over');
      assert.equal(doc.elements.rewards.hidden, false);
      assert.match(doc.elements.rewards.children[1].textContent, /^Purchase offers/);
      assert.equal(doc.elements.record.textContent, sessionRecord(doc === hostDoc ? 'dark' : 'light', 1));
      assert.equal(doc.elements['game-result'].textContent, 'Match drawn.');
      assert.match(doc.elements['game-result'].children[0].textContent, /^PvP session:/);
    }
    within(hostDoc, () => hostDoc.elements.rewards.children[3].click());
    await settle();
    assert.equal(text(hostDoc), 'Match over');
    assert.match(guestDoc.elements.rewards.children.at(-1).textContent, /ready for the next match/);
    globalThis.document = guestDoc;
    guestDoc.elements.rewards.children[3].click();
    await settle();
    globalThis.document = hostDoc;
    for (const doc of [hostDoc, guestDoc]) {
      assert.equal(doc.elements.rewards.hidden, true);
      assert.ok(['Your turn', 'Opponent’s turn'].includes(text(doc)));
    }
    assert.equal(text(hostDoc), 'Your turn');
    for (const [doc, side] of [[hostDoc, 'dark'], [guestDoc, 'light']]) assert.equal(doc.elements.record.textContent, sessionRecord(side, 1));
    const expectedDeck = newProgress(parseCards(csv)).players.dark.deck;
    const hostProgress = JSON.parse(hostDoc.elements['debug-output'].textContent).progress;
    for (const side of ['dark', 'light']) assert.deepEqual(hostProgress.players[side].deck.slice(0, expectedDeck.length), expectedDeck);
    within(hostDoc, () => hostDoc.elements['online-leave'].click());
    await settle();
    assert.equal(JSON.parse(hostDoc.elements['debug-output'].textContent).progress.settings.computerDifficulty, 'expert');
    assert.equal(hostDoc.elements.record.textContent, 'Computer run: 0 wins · 0 losses · 0 draws');
    assert.equal(guestDoc.elements.record.textContent, 'PvP session: 0 wins · 0 losses · 0 draws');
    assert.ok(savedKeys.every(key => ['advanced-checkers-v1', 'advanced-checkers-presentation-v1'].includes(key)));
  } finally {
    Object.assign(globalThis, originals);
  }
});
