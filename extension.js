const vscode = require('vscode');
const path = require('path');
const { snapshot, fmtTokens, fmtIn, windowName, home } = require('./codex');
const { Discord } = require('./discord');
const stats = require('./stats');

const activatedAt = Date.now();
let item, timer, statsTimer, discord, paused = false, last = null, life = null, cacheFile;
const cfg = () => vscode.workspace.getConfiguration('codexPresence');

function status(s) {
  if (!s) return 'none';
  const ageMin = (Date.now() - s.mtime) / 60000;
  const away = cfg().get('awayMinutes');
  if (away > 0 && ageMin > away) return 'away';
  if (s.working && ageMin < 5) return 'working';
  return 'idle';
}

function limitLine(l) {
  return l ? `${windowName(l.window_minutes)} ${Math.round(l.used_percent)}% (resets in ${fmtIn(l.resets_at)})` : null;
}

function render() {
  let s;
  try { s = snapshot(cfg().get('codexHome')); } catch (e) { s = null; }
  last = s;
  const st = status(s);
  const project = s && s.cwd ? path.basename(s.cwd) : '';
  const tok = s && s.tokens ? s.tokens.total_tokens : null;
  const doing = st === 'working' ? (s.activity || 'Working') : st === 'idle' ? 'Idle' : 'Away';
  const icon = { working: '$(sync~spin)', idle: '$(check)', away: '$(circle-slash)', none: '$(circle-slash)' }[st];

  if (st === 'none' || (st === 'away' && cfg().get('hideWhenStale'))) item.hide();
  else {
    item.text = `${icon} Codex: ${doing}${project ? ' · ' + project : ''}${cfg().get('showTokens') && tok ? ' · ' + fmtTokens(tok) + ' tok' : ''}`;
    item.tooltip = tooltip(s, doing);
    item.backgroundColor = s.limits && s.limits.primary && s.limits.primary.used_percent >= 90 ? new vscode.ThemeColor('statusBarItem.warningBackground') : undefined;
    item.show();
  }
  updateDiscord(s, st, doing, project);
}

function tooltip(s, doing) {
  const L = s.limits || {}, t = s.tokens || {};
  const ctx = s.lastTokens && s.contextWindow ? Math.round(100 * s.lastTokens.total_tokens / s.contextWindow) : null;
  const md = new vscode.MarkdownString([
    `**Codex — ${doing}**${s.thread ? `  \n_${s.thread}_` : ''}`,
    '',
    `| | |`, `|---|---|`,
    `| Model | ${s.model || '?'}${s.effort ? ` (${s.effort})` : ''} |`,
    `| Plan | ${L.plan_type || '?'} |`,
    L.primary ? `| Limit ${windowName(L.primary.window_minutes)} | ${Math.round(L.primary.used_percent)}% used · resets in ${fmtIn(L.primary.resets_at)} |` : '',
    L.secondary ? `| Limit ${windowName(L.secondary.window_minutes)} | ${Math.round(L.secondary.used_percent)}% used · resets in ${fmtIn(L.secondary.resets_at)} |` : '',
    L.credits && L.credits.has_credits ? `| Credits | ${L.credits.unlimited ? 'unlimited' : L.credits.balance} |` : '',
    `| Session tokens | ${fmtTokens(t.total_tokens)} (in ${fmtTokens(t.input_tokens)}, cached ${fmtTokens(t.cached_input_tokens)}, out ${fmtTokens(t.output_tokens)}) |`,
    ctx != null ? `| Context | ${ctx}% of ${fmtTokens(s.contextWindow)} |` : '',
    `| Today | ${life ? hours(life.todayMs) + ' · ' : ''}${fmtTokens(s.todayTokens)} tok in ${s.todaySessions} session(s) |`,
    life ? `| All-time | ${hours(life.ms)} · ${num(life.sessions)} sessions · ${num(life.prompts)} prompts · ${fmtTokens(life.tokens)} tok |` : '',
    s.started ? `| Session time | ${fmtDur(Date.now() - s.started)} |` : '',
    s.cwd ? `| Folder | ${s.cwd} |` : '',
  ].filter(x => x !== '').join('\n'));
  md.appendMarkdown(`\n\nDiscord: ${!cfg().get('discordClientId') ? 'off (no client ID)' : paused ? 'paused' : discord && discord.ready ? 'connected' : 'waiting for Discord'}`);
  return md;
}

