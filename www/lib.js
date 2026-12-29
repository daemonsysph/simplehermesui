export function esc(s){ return String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }

let katexLoading = null;
export function ensureKatex(){
  if (globalThis.katex) return Promise.resolve(globalThis.katex);
  if (katexLoading) return katexLoading;
  katexLoading = new Promise((resolve) => {
    if (typeof document === 'undefined') { resolve(null); return; }
    const css = document.createElement('link');
    css.rel = 'stylesheet'; css.href = '/vendor/katex/katex.min.css';
    document.head.appendChild(css);
    const s = document.createElement('script');
    s.src = '/vendor/katex/katex.min.js'; s.defer = true;
    s.onload = () => {
      resolve(globalThis.katex || null);
      if (typeof globalThis.__onKatexReady === 'function') { try { globalThis.__onKatexReady(); } catch (e) {} }
    };
    s.onerror = () => resolve(null);
    document.head.appendChild(s);
  });
  return katexLoading;
}
function renderMath(tex, display){
  const k = globalThis.katex;
  if (!k || typeof k.renderToString !== 'function') { ensureKatex(); return null; }
  try { return k.renderToString(tex, { displayMode: !!display, throwOnError: false, strict: 'ignore' }); }
  catch (e) { return null; }
}

// A lone amount like "5", "5.99", "1,000" is currency prose, not math.
const CURRENCY = /^\d[\d.,]*$/;

// Backtick code spans, CommonMark-style: the opener can be a run of N
// backticks (``code with ` inside``) closed by a run of exactly N.
function inlineCodePass(s, put){
  let res = '', i = 0;
  while (i < s.length) {
    const tick = s.indexOf('`', i);
    if (tick < 0) { res += s.slice(i); break; }
    let n = 0; while (s[tick + n] === '`') n++;
    let j = tick + n, close = -1;
    while (j < s.length) {
      const k = s.indexOf('`', j);
      if (k < 0) break;
      let m = 0; while (s[k + m] === '`') m++;
      if (m === n) { close = k; break; }
      j = k + m;
    }
    if (close < 0) { res += s.slice(i, tick + n); i = tick + n; continue; }
    let code = s.slice(tick + n, close);
    // single-backtick spans stay on one line and must not be empty
    if (n === 1 && (!code || code.includes('\n'))) { res += s.slice(i, tick + 1); i = tick + 1; continue; }
    if (code.length >= 2 && code.startsWith(' ') && code.endsWith(' ') && code.trim()) code = code.slice(1, -1);
    res += s.slice(i, tick) + put('<code>' + esc(code) + '</code>');
    i = close + n;
  }
  return res;
}

function formatInline(raw){
  const holds = [];
  const put = (html) => { holds.push(html); return '\u0000' + (holds.length - 1) + '\u0000'; };
  let s = inlineCodePass(raw, put);
  // math before escaping so KaTeX receives raw source
  s = s.replace(/\$\$([\s\S]+?)\$\$/g, (all, tex) => { const h = renderMath(tex.trim(), true); return h ? put(h) : all; });
  s = s.replace(/\\\[([\s\S]+?)\\\]/g, (all, tex) => { const h = renderMath(tex.trim(), true); return h ? put(h) : all; });
  s = s.replace(/\\\(([\s\S]+?)\\\)/g, (all, tex) => { const h = renderMath(tex.trim(), false); return h ? put(h) : all; });
  // pandoc-style inline math: closing $ must not be followed by a digit,
  // which keeps "$5-$10" / "$100, $200" from turning into math
  s = s.replace(/\$([^\s$](?:[^$\n]*[^\s$])?)\$(?!\d)/g, (all, tex) => {
    if (CURRENCY.test(tex.trim())) return all;
    const h = renderMath(tex, false); return h ? put(h) : all;
  });
  s = esc(s);
  // links: http/https only (escaped url keeps &amp; valid in the attribute)
  s = s.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
  s = s.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/~~([^~\n]+)~~/g, '<del>$1</del>');
  // italic: *text* not preceded by word chars, _text_ only at word boundaries (keeps snake_case intact)
  s = s.replace(/(^|[^*\w])\*(?!\s)([^*\n]+?)\*(?![*\w])/g, '$1<em>$2</em>');
  s = s.replace(/(^|[\s(])_(?!\s)([^_\n]+?)_(?=$|[\s).,!?:;])/g, '$1<em>$2</em>');
  s = s.replace(/\u0000(\d+)\u0000/g, (_, i) => holds[+i] ?? '');
  return s;
}

