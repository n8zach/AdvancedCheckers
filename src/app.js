import { createGame, getLegalMoves, applyMove, endContinuation, moveBlockReason } from './engine.js';
import { parseCards, offers, purchasePrice, recordPurchase } from './cards.js';
import { CONFIG, loadProgress, saveProgress, startHands, playFromHand, drawReplacements, finishGame } from './progression.js';
import { applyCard, targets, cardDefinition } from './effects.js';
import { moveDefinition } from './card-effects/index.js';
import { cardUnavailableReason, targetRejection, cardMessage, moveSnapshot, moveMessages } from './activity.js';

const UI_CONFIG = Object.freeze({ computerDelayMs: 450, computerCardChance: 0.5, computerPurchaseChance: 0.5, computerContinueJumpChance: 0.5 });
const $ = id => document.getElementById(id);
let cards, progress, game, piles, selectedPiece, selectedCard, retreatPiece, phase = 'loading', generation = 0, purchaseOffers = [];
const randomItem = items => items[Math.floor(Math.random() * items.length)];
const cardByName = name => cards.find(card => card.name === name);

function addActivity(message) {
  const log = $('activity-log');
  const follow = log.scrollHeight - log.scrollTop - log.clientHeight <= 8;
  const entry = document.createElement('p');
  entry.textContent = message;
  log.append(entry);
  if (follow) log.scrollTop = log.scrollHeight;
}

function showNotice(message) {
  $('notice').textContent = message;
  $('notice').hidden = !message;
  if (message) addActivity(message);
}

function persist() {
  saveProgress(localStorage, progress);
}

function syncWallets() {
  for (const side of ['dark', 'light']) progress.players[side].wallet = game.players[side].wallet;
  persist();
}

