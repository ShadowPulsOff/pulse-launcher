// Discord Rich Presence : parle directement à l'appli Discord ouverte sur le PC
// (pas besoin de module en plus). Affiche "Joue à Pulse Launcher — <jeu>" sur ton profil.
const net = require('net');

const OP = { HANDSHAKE: 0, FRAME: 1, CLOSE: 2, PING: 3, PONG: 4 };

class DiscordPresence {
  constructor() {
    this.clientId = '';
    this.sock = null;
    this.ready = false;
    this.activity = null;
    this.buffer = Buffer.alloc(0);
    this.retryTimer = null;
    this.status = 'off'; // off | connecting | connected | absent
  }

  setClientId(id) {
    id = String(id || '').trim();
    if (id === this.clientId && (this.sock || this.retryTimer)) return;
    this.clientId = id;
    this.disconnect();
    if (/^\d{15,22}$/.test(id)) this.connect();
    else this.status = 'off';
  }

  connect(index = 0) {
    if (!this.clientId || process.platform !== 'win32') return;
    if (index > 9) { this.status = 'absent'; this.scheduleRetry(); return; }
    this.status = 'connecting';

    const sock = net.createConnection(`\\\\?\\pipe\\discord-ipc-${index}`);
    sock.once('connect', () => {
      this.sock = sock;
      this.buffer = Buffer.alloc(0);
      this.send(OP.HANDSHAKE, { v: 1, client_id: this.clientId });
    });
    sock.once('error', () => {
      sock.destroy();
      if (this.sock !== sock) this.connect(index + 1); // Discord n'est pas sur ce tuyau : on essaie le suivant
    });
    sock.on('data', (d) => this.onData(d));
    sock.on('close', () => {
      if (this.sock === sock) {
        this.sock = null;
        this.ready = false;
        this.status = 'absent';
        this.scheduleRetry();
      }
    });
  }

  scheduleRetry() {
    clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => { this.retryTimer = null; this.connect(); }, 30000);
  }

  disconnect() {
    clearTimeout(this.retryTimer);
    this.retryTimer = null;
    if (this.sock) { const s = this.sock; this.sock = null; s.destroy(); }
    this.ready = false;
  }

  send(op, payload) {
    if (!this.sock) return;
    const json = Buffer.from(JSON.stringify(payload), 'utf8');
    const header = Buffer.alloc(8);
    header.writeInt32LE(op, 0);
    header.writeInt32LE(json.length, 4);
    this.sock.write(Buffer.concat([header, json]));
  }

  onData(chunk) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    while (this.buffer.length >= 8) {
      const op = this.buffer.readInt32LE(0);
      const len = this.buffer.readInt32LE(4);
      if (this.buffer.length < 8 + len) return;
      let payload = {};
      try { payload = JSON.parse(this.buffer.subarray(8, 8 + len).toString('utf8')); } catch {}
      this.buffer = this.buffer.subarray(8 + len);

      if (op === OP.FRAME && payload.evt === 'READY') {
        this.ready = true;
        this.status = 'connected';
        this.push();
      } else if (op === OP.PING) {
        this.send(OP.PONG, payload);
      } else if (op === OP.CLOSE) {
        // Client ID refusé par Discord
        this.status = 'refused';
        this.disconnect();
      }
    }
  }

  setActivity(activity) {
    this.activity = activity;
    this.push();
  }

  push() {
    if (!this.ready) return;
    const args = { pid: process.pid };
    if (this.activity) args.activity = this.activity;
    this.send(OP.FRAME, { cmd: 'SET_ACTIVITY', args, nonce: `${Date.now()}-${Math.random()}` });
  }
}

module.exports = { DiscordPresence };
