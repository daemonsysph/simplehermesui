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
  const out = {};
  localStorage.removeItem('hermesui:draft');
  ui.state.ready = true;
  ui.state.active = { id: 'qa-sess', title: 'QA' };
  ui.state.msgs = [];
  ui.renderChat();
  // fill conversation so the transcript overflows
  for (let i = 1; i <= 12; i++) ui.addMsg(i % 2 ? 'user' : 'assistant', 'Message ' + i + ' ' + 'lorem ipsum '.repeat(8));
  const tr = document.getElementById('transcript');
  const input = document.getElementById('input');

  // A. --vvh is written from visualViewport and matches the viewport height
  const vv = window.visualViewport;
  out.A_vvh = {
    set: getComputedStyle(document.documentElement).getPropertyValue('--vvh').trim(),
    vvHeight: Math.round(vv.height),
    appHeight: Math.round(document.getElementById('app').getBoundingClientRect().height),
    kbOpen: document.documentElement.classList.contains('kb-open'),
  };

  // B. layout fills the viewport with composer visible, no horizontal overflow
  const comp = document.querySelector('.composer');
  const compRect = comp.getBoundingClientRect();
  out.B_layout = {
    composerBottom: Math.round(compRect.bottom),
    viewportH: Math.round(vv.height),
    composerVisible: compRect.top < vv.height && compRect.bottom <= vv.height + 1,
    noOverflowX: document.documentElement.scrollWidth <= window.innerWidth + 1,
  };

  // C. keyboard-shrink simulation: shrink the transcript's container by
  // driving --vvh + a resize like an on-screen keyboard opening; near-bottom
  // should stay pinned to the newest message.
  tr.scrollTop = tr.scrollHeight;
  await sleep(30);
  const nearBefore = tr.scrollHeight - tr.scrollTop - tr.clientHeight;
  document.documentElement.style.setProperty('--vvh', '520px');
  document.documentElement.classList.add('kb-open');
  window.dispatchEvent(new Event('resize'));
  await sleep(60);
  const nearAfter = tr.scrollHeight - tr.scrollTop - tr.clientHeight;
  const kbPad = getComputedStyle(comp).paddingBottom;
  out.C_shrink = { nearBefore: Math.round(nearBefore), nearAfter: Math.round(nearAfter), kbPad };
  document.documentElement.classList.remove('kb-open');
  ui.syncViewport();

  // D. focus rings exist and cards take focus unless the user is typing
  input.focus();
  input.value = 'typing a draft';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  ui.handleEvent('approval.request', { prompt_id: 'p1', kind: 'approval', command: 'rm -rf /tmp/x', choices: ['once','deny'], execution_generation: 1 }, 'qa-sess');
  await sleep(30);
  const card1 = document.querySelector('.prompt-card[data-prompt-id="p1"]');
  out.D_focus = {
    cardAdded: !!card1,
    cardTitle: card1 && card1.querySelector('.pc-title').textContent,
    didNotStealFocus: document.activeElement === input,
    draftKept: input.value,
  };
  input.value = ''; input.dispatchEvent(new Event('input', { bubbles: true }));
  input.blur();
  ui.handleEvent('clarify.request', { prompt_id: 'p2', question: 'Which env?', choices: ['staging','prod'], execution_generation: 1 }, 'qa-sess');
  await sleep(30);
  const card2 = document.querySelector('.prompt-card[data-prompt-id="p2"]');
  out.D_focus2 = {
    cardAdded: !!card2,
    focusedCard: document.activeElement === card2,
    tabIndex: card2 && card2.getAttribute('tabindex'),
    focusOutline: card2 && getComputedStyle(card2).outlineStyle,
    firstBtnMinH: card2 ? Math.round(card2.querySelector('.btn').getBoundingClientRect().height) : 0,
  };
  // settling a focused card must not drop focus to <body>
  ui.handleEvent('clarify.settled', { prompt_id: 'p2' }, 'qa-sess');
  await sleep(20);
  out.D_focus3 = {
    settled: card2.classList.contains('settled'),
    focusKept: document.activeElement === card2,
  };

  // E. drawer: opens with focus on close button, Escape closes and restores focus, dialog role
  const menu = document.getElementById('btn-menu');
  menu.focus();
  ui.openDrawer();
  await sleep(30);
  const drawer = document.getElementById('drawer');
  const closeBtn = document.getElementById('btn-close-drawer');
  const openedFocus = document.activeElement === closeBtn;
  closeBtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  await sleep(30);
  out.E_drawer = {
    role: drawer.getAttribute('role'),
    ariaModal: drawer.getAttribute('aria-modal'),
    openedFocus,
    closedByEsc: !drawer.classList.contains('open'),
    focusRestored: document.activeElement === menu,
    scrimHidden: !document.getElementById('scrim').classList.contains('show'),
  };

  // F. stylesheet contains the keyboard/safe-area/focus rules
  const cssText = [...document.styleSheets].map(s => { try { return [...s.cssRules].map(r => r.cssText).join('\n'); } catch (e) { return ''; } }).join('\n');
  out.F_css = {
    vvh: cssText.includes('var(--vvh,100dvh)'),
    kbRule: cssText.includes('.kb-open .composer'),
    safeTop: cssText.includes('safe-area-inset-top'),
    safeLeft: cssText.includes('safe-area-inset-left'),
    safeRight: cssText.includes('safe-area-inset-right'),
    safeBottom: cssText.includes('safe-area-inset-bottom'),
    focusRing: cssText.includes('button:focus-visible'),
    cardFocus: cssText.includes('.prompt-card:focus'),
  };

  // G. composer textarea max-height follows --vvh
  out.G_autosize = { maxH: getComputedStyle(input).maxHeight, height: Math.round(input.getBoundingClientRect().height) };

  return out;
});