function startGame() {
  generation++;
  game = createGame(progress.settings);
  for (const side of ['dark', 'light']) game.players[side].wallet = progress.players[side].wallet;
  game.captureReward = CONFIG.captureReward;
  piles = startHands(progress);
  phase = 'playing';
  selectedPiece = selectedCard = retreatPiece = null;
  $('rewards').hidden = true;
  showNotice('');
  addActivity('A new game started. You play dark.');
  render();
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
  $('record').textContent = `${progress.stats.wins} wins · ${progress.stats.losses} losses · ${progress.stats.draws} draws`;
  $('turn-label').textContent = phase !== 'playing' ? 'Game over' : game.turn === 'dark' ? 'Your turn' : 'Computer’s turn';
  $('turn-indicator').textContent = game.continuation ? 'Optional jump available' : '';
  $('end-jump').hidden = phase !== 'playing' || game.turn !== 'dark' || !game.continuation;
  $('draw').disabled = phase !== 'playing' || game.turn !== 'dark' || !!game.continuation;
  $('new-game').disabled = phase !== 'playing';
  const board = $('board');
  board.replaceChildren();
  board.style.gridTemplateColumns = `repeat(${game.size}, 1fr)`;
  const moves = selectedPiece && !selectedCard ? getLegalMoves(game, selectedPiece) : [];
  const validTargets = selectedCard ? targets(game, 'dark', selectedCard.name) : [];
  for (let row = game.size - 1; row >= 0; row--) for (let col = game.size - 1; col >= 0; col--) {
    const piece = game.pieces.find(item => item.row === row && item.col === col);
    const square = document.createElement('button');
    square.type = 'button';
    square.className = `square ${(row + col) % 2 ? 'dark' : 'light'}`;
    square.setAttribute('aria-label', `Row ${row + 1}, column ${col + 1}${piece ? `, ${piece.side} ${piece.king ? 'king' : 'man'}` : ''}`);
    if (piece?.id === selectedPiece || piece?.id === retreatPiece) square.classList.add('selected');
    if (moves.some(move => move.row === row && move.col === col) ||
      (retreatPiece && cardDefinition(selectedCard.name).destinations(game, 'dark').some(pos => pos.row === row && pos.col === col)) ||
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
    const label = side === 'dark' ? 'human' : 'computer';
    const player = game.players[side];
    const powerList = Object.entries(player.powers).filter(([, value]) => value).map(([key]) => key).join(', ') || 'none';
    $(label + '-info').textContent = `Wallet: ${phase === 'playing' ? player.wallet : progress.players[side].wallet} · Pieces: ${game.pieces.filter(piece => piece.side === side).length} · Powers: ${powerList}`;
    $(label + '-deck').textContent = `Draw pile: ${piles[side].draw.length} · Discard: ${piles[side].discard.length}`;
    const container = $(label + '-hand');
    container.replaceChildren();
    piles[side].hand.forEach((name, index) => {
      const card = cardByName(name);
      if (side === 'light') {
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
  const card = cardByName(piles.dark.hand[index]);
  const reason = cardUnavailableReason(game, 'dark', card, phase);
  if (reason) return addActivity(reason);
  if (selectedCard?.index === index) {
    selectedCard = retreatPiece = null;
    $('instruction').textContent = 'Play a card or select a piece to move.';
    render();
    return;
  }
  selectedPiece = retreatPiece = null;
  selectedCard = { ...card, index };
  const available = targets(game, 'dark', card.name);
  if (available[0]?.kind === 'player') return playHumanCard(available[0]);
  $('instruction').textContent = cardDefinition(card.name).selectionPrompt || `Choose a highlighted piece for ${card.name}.`;
  render();
}

function playHumanCard(target) {
  try {
    const message = cardMessage(game, 'dark', selectedCard, target);
    applyCard(game, 'dark', selectedCard, target);
    playFromHand(piles.dark, selectedCard.index);
    addActivity(message);
    selectedCard = retreatPiece = null;
    syncWallets();
    $('instruction').textContent = 'Play another card or select a piece to move.';
    if (game.winner) finish(game.winner); else render();
  } catch (error) { showNotice(error.message); }
}

function boardClick(row, col) {
  if (phase !== 'playing') return addActivity('The game is over. Start a new game to play.');
  if (game.turn !== 'dark') return addActivity("Wait for your turn to move or play a card.");
  const piece = game.pieces.find(item => item.row === row && item.col === col);
  if (selectedCard) {
    if (retreatPiece) {
      const definition = cardDefinition(selectedCard.name);
      if (!definition.destinations(game, 'dark').some(square => square.row === row && square.col === col)) {
        return addActivity(definition.invalidDestination);
      }
      return playHumanCard({ kind: 'piece', pieceId: retreatPiece, row, col });
    }
    if (cardDefinition(selectedCard.name).targetKind === 'captured') {
      return addActivity(cardDefinition(selectedCard.name).boardMessage || 'Choose a captured piece from your hand area.');
    }
    if (!piece || !targets(game, 'dark', selectedCard.name).some(target => target.pieceId === piece.id)) {
      return addActivity(targetRejection('dark', selectedCard.name, piece, game));
    }
    if (cardDefinition(selectedCard.name).destinations) {
      retreatPiece = piece.id;
      $('instruction').textContent = cardDefinition(selectedCard.name).destinationPrompt;
      return render();
    }
    return playHumanCard({ kind: 'piece', pieceId: piece.id });
  }
  if (selectedPiece && getLegalMoves(game, selectedPiece).some(move => move.row === row && move.col === col)) {
    try {
      const options = getLegalMoves(game, selectedPiece).filter(move => move.row === row && move.col === col);
      const alternate = options.find(option => option.kind !== 'capture') || options[1];
      const kind = options.length > 1 ? (confirm(moveDefinition(alternate.kind)?.choicePrompt || 'Use the capture move?') ? 'capture' : alternate.kind) : options[0].kind;
      const move = { ...options.find(option => option.kind === kind), pieceId: selectedPiece };
      const before = moveSnapshot(game, move);
      applyMove(game, selectedPiece, row, col, kind);
      for (const message of moveMessages(game, 'dark', move, before)) addActivity(message);
      syncWallets();
      if (game.continuation) {
        selectedPiece = game.continuation.pieceId;
        $('instruction').textContent = 'Continue jumping with the highlighted piece or end your turn.';
      } else {
        drawReplacements(piles.dark);
        selectedPiece = null;
        $('instruction').textContent = 'Select a piece to see its legal moves.';
      }
      if (game.winner) return finish(game.winner);
      render();
      if (game.turn === 'light') scheduleComputer();
    } catch (error) { showNotice(error.message); }
  } else if (piece && piece.side === 'dark' && getLegalMoves(game, piece.id).length) {
    selectedPiece = piece.id;
    render();
  } else if (piece?.side === 'dark' && moveBlockReason(game, piece)) {
    addActivity(moveBlockReason(game, piece));
  } else if (selectedPiece) {
    addActivity('Choose a highlighted legal destination or another movable piece.');
  } else if (piece?.side === 'dark') {
    addActivity('That piece has no legal moves right now.');
  } else {
    addActivity('Choose one of your movable pieces.');
  }
}

function computerTurn() {
  if (phase !== 'playing' || game.turn !== 'light') return;
  if (game.continuation && Math.random() >= UI_CONFIG.computerContinueJumpChance) {
    endContinuation(game);
    addActivity('The computer ended its jump.');
    drawReplacements(piles.light);
    if (game.winner) return finish(game.winner);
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
      const message = cardMessage(game, 'light', card, target);
      applyCard(game, 'light', card, target);
      playFromHand(piles.light, index);
      addActivity(message);
      syncWallets();
      if (game.winner) return finish(game.winner);
    }
  }
  const moves = game.pieces.filter(piece => piece.side === 'light').flatMap(piece => getLegalMoves(game, piece.id).map(move => ({ pieceId: piece.id, ...move })));
  if (!moves.length) return finish('dark');
  const move = randomItem(moves);
  const before = moveSnapshot(game, move);
  applyMove(game, move.pieceId, move.row, move.col, move.kind);
  for (const message of moveMessages(game, 'light', move, before)) addActivity(message);
  syncWallets();
  if (!game.continuation) drawReplacements(piles.light);
  if (game.winner) return finish(game.winner);
  render();
  if (game.turn === 'light') scheduleComputer();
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
  finishGame(progress, cards, result);
  persist();
  phase = 'rewards';
  selectedPiece = selectedCard = retreatPiece = null;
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

async function initialize() {
  try {
    const response = await fetch('data/cards.csv', { cache: 'no-store' });
    if (!response.ok) throw new Error(`Could not load card data (HTTP ${response.status}).`);
    cards = parseCards(await response.text());
    progress = loadProgress(localStorage, cards);
    const form = $('settings-form');
    for (const name of ['mandatoryCapture', 'multiJump']) form.elements[name].checked = progress.settings[name];
    form.elements.size.value = progress.settings.size;
    form.addEventListener('submit', event => {
      event.preventDefault();
      progress.settings.size = Number(form.elements.size.value);
      for (const name of ['mandatoryCapture', 'multiJump']) progress.settings[name] = form.elements[name].checked;
      persist();
      $('settings').hidden = true;
      showNotice('Settings saved for the next game.');
    });
    $('settings-toggle').addEventListener('click', () => { $('settings').hidden = !$('settings').hidden; });
    $('debug-toggle').addEventListener('click', () => { $('debug').hidden = !$('debug').hidden; });
    $('draw').addEventListener('click', () => { if (phase === 'playing' && game.turn === 'dark' && !game.continuation) finish('draw'); });
    $('end-jump').addEventListener('click', () => {
      if (phase !== 'playing' || game.turn !== 'dark' || !game.continuation) return;
      endContinuation(game);
      addActivity('You ended your jump.');
      drawReplacements(piles.dark);
      selectedPiece = null;
      $('instruction').textContent = 'Select a piece to see its legal moves.';
      if (game.winner) return finish(game.winner);
      render();
      scheduleComputer();
    });
    $('new-game').addEventListener('click', () => {
      if (phase === 'playing' && !confirm('Abandon this game? This counts as a loss and resets both decks and wallets.')) return;
      if (phase === 'playing') { finishGame(progress, cards, 'light'); persist(); addActivity('You abandoned the game.'); }
      startGame();
    });
    startGame();
  } catch (error) {
    showNotice(`Unable to start: ${error.message}`);
    $('turn-label').textContent = 'Game unavailable';
  }
}

initialize();
