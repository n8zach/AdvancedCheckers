import { powerDefinition } from './card-effects/index.js';

export const PRESENTATION_KEY = 'advanced-checkers-presentation-v1';
export const PRESENTATION_DEFAULTS = Object.freeze({ skin: 'classic', sound: true, motion: true });

export function loadPresentation(storage) {
  const raw = storage.getItem(PRESENTATION_KEY);
  if (!raw) return { ...PRESENTATION_DEFAULTS };
  try {
    const saved = JSON.parse(raw);
    return {
      skin: ['classic', 'pixel'].includes(saved.skin) ? saved.skin : PRESENTATION_DEFAULTS.skin,
      sound: typeof saved.sound === 'boolean' ? saved.sound : PRESENTATION_DEFAULTS.sound,
      motion: typeof saved.motion === 'boolean' ? saved.motion : PRESENTATION_DEFAULTS.motion
    };
  } catch {
    return { ...PRESENTATION_DEFAULTS };
  }
}

export function savePresentation(storage, preferences) {
  storage.setItem(PRESENTATION_KEY, JSON.stringify(preferences));
}

export function piecePowerIndicators(powers) {
  return Object.entries(powers).filter(([, value]) => value).map(([key, value]) => {
    const visual = powerDefinition('piece', key)?.visual;
    const label = visual?.label || key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[-_]/g, ' ');
    const count = visual?.count && typeof value === 'number' ? value : null;
    return { key, label: count === null ? label : `${label} ${count}`, icon: visual?.icon || '', count };
  });
}

export function pieceVisualIndicators(piece) {
  const powers = piecePowerIndicators(piece.powers);
  return piece.king ? [{ key: 'king', label: 'King', icon: 'data/power-icons/king.svg', count: null }, ...powers] : powers;
}

// Capture only public board state: this also works with a guest's masked snapshot.
export function presentationSnapshot(game) {
  return {
    pieces: game.pieces.map(piece => ({ ...piece, powers: { ...piece.powers } })),
    players: Object.fromEntries(['dark', 'light'].map(side => [side, { ...game.players[side], powers: { ...game.players[side].powers } }])),
    turn: game.turn,
    winner: game.winner
  };
}

export function presentationEvents(before, after, action = null) {
  if (!before || !after) return [];
  const events = [];
  const old = new Map(before.pieces.map(piece => [piece.id, piece]));
  const current = new Map(after.pieces.map(piece => [piece.id, piece]));
  for (const piece of after.pieces) {
    const previous = old.get(piece.id);
    const location = { row: piece.row, col: piece.col };
    if (!previous) events.push({ type: 'revive', ...location });
    else {
      if (previous.row !== piece.row || previous.col !== piece.col) {
        const likelyNudge = !action && previous.powers.nudge && Math.abs(previous.row - piece.row) === 2 && before.pieces.length === after.pieces.length;
        const type = action?.type === 'card' || (action?.kind && !['move', 'capture'].includes(action.kind)) || likelyNudge ? 'powerMove' : 'move';
        events.push({ type, ...location, fromRow: previous.row, fromCol: previous.col });
      }
      if (!previous.king && piece.king) events.push({ type: 'king', ...location });
      if (previous.side !== piece.side) events.push({ type: 'power', ...location });
      const keys = new Set([...Object.keys(previous.powers), ...Object.keys(piece.powers)]);
      for (const key of keys) {
        if (previous.powers[key] === piece.powers[key]) continue;
        events.push({ type: key === 'armor' ? ((piece.powers[key] || 0) > (previous.powers[key] || 0) ? 'armorGain' : 'armorLoss') : 'power', ...location });
      }
    }
  }
  for (const piece of before.pieces) if (!current.has(piece.id)) {
    const capturer = after.pieces.find(item => {
      const previous = old.get(item.id);
      return previous && previous.side !== piece.side && item.side === previous.side &&
        previous.row + item.row === 2 * piece.row && previous.col + item.col === 2 * piece.col &&
        Math.abs(previous.row - item.row) === 2 && Math.abs(previous.col - item.col) === 2;
    });
    const delta = capturer ? after.players[capturer.side].wallet - before.players[capturer.side].wallet : null;
    events.push({ type: 'capture', row: piece.row, col: piece.col, side: piece.side, walletSide: capturer?.side ?? null, delta });
  }
  for (const side of ['dark', 'light']) {
    if (JSON.stringify(before.players[side].powers) !== JSON.stringify(after.players[side].powers)) events.push({ type: 'power' });
  }
  if (!action && !events.length && ['dark', 'light'].some(side => before.players[side].wallet !== after.players[side].wallet)) events.push({ type: 'power' });
  if (action?.type === 'card' && !events.length) events.push({ type: 'power' });
  for (const side of ['dark', 'light']) {
    if (after.players[side].wallet > before.players[side].wallet) events.push({ type: 'walletGain', side });
  }
  if (before.turn !== after.turn) events.push({ type: 'turn' });
  return events;
}

