import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseCards } from '../src/cards.js';
import { newProgress } from '../src/progression.js';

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
  elements['settings-form'].elements = Object.fromEntries(['mandatoryCapture', 'multiJump', 'size', 'computerDifficulty', 'skin', 'sound', 'motion'].map(name => [name, new Element()]));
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
    assert.deepEqual(savedProgress.players.dark.deck, newProgress(cards).players.dark.deck);
    assert.equal(savedProgress.players.dark.wallet, 0);
    assert.equal(savedProgress.players.light.wallet, 0);
    const form = doc.elements['settings-form'];
    form.elements.computerDifficulty.value = 'expert';
    form.listeners.submit({ preventDefault() {} });
    assert.equal(doc.elements['match-difficulty'].textContent, 'Current match difficulty: Medium');
    const square = (row, col) => doc.elements.board.children[(7 - row) * 8 + 7 - col];
    square(2, 1).click();
    square(3, 0).click();
    assert.equal(doc.elements['turn-label'].textContent, 'Computer’s turn');
    for (let i = 0; i < 100 && timers.length; i++) timers.shift()();
    assert.equal(doc.elements['turn-label'].textContent, 'Your turn');
    assert.ok(doc.elements['activity-log'].children.some(entry => entry.textContent.startsWith('Computer moved')));
    assert.ok(!doc.elements['notice'].textContent.includes('Computer turn failed'));
    assert.equal(doc.elements.record.textContent, 'Computer run: 0 wins · 0 losses · 0 draws');
    doc.elements.draw.click();
    assert.equal(doc.elements.record.textContent, 'Computer run: 0 wins · 0 losses · 1 draws');
    assert.equal(doc.elements['game-result'].textContent, 'Match drawn.');
    assert.equal(doc.elements['game-result'].hidden, false);
    doc.elements.rewards.children.at(-1).click();
    assert.equal(doc.elements.record.textContent, 'Computer run: 0 wins · 0 losses · 1 draws');
    assert.equal(doc.elements['game-result'].hidden, true);
    assert.equal(doc.elements['match-difficulty'].textContent, 'Current match difficulty: Expert');
    assert.deepEqual(savedProgress.stats, { wins: 0, losses: 0, draws: 1 });
    assert.deepEqual(savedProgress.players.dark.deck, newProgress(cards).players.dark.deck);
    assert.equal(savedProgress.players.dark.wallet, 0);
    assert.equal(savedProgress.players.light.wallet, 0);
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
    assert.deepEqual(hostProgress.players.dark.deck, expectedDeck);
    assert.deepEqual(hostProgress.players.light.deck, expectedDeck);
    assert.equal(hostProgress.players.dark.wallet, 0);
    assert.equal(hostProgress.players.light.wallet, 0);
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
