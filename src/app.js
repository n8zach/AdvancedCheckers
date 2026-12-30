import { createGame, getLegalMoves, applyMove, endContinuation, moveBlockReason, getRevivalDestination } from './engine.js';
import { parseCards, offers, purchasePrice, recordPurchase } from './cards.js';
import { CONFIG, newProgress, loadProgress, saveProgress, startHands, playFromHand, drawReplacements, finishGame } from './progression.js';
import { applyCard, targets, cardDefinition } from './effects.js';
import { moveDefinition } from './card-effects/index.js';
import { cardUnavailableReason, targetRejection, cardMessage, moveSnapshot, moveMessages } from './activity.js';
import { createConnection } from './online.js';
import { computerStrategy } from './computer-strategy.js';
import { loadPresentation, savePresentation, presentationSnapshot, presentationEvents, resultPresentation, pieceVisualIndicators, createSound, showCaptureFeedback, createWalletDisplay } from './presentation.js';
import { createDialog } from './dialog.js';
import { cardArtwork } from './card-art.js';

// Bump when the host/guest messages change so mismatched (e.g. cached) pages are detected.
const PROTOCOL_VERSION = 2;
const UI_CONFIG = Object.freeze({ computerDelayMs: 450, computerPurchaseChance: 0.5 });
const difficultyLabel = difficulty => difficulty === 'randumb' ? 'RanDumb' : `${difficulty[0].toUpperCase()}${difficulty.slice(1)}`;
const newRecord = () => ({ wins: 0, losses: 0, draws: 0 });
const $ = id => document.getElementById(id);
let cards, progress, localProgress, game, piles, computerDifficulty, computerLevel, selectedPiece, selectedCard, inspectedCard, retreatPiece, phase = 'loading', generation = 0, purchaseOffers = [];
// mode: 'computer' (single player), 'host' (authoritative online player, dark) or 'guest' (mirrors host state, light).
let mode = 'computer', me = 'dark', gameResult = null, net = null, outbox = [], onlineReady = false, connected = false;
let onlineStats = { wins: 0, losses: 0, draws: 0 };
let resultDetails = '';
// Online rewards: the host holds { step, offers, shop } for both sides; guests mirror their own view in guestReward.
let reward = null, guestReward = null;
let presentation = loadPresentation(localStorage), pendingEvents = [];
const walletDisplays = {};
const sound = createSound(() => presentation.sound);
const dialog = createDialog($('decision-dialog'));
const randomItem = items => items[Math.floor(Math.random() * items.length)];
const cardByName = name => cards.find(card => card.name === name);
const foe = () => me === 'dark' ? 'light' : 'dark';
const viewFor = viewer => ({ viewer, foe: mode === 'computer' ? 'Computer' : 'Opponent' });
const say = build => ({ dark: build(viewFor('dark')), light: build(viewFor('light')) });

function updatePresentation() {
  document.documentElement.dataset.skin = presentation.skin;
  document.documentElement.dataset.motion = presentation.motion ? 'on' : 'off';
  $('sound-toggle').textContent = presentation.sound ? 'Sound on' : 'Sound off';
  $('sound-toggle').setAttribute('aria-pressed', String(presentation.sound));
  const form = $('settings-form');
  form.elements.skin.value = presentation.skin;
  form.elements.sound.checked = presentation.sound;
  form.elements.motion.checked = presentation.motion;
}

function saveAppearance() {
  savePresentation(localStorage, presentation);
  updatePresentation();
}