function renderFence(lang, code, streaming){
  const l = (lang || '').trim().toLowerCase();
  return '<div class="code-block' + (streaming ? ' streaming' : '') + '"><div class="code-head"><span class="code-lang">' + esc(l || 'text') + '</span><button class="copy" type="button">Copy</button></div><pre><code' + (l ? ' class="lang-' + esc(l) + '"' : '') + '>' + esc(code) + '</code></pre></div>';
}

export function md(t){
  const text = String(t ?? '');
  const lines = text.split('\n');
  let out = '', buf = [], i = 0;
  const flush = () => { if (buf.length) { out += formatInline(buf.join('\n')); buf = []; } };
  while (i < lines.length) {
    const open = /^[ \t]{0,3}(`{3,}|~{3,})(.*)$/.exec(lines[i]);
    if (open && !(open[1][0] === '`' && open[2].includes('`'))) {
      const marker = open[1][0], len = open[1].length;
      const lang = open[2].trim().split(/\s+/)[0] || '';
      const closeRe = new RegExp('^[ \\t]{0,3}' + (marker === '`' ? '`' : '~') + '{' + len + ',}[ \\t]*$');
      let j = i + 1;
      while (j < lines.length && !closeRe.test(lines[j])) j++;
      const closed = j < lines.length;
      flush();
      out += renderFence(lang, lines.slice(i + 1, j).join('\n'), !closed);
      i = closed ? j + 1 : j;
      continue;
    }
    // heading # .. ######
    const hm = /^ {0,3}(#{1,6})[ \t]+(.+?)[ \t]*#*[ \t]*$/.exec(lines[i]);
    if (hm) {
      flush();
      const n = hm[1].length;
      out += '<h' + n + '>' + formatInline(hm[2]) + '</h' + n + '>';
      i++;
      continue;
    }
    // horizontal rule
    if (/^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/.test(lines[i])) {
      flush(); out += '<hr>'; i++; continue;
    }
    // blockquote
    if (/^ {0,3}>/.test(lines[i])) {
      flush();
      const q = [];
      while (i < lines.length && /^ {0,3}>/.test(lines[i])) { q.push(lines[i].replace(/^ {0,3}> ?/, '')); i++; }
      out += '<blockquote>' + formatInline(q.join('\n')) + '</blockquote>';
      continue;
    }
    // lists (-, *, + or 1. / 1))
    const lm = /^ {0,3}([-*+]|(\d+)[.)])[ \t]+(.*)$/.exec(lines[i]);
    if (lm) {
      flush();
      const ordered = !!lm[2];
      const tag = ordered ? 'ol' : 'ul';
      const start = ordered ? parseInt(lm[2], 10) : 1;
      const items = [];
      while (i < lines.length) {
        const m2 = /^ {0,3}([-*+]|(\d+)[.)])[ \t]+(.*)$/.exec(lines[i]);
        if (!m2 || (!!m2[2]) !== ordered) break;
        let text = m2[3];
        i++;
        while (i < lines.length && /^(?: {2,}|\t)/.test(lines[i]) && !/^ {0,3}([-*+]|\d+[.)])[ \t]+/.test(lines[i])) {
          text += '\n' + lines[i].replace(/^(?: {2,}|\t)+/, '');
          i++;
        }
        items.push('<li>' + formatInline(text) + '</li>');
      }
      out += '<' + tag + (ordered && start !== 1 ? ' start="' + start + '"' : '') + '>' + items.join('') + '</' + tag + '>';
      continue;
    }
    buf.push(lines[i]);
    i++;
  }
  flush();
  return out;
}

export function fmtDur(ms){ const s = Math.max(0, Math.round(ms/1000)); return s < 60 ? s + 's' : Math.floor(s/60) + 'm ' + (s%60) + 's'; }

// Failure/retry helpers. A failed send restores the prompt into the composer as
// a draft; retrying must never clobber text the user typed in the meantime.
export function inputAfterRetry(inputValue, failedText){
  return inputValue === failedText ? '' : inputValue;
}
export function draftAfterSend(storedDraft, sentText){
  return storedDraft === sentText ? '' : storedDraft;
}

/* ---------- tool rows (canonical tool.start / tool.complete payloads) ---------- */

// Canonical wire id is tool_id; older/relay payloads use call_id or id.
export function toolIdOf(p){
  const id = p && (p.tool_id || p.call_id || p.tool_call_id || p.id);
  return id == null ? '' : String(id);
}
export function toolNameOf(p){
  const n = p && (p.name || p.tool_name || p.tool || p.label);
  return n ? String(n) : 'tool';
}
function oneLine(s){ return String(s).replace(/\s+/g, ' ').trim(); }

// One-line header summary: gateway preview first, else the most telling arg,
// else compact JSON of the args.
export function toolSummary(p){
  if (!p) return '';
  if (typeof p.preview === 'string' && p.preview.trim()) return oneLine(p.preview);
  const args = (p.args && typeof p.args === 'object' && !Array.isArray(p.args)) ? p.args : null;
  if (args) {
    for (const k of ['command','cmd','path','file_path','query','url','pattern','description','prompt']) {
      if (typeof args[k] === 'string' && args[k].trim()) return oneLine(args[k]);
    }
    if (Object.keys(args).length) { try { return oneLine(JSON.stringify(args)); } catch (e) {} }
  }
  if (typeof p.args_text === 'string' && p.args_text.trim()) return oneLine(p.args_text);
  return oneLine(p.command || p.description || '');
}

// Arguments block: pretty-printed JSON (or the raw args_text when present).
export function toolArgsText(p){
  if (!p) return '';
  if (p.args && typeof p.args === 'object') return prettyJson(p.args);
  if (typeof p.args_text === 'string' && p.args_text.trim()) {
    const s = p.args_text.trim();
    try { const parsed = JSON.parse(s); if (parsed && typeof parsed === 'object') return prettyJson(parsed); } catch (e) {}
    return s;
  }
  return '';
}

// Result block: parsed result (strings that are JSON get pretty-printed),
// falling back to result_text / summary.
export function toolResultText(p){
  if (!p) return '';
  let r = p.result;
  if (r === undefined || r === null || r === '') r = p.result_text;
  if (r === undefined || r === null || r === '') r = p.summary;
  if (r === undefined || r === null) return '';
  return prettyJson(r);
}

// Pretty-print JSON values, including strings that hold JSON objects/arrays.
// Anything else is returned unchanged.
export function prettyJson(v){
  if (v == null) return '';
  if (typeof v === 'string') {
    const t = v.trim();
    if (!t) return '';
    if (t[0] === '{' || t[0] === '[') {
      try { return JSON.stringify(JSON.parse(t), null, 2); } catch (e) { return v; }
    }
    return v;
  }
  try { return JSON.stringify(v, null, 2); } catch (e) { return String(v); }
}

// Keep the DOM sane for huge outputs while saying what was cut.
export function capBlock(text, max = 20000){
  const s = String(text ?? '');
  if (s.length <= max) return s;
  return s.slice(0, max) + '\n… ' + (s.length - max) + ' more characters';
}

/* ---------- clarify / approval prompts ---------- */

const APPROVAL_LABELS = { once:'Approve once', session:'Approve for session', always:'Always allow', deny:'Deny' };
export function approvalChoiceLabel(c){
  return APPROVAL_LABELS[c] || String(c ?? '');
}

// Normalizes both wire shapes: the legacy server request (kind command/access/network,
// path/host/label/risk) and the canonical prompt payload (kind always "approval").
export function approvalCardModel(p){
  const x = p || {};
  const kind = x.kind === 'access' || x.kind === 'network' ? x.kind : 'command';
  const title = kind === 'access' ? 'Folder access' : kind === 'network' ? 'Network access' : 'Approve command?';
  const main = x.command || (kind === 'access' ? x.path : kind === 'network' ? x.host : '') || x.path || x.host || x.label || x.description || '';
  const extra = [];
  if (x.description && x.description !== main) extra.push(x.description);
  if (x.label && x.label !== main && x.label !== x.host) extra.push(x.label);
  if (x.risk) extra.push(x.risk);
  if (kind === 'access' && x.access && x.access !== 'read') extra.push('Access: ' + String(x.access).replace('_', ' '));
  const choices = (Array.isArray(x.choices) && x.choices.length ? x.choices : ['once', 'deny']).map(String);
  return { title, kind, main: String(main), desc: extra.join(' · '), risk: x.risk ? String(x.risk) : '', choices };
}

// One question list for both shapes: legacy {questions:[{qid,...}]} and canonical
// {prompt_id, question, choices, multi_select} (one prompt per question).
export function clarifyQuestions(p){
  const x = p || {};
  const norm = (q, fallbackId) => ({
    qid: q.qid != null ? String(q.qid) : String(fallbackId || 'q0'),
    question: q.question != null ? String(q.question) : '',
    choices: Array.isArray(q.choices) ? q.choices.map(String) : [],
    multi_select: !!q.multi_select,
  });
  if (Array.isArray(x.questions) && x.questions.length) return x.questions.map((q, i) => norm(q, 'q' + i));
  if (x.prompt_id || x.question != null) return [norm(x, x.prompt_id)];
  return [];
}

// Multi-select answers must arrive tool-side as a JSON array string
// (approval/clarify_gateway._parse_multi_select_response decodes it); single answers stay raw.
export function encodeClarifyAnswer(multiSelect, value){
  if (!multiSelect) return Array.isArray(value) ? value.join(', ') : String(value ?? '');
  const arr = Array.isArray(value) ? value.map(String) : (String(value ?? '').trim() ? [String(value)] : []);
  return JSON.stringify(arr);
}

// A live approval.request / clarify.request event payload -> pending request object.
export function promptEventReq(type, payload){
  const p = payload || {};
  if (!p.prompt_id) return null;
  if (type === 'approval.request') return { id: String(p.prompt_id), method: 'approval', params: p, canonical: true };
  if (type === 'clarify.request') return { id: String(p.prompt_id), method: 'clarify', params: p, canonical: true };
  return null;
}

// Prompt id a settled/cancelled/cancelled-old-wire event resolves, or '' when irrelevant.
export function promptSettledId(type, payload){
  const p = payload || {};
  if (type === 'approval.settled' || type === 'clarify.settled') return p.prompt_id ? String(p.prompt_id) : '';
  if (type === 'request.cancel') return p.id ? String(p.id) : '';
  if (type === 'approval.cancelled' || type === 'approval.received') return String(p.request_id || p.prompt_id || p.id || '');
  return '';
}

/* ---------- keyboard / viewport / focus helpers ---------- */

// Layout height for the visual viewport (so an on-screen keyboard shrinks the
// app instead of covering the composer) and whether a keyboard is likely open.
export function viewportMetrics(vv, win){
  const v = vv || {};
  const w = win || {};
  const height = Math.round(v.height || w.innerHeight || 0);
  const base = Math.round(w.innerHeight || height);
  const kb = height > 0 && base - height > 120;
  return { height, kb };
}

// A newly arrived prompt card takes focus unless the user is mid-draft in the
// composer — never yank focus away from text they are typing.
export function shouldFocusCard(activeEl, draft){
  const id = (activeEl && activeEl.id) || '';
  const tag = String((activeEl && activeEl.tagName) || '').toUpperCase();
  if (id === 'input' || tag === 'TEXTAREA') return !String(draft ?? '').trim();
  return true;
}

/* ---------- empty state & connection copy ---------- */

// Starter prompts on a brand-new, empty chat. Clicking one fills the composer
// (never auto-sends) so the user can edit or discard it like any other draft.
export const EMPTY_STARTERS = [
  'What can you do?',
  'Summarize what is in my notes',
  'Help me debug a failing command',
];

/* ---------- slash-command palette ---------- */

export const SLASH_CMDS = [
  { cmd: '/new', desc: 'Start a new chat' },
  { cmd: '/stop', desc: 'Stop the running turn' },
  { cmd: '/sessions', desc: 'Reload the session list' },
  { cmd: '/help', desc: 'Show commands' },
];

// The active slash token, lowercased, while the composer holds a bare "/..."
// (no whitespace yet); '' once arguments or ordinary prose begin.
export function slashQuery(text){
  const s = String(text ?? '');
  if (!s.startsWith('/') || /\s/.test(s)) return '';
  return s.toLowerCase();
}

// Commands matching the current composer text.
export function slashMatches(text, cmds = SLASH_CMDS){
  const q = slashQuery(text);
  return q ? cmds.filter(c => c.cmd.startsWith(q)) : [];
}

// Keyboard handling while the palette is open. Returns one of:
//   {action:'move', index}    arrow keys move the highlight (wraps)
//   {action:'accept', index}  tab / enter completes the highlighted command
//   {action:'send'}           enter sends the typed text as-is (exact command)
//   {action:'close'}          escape dismisses the palette
//   {action:'none'}           let the default textarea behavior run
export function slashKey(key, text, matches, active = -1){
  const items = Array.isArray(matches) ? matches : [];
  if (key === 'Escape') return { action: 'close', index: -1 };
  if (!items.length) return { action: 'none', index: -1 };
  if (key === 'ArrowDown' || key === 'ArrowUp') {
    const delta = key === 'ArrowDown' ? 1 : -1;
    const base = active < 0 ? (delta > 0 ? -1 : 0) : active;
    return { action: 'move', index: (base + delta + items.length) % items.length };
  }
  if (key === 'Tab') return { action: 'accept', index: active >= 0 ? active : 0 };
  if (key === 'Enter') {
    const typed = String(text ?? '').trim().toLowerCase();
    if (items.some(c => c.cmd === typed)) return { action: 'send', index: -1 };
    return { action: 'accept', index: active >= 0 ? active : 0 };
  }
  return { action: 'none', index: -1 };
}

// One-line-per-command /help output, kept in sync with the palette list.
export function helpText(cmds = SLASH_CMDS){
  const lines = (cmds || []).map(c => c.cmd + ' — ' + c.desc);
  return 'Commands\n' + lines.join('\n') + '\n\nAnything else starting with / is sent to Hermes.';
}

// Header label + connection notice for each websocket state. The notice is
// empty while connecting/connected so boot never flashes a warning; it tells
// the user their draft is safe once the connection actually drops.
export function connView(wsState, err){
  const map = {
    idle: ['warn', 'Not connected', ''],
    connecting: ['warn', 'Connecting…', ''],
    open: ['ok', 'Connected', ''],
    reconnecting: ['warn', 'Reconnecting…', 'Connection lost — retrying… Your draft is kept.'],
    offline: ['bad', 'Offline', 'Offline — cannot reach Hermes. Retrying… Your draft is kept.'],
  };
  const [cls, label, notice] = map[wsState] || map.idle;
  const full = (wsState === 'reconnecting' && err) ? label + ' (' + String(err).slice(0, 70) + ')' : label;
  return { cls, label: full, notice };
}

// Human-readable message for a JSON-RPC error frame: keep the code message and
// append the gateway's detail/reason when it adds information (canonical wire
// refusals carry details like "invalid params for prompt.submit: ...").
export function rpcErrorText(error){
  if (!error) return 'request failed';
  let msg = error.message || 'request failed';
  const data = error.data;
  let detail = '';
  if (data && typeof data === 'object') detail = data.detail || data.reason || '';
  else if (typeof data === 'string') detail = data;
  if (typeof detail !== 'string') { try { detail = JSON.stringify(detail); } catch (e) { detail = ''; } }
  detail = detail.trim();
  if (detail && detail !== msg && !msg.includes(detail)) msg += ': ' + detail;
  return msg;
}

// Stored session rows carry several ids: resolved_id (lineage tip the gateway
// resumes), id (root row) and session_id (segment). The official Desktop client
// opens `resolved_id || id`; never session_id first.
export function sessionRowId(row){
  if (!row || typeof row !== 'object') return '';
  return String(row.resolved_id || row.id || row.session_id || '');
}
export function sessionMatchesId(row, id){
  if (!row || !id) return false;
  return [row.resolved_id, row.id, row.session_id].some(x => x && String(x) === String(id));
}
// Drawer list: hide abandoned zero-message shells unless it is the current chat.
export function visibleSessions(rows, active){
  const list = Array.isArray(rows) ? rows : [];
  const keepActive = r => active && (sessionMatchesId(r, active.stored_id) || sessionMatchesId(r, active.id));
  const out = list.filter(r => (r.message_count || 0) > 0 || r.running || keepActive(r));
  return out.length ? out : list;
}
