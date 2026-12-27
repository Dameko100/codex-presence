const fs = require('fs');
const path = require('path');
const os = require('os');

const home = custom => custom || process.env.CODEX_HOME || path.join(os.homedir(), '.codex');

// ponytail: full walk + stat of sessions/ each poll; fine for a few thousand files, index by date folders if it gets slow
function listSessions(dir) {
  const out = [];
  const walk = d => {
    let entries;
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.jsonl')) { try { out.push({ file: p, mtime: fs.statSync(p).mtimeMs }); } catch {} }
    }
  };
  walk(dir);
  return out.sort((a, b) => b.mtime - a.mtime);
}

function readTail(file, bytes = 2 * 1024 * 1024) {
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    const start = Math.max(0, size - bytes);
    const buf = Buffer.alloc(size - start);
    fs.readSync(fd, buf, 0, buf.length, start);
    const text = buf.toString('utf8');
    return start > 0 ? text.slice(text.indexOf('\n') + 1) : text;
  } finally { fs.closeSync(fd); }
}

// Pure: turns the tail of a rollout .jsonl into the latest known state.
function parse(text) {
  const s = { activity: null, working: false };
  for (const line of text.split('\n')) {
    if (!line) continue;
    let o; try { o = JSON.parse(line); } catch { continue; }
    const p = o.payload || {};
    if (o.type === 'session_meta') { s.sessionId = p.id; s.started = Date.parse(p.timestamp); s.cwd = p.cwd; s.cliVersion = p.cli_version; }
    else if (o.type === 'turn_context') { s.model = p.model; s.effort = p.effort; s.cwd = p.cwd || s.cwd; }
    else if (p.type === 'token_count') {
      if (p.info) { s.tokens = p.info.total_token_usage; s.contextWindow = p.info.model_context_window; s.lastTokens = p.info.last_token_usage; }
      if (p.rate_limits) s.limits = p.rate_limits;
    }
    else if (p.type === 'task_started') { s.sawEdge = true; s.working = true; s.activity = 'Thinking'; s.detail = null; s.turnStart = Date.parse(o.timestamp); }
    else if (p.type === 'task_complete') { s.sawEdge = true; s.working = false; s.activity = null; s.detail = null; }
    else if (p.type === 'item_completed' && p.item) {
      const it = p.item;
      if (it.type === 'CommandExecution') { s.activity = 'Running commands'; s.detail = shortCmd(it); }
      else if (it.type === 'FileChange' && it.changes) { const f = Object.keys(it.changes); s.activity = 'Editing files'; s.detail = 'Edit · ' + path.basename(f[0] || '') + (f.length > 1 ? ` +${f.length - 1}` : ''); }
      else if (it.type === 'Extension' || it.type === 'WebSearch') { s.activity = 'Searching'; s.detail = 'Web search'; }
      else if (it.type === 'Reasoning') { s.activity = 'Thinking'; s.detail = null; }
      else if (it.type === 'AgentMessage') { s.activity = 'Writing'; s.detail = null; }
      else if (it.type === 'McpToolCall') { s.activity = 'Using tools'; s.detail = it.tool || it.server || null; }
    }
    if (o.timestamp) s.lastEvent = Date.parse(o.timestamp);
  }
  return s;
}

function shortCmd(it) {
  const c = (it.parsed_cmd && it.parsed_cmd[0] && it.parsed_cmd[0].cmd) || [].concat(it.command || []).slice(-1)[0] || '';
  const word = String(c).trim().split(/\s+/)[0] || 'command';
  return 'Run · ' + path.basename(word).replace(/\.exe$/i, '');
}

function threadName(dir, id) {
  if (!id) return null;
  try {
    const lines = readTail(path.join(dir, 'session_index.jsonl'), 512 * 1024).split('\n');
    for (let i = lines.length - 1; i >= 0; i--) {
      if (!lines[i].includes(id)) continue;
      try { const o = JSON.parse(lines[i]); if (o.id === id) return o.thread_name; } catch {}
    }
  } catch {}
  return null;
}

const cache = new Map(); // file -> { mtime, state }
let lastModel = null; // { model, effort } from the newest session that had one

function configModel(dir) {
  try {
    const t = fs.readFileSync(path.join(dir, 'config.toml'), 'utf8');
    const m = t.match(/^model\s*=\s*"([^"]+)"/m), e = t.match(/^model_reasoning_effort\s*=\s*"([^"]+)"/m);
    return m ? { model: m[1], effort: e && e[1] } : null;
  } catch { return null; }
}
function stateOf(file, mtime) {
  const c = cache.get(file);
  if (c && c.mtime === mtime) return c.state;
  const prev = c ? c.state : {};
  const st = parse(readTail(file));
  // model / meta may have scrolled out of the tail on huge sessions: keep what we knew
  for (const k of ['model', 'effort', 'cwd', 'started', 'sessionId', 'tokens', 'limits', 'contextWindow']) if (st[k] == null) st[k] = prev[k];
  // a turn still running whose start scrolled out of the tail: keep the previous working flag
  if (!st.sawEdge && prev.working) { st.working = true; st.activity = st.activity || prev.activity; }
  if (st.started == null) st.started = parseStartFromName(file);
  if (st.sessionId == null) st.sessionId = (path.basename(file).match(/([0-9a-f]{8}-[0-9a-f-]{27,})\.jsonl$/) || [])[1];
  cache.set(file, { mtime, state: st });
  return st;
}

function parseStartFromName(file) {
  const m = path.basename(file).match(/rollout-(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)-(\d\d)/);
  return m ? Date.parse(`${m[1]}T${m[2]}:${m[3]}:${m[4]}`) : null;
}

function snapshot(customHome) {
  const dir = home(customHome);
  const files = listSessions(path.join(dir, 'sessions'));
  if (!files.length) return null;
  const s = { ...stateOf(files[0].file, files[0].mtime), file: files[0].file, mtime: files[0].mtime };
  s.thread = threadName(dir, s.sessionId);
  // brand-new session: model is written a moment after the turn starts
  if (s.model) lastModel = { model: s.model, effort: s.effort };
  else { const m = lastModel || configModel(dir); if (m) { s.model = m.model; s.effort = s.effort || m.effort; } }
  // ponytail: "today" = sum of cumulative totals of sessions touched today; a session begun yesterday counts whole
  const midnight = new Date().setHours(0, 0, 0, 0);
  s.todayTokens = 0; s.todaySessions = 0;
  for (const f of files) {
    if (f.mtime < midnight) break;
    const t = stateOf(f.file, f.mtime).tokens;
    s.todaySessions++;
    if (t) s.todayTokens += t.total_tokens || 0;
  }
  return s;
}

const fmtTokens = n => n == null ? '?' : n >= 1e9 ? (n / 1e9).toFixed(1) + 'B' : n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'k' : String(n);
function fmtIn(epochSec) {
  if (!epochSec) return '?';
  const m = Math.max(0, Math.round((epochSec * 1000 - Date.now()) / 60000));
  const d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60);
  return d ? `${d}d ${h}h` : h ? `${h}h ${m % 60}m` : `${m}m`;
}
const windowName = min => !min ? '' : min >= 10080 ? 'weekly' : min >= 1440 ? `${Math.round(min / 1440)}d` : `${Math.round(min / 60)}h`;

module.exports = { parse, snapshot, fmtTokens, fmtIn, windowName, home };
