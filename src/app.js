import { createGame, getLegalMoves, applyMove, endContinuation, moveBlockReason } from './engine.js';
import { parseCards, offers, purchasePrice, recordPurchase } from './cards.js';
import { CONFIG, newProgress, loadProgress, saveProgress, startHands, playFromHand, drawReplacements, finishGame } from './progression.js';
import { applyCard, targets, cardDefinition } from './effects.js';
import { moveDefinition } from './card-effects/index.js';
import { cardUnavailableReason, targetRejection, cardMessage, moveSnapshot, moveMessages } from './activity.js';
import { createConnection } from './online.js';

// Bump when the host/guest messages change so mismatched (e.g. cached) pages are detected.
const PROTOCOL_VERSION = 2;
const UI_CONFIG = Object.freeze({ computerDelayMs: 450, computerCardChance: 0.5, computerPurchaseChance: 0.5, computerContinueJumpChance: 0.5 });
const $ = id => document.getElementById(id);
let cards, progress, localProgress, game, piles, selectedPiece, selectedCard, retreatPiece, phase = 'loading', generation = 0, purchaseOffers = [];
// mode: 'computer' (single player), 'host' (authoritative online player, dark) or 'guest' (mirrors host state, light).
let mode = 'computer', me = 'dark', gameResult = null, net = null, outbox = [], onlineReady = false, connected = false;
// Online rewards: the host holds { step, offers, shop } for both sides; guests mirror their own view in guestReward.
let reward = null, guestReward = null;
const randomItem = items => items[Math.floor(Math.random() * items.length)];
const cardByName = name => cards.find(card => card.name === name);
const foe = () => me === 'dark' ? 'light' : 'dark';
const viewFor = viewer => ({ viewer, foe: mode === 'computer' ? 'Computer' : 'Opponent' });
const say = build => ({ dark: build(viewFor('dark')), light: build(viewFor('light')) });

function addActivity(message) {
  const log = $('activity-log');
  const follow = log.scrollHeight - log.scrollTop - log.clientHeight <= 8;
  const entry = document.createElement('p');
  entry.textContent = message;
  log.append(entry);
  if (follow) log.scrollTop = log.scrollHeight;
}

// Shows a message to this player and, when hosting, queues the opponent's wording for the next state update.
function announce(texts) {
  for (const message of [].concat(texts[me])) addActivity(message);
  if (mode === 'host') outbox.push(...[].concat(texts[foe()]));
}

function showNotice(message) {
  $('notice').textContent = message;
  $('notice').hidden = !message;
  if (message) addActivity(message);
}

function persist() {
  if (mode === 'computer') saveProgress(localStorage, progress);
}

function syncWallets() {
  for (const side of ['dark', 'light']) progress.players[side].wallet = game.players[side].wallet;
  persist();
}

function setText(id, text) {
  const element = $(id);
  if (element) element.textContent = text;
}

function setAvatar(id, side) {
  const element = $(id);
  if (element) element.className = `avatar ${side}-piece`;
}

function startGame() {
  generation++;
  reward = guestReward = null;
  game = createGame(progress.settings);
  for (const side of ['dark', 'light']) game.players[side].wallet = progress.players[side].wallet;
  game.captureReward = CONFIG.captureReward;
  piles = startHands(progress);
  phase = 'playing';
  gameResult = null;
  selectedPiece = selectedCard = retreatPiece = null;
  $('rewards').hidden = true;
  showNotice('');
  if (mode === 'host') {
    addActivity('A new online game started. You play dark.');
    outbox.push('A new online game started. You play light.');
  } else addActivity('A new game started. You play dark.');
  $('instruction').textContent = 'Select a piece to see its legal moves.';
  render();
  broadcast();
}

function cardButton(card, onClick, disabled = false, price = null) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'card';
  button.disabled = disabled;
  const title = document.createElement('strong');
  title.textContent = `${card.name} · ${price === null ? `${card.cost} to play` : `${price} to buy`}`;
  const description = document.createElement('small');
  description.textContent = card.effect;
  button.append(title, description);
  button.addEventListener('click', onClick);
  return button;
}

