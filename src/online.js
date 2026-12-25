const PEER_SRC = 'https://unpkg.com/peerjs@1.5.4/dist/peerjs.min.js';
const PREFIX = 'advanced-checkers-';
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_ATTEMPTS = 5;
let loading;

function loadPeer() {
  if (globalThis.Peer) return Promise.resolve(globalThis.Peer);
  loading ||= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = PEER_SRC;
    script.onload = () => resolve(globalThis.Peer);
    script.onerror = () => { loading = null; reject(new Error('Could not load PeerJS. Check your connection.')); };
    document.head.append(script);
  });
  return loading;
}

const randomCode = () => Array.from({ length: 5 }, () => ALPHABET[Math.floor(Math.random() * ALPHABET.length)]).join('');

// Thin wrapper over a single PeerJS data connection. handlers: onOpen, onMessage, onClose, onError.
export function createConnection(handlers) {
  let peer, conn;
  const attach = connection => {
    conn = connection;
    connection.on('open', () => handlers.onOpen());
    connection.on('data', data => handlers.onMessage(data));
    connection.on('close', () => { if (conn === connection) handlers.onClose(); });
    connection.on('error', error => handlers.onError(error));
    if (connection.open) handlers.onOpen();
  };
  const fail = error => handlers.onError(error);

  return {
    async host(onCode) {
      const Peer = await loadPeer();
      const start = attempt => {
        const code = randomCode();
        peer = new Peer(PREFIX + code);
        peer.on('open', () => onCode(code));
        peer.on('connection', connection => {
          if (conn?.open) connection.on('open', () => connection.close());
          else attach(connection);
        });
        peer.on('error', error => {
          if (error.type === 'unavailable-id' && attempt < CODE_ATTEMPTS) { peer.destroy(); start(attempt + 1); } else fail(error);
        });
      };
      start(1);
    },
    async join(code) {
      const Peer = await loadPeer();
      peer = new Peer();
      peer.on('open', () => attach(peer.connect(PREFIX + code.trim().toUpperCase(), { reliable: true, serialization: 'json' })));
      peer.on('error', fail);
    },
    send(message) {
      if (conn?.open) conn.send(message);
    },
    close() {
      const old = conn;
      conn = null;
      old?.close();
      peer?.destroy();
      peer = null;
    }
  };
}
