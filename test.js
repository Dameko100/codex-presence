// node test.js — checks the parser, then prints a snapshot of your real Codex data
const assert = require('assert');
const { parse, snapshot, fmtTokens, fmtIn } = require('./codex');
const { scanLine, empty, totals, update } = require('./stats');

const j = o => JSON.stringify(o);
const lines = [
  j({ timestamp: '2026-01-01T00:00:00Z', type: 'session_meta', payload: { id: 'abc', timestamp: '2026-01-01T00:00:00Z', cwd: 'D:\\x\\proj' } }),
  j({ timestamp: '2026-01-01T00:00:01Z', type: 'turn_context', payload: { model: 'gpt-x', effort: 'low', cwd: 'D:\\x\\proj' } }),
  j({ timestamp: '2026-01-01T00:00:02Z', type: 'event_msg', payload: { type: 'task_started' } }),
  j({ timestamp: '2026-01-01T00:00:03Z', type: 'event_msg', payload: { type: 'item_completed', item: { type: 'UserMessage' } } }),
  j({ timestamp: '2026-01-01T00:00:03Z', type: 'event_msg', payload: { type: 'item_completed', item: { type: 'FileChange', changes: { 'D:\\x\\proj\\AGENTS.md': {} } } } }),
  j({ timestamp: '2026-01-01T00:00:03Z', type: 'event_msg', payload: { type: 'item_completed', item: { type: 'CommandExecution', parsed_cmd: [{ cmd: 'npm test' }] } } }),
  j({ timestamp: '2026-01-01T00:00:04Z', type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: { total_tokens: 1500 } }, rate_limits: { primary: { used_percent: 51, window_minutes: 300 } } } }),
  '{broken json',
];
let s = parse(lines.join('\n'));
assert.strictEqual(s.model, 'gpt-x');
assert.strictEqual(s.working, true);
assert.strictEqual(s.activity, 'Running commands');
assert.strictEqual(s.detail, 'Run · npm');
const e = empty();
lines.forEach(l => scanLine(l, e));
assert.deepStrictEqual([e.prompts, e.tools, e.files.length, e.tokens], [1, 2, 1, 1500]);
assert.strictEqual(totals({ a: e }).tokens, 1500);
assert.strictEqual(s.tokens.total_tokens, 1500);
assert.strictEqual(s.limits.primary.used_percent, 51);
s = parse(lines.concat(j({ type: 'event_msg', payload: { type: 'task_complete' } })).join('\n'));
assert.strictEqual(s.working, false);
assert.strictEqual(fmtTokens(91409063), '91.4M');
assert.strictEqual(fmtIn(Date.now() / 1000 + 3 * 3600 + 60), '3h 1m');
{ // brand-new session: no turn_context yet -> model comes from config.toml
  const fs = require('fs'), p = require('path'), dir = fs.mkdtempSync(p.join(require('os').tmpdir(), 'cxp-'));
  fs.mkdirSync(p.join(dir, 'sessions'));
  fs.writeFileSync(p.join(dir, 'config.toml'), 'model = "gpt-9-test"\nmodel_reasoning_effort = "high"\n');
  fs.writeFileSync(p.join(dir, 'sessions', 'rollout-2026-01-01T00-00-00-x.jsonl'), [lines[0], lines[2]].join('\n') + '\n');
  const fresh = snapshot(dir);
  assert.deepStrictEqual([fresh.model, fresh.effort, fresh.working, fresh.tokens], ['gpt-9-test', 'high', true, undefined]);
  fs.rmSync(dir, { recursive: true });
}
console.log('parser ok');

const real = snapshot();
console.log(real ? { model: real.model, effort: real.effort, working: real.working, activity: real.activity, thread: real.thread,
  tokens: fmtTokens(real.tokens && real.tokens.total_tokens), limits: real.limits && { primary: real.limits.primary, secondary: real.limits.secondary, plan: real.limits.plan_type },
  today: fmtTokens(real.todayTokens) + ' in ' + real.todaySessions } : 'no Codex sessions found');

const t0 = Date.now(), cache = require('path').join(require('os').tmpdir(), 'codex-presence-test.json');
update(require('path').join(require('os').homedir(), '.codex', 'sessions'), cache).then(t => {
  const { bySession, ...rest } = t;
  console.log('lifetime', { ...rest, hours: (t.ms / 36e5).toFixed(1), todayH: (t.todayMs / 36e5).toFixed(1) }, 'scan ms', Date.now() - t0);
  const t1 = Date.now();
  return update(require('path').join(require('os').homedir(), '.codex', 'sessions'), cache).then(() => console.log('rescan ms', Date.now() - t1));
});