function render() {
  if (!game) return;
  const opponent = foe();
  const myTurn = phase === 'playing' && game.turn === me;
  $('record').textContent = mode === 'computer' ? `${progress.stats.wins} wins · ${progress.stats.losses} losses · ${progress.stats.draws} draws` : 'Online match';
  $('turn-label').textContent = phase !== 'playing' ? 'Game over' : game.turn === me ? 'Your turn' : mode === 'computer' ? 'Computer’s turn' : 'Opponent’s turn';
  $('turn-indicator').textContent = game.continuation && myTurn ? 'Optional jump available' : '';
  $('end-jump').hidden = !myTurn || !game.continuation;
  $('draw').disabled = !myTurn || !!game.continuation;
  $('new-game').disabled = mode !== 'computer' || phase !== 'playing';
  setText('opponent-name', mode === 'computer' ? 'Computer' : 'Opponent');
  setText('opponent-hand-title', mode === 'computer' ? 'Computer hand' : 'Opponent hand');
  setText('my-side', me === 'dark' ? 'Dark' : 'Light');
  setAvatar('my-avatar', me);
  setAvatar('opponent-avatar', opponent);
  const board = $('board');
  board.replaceChildren();
  board.style.gridTemplateColumns = `repeat(${game.size}, 1fr)`;
  const moves = selectedPiece && !selectedCard ? getLegalMoves(game, selectedPiece) : [];
  const validTargets = selectedCard ? targets(game, me, selectedCard.name) : [];
  // Each player sees their own side at the bottom of the board.
  const order = [...Array(game.size).keys()];
  if (me === 'dark') order.reverse();
  for (const row of order) for (const col of order) {
    const piece = game.pieces.find(item => item.row === row && item.col === col);
    const square = document.createElement('button');
    square.type = 'button';
    square.className = `square ${(row + col) % 2 ? 'dark' : 'light'}`;
    square.setAttribute('aria-label', `Row ${row + 1}, column ${col + 1}${piece ? `, ${piece.side} ${piece.king ? 'king' : 'man'}` : ''}`);
    if (piece?.id === selectedPiece || piece?.id === retreatPiece) square.classList.add('selected');
    if (moves.some(move => move.row === row && move.col === col) ||
      (retreatPiece && cardDefinition(selectedCard.name).destinations(game, me).some(pos => pos.row === row && pos.col === col)) ||
      (!retreatPiece && piece && validTargets.some(target => target.kind === 'piece' && target.pieceId === piece.id))) square.classList.add('destination');
    if (piece) {
      const token = document.createElement('span');
      token.className = `piece ${piece.side}-piece`;
      token.textContent = piece.king ? '♛' : '';
      const powers = Object.entries(piece.powers).filter(([, value]) => value).map(([name, value]) => `${name}${typeof value === 'number' ? ` ${value}` : ''}`);
      token.title = `${piece.side} ${piece.king ? 'king' : 'man'}${powers.length ? ` · ${powers.join(', ')}` : ''}`;
      if (powers.length) {
        const badge = document.createElement('span');
        badge.className = 'badge';
        badge.textContent = powers.map(power => power[0].toUpperCase()).join('');
        token.append(badge);
      }
      square.append(token);
    }
    square.addEventListener('click', () => boardClick(row, col));
    board.append(square);
  }
  for (const side of ['dark', 'light']) {
    const label = side === me ? 'human' : 'computer';
    const player = game.players[side];
    const powerList = Object.entries(player.powers).filter(([, value]) => value).map(([key]) => key).join(', ') || 'none';
    $(label + '-info').textContent = `Wallet: ${phase === 'playing' ? player.wallet : progress.players[side].wallet} · Pieces: ${game.pieces.filter(piece => piece.side === side).length} · Powers: ${powerList}`;
    $(label + '-deck').textContent = `Draw pile: ${piles[side].draw.length} · Discard: ${piles[side].discard.length}`;
    const container = $(label + '-hand');
    container.replaceChildren();
    piles[side].hand.forEach((name, index) => {
      const card = cardByName(name);
      if (side !== me) {
        const hidden = document.createElement('div');
        hidden.className = 'card';
        hidden.textContent = 'Hidden card';
        container.append(hidden);
      } else {
        const reason = cardUnavailableReason(game, side, card, phase);
        const button = cardButton(card, () => selectCard(index));
        if (reason) {
          button.setAttribute('aria-disabled', 'true');
          button.title = reason;
        }
        if (selectedCard?.index === index) button.classList.add('selected-card');
        container.append(button);
      }
    });
  }
  if (selectedCard && cardDefinition(selectedCard.name).targetKind === 'captured') {
    const container = $('human-hand');
    for (const target of validTargets) {
      const button = document.createElement('button');
      button.className = 'button subtle';
      button.textContent = cardDefinition(selectedCard.name).targetLabel?.(target.pieceId) || `Select ${target.pieceId}`;
      button.addEventListener('click', () => playHumanCard(target));
      container.append(button);
    }
  }
  $('debug-output').textContent = JSON.stringify({ game, piles, progress }, null, 2);
}

