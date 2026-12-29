export function esc(s){ return String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }

function renderMath(tex, display){
  const k = globalThis.katex;
  if (!k || typeof k.renderToString !== 'function') return null;
  try { return k.renderToString(tex, { displayMode: !!display, throwOnError: false, strict: 'ignore' }); }
  catch (e) { return null; }
}

function formatInline(raw){
  const holds = [];
  const put = (html) => { holds.push(html); return '\u0000' + (holds.length - 1) + '\u0000'; };
  let s = raw;
  // inline code first so math/asterisks inside it are untouched
  s = s.replace(/`([^`\n]+)`/g, (_, c) => put('<code>' + esc(c) + '</code>'));
  // math before escaping so KaTeX receives raw source
  s = s.replace(/\$\$([\s\S]+?)\$\$/g, (all, tex) => { const h = renderMath(tex.trim(), true); return h ? put(h) : all; });
  s = s.replace(/\\\[([\s\S]+?)\\\]/g, (all, tex) => { const h = renderMath(tex.trim(), true); return h ? put(h) : all; });
  s = s.replace(/\\\(([\s\S]+?)\\\)/g, (all, tex) => { const h = renderMath(tex.trim(), false); return h ? put(h) : all; });
  s = s.replace(/\$([^\s$](?:[^$\n]*[^\s$])?)\$/g, (all, tex) => { const h = renderMath(tex, false); return h ? put(h) : all; });
  s = esc(s);
  s = s.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/\u0000(\d+)\u0000/g, (_, i) => holds[+i] ?? '');
  return s;
}

export function md(t){
  const text = String(t ?? '');
  const fence = /```([\w+.-]*)[ \t]*\n?([\s\S]*?)```/g;
  let out = '', last = 0, m;
  while ((m = fence.exec(text)) !== null) {
    out += formatInline(text.slice(last, m.index));
    const lang = (m[1] || '').trim().toLowerCase();
    const code = m[2].replace(/\n$/, '');
    out += '<div class="code-block"><div class="code-head"><span class="code-lang">' + esc(lang || 'text') + '</span><button class="copy" type="button">Copy</button></div><pre><code' + (lang ? ' class="lang-' + esc(lang) + '"' : '') + '>' + esc(code) + '</code></pre></div>';
    last = m.index + m[0].length;
  }
  out += formatInline(text.slice(last));
  return out;
}

export function fmtDur(ms){ const s = Math.max(0, Math.round(ms/1000)); return s < 60 ? s + 's' : Math.floor(s/60) + 'm ' + (s%60) + 's'; }
