export function esc(s){ return String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
export function md(t){
  let out = esc(t);
  out = out.replace(/```(\w+)?\n?([\s\S]*?)```/g, (m, lang, code) => '<pre><code>' + code + '</code></pre>');
  out = out.replace(/`([^`\n]+)`/g, '<code>$1</code>');
  out = out.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  return out;
}
export function fmtDur(ms){ const s = Math.max(0, Math.round(ms/1000)); return s < 60 ? s + 's' : Math.floor(s/60) + 'm ' + (s%60) + 's'; }