function selectCard(index) {
  const card = cardByName(piles[me].hand[index]);
  const reason = cardUnavailableReason(game, me, card, phase);
  if (reason) return addActivity(reason);
  if (selectedCard?.index === index) {
    selectedCard = retreatPiece = null;
    $('instruction').textContent = 'Play a card or select a piece to move.';
    render();
    return;
  }
  selectedPiece = retreatPiece = null;
  selectedCard = { ...card, index };
  const available = targets(game, me, card.name);
  if (available[0]?.kind === 'player') return playHumanCard(available[0]);
  $('instruction').textContent = cardDefinition(card.name).selectionPrompt || `Choose a highlighted piece for ${card.name}.`;
  render();
}

// Applies an action for `side`. Only the computer-mode and host instances call this; guests send actions to the host.
function perform(side, action) {
  if (phase !== 'playing') throw new Error('The game is over.');
  if (game.turn !== side) throw new Error('It is not your turn.');
  if (action.type === 'card') {
    const card = cardByName(piles[side].hand[action.index]);
    if (!card || !action.target) throw new Error('Card is not in hand.');
    const reason = cardUnavailableReason(game, side, card, phase);
    if (reason) throw new Error(reason);
    const texts = say(view => cardMessage(game, side, card, action.target, view));
    applyCard(game, side, card, action.target);
    playFromHand(piles[side], action.index);
    announce(texts);
  } else if (action.type === 'move') {
    if (game.pieces.find(item => item.id === action.pieceId)?.side !== side) throw new Error('Choose one of your own pieces.');
    const move = { ...getLegalMoves(game, action.pieceId).find(item => item.row === action.row && item.col === action.col && item.kind === action.kind), pieceId: action.pieceId };
    if (move.row === undefined) throw new Error('Illegal move');
    const before = moveSnapshot(game, move);
    applyMove(game, action.pieceId, action.row, action.col, action.kind);
    announce(say(view => moveMessages(game, side, move, before, view)));
    if (!game.continuation) drawReplacements(piles[side]);
  } else if (action.type === 'endJump') {
    endContinuation(game);
    announce(say(view => side === view.viewer ? 'You ended your jump.' : `${view.foe} ended their jump.`));
    drawReplacements(piles[side]);
  } else throw new Error('Unknown action.');
  syncWallets();
  if (game.winner) finish(game.winner);
}

// Runs the local player's action: directly when hosting/playing the computer, via the host when a guest.
function dispatch(action, instruction) {
  if (mode === 'guest') {
    selectedCard = retreatPiece = null;
    net.send({ type: 'action', action });
    return render();
  }
  try {
    perform(me, action);
  } catch (error) { return showNotice(error.message); }
  selectedCard = retreatPiece = null;
  selectedPiece = action.type === 'move' && game.continuation && game.turn === me ? game.continuation.pieceId : null;
  if (phase === 'playing') $('instruction').textContent = instruction(selectedPiece);
  render();
  broadcast();
  if (mode === 'computer' && phase === 'playing' && game.turn === 'light') scheduleComputer();
}

