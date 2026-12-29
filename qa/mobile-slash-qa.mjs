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
  ui.state.ready = true;
  ui.state.active = { id: 'qa-sess', title: 'QA' };
  ui.state.msgs = [];
  ui.renderChat();
  const out = {};
  const input = document.getElementById('input');
  const pop = document.getElementById('slash-pop');
  const type = (v) => { input.value = v; input.dispatchEvent(new Event('input', { bubbles: true })); };
  const key = (k) => { input.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })); };

  // A. "/" opens the palette with all four commands and ARIA state
  type('/');
  const rows = () => [...pop.querySelectorAll('.slash-row')];
  out.A_open = {
    shown: pop.classList.contains('show'),
    cmds: rows().map(r => r.querySelector('b').textContent),
    ariaExpanded: input.getAttribute('aria-expanded'),
    rowMinHeight: rows().length ? Math.round(rows()[0].getBoundingClientRect().height) : 0,
    listboxRole: pop.getAttribute('role'),
  };

  // B. prefix filtering
  type('/s');
  out.B_filter = { cmds: rows().map(r => r.querySelector('b').textContent) };

  // C. arrow keys move the highlight (wrapping) and set aria-activedescendant
  key('ArrowDown');
  const first = { active: pop.querySelector('.slash-row.active')?.dataset.idx, desc: input.getAttribute('aria-activedescendant') };
  key('ArrowDown');
  const second = { active: pop.querySelector('.slash-row.active')?.dataset.idx, desc: input.getAttribute('aria-activedescendant') };
  key('ArrowUp');
  const back = { active: pop.querySelector('.slash-row.active')?.dataset.idx };
  out.C_arrows = { first, second, back };

  // D. Tab accepts the highlighted command: no trailing space, saved as draft, palette closes
  key('ArrowDown'); // -> index 1 (/sessions)
  key('Tab');
  out.D_accept = {
    value: input.value,
    hasTrailingSpace: input.value !== input.value.trimEnd(),
    popupHidden: !pop.classList.contains('show'),
    draft: localStorage.getItem('hermesui:draft'),
    ariaExpanded: input.getAttribute('aria-expanded'),
  };

  // E. partial "/he" + Enter completes first, second Enter runs /help locally
  type('/he');
  key('Enter');
  const completed = input.value;
  const hiddenAfterComplete = !pop.classList.contains('show');
  const before = ui.state.msgs.length;
  key('Enter');
  await sleep(20);
  const helpMsg = ui.state.msgs[ui.state.msgs.length - 1];
  out.E_help = {
    completed,
    hiddenAfterComplete,
    msgAdded: ui.state.msgs.length === before + 1,
    role: helpMsg && helpMsg.role,
    text: helpMsg && helpMsg.text,
    inputCleared: input.value === '',
  };

  // F. unknown command shows a hint instead of vanishing; Escape dismisses it
  type('/zzz');
  const hint = pop.querySelector('.slash-hint');
  out.F_unknown = {
    shown: pop.classList.contains('show'),
    rows: rows().length,
    hint: hint && hint.textContent.trim(),
  };
  key('Escape');
  out.F_unknown.hiddenAfterEsc = !pop.classList.contains('show');

  // G. clicking a row completes without a trailing space too
  type('/ne');
  pop.querySelector('.slash-row').click();
  out.G_click = { value: input.value, trailingSpace: input.value !== input.value.trimEnd(), popupHidden: !pop.classList.contains('show') };

  out.overflowX = document.documentElement.scrollWidth > innerWidth;
  return out;
});
// Screenshot with the palette open and a row highlighted for visual check.
await page.evaluate(() => {
  const input = document.getElementById('input');
  input.value = '/';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
});
await page.screenshot({ path: outDir + '/mobile-slash.png', fullPage: false });
console.log(JSON.stringify({ res, errs }, null, 2));
await browser.close();
