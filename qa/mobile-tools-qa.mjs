import puppeteer from '/tmp/qa/node_modules/puppeteer-core/lib/esm/puppeteer/puppeteer-core.js';
const CHROME = '/root/.cache/puppeteer/chrome/linux-159.0.8152.0/chrome-linux64/chrome';
const outDir = process.argv[2] || '/root/simplehermesui/qa';
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox','--disable-gpu'] });
const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const errs = [];
page.on('pageerror', e => errs.push(String(e)));
page.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
await page.goto('http://hermesui.lan/', { waitUntil: 'networkidle2', timeout: 20000 });
const res = await page.evaluate(async () => {
  const ui = window.__ui;
  const wait = (ms) => new Promise(r => setTimeout(r, ms));
  ui.renderChat();
  const s = ui.state;
  s.ready = true; s.authed = true;
  s.active = { id: 'qa-tools', title: 'Tools QA' };
  s.sessions = [{ session_id: 'qa-tools', title: 'Tools QA' }];
  s.working = true; s.turnStarted = Date.now();
  ui.handleEvent('message.start', {});
  ui.handleEvent('tool.start', { tool_id: 'call-a', name: 'terminal', preview: 'ls -la /root/simplehermesui', args: { command: 'ls -la /root/simplehermesui', timeout: 10 } });
  ui.handleEvent('tool.start', { tool_id: 'call-b', name: 'read_file', args: { path: '/root/simplehermesui/README.md', limit: 200 } });
  ui.handleEvent('tool.complete', { tool_id: 'call-b', name: 'read_file', duration_s: 0.35, result: JSON.stringify({ ok: true, lines: 42, meta: { path: 'README.md', nested: { deep: [1, 2, 3] } } }) });
  await wait(30);
  const rows = [...document.querySelectorAll('.toolrow')];
  const bDone = document.querySelector('.toolrow[data-id="call-b"]').classList.contains('ok');
  const aRunning = !document.querySelector('.toolrow[data-id="call-a"]').classList.contains('ok');
  // Complete first tool with long result, mark error on a third to check error state.
  const longOut = Array.from({ length: 40 }, (_, i) => ({ line: i, text: 'x'.repeat(20) }));
  ui.handleEvent('tool.complete', { tool_id: 'call-a', name: 'terminal', duration_s: 1.4, result: longOut });
  await wait(30);
  // Expand call-b panel via real click.
  document.querySelector('.toolrow[data-id="call-b"] .tool-head').click();
  await wait(30);
  const panel = document.querySelector('.toolrow[data-id="call-b"] .tool-panel');
  const argsText = panel.querySelector('.targs .tool-pre').textContent;
  const resText = panel.querySelector('.tres .tool-pre').textContent;
  // Finish work block, expand it, then expand call-a (long result).
  ui.handleEvent('message.complete', { status: 'ok' });
  await wait(30);
  document.querySelector('.work .work-head').click();
  await wait(30);
  document.querySelector('.toolrow[data-id="call-a"] .tool-head').click();
  await wait(30);
  const longPre = document.querySelector('.toolrow[data-id="call-a"] .tres .tool-pre');
  const tr = document.getElementById('transcript');
  tr.scrollTop = tr.scrollHeight;
  return {
    rowCount: rows.length,
    bDone, aRunning,
    bHasDuration: document.querySelector('.toolrow[data-id="call-b"] .tdur')?.textContent || '',
    panelOpen: panel.hidden === false && panel.offsetHeight > 0,
    ariaExpanded: document.querySelector('.toolrow[data-id="call-b"] .tool-head').getAttribute('aria-expanded'),
    argsPretty: argsText.includes('\n  "path"') && argsText.includes('\n  "limit": 200'),
    resPretty: resText.includes('\n  "ok": true') && resText.includes('\n      "deep"'),
    longResultShown: longPre.textContent.length > 500,
    workDone: !!document.querySelector('.work.done'),
    overflowX: document.documentElement.scrollWidth > innerWidth,
  };
});
await page.screenshot({ path: outDir + '/mobile-tools.png', fullPage: false });
console.log(JSON.stringify({ res, errs }, null, 2));
const ok = res.rowCount === 2 && res.bDone && res.aRunning && res.panelOpen && res.ariaExpanded === 'true' && res.argsPretty && res.resPretty && res.longResultShown && res.workDone && !res.overflowX && errs.length === 0;
await browser.close();
process.exit(ok ? 0 : 1);