const afterMoveText = continuing => continuing ? 'Continue jumping with the highlighted piece or end your turn.' : 'Select a piece to see its legal moves.';

function playHumanCard(target) {
  dispatch({ type: 'card', index: selectedCard.index, target }, () => 'Play another card or select a piece to move.');
}

function boardClick(row, col) {
  if (phase !== 'playing') return addActivity('The game is over. Start a new game to play.');
  if (game.turn !== me) return addActivity("Wait for your turn to move or play a card.");
  const piece = game.pieces.find(item => item.row === row && item.col === col);
  if (selectedCard) {
    if (retreatPiece) {
      const definition = cardDefinition(selectedCard.name);
      if (!definition.destinations(game, me).some(square => square.row === row && square.col === col)) {
        return addActivity(definition.invalidDestination);
      }
      return playHumanCard({ kind: 'piece', pieceId: retreatPiece, row, col });
    }
    if (cardDefinition(selectedCard.name).targetKind === 'captured') {
      return addActivity(cardDefinition(selectedCard.name).boardMessage || 'Choose a captured piece from your hand area.');
    }
    if (!piece || !targets(game, me, selectedCard.name).some(target => target.pieceId === piece.id)) {
      return addActivity(targetRejection(me, selectedCard.name, piece, game));
    }
    if (cardDefinition(selectedCard.name).destinations) {
      retreatPiece = piece.id;
      $('instruction').textContent = cardDefinition(selectedCard.name).destinationPrompt;
      return render();
    }
    return playHumanCard({ kind: 'piece', pieceId: piece.id });
  }
  if (selectedPiece && getLegalMoves(game, selectedPiece).some(move => move.row === row && move.col === col)) {
    const options = getLegalMoves(game, selectedPiece).filter(move => move.row === row && move.col === col);
    const alternate = options.find(option => option.kind !== 'capture') || options[1];
    const kind = options.length > 1 ? (confirm(moveDefinition(alternate.kind)?.choicePrompt || 'Use the capture move?') ? 'capture' : alternate.kind) : options[0].kind;
    dispatch({ type: 'move', pieceId: selectedPiece, row, col, kind }, afterMoveText);
  } else if (piece && piece.side === me && getLegalMoves(game, piece.id).length) {
    selectedPiece = piece.id;
    render();
  } else if (piece?.side === me && moveBlockReason(game, piece)) {
    addActivity(moveBlockReason(game, piece));
  } else if (selectedPiece) {
    addActivity('Choose a highlighted legal destination or another movable piece.');
  } else if (piece?.side === me) {
    addActivity('That piece has no legal moves right now.');
  } else {
    addActivity('Choose one of your movable pieces.');
  }
}

function computerTurn() {
  if (mode !== 'computer' || phase !== 'playing' || game.turn !== 'light') return;
  if (game.continuation && Math.random() >= UI_CONFIG.computerContinueJumpChance) {
    perform('light', { type: 'endJump' });
    render();
    return;
  }
  if (!game.continuation) {
    for (let index = piles.light.hand.length - 1; index >= 0; index--) {
      const card = cardByName(piles.light.hand[index]);
      const choices = targets(game, 'light', card.name);
      if (game.players.light.wallet < card.cost || !choices.length || Math.random() >= UI_CONFIG.computerCardChance) continue;
      const target = { ...randomItem(choices) };
      const destinations = cardDefinition(card.name).destinations;
      if (destinations) Object.assign(target, randomItem(destinations(game, 'light')));
      perform('light', { type: 'card', index, target });
      if (phase !== 'playing') return render();
    }
  }
  const moves = game.pieces.filter(piece => piece.side === 'light').flatMap(piece => getLegalMoves(game, piece.id).map(move => ({ pieceId: piece.id, ...move })));
  if (!moves.length) return finish('dark');
  const move = randomItem(moves);
  perform('light', { type: 'move', ...move });
  render();
  if (phase === 'playing' && game.turn === 'light') scheduleComputer();
}