const fmtDur = ms => { const m = Math.floor(ms / 60000); return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`; };

const prettyModel = m => !m ? 'Codex' : m.replace(/^gpt-/i, 'GPT-').replace(/-([a-z])([a-z]*)$/, (_, a, b) => ' ' + a.toUpperCase() + b);
const hours = ms => ms >= 36e5 ? (ms / 36e5).toFixed(ms >= 36e6 ? 0 : 1) + 'h' : Math.round(ms / 6e4) + 'm';
const num = n => n >= 1e3 ? (n / 1e3).toFixed(1) + 'k' : String(n);

// Each slide is [details, state], like the lines on the Claude card.
function slides(s, st, project) {
  const model = prettyModel(s.model);
  const where = cfg().get('showProject') && project ? ` in ${project}` : '';
  const sessTok = s.tokens && s.tokens.total_tokens ? fmtTokens(s.tokens.total_tokens) + ' tok' : null;
  const prompts = life && life.bySession[s.file] ? life.bySession[s.file].prompts : null;
  const L = s.limits || {};
  const out = [];
  if (st === 'working') out.push([`${s.activity || 'Working'}${where}`, [s.detail || model, prompts ? `${prompts} prompt${prompts === 1 ? '' : 's'}` : null, sessTok].filter(Boolean).join(' · ')]);
  else out.push([`Idle${where}`, `${model} · ${life ? hours(life.todayMs) : '?'} today`]);
  if (L.primary) out.push([`${windowName(L.primary.window_minutes)} limit · ${Math.round(L.primary.used_percent)}% used`,
    L.secondary ? `Weekly ${Math.round(L.secondary.used_percent)}% · resets in ${fmtIn(L.secondary.resets_at)}` : `Resets in ${fmtIn(L.primary.resets_at)}`]);
  if (st !== 'working' && life) out.push(
    [`${hours(life.ms)} on Codex all-time`, `${num(life.sessions)} sessions · ${num(life.prompts)} prompts`],
    [`Lifetime · ${fmtTokens(life.tokens)} tokens`, `${num(life.tools)} tool calls · ${num(life.files)} files`],
    [`${fmtTokens(life.fresh)} fresh tokens`, `${life.cachePct}% from cache`],
  );
  return out;
}

function updateDiscord(s, st, doing, project) {
  const id = cfg().get('discordClientId');
  if (!id || paused) { if (discord) { discord.dispose(); discord = null; } return; }
  if (!discord || discord.clientId !== id) { if (discord) discord.dispose(); discord = new Discord(id); }
  if (st === 'away' || st === 'none') return discord.set(null);
  const list = slides(s, st, project);
  const [details, state] = list[Math.floor(Date.now() / (Math.max(5, cfg().get('slideSeconds')) * 1000)) % list.length];
  const anim = st === 'working' ? (/Thinking|Writing/.test(s.activity || '') ? 'thinking' : 'working') : 'idle';
  const base = cfg().get('imageBaseUrl');
  const clip = x => x.length > 128 ? x.slice(0, 125) + '...' : x.padEnd(2);
  discord.set({
    details: clip(details),
    state: clip(state),
    // a Codex session can stay open for days: count from when VS Code opened at most
    timestamps: { start: Math.floor(Math.max(s.started || 0, activatedAt) / 1000) },
    assets: base ? { large_image: base.replace(/\/?$/, '/') + anim + '.gif', large_text: clip(st === 'working' ? `${doing} with ${prettyModel(s.model)}` : `${prettyModel(s.model)}${life ? ' · ' + hours(life.ms) + ' on Codex' : ''}`) } : undefined,
  });
}

async function refreshStats() {
  try { life = await stats.update(path.join(home(cfg().get('codexHome')), 'sessions'), cacheFile); } catch {}
}

async function menu() {
  const pick = await vscode.window.showQuickPick([
    { label: paused ? '$(play) Resume Discord card' : '$(debug-pause) Pause Discord card', id: 'toggle' },
    { label: '$(refresh) Refresh', id: 'refresh' },
    { label: '$(go-to-file) Open current Codex session file', id: 'open' },
    { label: '$(gear) Settings', id: 'settings' },
  ]);
  if (!pick) return;
  if (pick.id === 'toggle') vscode.commands.executeCommand('codexPresence.toggleDiscord');
  if (pick.id === 'refresh') render();
  if (pick.id === 'open' && last) vscode.window.showTextDocument(vscode.Uri.file(last.file));
  if (pick.id === 'settings') vscode.commands.executeCommand('workbench.action.openSettings', 'codexPresence');
}

function restart() {
  clearInterval(timer);
  timer = setInterval(render, Math.max(1, cfg().get('pollIntervalSec')) * 1000);
  render();
}

function activate(ctx) {
  item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 10000);
  item.command = 'codexPresence.menu';
  ctx.subscriptions.push(
    item,
    vscode.commands.registerCommand('codexPresence.menu', menu),
    vscode.commands.registerCommand('codexPresence.refresh', render),
    vscode.commands.registerCommand('codexPresence.toggleDiscord', () => {
      paused = !paused; ctx.globalState.update('paused', paused);
      vscode.window.showInformationMessage(`Codex Presence: Discord ${paused ? 'paused' : 'resumed'}`);
      render();
    }),
    vscode.workspace.onDidChangeConfiguration(e => e.affectsConfiguration('codexPresence') && restart()),
    { dispose: () => { clearInterval(timer); if (discord) discord.dispose(); } },
  );
  paused = ctx.globalState.get('paused', false);
  cacheFile = path.join(ctx.globalStorageUri.fsPath, 'stats-cache.json');
  refreshStats().then(render);
  statsTimer = setInterval(refreshStats, 60 * 1000);
  ctx.subscriptions.push({ dispose: () => clearInterval(statsTimer) });
  restart();
}

module.exports = { activate, deactivate() { if (discord) discord.dispose(); } };
