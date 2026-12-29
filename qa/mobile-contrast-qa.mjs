// Text contrast QA: renders the full chat surface in prefers-color-scheme
// light (default) or dark (argv[3] === 'dark') and checks every visible text
// element's effective contrast ratio (color, ancestor opacity, background).
import puppeteer from '/tmp/qa/node_modules/puppeteer-core/lib/esm/puppeteer/puppeteer-core.js';
const CHROME = '/root/.cache/puppeteer/chrome/linux-159.0.8152.0/chrome-linux64/chrome';
const outDir = process.argv[2] || '/root/simplehermesui/qa';
const theme = process.argv[3] === 'dark' ? 'dark' : 'light';
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox','--disable-gpu'] });
const page = await browser.newPage();
await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: theme }]);
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const errs = [];
page.on('pageerror', e => errs.push(String(e)));
page.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
await page.goto('http://hermesui.lan/', { waitUntil: 'networkidle2', timeout: 20000 });

const res = await page.evaluate(async () => {
  const ui = window.__ui;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  ui.state.active = { id: 'qa-sess', stored_id: 'qa-sess', title: 'QA' };
  ui.state.execGen = 3;
  ui.state.pending = []; ui.state.msgs = []; ui.state.working = false;
  ui.state.sessions = [
    { id: 'qa-sess', title: 'Polish run', updated_at: new Date().toISOString(), preview: 'light theme contrast' },
    { id: 'other', title: 'Earlier chat', updated_at: new Date(Date.now() - 86400000).toISOString(), preview: 'hello' },
  ];
  ui.renderChat();
  const sent = [];
  ui.state.ws = { readyState: 1, send: s => sent.push(JSON.parse(s)) };
  const col = document.getElementById('col');

  // Regular messages of every role
  ui.addMsg('user', 'Check the light theme contrast please');
  ui.addMsg('assistant', 'Here is a **bold** answer with `inline code`.\n\n```js\nconst x = 1;\n```');
  ui.addMsg('system', 'Stopped.');
  ui.addMsg('error', 'Request failed: gateway timeout');

  // Work block with live + done + errored tool rows, then expand a row
  ui.handleEvent('message.start', {});
  ui.handleEvent('tool.start', { tool_id: 'call-a', name: 'terminal', preview: 'ls -la', args: { command: 'ls -la' } });
  ui.handleEvent('tool.start', { tool_id: 'call-b', name: 'read_file', args: { path: '/root/x.md' } });
  ui.handleEvent('tool.complete', { tool_id: 'call-b', name: 'read_file', duration_s: 0.35, result: '{"ok":true}' });
  ui.handleEvent('tool.complete', { tool_id: 'call-a', name: 'terminal', duration_s: 1.4, result: 'total 8' });
  ui.handleEvent('tool.start', { tool_id: 'call-c', name: 'web_search', args: { query: 'x' } });
  ui.handleEvent('tool.complete', { tool_id: 'call-c', name: 'web_search', error: '403 forbidden' });
  ui.handleEvent('message.complete', { status: 'ok' });
  await sleep(20);
  const work = col.querySelector('.work');
  if (work) { work.classList.remove('collapsed'); work.classList.add('done'); }
  const firstRow = col.querySelector('.toolrow');
  if (firstRow) firstRow.classList.add('open');

  // Prompt cards: open approval, answered approval, settled clarify
  ui.handleEvent('approval.request', { prompt_id: 'qa-p1', kind: 'command', command: 'rm -rf /tmp/cache', description: 'Clean build cache', risk: 'low' }, 'qa-sess');
  await sleep(20);
  const card1 = col.querySelectorAll('.prompt-card')[0];
  card1.querySelectorAll('.pc-btns .btn')[0].click();
  await sleep(20);
  const lastRpc = sent.filter(x => x.method).slice(-1)[0];
  ui.onFrame(JSON.stringify({ id: lastRpc.id, result: { status: 'ok' } }));
  await sleep(20);
  ui.handleEvent('clarify.request', { prompt_id: 'qa-p2', question: 'Which branch?', choices: ['main', 'feat/polish'] }, 'qa-sess');
  await sleep(20);
  const card2 = col.querySelectorAll('.prompt-card')[1];
  ui.handleEvent('clarify.settled', { prompt_id: 'qa-p2' }, 'qa-sess');
  await sleep(20);

  // Banner + slash popup + drawer
  const banner = document.getElementById('banner');
  if (banner) banner.classList.add('show');
  const slash = document.querySelector('.slash-pop');
  if (slash) slash.classList.add('show');
  const drawer = document.querySelector('.drawer');
  const scrim = document.querySelector('.scrim');
  if (drawer) drawer.classList.add('open');
  if (scrim) scrim.classList.add('show');
  await sleep(30);

  const parse = c => {
    // computed styles may be rgb()/rgba() or color(srgb r g b / a) from color-mix()
    const m = c.match(/rgba?\(([^)]+)\)/);
    if (m) {
      const p = m[1].split(/[\s,\/]+/).filter(Boolean).map(Number);
      return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
    }
    const s = c.match(/color\(srgb ([^)]+)\)/);
    if (s) {
      const p = s[1].split(/[\s\/]+/).filter(Boolean).map(Number);
      return { r: p[0] * 255, g: p[1] * 255, b: p[2] * 255, a: p.length > 3 ? p[3] : 1 };
    }
    return { r: 0, g: 0, b: 0, a: 1 };
  };
  const lum = ({ r, g, b }) => {
    const f = v => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const ratio = (a, b) => { const l1 = lum(a), l2 = lum(b); return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05); };
  const over = (fg, bg, a) => ({ r: fg.r * a + bg.r * (1 - a), g: fg.g * a + bg.g * (1 - a), b: fg.b * a + bg.b * (1 - a), a: 1 });
  const effBg = el => {
    let node = el, acc = null; // stack of layers (top first)
    while (node && node.nodeType === 1) {
      const c = parse(getComputedStyle(node).backgroundColor);
      if (c.a > 0) acc = acc ? { ...c, a: c.a } : c;
      node = node.parentElement;
    }
    // Composite: easiest correct-enough path is to walk root->el blending; recompute
    const layers = [];
    node = el;
    while (node && node.nodeType === 1) {
      const c = parse(getComputedStyle(node).backgroundColor);
      if (c.a > 0) layers.push(c);
      node = node.parentElement;
    }
    let bg = { r: 255, g: 255, b: 255, a: 1 };
    for (let i = layers.length - 1; i >= 0; i--) bg = over(layers[i], bg, layers[i].a);
    return bg;
  };
  const effOpacity = el => {
    let o = 1, n = el;
    while (n && n.nodeType === 1) { o *= Number(getComputedStyle(n).opacity || 1); n = n.parentElement; }
    return o;
  };
  const label = el => {
    const cls = (el.className && typeof el.className === 'string') ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : '';
    const txt = (el.textContent || '').trim().slice(0, 28);
    return el.tagName.toLowerCase() + cls + (txt ? ` "${txt}"` : '');
  };
  const results = [];
  const seen = new Set();
  const check = (el, text, colorCss, note) => {
    const cs = getComputedStyle(el);
    const fg = parse(colorCss || cs.color);
    const bg = effBg(el);
    const op = effOpacity(el);
    const eff = over(fg, bg, fg.a * op);
    const ratioVal = ratio(eff, bg);
    const fs = parseFloat(cs.fontSize);
    const bold = Number(cs.fontWeight) >= 700;
    const large = fs >= 24 || (bold && fs >= 18.66);
    const need = large ? 3 : 4.5;
    results.push({ el: label(el) + (note ? ' [' + note + ']' : ''), ratio: Math.round(ratioVal * 100) / 100, need, fs, pass: ratioVal >= need });
  };
  for (const el of document.querySelectorAll('#app *')) {
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    if (r.width === 0 || r.height === 0 || cs.visibility === 'hidden' || cs.display === 'none') continue;
    const own = Array.from(el.childNodes).filter(n => n.nodeType === 3 && n.textContent.trim()).map(n => n.textContent.trim()).join(' ');
    if (own && !el.closest('.katex')) { check(el, own); }
    if (el.matches('textarea, input')) {
      const ph = el.getAttribute('placeholder');
      if (ph) {
        // placeholder color: read via computed ::placeholder isn't exposed; probe with probe element
        const probe = document.createElement('span');
        probe.style.color = 'var(--muted)';
        document.body.appendChild(probe);
        const phColor = getComputedStyle(probe).color;
        probe.remove();
        check(el, ph, phColor, 'placeholder');
      }
    }
  }
  const fails = results.filter(r => !r.pass).sort((a, b) => a.ratio - b.ratio);
  const checked = results.length;
  // Token sanity: resolved --muted in light mode
  const rootCS = getComputedStyle(document.documentElement);
  const out = {
    scheme: matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark',
    muted: rootCS.getPropertyValue('--muted').trim(),
    checked, fails,
    minRatio: results.reduce((m, r) => Math.min(m, r.ratio), 99),
  };
  // Collapse drawer/banner/slash before screenshot of the chat surface
  if (drawer) drawer.classList.remove('open');
  if (scrim) scrim.classList.remove('show');
  if (banner) banner.classList.remove('show');
  if (slash) slash.classList.remove('show');
  document.getElementById('transcript').scrollTop = 0;
  return out;
});
await page.screenshot({ path: outDir + `/mobile-contrast-${theme}.png`, fullPage: false });
const ok = res.scheme === theme && res.fails.length === 0 && errs.length === 0;
console.log(JSON.stringify({ ...res, theme, consoleErrors: errs, PASS: ok }, null, 2));
await browser.close();
process.exit(ok ? 0 : 1);