function scheduleComputer() {
  const current = generation;
  setTimeout(() => {
    if (current !== generation) return;
    try { computerTurn(); } catch (error) { showNotice(`Computer turn failed: ${error.message}`); }
  }, UI_CONFIG.computerDelayMs);
}

function finish(result) {
  if (phase !== 'playing') return;
  generation++;
  syncWallets();
  phase = 'rewards';
  gameResult = result;
  selectedPiece = selectedCard = retreatPiece = null;
  if (mode !== 'computer') {
    announceOnlineResult();
    if (mode === 'host') beginOnlineRewards(result);
    renderOnlineOver();
    return render();
  }
  finishGame(progress, cards, result);
  persist();
  $('instruction').textContent = result === 'draw' ? 'Draw agreed.' : result === 'dark' ? 'You won!' : 'The computer won.';
  addActivity($('instruction').textContent);
  if (result !== 'draw') {
    const options = offers(cards);
    const computerChoice = randomItem(offers(cards));
    if (computerChoice) progress.players.light.deck.push(computerChoice.name);
    rewardChoice(options);
  } else rewardPurchase();
  persist();
  render();
}

function resultText(result, side) {
  return result === 'draw' ? 'Draw agreed.' : result === side ? 'You won!' : 'Your opponent won.';
}

function announceOnlineResult() {
  $('instruction').textContent = resultText(gameResult, me);
  addActivity($('instruction').textContent);
  if (mode === 'host') outbox.push(resultText(gameResult, foe()));
}

const cardNames = list => list.map(card => card.name);

function beginOnlineRewards(result) {
  // As in computer mode, the loser's banker pricing resets and both players earn a free pick unless the game was drawn.
  if (result !== 'draw') progress.players[result === 'dark' ? 'light' : 'dark'].bankerPurchases = 0;
  const step = result === 'draw' ? 'shop' : 'pick';
  reward = { step: { dark: step, light: step }, offers: {}, shop: {} };
  for (const side of ['dark', 'light']) {
    reward.offers[side] = cardNames(offers(cards));
    reward.shop[side] = cardNames(offers(cards));
  }
}

function rewardView(side) {
  const other = side === 'dark' ? 'light' : 'dark';
  return { step: reward.step[side], opponentStep: reward.step[other], offers: reward.offers[side], shop: reward.shop[side], banker: progress.players[side].bankerPurchases };
}

function rewardAction(side, action) {
  if (phase === 'playing' || !reward) throw new Error('Rewards are not available right now.');
  const player = progress.players[side];
  if (action.type === 'pick') {
    if (reward.step[side] !== 'pick' || !reward.offers[side].includes(action.name)) throw new Error('That card is not available to pick.');
    player.deck.push(action.name);
    reward.step[side] = 'shop';
  } else if (action.type === 'buy') {
    const card = cardByName(action.name);
    if (reward.step[side] !== 'shop' || !card || !reward.shop[side].includes(card.name)) throw new Error('That card is not for sale.');
    const price = purchasePrice(card, player.bankerPurchases);
    if (player.wallet < price) throw new Error('Not enough points to buy that card.');
    player.wallet -= price;
    player.deck.push(card.name);
    recordPurchase(card, player);
    reward.shop[side] = reward.shop[side].filter(name => name !== card.name);
  } else if (action.type === 'ready') {
    if (reward.step[side] !== 'shop') throw new Error('Pick your free card first.');
    reward.step[side] = 'ready';
    if (reward.step.dark === 'ready' && reward.step.light === 'ready') return startGame();
  } else throw new Error('Unknown action.');
  renderOnlineOver();
  render();
  broadcast();
}

function sendReward(action) {
  if (mode === 'guest') return net.send({ type: 'reward', action });
  try { rewardAction(me, action); } catch (error) { showNotice(error.message); }
}

