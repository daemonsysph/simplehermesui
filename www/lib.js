export function esc(s){ return String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }

function renderMath(tex, display){
  const k = globalThis.katex;
  if (!k || typeof k.renderToString !== 'function') return null;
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
  s = s.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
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
