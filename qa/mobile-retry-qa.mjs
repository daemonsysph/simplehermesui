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
  // Fake an open, authed, Q&A-only gateway connection.
  s.ready = true; s.authed = true;
  s.active = { id: 'qa-session', title: 'Retry QA' };
  s.sessions = [{ session_id: 'qa-session', title: 'Retry QA' }];
  let failNext = true;
  s.ws = {
    readyState: 1,
    send(raw) {
      const f = JSON.parse(raw);
      if (f.method === 'prompt.submit') {
        setTimeout(() => {
          if (failNext) ui.onFrame(JSON.stringify({ jsonrpc: '2.0', id: f.id, error: { code: 500, message: 'gateway timeout' } }));
          else ui.onFrame(JSON.stringify({ jsonrpc: '2.0', id: f.id, result: { execution_generation: 42 } }));
        }, 20);
      }
    },
  };
  const input = document.getElementById('input');
  input.value = 'hello from retry QA';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  document.getElementById('btn-send').click();
  await wait(150);

  const failedState = {
    userFailed: !!document.querySelector('.msg.user.failed'),
    failedBadge: document.querySelector('.msg.user.failed .who') ? getComputedStyle(document.querySelector('.msg.user.failed .who'), '::after').content : null,
    errorCards: document.querySelectorAll('.msg.error').length,
    retryBtn: !!document.querySelector('.msg.error .retry'),
    inputRestored: input.value,
    draftSaved: localStorage.getItem('hermesui:draft'),
    sendBtn: document.getElementById('btn-send').textContent,
  };

  // Click Retry; the second submit succeeds.
  failNext = false;
  document.querySelector('.msg.error .retry').click();
  await wait(150);

  const afterRetry = {
    userMsgs: document.querySelectorAll('.msg.user').length,
    userFailed: !!document.querySelector('.msg.user.failed'),
    errorCards: document.querySelectorAll('.msg.error').length,
    inputCleared: input.value,
    draftCleared: localStorage.getItem('hermesui:draft') === null,
    working: s.working,
    execGen: s.execGen,
    workBlocks: document.querySelectorAll('.work').length,
    liveWork: !!document.querySelector('.work.live'),
  };

  // Retry must not clobber text typed after a failure.
  ui.handleEvent('message.complete', { text: 'ok', status: 'ok' });
  await wait(50);
  failNext = true;
  input.value = 'second failed prompt';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  document.getElementById('btn-send').click();
  await wait(150);
  input.value = 'kept new typing';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  failNext = false;
  const retryBtn = [...document.querySelectorAll('.msg.error .retry')].pop();
  retryBtn.click();
  await wait(150);
  const draftKept = {
    inputAfter: input.value,
    draftAfter: localStorage.getItem('hermesui:draft'),
    userMsgs: document.querySelectorAll('.msg.user').length,
    errorCards: document.querySelectorAll('.msg.error').length,
  };

  const tr = document.getElementById('transcript');
  tr.scrollTop = tr.scrollHeight;
  return {
    failedState, afterRetry, draftKept,
    overflowX: document.documentElement.scrollWidth > innerWidth,
  };
});
await page.screenshot({ path: outDir + '/mobile-retry.png', fullPage: false });
console.log(JSON.stringify({ res, errs }, null, 2));
await browser.close();