function presentEvents(before, action) {
  const events = presentationEvents(before, game, action);
  pendingEvents.push(...events);
  for (const event of events) {
    if (event.type === 'walletGain') continue;
    sound.play(event.type);
    if (event.type === 'capture' && presentation.skin === 'pixel') {
      showCaptureFeedback($('capture-effects'), event, game.size, me);
      sound.play('coin');
    }
  }
}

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
  pendingEvents = [];
  $('capture-effects').replaceChildren();
  reward = guestReward = null;
  game = createGame(progress.settings);
  computerDifficulty = progress.settings.computerDifficulty;
  computerLevel = mode === 'computer' && progress.settings.autoAdvanceDifficulty ? progress.difficultyLevel : null;
  for (const side of ['dark', 'light']) game.players[side].wallet = progress.players[side].wallet;
  game.captureReward = CONFIG.captureReward;
  piles = startHands(progress);
  phase = 'playing';
  gameResult = null;
  resultDetails = '';
  if (mode === 'computer') progress.currentMatch = { game, piles, computerDifficulty, computerLevel };
  persist();
  selectedPiece = selectedCard = inspectedCard = retreatPiece = null;
  $('rewards').hidden = true;
  showNotice('');
  if (mode === 'host') {
    addActivity('A new online match started. You play dark.');
    outbox.push('A new online match started. You play light.');
  } else addActivity('A new match started. You play dark.');
  $('instruction').textContent = 'Select a piece to see its legal moves.';
  render();
  broadcast();
}

function restoreComputerMatch() {
  generation++;
  ({ game, piles, computerDifficulty, computerLevel } = progress.currentMatch);
  phase = 'playing';
  gameResult = null;
  resultDetails = '';
  selectedPiece = game.turn === me ? game.continuation?.pieceId ?? null : null;
  selectedCard = inspectedCard = retreatPiece = null;
  $('rewards').hidden = true;
  $('instruction').textContent = selectedPiece ? afterMoveText(true) : 'Select a piece to see its legal moves.';
  addActivity('Your computer match was restored.');
  render();
  if (game.turn === 'light') scheduleComputer();
}

function makeCardArt(card) {
  const art = document.createElement('span');
  art.className = 'card-art';
  art.setAttribute('aria-hidden', 'true');
  if (card.artwork) {
    const image = document.createElement('img');
    image.alt = '';
    image.addEventListener('error', () => {
      console.warn(`Could not load artwork for ${card.name}: ${card.artwork}`);
      art.innerHTML = cardArtwork();
    }, { once: true });
    image.src = card.artwork;
    art.append(image);
  } else art.innerHTML = cardArtwork();
  return art;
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
  const art = makeCardArt(card);
  button.append(art, title, description);
  button.addEventListener('click', onClick);
  return button;
}