export function resultPresentation(result, side, opponent = 'Your opponent') {
  if (result === 'draw') return { text: 'Match drawn.', sound: 'draw' };
  if (result === side) return { text: 'You won!', sound: 'win' };
  return { text: `${opponent} won.`, sound: 'loss' };
}

export function showCaptureFeedback(layer, event, size, viewer, schedule = setTimeout) {
  const marker = document.createElement('span');
  marker.className = 'capture-feedback';
  const row = viewer === 'dark' ? size - 1 - event.row : event.row;
  const col = viewer === 'dark' ? size - 1 - event.col : event.col;
  marker.style.left = `${(col + 0.5) * 100 / size}%`;
  marker.style.top = `${(row + 0.5) * 100 / size}%`;
  marker.style.width = `${100 / size}%`;
  marker.style.height = `${100 / size}%`;
  const piece = document.createElement('span');
  piece.className = `piece ${event.side}-piece captured-piece`;
  marker.append(piece);
  if (event.delta !== null) {
    const amount = document.createElement('span');
    amount.className = `capture-amount capture-amount-${event.walletSide}`;
    amount.textContent = event.delta > 0 ? `+${event.delta}` : String(event.delta);
    marker.append(amount);
  }
  layer.append(marker);
  schedule(() => marker.remove(), 1300);
}

export function createWalletDisplay(doc) {
  const element = doc.createElement('span');
  const label = doc.createElement('span');
  const details = doc.createElement('span');
  label.textContent = 'Wallet: ';
  let number;
  return {
    element,
    update(value, detail, pulse) {
      if (!number || pulse) {
        number = doc.createElement('span');
        number.className = pulse ? 'wallet-number wallet-increase' : 'wallet-number';
        const current = number;
        if (pulse) {
          const clearPulse = () => current.classList.remove('wallet-increase');
          current.addEventListener('animationend', clearPulse, { once: true });
          current.addEventListener('animationcancel', clearPulse, { once: true });
        }
        element.replaceChildren(label, number, details);
      }
      number.textContent = String(value);
      details.textContent = detail;
    }
  };
}

const NOTES = {
  move: [330, 440], powerMove: [330, 550, 660], capture: [180, 110], coin: [988, 1319, 1976],
  power: [440, 660, 880], revive: [330, 440, 660], king: [523, 659, 784, 1047],
  armorGain: [440, 660], armorLoss: [250, 140], turn: [440], win: [523, 659, 784, 1047],
  loss: [392, 330, 262], draw: [440, 392], select: [520], purchase: [660, 880]
};

export function createSound(getEnabled) {
  let context;
  function unlock() {
    if (!getEnabled()) return;
    try {
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      if (!AudioContext) return;
      context ||= new AudioContext();
      if (context.state === 'suspended') context.resume().catch(() => {});
    } catch (error) {
      console.warn('Audio unavailable:', error);
    }
  }
  function play(type) {
    if (!getEnabled() || !context || context.state !== 'running') return;
    try {
      const notes = NOTES[type] || NOTES.power;
      const start = context.currentTime;
      notes.forEach((frequency, index) => {
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        const at = start + index * 0.065;
        oscillator.type = 'square';
        oscillator.frequency.value = frequency;
        gain.gain.setValueAtTime(0.0001, at);
        gain.gain.exponentialRampToValueAtTime(0.035, at + 0.01);
        gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.12);
        oscillator.connect(gain);
        gain.connect(context.destination);
        oscillator.start(at);
        oscillator.stop(at + 0.13);
      });
    } catch (error) {
      console.warn('Could not play game sound:', error);
    }
  }
  return { unlock, play };
}
