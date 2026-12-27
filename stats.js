// Lifetime stats over every Codex session file. Rollout files only grow, so each
// file is read once and afterwards only from the byte offset where we stopped.
const fs = require('fs');
const path = require('path');

const GAP = 5 * 60 * 1000; // pauses longer than this don't count as time on Codex
const dayKey = t => { const d = new Date(t); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; };
const TOOL_ITEMS = new Set(['CommandExecution', 'FileChange', 'Extension', 'McpToolCall', 'WebSearch']);

function scanLine(line, e) {
  if (line.startsWith('{"timestamp":"')) {
    const t = Date.parse(line.slice(14, 38));
    if (t) {
      if (e.lastTs && t > e.lastTs && t - e.lastTs < GAP) { const k = dayKey(t); e.days[k] = (e.days[k] || 0) + (t - e.lastTs); }
      if (!e.lastTs || t > e.lastTs) e.lastTs = t;
    }
  }
  if (line.includes('"type":"token_count"')) {
    try {
      const u = JSON.parse(line).payload.info.total_token_usage;
      e.tokens = u.total_tokens || 0; e.cached = u.cached_input_tokens || 0; e.input = u.input_tokens || 0; e.output = u.output_tokens || 0;
    } catch {}
  } else if (line.includes('"type":"item_completed"')) {
    let it; try { it = JSON.parse(line).payload.item; } catch { return; }
    if (!it) return;
    if (it.type === 'UserMessage') e.prompts++;
    if (TOOL_ITEMS.has(it.type)) e.tools++;
    if (it.type === 'FileChange' && it.changes) for (const f of Object.keys(it.changes)) if (!e.files.includes(f)) e.files.push(f);
  }
}

function scanFile(file, size, e) {
  const fd = fs.openSync(file, 'r');
  try {
    const CH = 8 * 1024 * 1024;
    let pos = e.offset, rest = '';
    while (pos < size) {
      const buf = Buffer.alloc(Math.min(CH, size - pos));
      fs.readSync(fd, buf, 0, buf.length, pos);
      pos += buf.length;
      const lines = (rest + buf.toString('utf8')).split('\n');
      rest = lines.pop();
      for (const l of lines) scanLine(l, e);
    }
    // ponytail: partial last line (Codex mid-write) is re-read next time; assumes UTF-8 split only at line ends
    e.offset = size - Buffer.byteLength(rest);
  } finally { fs.closeSync(fd); }
}

const empty = () => ({ offset: 0, size: 0, tokens: 0, cached: 0, input: 0, output: 0, prompts: 0, tools: 0, files: [], days: {}, lastTs: 0 });

// Async so the first big scan yields between files and doesn't freeze VS Code.
async function update(sessionsDir, cacheFile) {
  let cache = {};
  try { cache = JSON.parse(fs.readFileSync(cacheFile, 'utf8')); } catch {}
  const files = [];
  const walk = d => { let es; try { es = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const x of es) { const p = path.join(d, x.name); if (x.isDirectory()) walk(p); else if (x.name.endsWith('.jsonl')) files.push(p); } };
  walk(sessionsDir);
  let changed = false;
  for (const f of files) {
    let size; try { size = fs.statSync(f).size; } catch { continue; }
    const e = cache[f] || (cache[f] = empty());
    if (size < e.size) Object.assign(e, empty());
    if (size === e.size) continue;
    try { scanFile(f, size, e); } catch {}
    e.size = size; changed = true;
    await new Promise(r => setImmediate(r));
  }
  for (const f of Object.keys(cache)) if (!files.includes(f)) { delete cache[f]; changed = true; }
  if (changed) { fs.mkdirSync(path.dirname(cacheFile), { recursive: true }); fs.writeFileSync(cacheFile, JSON.stringify(cache)); }
  const t = totals(cache);
  t.bySession = cache;
  return t;
}

function totals(cache) {
  const t = { sessions: 0, tokens: 0, cached: 0, input: 0, output: 0, prompts: 0, tools: 0, ms: 0, todayMs: 0, days: 0 };
  const files = new Set(), today = dayKey(Date.now()), days = new Set();
  for (const e of Object.values(cache)) {
    t.sessions++; t.tokens += e.tokens; t.cached += e.cached; t.input += e.input; t.output += e.output;
    t.prompts += e.prompts; t.tools += e.tools;
    e.files.forEach(f => files.add(f.toLowerCase()));
    for (const [k, ms] of Object.entries(e.days)) { t.ms += ms; days.add(k); if (k === today) t.todayMs += ms; }
  }
  t.files = files.size; t.days = days.size;
  t.fresh = t.tokens - t.cached;
  t.cachePct = t.input ? Math.round(100 * t.cached / t.input) : 0;
  return t;
}

module.exports = { update, scanLine, empty, totals };