function render() {
  if (!game) return;
  const opponent = foe();
  const myTurn = phase === 'playing' && game.turn === me;
  const stats = mode === 'computer' ? progress.stats : onlineStats;
  $('record').textContent = `${mode === 'computer' ? 'Computer run' : 'PvP session'}: ${stats.wins} wins · ${stats.losses} losses · ${stats.draws} draws`;
  const resultBanner = $('game-result');
  const result = gameResult && resultPresentation(gameResult, me, mode === 'computer' ? 'The computer' : 'Your opponent');
  const bannerText = result?.text || '';
  if (resultBanner.dataset.result !== bannerText || resultBanner.dataset.details !== resultDetails) {
    resultBanner.textContent = bannerText;
    if (resultDetails) {
      const details = document.createElement('span');
      details.className = 'game-result-details';
      details.textContent = resultDetails;
      resultBanner.append(details);
    }
    resultBanner.dataset.result = bannerText;
    resultBanner.dataset.details = resultDetails;
  }
  resultBanner.hidden = !result;
  $('turn-label').textContent = phase !== 'playing' ? 'Match over' : game.turn === me ? 'Your turn' : mode === 'computer' ? 'Computer’s turn' : 'Opponent’s turn';
  $('turn-indicator').textContent = game.continuation && myTurn ? 'Optional jump available' : '';
  $('end-jump').hidden = !myTurn || !game.continuation;
  $('draw').disabled = !myTurn || !!game.continuation;
  $('new-game').disabled = mode !== 'computer' || phase !== 'playing';
  $('new-run').disabled = mode !== 'computer';
  setText('opponent-name', mode === 'computer' ? 'Computer' : 'Opponent');
  const matchDifficulty = $('match-difficulty');
  matchDifficulty.hidden = mode !== 'computer';
  matchDifficulty.textContent = mode === 'computer' ? computerLevel === null
    ? `Current match difficulty: ${difficultyLabel(computerDifficulty)}`
    : `Current match difficulty: Level ${computerLevel} · ${progress.winStreak}/5 wins` : '';
  setText('opponent-hand-title', mode === 'computer' ? 'Computer hand' : 'Opponent hand');
  setText('my-side', me === 'dark' ? 'Dark' : 'Light');
  setAvatar('my-avatar', me);
  setAvatar('opponent-avatar', opponent);
  const board = $('board');
  const focusedSquare = document.activeElement?.closest?.('#board .square');
  const focusedPosition = focusedSquare?.dataset.position;
  board.replaceChildren();
  board.style.gridTemplateColumns = `repeat(${game.size}, 1fr)`;
  const moves = selectedPiece && !selectedCard ? getLegalMoves(game, selectedPiece) : [];
  const validTargets = selectedCard ? targets(game, me, selectedCard.name) : [];
  const revivalOptions = selectedCard?.name === 'revival' ? validTargets.map(target => ({
    ...target,
    number: target.pieceId.match(/-(\d+)$/)?.[1] ?? target.pieceId,
    destination: getRevivalDestination(game, me, target.pieceId)
  })) : [];
  const duplicateRevivalNumbers = new Set(revivalOptions
    .filter(option => revivalOptions.some(other => other !== option && other.number === option.number))
    .map(option => option.number));
  for (const option of revivalOptions) if (duplicateRevivalNumbers.has(option.number)) option.number = option.pieceId;
  // Each player sees their own side at the bottom of the board.
  const order = [...Array(game.size).keys()];
  if (me === 'dark') order.reverse();
  for (const row of order) for (const col of order) {
    const piece = game.pieces.find(item => item.row === row && item.col === col);
    const square = document.createElement('button');
    square.type = 'button';
    square.className = `square ${(row + col) % 2 ? 'dark' : 'light'}`;
    square.dataset.position = `${row},${col}`;
    const revivalNumbers = revivalOptions
      .filter(option => option.destination?.row === row && option.destination.col === col)
      .map(option => option.number);
    const powers = piece ? Object.entries(piece.powers).filter(([, value]) => value).map(([name, value]) => `${name}${typeof value === 'number' ? ` ${value}` : ''}`) : [];
    const indicators = piece ? pieceVisualIndicators(piece) : [];
    const powerNames = indicators.filter(indicator => indicator.key !== 'king').map(indicator => indicator.label);
    square.setAttribute('aria-label', `Row ${row + 1}, column ${col + 1}${piece ? `, ${piece.side} ${piece.king ? 'king' : 'man'}${powerNames.length ? `, powers: ${powerNames.join(', ')}` : ''}` : ', empty'}${revivalNumbers.length ? `, Revival options ${revivalNumbers.join(', ')}` : ''}`);
    const effects = pendingEvents.filter(event => event.row === row && event.col === col);
    for (const effect of effects) square.classList.add(`event-${effect.type}`);
    if (piece?.id === selectedPiece || piece?.id === retreatPiece) square.classList.add('selected');
    if (moves.some(move => move.row === row && move.col === col) ||
      revivalNumbers.length > 0 ||
      (retreatPiece && cardDefinition(selectedCard.name).destinations(game, me).some(pos => pos.row === row && pos.col === col)) ||
      (!retreatPiece && piece && validTargets.some(target => target.kind === 'piece' && target.pieceId === piece.id))) square.classList.add('destination');
    if (revivalNumbers.length) {
      const marker = document.createElement('span');
      marker.className = 'revival-marker';
      marker.textContent = revivalNumbers.join(', ');
      marker.setAttribute('aria-hidden', 'true');
      square.append(marker);
    }
    if (piece) {
      const token = document.createElement('span');
      token.className = `piece ${piece.side}-piece`;
      if (piece.king) {
        const crown = document.createElement('span');
        crown.className = 'classic-crown';
        crown.textContent = '♛';
        token.append(crown);
      }
      const movement = effects.find(event => event.fromRow !== undefined);
      if (movement) {
        token.classList.add('is-moving');
        const direction = me === 'dark' ? -1 : 1;
        token.style.setProperty('--from-x', `${(movement.fromCol - col) * 139 * direction}%`);
        token.style.setProperty('--from-y', `${(movement.fromRow - row) * 139 * direction}%`);
      }
      token.title = `${piece.side} ${piece.king ? 'king' : 'man'}${powerNames.length ? ` · ${powerNames.join(', ')}` : ''}`;
      square.title = token.title;
      if (powers.length) {
        const badge = document.createElement('span');
        badge.className = 'badge';
        badge.textContent = powers.map(power => power[0].toUpperCase()).join('');
        token.append(badge);
      }
      if (indicators.length) {
        const icons = document.createElement('span');
        icons.className = 'power-icons';
        icons.setAttribute('aria-hidden', 'true');
        icons.style.setProperty('--icon-columns', Math.min(2, indicators.length));
        for (const indicator of indicators) {
          const icon = document.createElement('span');
          icon.className = 'power-icon';
          icon.title = indicator.label;
          if (indicator.icon) {
            const image = document.createElement('img');
            image.alt = '';
            image.addEventListener('error', () => {
              console.warn(`Could not load power icon: ${indicator.icon}`);
              icon.replaceChildren(document.createTextNode('?'));
            }, { once: true });
            image.src = indicator.icon;
            icon.append(image);
          } else icon.textContent = '?';
          if (indicator.count !== null) {
            const count = document.createElement('span');
            count.className = 'power-count';
            count.textContent = String(indicator.count);
            icon.append(count);
          }
          icons.append(icon);
        }
        token.append(icons);
      }
      square.append(token);
    }
    square.addEventListener('click', () => boardClick(row, col));
    board.append(square);
  }
  if (focusedPosition) [...board.children].find(square => square.dataset.position === focusedPosition)?.focus({ preventScroll: true });
  for (const side of ['dark', 'light']) {
    const label = side === me ? 'human' : 'computer';
    const player = game.players[side];
    const powerList = Object.entries(player.powers).filter(([, value]) => value).map(([key]) => key).join(', ') || 'none';
    if (!walletDisplays[label]) {
      walletDisplays[label] = createWalletDisplay(document);
      $(label + '-info').replaceChildren(walletDisplays[label].element);
    }
    const pulse = presentation.skin === 'pixel' && presentation.motion && pendingEvents.some(event => event.type === 'walletGain' && event.side === side);
    walletDisplays[label].update(phase === 'playing' ? player.wallet : progress.players[side].wallet,
      ` · Pieces: ${game.pieces.filter(piece => piece.side === side).length} · Powers: ${powerList}`, pulse);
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
        if ((selectedCard || inspectedCard)?.index === index) button.classList.add('selected-card');
        container.append(button);
      }
    });
  }
  pendingEvents = [];
  if (selectedCard && cardDefinition(selectedCard.name).targetKind === 'captured') {
    const container = $('human-hand');
    for (const target of validTargets) {
      const button = document.createElement('button');
      button.className = 'button subtle';
      const targetName = selectedCard.name === 'revival'
        ? revivalOptions.find(option => option.pieceId === target.pieceId).number
        : target.pieceId;
      button.textContent = cardDefinition(selectedCard.name).targetLabel?.(targetName) || `Select ${targetName}`;
      button.addEventListener('click', () => playHumanCard(target));
      container.append(button);
    }
  }
  const detail = $('selected-card-detail');
  detail.replaceChildren();
  const displayedCard = selectedCard || inspectedCard;
  detail.hidden = !displayedCard;
  if (displayedCard) {
    const art = makeCardArt(displayedCard);
    const heading = document.createElement('h3');
    heading.textContent = `Selected: ${displayedCard.name}`;
    const description = document.createElement('p');
    description.textContent = displayedCard.effect;
    detail.append(art, heading, description);
    if (selectedCard && cardDefinition(selectedCard.name).targetKind === 'player') {
      const play = document.createElement('button');
      play.type = 'button';
      play.className = 'button';
      play.textContent = `Play ${selectedCard.name}`;
      play.addEventListener('click', () => playHumanCard(targets(game, me, selectedCard.name)[0]));
      detail.append(play);
    }
  }
  $('debug-output').textContent = JSON.stringify({ game, piles, progress }, null, 2);
}