function renderOnlineOver() {
  const panel = $('rewards');
  panel.hidden = false;
  panel.replaceChildren();
  const heading = document.createElement('h2');
  heading.textContent = resultText(gameResult, me);
  panel.append(heading);
  const view = mode === 'host' ? (reward && rewardView(me)) : guestReward;
  if (!view) return;
  const player = progress.players[me];
  const subheading = document.createElement('h3');
  const container = document.createElement('div');
  container.className = 'cards';
  if (view.step === 'pick') {
    subheading.textContent = 'Choose one free card';
    for (const name of view.offers) container.append(cardButton(cardByName(name), () => sendReward({ type: 'pick', name })));
    panel.append(subheading, container);
  } else if (view.step === 'shop') {
    subheading.textContent = `Purchase offers · Wallet: ${player.wallet}`;
    for (const name of view.shop) {
      const card = cardByName(name);
      const price = purchasePrice(card, view.banker);
      container.append(cardButton(card, () => sendReward({ type: 'buy', name }), player.wallet < price, price));
    }
    const done = document.createElement('button');
    done.className = 'button';
    done.textContent = 'Done shopping';
    done.addEventListener('click', () => sendReward({ type: 'ready' }));
    panel.append(subheading, container, done);
  } else {
    subheading.textContent = 'Waiting for your opponent to finish…';
    panel.append(subheading);
  }
  if (view.step !== 'ready' && view.opponentStep === 'ready') {
    const note = document.createElement('p');
    note.textContent = 'Your opponent is ready for the next game.';
    panel.append(note);
  }
}

function rewardChoice(options) {
  const panel = $('rewards');
  panel.hidden = false;
  panel.replaceChildren();
  const heading = document.createElement('h2');
  heading.textContent = 'Choose one free card';
  const container = document.createElement('div');
  container.className = 'cards';
  for (const card of options) container.append(cardButton(card, () => {
    progress.players.dark.deck.push(card.name);
    persist();
    rewardPurchase();
  }));
  panel.append(heading, container);
}

function rewardPurchase() {
  purchaseOffers = offers(cards);
  for (const card of offers(cards)) {
    const player = progress.players.light;
    const price = purchasePrice(card, player.bankerPurchases);
    if (player.wallet >= price && Math.random() < UI_CONFIG.computerPurchaseChance) {
      player.wallet -= price;
      player.deck.push(card.name);
      recordPurchase(card, player);
    }
  }
  persist();
  renderPurchases();
}

function renderPurchases() {
  const panel = $('rewards');
  panel.hidden = false;
  panel.replaceChildren();
  const heading = document.createElement('h2');
  heading.textContent = `Purchase offers · Wallet: ${progress.players.dark.wallet}`;
  const container = document.createElement('div');
  container.className = 'cards';
  for (const card of purchaseOffers) {
    const player = progress.players.dark;
    const price = purchasePrice(card, player.bankerPurchases);
    container.append(cardButton(card, () => {
      player.wallet -= price;
      player.deck.push(card.name);
      recordPurchase(card, player);
      purchaseOffers = purchaseOffers.filter(item => item !== card);
      persist();
      renderPurchases();
    }, player.wallet < price, price));
  }
  const next = document.createElement('button');
  next.className = 'button';
  next.textContent = 'Start next game';
  next.addEventListener('click', startGame);
  panel.append(heading, container, next);
  render();
}

// ---- Online play (PeerJS) ----

const masked = names => names.map(() => null);

function snapshotFor(viewer) {
  const hide = side => side === viewer ? { ...piles[side], draw: masked(piles[side].draw) } : { ...piles[side], draw: masked(piles[side].draw), hand: masked(piles[side].hand) };
  return {
    version: PROTOCOL_VERSION, game, piles: { dark: hide('dark'), light: hide('light') }, phase, result: gameResult,
    wallets: { dark: progress.players.dark.wallet, light: progress.players.light.wallet },
    reward: reward && rewardView(viewer)
  };
}

// Sends the guest its view of the state plus the activity entries queued since the last update.
function broadcast() {
  if (mode !== 'host' || !net) return;
  net.send({ type: 'state', state: snapshotFor('light'), log: outbox });
  outbox = [];
}

