// Minimal Discord RPC over the local IPC pipe (no dependency).
const net = require('net');
const path = require('path');

const pipe = i => process.platform === 'win32'
  ? `\\\\?\\pipe\\discord-ipc-${i}`
  : path.join(process.env.XDG_RUNTIME_DIR || process.env.TMPDIR || process.env.TMP || '/tmp', `discord-ipc-${i}`);

function frame(op, data) {
  const body = Buffer.from(JSON.stringify(data));
  const head = Buffer.alloc(8);
  head.writeInt32LE(op, 0);
  head.writeInt32LE(body.length, 4);
  return Buffer.concat([head, body]);
}

class Discord {
  constructor(clientId) { this.clientId = clientId; this.sock = null; this.ready = false; this.pending = undefined; this.connecting = false; }

  connect(i = 0) {
    if (i > 9) { this.connecting = false; return; }
    this.connecting = true;
    const sock = net.createConnection(pipe(i));
    let buf = Buffer.alloc(0);
    sock.once('connect', () => { this.sock = sock; sock.write(frame(0, { v: 1, client_id: this.clientId })); });
    sock.on('data', d => {
      buf = Buffer.concat([buf, d]);
      while (buf.length >= 8 && buf.length >= 8 + buf.readInt32LE(4)) {
        const len = buf.readInt32LE(4), op = buf.readInt32LE(0);
        let msg = {}; try { msg = JSON.parse(buf.slice(8, 8 + len)); } catch {}
        buf = buf.slice(8 + len);
        if (op === 3) sock.write(frame(4, msg)); // ping -> pong
        if (msg.evt === 'READY') { this.ready = true; this.connecting = false; if (this.pending !== undefined) this.send(this.pending); }
      }
    });
    sock.on('error', () => { if (!this.sock) this.connect(i + 1); });
    sock.on('close', () => { if (this.sock === sock) { this.sock = null; this.ready = false; this.connecting = false; } });
  }

  // activity === null clears the card
  set(activity) {
    const key = JSON.stringify(activity);
    if (key === this.lastSent && this.ready) return;
    this.pending = activity;
    if (this.ready) this.send(activity);
    else if (!this.sock && !this.connecting) this.connect();
  }

  send(activity) {
    this.lastSent = JSON.stringify(activity);
    this.sock.write(frame(1, { cmd: 'SET_ACTIVITY', args: { pid: process.pid, activity: activity || undefined }, nonce: String(Date.now()) }));
  }

  dispose() { try { if (this.ready) this.send(null); this.sock && this.sock.end(); } catch {} this.sock = null; this.ready = false; }
}

module.exports = { Discord };