function selectCard(index) {
  const card = cardByName(piles[me].hand[index]);
  const reason = cardUnavailableReason(game, me, card, phase);
  if ((selectedCard || inspectedCard)?.index === index) {
    selectedCard = inspectedCard = retreatPiece = null;
    $('instruction').textContent = 'Play a card or select a piece to move.';
    render();
    return;
  }
  if (reason) {
    selectedPiece = selectedCard = retreatPiece = null;
    inspectedCard = { ...card, index };
    addActivity(reason);
    render();
    return;
  }
  inspectedCard = null;
  selectedPiece = retreatPiece = null;
  sound.play('select');
  selectedCard = { ...card, index };
  const available = targets(game, me, card.name);
  $('instruction').textContent = available[0]?.kind === 'player' ? `Confirm ${card.name} in the card details.` : cardDefinition(card.name).selectionPrompt || `Choose a highlighted piece for ${card.name}.`;
  render();
}

// Applies an action for `side`. Only the computer-mode and host instances call this; guests send actions to the host.
function perform(side, action) {
  if (phase !== 'playing') throw new Error('The match is over.');
  if (game.turn !== side) throw new Error('It is not your turn.');
  const before = presentationSnapshot(game);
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
  if (mode === 'computer') progress.matchInProgress = true;
  syncWallets();
  if (game.winner) finish(game.winner);
  else persist();
  presentEvents(before, action);
}