function receiveState({ state, log }) {
  if (state.version !== PROTOCOL_VERSION) {
    showNotice('The host is running a different version of the game. Refresh this page (clear cached data if needed) and join again.');
    return leaveOnline();
  }
  game = state.game;
  piles = state.piles;
  phase = state.phase;
  gameResult = state.result;
  for (const message of log) addActivity(message);
  for (const side of ['dark', 'light']) progress.players[side].wallet = state.wallets[side];
  guestReward = state.reward;
  if (guestReward) progress.players[me].bankerPurchases = guestReward.banker;
  selectedCard = retreatPiece = null;
  selectedPiece = phase === 'playing' && game.turn === me && game.continuation ? game.continuation.pieceId : null;
  if (phase === 'playing') {
    $('instruction').textContent = game.turn !== me ? 'Waiting for your opponent.' : afterMoveText(!!game.continuation);
    $('rewards').hidden = true;
  } else {
    $('instruction').textContent = resultText(gameResult, me);
    renderOnlineOver();
  }
  render();
}

function handleMessage(message) {
  if (!message || typeof message !== 'object') return;
  if (mode === 'guest') {
    if (message.type === 'state') receiveState(message);
    else if (message.type === 'error') showNotice(message.message);
    else if (message.type === 'draw-offer') net.send({ type: 'draw-response', accept: confirm('Your opponent offers a draw. Accept?') });
    else if (message.type === 'draw-declined') showNotice('Your opponent declined the draw.');
    return;
  }
  if (message.type === 'hello') {
    if (message.version !== PROTOCOL_VERSION) {
      showNotice('Your opponent is running a different version of the game, so rewards may not work. Ask them to refresh.');
      net.send({ type: 'error', message: 'Your game is out of date. Refresh the page (clear cached data if needed) and join again.' });
    }
  } else if (message.type === 'reward') {
    try { rewardAction('light', message.action); } catch (error) { net.send({ type: 'error', message: error.message }); }
  } else if (message.type === 'action') {
    try {
      perform('light', message.action);
    } catch (error) { net.send({ type: 'error', message: error.message }); }
    selectedCard = retreatPiece = selectedPiece = null;
    if (phase === 'playing') $('instruction').textContent = afterMoveText(false);
    render();
    broadcast();
  } else if (message.type === 'draw-offer') {
    if (phase !== 'playing') return;
    if (confirm('Your opponent offers a draw. Accept?')) { finish('draw'); broadcast(); } else net.send({ type: 'draw-declined' });
  } else if (message.type === 'draw-response') {
    if (message.accept && phase === 'playing') { finish('draw'); broadcast(); } else if (!message.accept) showNotice('Your opponent declined the draw.');
  }
}

function setOnlineStatus(text) {
  setText('online-status', text);
}

function setOnlineControls(busy) {
  for (const id of ['online-host', 'online-join', 'online-code']) if ($(id)) $(id).disabled = busy;
  if ($('online-leave')) $('online-leave').hidden = !busy;
}

function connectionHandlers() {
  return {
    onOpen() {
      connected = true;
      if (mode === 'host') {
        setOnlineStatus('Opponent connected. You play dark.');
        startGame();
      } else {
        net.send({ type: 'hello', version: PROTOCOL_VERSION });
        setOnlineStatus('Connected. You play light; the host moves first.');
        showNotice('Connected to the host.');
      }
    },
    onMessage: handleMessage,
    onClose() {
      if (phase === 'playing') {
        generation++;
        phase = 'rewards';
        selectedPiece = selectedCard = retreatPiece = null;
        $('instruction').textContent = 'Your opponent disconnected.';
        addActivity('Your opponent disconnected.');
        render();
      }
      setOnlineStatus('Opponent disconnected. Leave the online game to play the computer, or host/join again.');
    },
    onError(error) {
      const text = error?.type === 'peer-unavailable' ? 'No game found with that code.' : `Connection problem: ${error?.message || error}`;
      setOnlineStatus(text);
      showNotice(text);
      if (mode === 'host' ? !onlineReady : !connected) leaveOnline();
    }
  };
}