// screenshot with a clarify card focused
await page.screenshot({ path: outDir + '/mobile-keyboard.png' });
const failed = [];
const expect = (cond, msg) => { if (!cond) failed.push(msg); };
expect(Math.abs(parseInt(res.A_vvh.set) - res.A_vvh.vvHeight) <= 1, 'A: --vvh matches visualViewport height');
expect(res.A_vvh.appHeight === res.A_vvh.vvHeight, 'A: #app height equals viewport height');
expect(res.B_layout.composerVisible, 'B: composer visible inside viewport');
expect(res.B_layout.noOverflowX, 'B: no horizontal overflow');
expect(res.C_shrink.nearAfter < 60, 'C: transcript stayed pinned to bottom after keyboard shrink');
expect(res.D_focus.cardAdded && res.D_focus.didNotStealFocus && res.D_focus.draftKept === 'typing a draft', 'D: typing draft is not interrupted by new card');
expect(res.D_focus2.cardAdded && res.D_focus2.focusedCard && res.D_focus2.tabIndex === '-1', 'D: new clarify card takes focus');
expect(res.D_focus2.focusOutline !== 'none', 'D: focused card shows outline');
expect(res.D_focus3.settled && res.D_focus3.focusKept, 'D: settling focused card keeps focus off body');
expect(res.E_drawer.role === 'dialog' && res.E_drawer.ariaModal === 'true', 'E: drawer is a modal dialog');
expect(res.E_drawer.openedFocus, 'E: drawer open focuses close button');
expect(res.E_drawer.closedByEsc && res.E_drawer.focusRestored && res.E_drawer.scrimHidden, 'E: Escape closes drawer and restores focus');
expect(Object.values(res.F_css).every(Boolean), 'F: css rules present: ' + JSON.stringify(res.F_css));
expect(parseFloat(res.G_autosize.maxH) > 0, 'G: textarea max-height computed');
expect(errs.length === 0, 'no console/page errors: ' + errs.join(' | '));

console.log(JSON.stringify({ ...res, failed, errors: errs }, null, 2));
await browser.close();
process.exit(failed.length ? 1 : 0);