// Runs the local player's action: directly when hosting/playing the computer, via the host when a guest.
function dispatch(action, instruction) {
  if (mode === 'guest') {
    selectedCard = inspectedCard = retreatPiece = null;
    net.send({ type: 'action', action });
    return render();
  }
  try {
    perform(me, action);
  } catch (error) { return showNotice(error.message); }
  selectedCard = inspectedCard = retreatPiece = null;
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

async function boardClick(row, col) {
  if (phase !== 'playing') return addActivity('The match is over. Start a new match to play.');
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
    let kind = options[0].kind;
    if (options.length > 1) {
      const currentGeneration = generation;
      const pieceId = selectedPiece;
      const prompt = moveDefinition(alternate.kind)?.choicePrompt?.replace('Choose Cancel', 'Choose Use other move') || 'Use the capture move?';
      const capture = await dialog.confirm({ heading: 'Choose your move', text: prompt, accept: 'Capture', cancel: 'Use other move' });
      if (currentGeneration !== generation || phase !== 'playing' || game.turn !== me || selectedPiece !== pieceId) return;
      kind = capture ? 'capture' : alternate.kind;
    }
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
  const action = computerStrategy({ game, hand: piles.light.hand, cardByName, difficulty: computerDifficulty, ...(computerLevel === null ? {} : { level: computerLevel }) });
  if (!action) return finish('dark');
  perform('light', action.type === 'end' ? { type: 'endJump' } : action);
  render();
  if (phase === 'playing' && game.turn === 'light') scheduleComputer();
}

function scheduleComputer() {
  const current = generation;
  setTimeout(() => {
    if (current !== generation) return;
    try { computerTurn(); } catch (error) { showNotice(`Computer turn failed: ${error.message}`); }
  }, presentation.skin === 'pixel' && presentation.motion && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 1200 : UI_CONFIG.computerDelayMs);
}

function finish(result) {
  if (phase !== 'playing') return;
  generation++;
  syncWallets();
  phase = 'rewards';
  gameResult = result;
  resultDetails = '';
  sound.play(resultPresentation(result, me).sound);
  selectedPiece = selectedCard = inspectedCard = retreatPiece = null;
  if (mode !== 'computer') {
    recordOnlineResult(result);
    setOnlineResultDetails();
    announceOnlineResult();
    if (mode === 'host') beginOnlineRewards(result);
    renderOnlineOver();
    return render();
  }
  const outcome = finishGame(progress, cards, result);
  const details = [];
  if (outcome.advanced) details.push(`Advancing difficulty to level ${progress.difficultyLevel}`);
  const { wallet } = progress.players.dark;
  details.push(result === 'light' ? `Wallet: lost ${outcome.walletLost} (20% penalty); ${wallet} remaining.` : `Wallet: ${wallet} (no penalty).`);
  if (progress.settings.autoAdvanceDifficulty) {
    const note = result === 'light' ? ' Win streak reset.' : result === 'draw' ? ' Draws do not change the streak.' : '';
    details.push(`Level ${progress.difficultyLevel} · ${progress.winStreak}/5 wins.${note}`);
  }
  const { wins, losses, draws } = progress.stats;
  details.push(`Run record: ${wins} wins · ${losses} losses · ${draws} draws`);
  resultDetails = details.join('\n');
  persist();
  $('instruction').textContent = resultPresentation(result, me, 'The computer').text;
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
  return resultPresentation(result, side).text;
}

function recordOnlineResult(result) {
  const key = result === 'draw' ? 'draws' : result === me ? 'wins' : 'losses';
  onlineStats[key]++;
}

function setOnlineResultDetails() {
  const { wins, losses, draws } = onlineStats;
  resultDetails = `PvP session: ${wins} wins · ${losses} losses · ${draws} draws`;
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
    sound.play('purchase');
    reward.step[side] = 'shop';
  } else if (action.type === 'buy') {
    const card = cardByName(action.name);
    if (reward.step[side] !== 'shop' || !card || !reward.shop[side].includes(card.name)) throw new Error('That card is not for sale.');
    const price = purchasePrice(card, player.bankerPurchases);
    if (player.wallet < price) throw new Error('Not enough points to buy that card.');
    player.wallet -= price;
    player.deck.push(card.name);
    recordPurchase(card, player);
    sound.play('purchase');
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
    note.textContent = 'Your opponent is ready for the next match.';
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
    sound.play('purchase');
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
      sound.play('purchase');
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
  next.textContent = 'Start next match';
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
  const before = game && presentationSnapshot(game);
  if (phase === 'playing' && state.phase !== 'playing' && state.result) {
    recordOnlineResult(state.result);
    sound.play(resultPresentation(state.result, me).sound);
  }
  game = state.game;
  if (before && phase === 'playing') presentEvents(before, null);
  piles = state.piles;
  phase = state.phase;
  gameResult = state.result;
  if (mode === 'guest' && gameResult) setOnlineResultDetails();
  for (const message of log) addActivity(message);
  for (const side of ['dark', 'light']) progress.players[side].wallet = state.wallets[side];
  guestReward = state.reward;
  if (guestReward) progress.players[me].bankerPurchases = guestReward.banker;
  selectedCard = inspectedCard = retreatPiece = null;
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

async function handleMessage(message) {
  if (!message || typeof message !== 'object') return;
  if (mode === 'guest') {
    if (message.type === 'state') receiveState(message);
    else if (message.type === 'error') showNotice(message.message);
    else if (message.type === 'draw-offer') {
      const connection = net;
      const accept = await dialog.confirm({ heading: 'Draw offer', text: 'Your opponent offers a draw. Accept?', accept: 'Accept draw', cancel: 'Decline' });
      if (net === connection && mode === 'guest' && phase === 'playing') net.send({ type: 'draw-response', accept });
    }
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
    selectedCard = inspectedCard = retreatPiece = selectedPiece = null;
    if (phase === 'playing') $('instruction').textContent = afterMoveText(false);
    render();
    broadcast();
  } else if (message.type === 'draw-offer') {
    if (phase !== 'playing') return;
    const connection = net;
    const accept = await dialog.confirm({ heading: 'Draw offer', text: 'Your opponent offers a draw. Accept?', accept: 'Accept draw', cancel: 'Decline' });
    if (net !== connection || mode !== 'host' || phase !== 'playing') return;
    if (accept) { finish('draw'); broadcast(); } else net.send({ type: 'draw-declined' });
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
      onlineStats = { wins: 0, losses: 0, draws: 0 };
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
      connected = false;
      onlineStats = { wins: 0, losses: 0, draws: 0 };
      if (phase === 'playing') {
        generation++;
        phase = 'rewards';
        selectedPiece = selectedCard = inspectedCard = retreatPiece = null;
        $('instruction').textContent = 'Your opponent disconnected.';
        addActivity('Your opponent disconnected.');
      }
      render();
      setOnlineStatus('Opponent disconnected. Leave the online match to play the computer, or host/join again.');
    },
    onError(error) {
      const text = error?.type === 'peer-unavailable' ? 'No match found with that code.' : `Connection problem: ${error?.message || error}`;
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
  onlineStats = { wins: 0, losses: 0, draws: 0 };
  gameResult = null;
  resultDetails = '';
  onlineReady = connected = false;
  outbox = [];
  generation++;
  setOnlineControls(true);
  net = createConnection(connectionHandlers());
  // Freeze the current match until the connection is established.
  phase = 'rewards';
  progress = newProgress(cards);
  progress.settings = { ...localProgress.settings };
  render();
}

async function hostGame() {
  if (!await abandonForOnline()) return;
  enterOnline('host');
  setOnlineStatus('Creating match…');
  try {
    await net.host(code => {
      onlineReady = true;
      setOnlineStatus(`Share this code with your opponent: ${code}. Waiting for them to join…`);
    });
  } catch (error) { connectionHandlers().onError(error); }
}

async function joinGame() {
  const code = $('online-code').value.trim();
  if (!code) return setOnlineStatus('Enter the host’s match code first.');
  if (!await abandonForOnline()) return;
  enterOnline('guest');
  setOnlineStatus('Connecting…');
  try { await net.join(code); } catch (error) { connectionHandlers().onError(error); }
}

async function abandonForOnline() {
  if (mode !== 'computer' || phase !== 'playing' || !progress.matchInProgress) return true;
  const currentGeneration = generation;
  if (!await dialog.confirm({
    heading: 'Abandon computer match?',
    text: 'Starting online play counts as a loss. You lose 20% of your wallet, rounded down (at least 1 if it is not empty), and your win streak resets.',
    accept: 'Abandon match', cancel: 'Keep playing'
  })) return false;
  if (mode !== 'computer' || generation !== currentGeneration || phase !== 'playing') return false;
  finishGame(progress, cards, 'light');
  persist();
  return true;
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
  onlineStats = { wins: 0, losses: 0, draws: 0 };
  onlineReady = false;
  setOnlineControls(false);
  setOnlineStatus('Host a match and share the code, or enter a friend’s code to join. The host plays dark. Online matches use fresh decks and a separate match record.');
  if (restart) startGame();
}

function wireOnline() {
  if (!$('online-toggle')) return;
  $('online-toggle').addEventListener('click', () => { $('online').hidden = !$('online').hidden; });
  $('online-host').addEventListener('click', hostGame);
  $('online-join').addEventListener('click', joinGame);
  $('online-leave').addEventListener('click', async () => {
    const connection = net;
    if (phase === 'playing' && !await dialog.confirm({ heading: 'Leave online match?', text: 'Your opponent will be disconnected.', accept: 'Leave match', cancel: 'Stay' })) return;
    if (net !== connection) return;
    leaveOnline();
  });
}

async function startComputerMatch(newRun = false) {
  if (mode !== 'computer') return;
  const currentGeneration = generation;
  if (phase === 'playing' && !await dialog.confirm({
    heading: newRun ? 'Start a new run?' : 'Abandon this match?',
    text: newRun ? 'This abandons the current match and starts a new run with a cleared record.' : 'This counts as a loss. You lose 20% of your wallet, rounded down (at least 1 if it is not empty), and your win streak resets.',
    accept: newRun ? 'Start new run' : 'Abandon match',
    cancel: 'Keep playing'
  })) return;
  if (mode !== 'computer' || currentGeneration !== generation) return;
  let abandoned = null;
  if (phase === 'playing') { abandoned = finishGame(progress, cards, 'light'); persist(); addActivity('You abandoned the match.'); }
  if (newRun) {
    progress.stats = newRecord();
    progress.players = newProgress(cards).players;
    progress.difficultyLevel = 1;
    progress.winStreak = 0;
    progress.matchInProgress = false;
    progress.currentMatch = null;
  }
  startGame();
  if (abandoned && !newRun) showNotice(`The abandoned match counted as a loss. Wallet: lost ${abandoned.walletLost}; ${progress.players.dark.wallet} remaining.`);
}

async function initialize() {
  try {
    const response = await fetch('data/cards.csv', { cache: 'no-store' });
    if (!response.ok) throw new Error(`Could not load card data (HTTP ${response.status}).`);
    cards = parseCards(await response.text());
    progress = localProgress = loadProgress(localStorage, cards);
    const unrestorableMatch = progress.matchInProgress && !progress.currentMatch;
    const form = $('settings-form');
    updatePresentation();
    for (const event of ['pointerdown', 'keydown']) document.addEventListener(event, sound.unlock, { passive: true });
    $('sound-toggle').addEventListener('click', () => {
      presentation.sound = !presentation.sound;
      saveAppearance();
      if (presentation.sound) { sound.unlock(); sound.play('select'); }
    });
    for (const name of ['skin', 'sound', 'motion']) form.elements[name].addEventListener('change', () => {
      presentation[name] = name === 'skin' ? form.elements[name].value : form.elements[name].checked;
      saveAppearance();
      if (name === 'sound' && presentation.sound) sound.unlock();
      render();
    });
    for (const name of ['mandatoryCapture', 'multiJump']) form.elements[name].checked = progress.settings[name];
    form.elements.size.value = progress.settings.size;
    form.elements.computerDifficulty.value = progress.settings.computerDifficulty;
    form.elements.autoAdvanceDifficulty.checked = progress.settings.autoAdvanceDifficulty;
    form.elements.computerDifficulty.disabled = progress.settings.autoAdvanceDifficulty;
    form.elements.autoAdvanceDifficulty.addEventListener('change', async () => {
      const checkbox = form.elements.autoAdvanceDifficulty;
      if (checkbox.checked) {
        const currentGeneration = generation;
        const currentMode = mode;
        const confirmed = await dialog.confirm({
          heading: 'Auto-advance difficulty',
          text: 'This will start a new run at difficulty level 1.',
          accept: 'OK', cancel: 'Cancel'
        });
        if (!confirmed || mode !== currentMode || generation !== currentGeneration) {
          checkbox.checked = localProgress.settings.autoAdvanceDifficulty;
          return;
        }
        localProgress.stats = newRecord();
        localProgress.players = newProgress(cards).players;
        localProgress.difficultyLevel = 1;
        localProgress.winStreak = 0;
        localProgress.matchInProgress = false;
        localProgress.currentMatch = null;
      }
      localProgress.settings.autoAdvanceDifficulty = checkbox.checked;
      form.elements.computerDifficulty.disabled = checkbox.checked;
      saveProgress(localStorage, localProgress);
      if (checkbox.checked && mode === 'computer') startGame();
      else if (mode === 'computer') render();
    });
    form.addEventListener('submit', event => {
      event.preventDefault();
      localProgress.settings.size = Number(form.elements.size.value);
      localProgress.settings.computerDifficulty = form.elements.computerDifficulty.value;
      for (const name of ['mandatoryCapture', 'multiJump']) localProgress.settings[name] = form.elements[name].checked;
      saveProgress(localStorage, localProgress);
      $('settings').hidden = true;
      showNotice('Settings saved for the next match.');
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
    $('new-game').addEventListener('click', () => startComputerMatch());
    $('new-run').addEventListener('click', () => startComputerMatch(true));
    wireOnline();
    if (progress.currentMatch) restoreComputerMatch();
    else {
      progress.matchInProgress = false;
      startGame();
      if (unrestorableMatch) showNotice('The previous match could not be restored because it was saved by an older version. Your run was not penalized.');
    }
  } catch (error) {
    showNotice(`Unable to start: ${error.message}`);
    $('turn-label').textContent = 'Match unavailable';
  }
}

initialize();