function enterOnline(newMode) {
  if (mode !== 'computer') leaveOnline(false);
  mode = newMode;
  me = newMode === 'host' ? 'dark' : 'light';
  onlineReady = connected = false;
  outbox = [];
  generation++;
  setOnlineControls(true);
  net = createConnection(connectionHandlers());
  // Freeze the current game until the connection is established.
  phase = 'rewards';
  progress = newProgress(cards);
  progress.settings = { ...localProgress.settings };
}

async function hostGame() {
  enterOnline('host');
  setOnlineStatus('Creating game…');
  try {
    await net.host(code => {
      onlineReady = true;
      setOnlineStatus(`Share this code with your opponent: ${code}. Waiting for them to join…`);
    });
  } catch (error) { connectionHandlers().onError(error); }
}

async function joinGame() {
  const code = $('online-code').value.trim();
  if (!code) return setOnlineStatus('Enter the host’s game code first.');
  enterOnline('guest');
  setOnlineStatus('Connecting…');
  try { await net.join(code); } catch (error) { connectionHandlers().onError(error); }
}

function leaveOnline(restart = true) {
  const old = net;
  net = null;
  old?.close();
  if (mode === 'computer') return;
  mode = 'computer';
  me = 'dark';
  progress = localProgress;
  outbox = [];
  onlineReady = false;
  setOnlineControls(false);
  setOnlineStatus('Host a game and share the code, or enter a friend’s code to join. The host plays dark. Online games use fresh decks and don’t affect your record.');
  if (restart) startGame();
}

function wireOnline() {
  if (!$('online-toggle')) return;
  $('online-toggle').addEventListener('click', () => { $('online').hidden = !$('online').hidden; });
  $('online-host').addEventListener('click', hostGame);
  $('online-join').addEventListener('click', joinGame);
  $('online-leave').addEventListener('click', () => {
    if (phase === 'playing' && !confirm('Leave this online game?')) return;
    leaveOnline();
  });
}

async function initialize() {
  try {
    const response = await fetch('data/cards.csv', { cache: 'no-store' });
    if (!response.ok) throw new Error(`Could not load card data (HTTP ${response.status}).`);
    cards = parseCards(await response.text());
    progress = localProgress = loadProgress(localStorage, cards);
    const form = $('settings-form');
    for (const name of ['mandatoryCapture', 'multiJump']) form.elements[name].checked = progress.settings[name];
    form.elements.size.value = progress.settings.size;
    form.addEventListener('submit', event => {
      event.preventDefault();
      localProgress.settings.size = Number(form.elements.size.value);
      for (const name of ['mandatoryCapture', 'multiJump']) localProgress.settings[name] = form.elements[name].checked;
      saveProgress(localStorage, localProgress);
      $('settings').hidden = true;
      showNotice('Settings saved for the next game.');
    });
    $('settings-toggle').addEventListener('click', () => { $('settings').hidden = !$('settings').hidden; });
    $('debug-toggle').addEventListener('click', () => { $('debug').hidden = !$('debug').hidden; });
    $('draw').addEventListener('click', () => {
      if (phase !== 'playing' || game.turn !== me || game.continuation) return;
      if (mode === 'computer') finish('draw');
      else {
        net?.send({ type: 'draw-offer' });
        showNotice('Draw offered to your opponent.');
      }
    });
    $('end-jump').addEventListener('click', () => {
      if (phase !== 'playing' || game.turn !== me || !game.continuation) return;
      dispatch({ type: 'endJump' }, () => 'Select a piece to see its legal moves.');
    });
    $('new-game').addEventListener('click', () => {
      if (mode !== 'computer') return;
      if (phase === 'playing' && !confirm('Abandon this game? This counts as a loss and resets both decks and wallets.')) return;
      if (phase === 'playing') { finishGame(progress, cards, 'light'); persist(); addActivity('You abandoned the game.'); }
      startGame();
    });
    wireOnline();
    startGame();
  } catch (error) {
    showNotice(`Unable to start: ${error.message}`);
    $('turn-label').textContent = 'Game unavailable';
  }
}

initialize();
