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
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  localStorage.removeItem('hermesui:draft');
  ui.state.active = { id: 'qa-sess', title: 'QA' };
  ui.state.msgs = [];
  ui.renderChat();
  const out = {};

  // A. empty state on a fresh chat
  const empty = document.getElementById('empty-state');
  const chips = empty ? [...empty.querySelectorAll('.empty-chip')] : [];
  out.A_empty = {
    exists: !!empty,
    title: empty && empty.querySelector('.empty-title').textContent.trim(),
    sub: empty && empty.querySelector('.empty-sub').textContent.trim(),
    chips: chips.map(c => c.textContent),
    chipMinHeight: chips.length ? Math.round(chips[0].getBoundingClientRect().height) : 0,
  };

  // B. clicking a starter fills the composer as a draft; nothing is sent
  const sentBefore = ui.state.msgs.length;
  chips[0].click();
  const input = document.getElementById('input');
  out.B_starter = {
    input: input.value,
    draft: localStorage.getItem('hermesui:draft'),
    noMsgAdded: ui.state.msgs.length === sentBefore,
    emptyStillVisible: !!document.getElementById('empty-state'),
  };
  input.value = ''; input.dispatchEvent(new Event('input', { bubbles: true }));

  // C. connection lost -> notice bar + Retry now, send marked aria-disabled
  ui.state.connectErr = 'ws closed 1006';
  ui.setWs('reconnecting');
  await sleep(20);
  const conn = document.getElementById('conn');
  const send = document.getElementById('btn-send');
  out.C_reconnecting = {
    shown: !conn.hidden,
    text: document.getElementById('conn-text').textContent,
    retryBtn: !!document.getElementById('conn-retry'),
    sendAriaDisabled: send.getAttribute('aria-disabled'),
    headerLabel: document.getElementById('ws-label').textContent,
  };

  // D. back online -> notice hides, send re-enabled
  ui.state.ready = true;
  ui.setWs('open');
  await sleep(20);
  out.D_open = {
    hidden: conn.hidden,
    sendAriaDisabled: send.getAttribute('aria-disabled'),
    headerLabel: document.getElementById('ws-label').textContent,
  };

  // E. first message removes the empty state
  ui.addMsg('assistant', 'Hello — ready when you are.');
  await sleep(20);
  out.E_afterMsg = { emptyGone: !document.getElementById('empty-state'), msgs: ui.state.msgs.length };

  out.overflowX = document.documentElement.scrollWidth > innerWidth;
  return out;
});
await page.screenshot({ path: outDir + '/mobile-empty.png', fullPage: false });
// Re-render offline state for a screenshot of the connection notice over the empty chat.
await page.evaluate(() => {
  const ui = window.__ui;
  ui.state.msgs = [];
  ui.state.ready = false;
  ui.renderChat();
  ui.state.connectErr = 'ws closed 1006';
  ui.setWs('reconnecting');
});
await page.screenshot({ path: outDir + '/mobile-offline.png', fullPage: false });
console.log(JSON.stringify({ res, errs }, null, 2));
await browser.close();
