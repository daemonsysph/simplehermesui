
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
  const out = {};
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  ui.state.active = { id: 'qa-sess', stored_id: 'qa-sess', title: 'QA' };
  ui.state.execGen = 3;
  ui.state.pending = []; ui.state.msgs = []; ui.state.working = false;
  ui.renderChat();
  const sent = [];
  ui.state.ws = { readyState: 1, send: s => sent.push(JSON.parse(s)) };
  const col = document.getElementById('col');
  const banner = document.getElementById('banner');
  const cards = () => col.querySelectorAll('.prompt-card');
  const lastRpc = () => sent.filter(x => x.method).slice(-1)[0];
  const resolveRpc = r => ui.onFrame(JSON.stringify({ id: lastRpc().id, result: r }));

  // A. canonical approval.request event renders a card + banner
  ui.handleEvent('approval.request', {
    prompt_id: 'qa-p1', execution_generation: 3, kind: 'command',
    command: 'rm -rf /tmp/build-cache', description: 'Clean build cache', risk: 'low',
  }, 'qa-sess');
  await sleep(20);
  const c1 = cards()[0];
  out.A_card = {
    exists: !!c1, title: c1 && c1.querySelector('.pc-title').textContent.trim(),
    cmd: c1 && c1.querySelector('.pc-cmd').textContent,
    desc: c1 && c1.querySelector('.pc-desc').textContent,
    buttons: c1 ? Array.from(c1.querySelectorAll('.pc-btns .btn')).map(b => b.textContent) : [],
    banner: banner.classList.contains('show') ? banner.textContent : '',
  };
  // B. deny -> approval.respond rpc with correct params; already_resolved handled
  c1.querySelectorAll('.pc-btns .btn')[1].click();
  await sleep(20);
  const r = lastRpc();
  out.B_rpc = r ? { method: r.method, params: r.params } : null;
  resolveRpc({ status: 'already_resolved' });
  await sleep(20);
  out.B_after = { text: c1.querySelector('.pc-btns').textContent.trim(), settled: c1.classList.contains('answered'), pending: ui.state.pending.length, bannerShown: banner.classList.contains('show') };

  // C. prompt for a different session is ignored
  ui.handleEvent('approval.request', { prompt_id: 'qa-other', command: 'ls' }, 'other-sess');
  await sleep(20);
  out.C_ignored = cards().length === 1;

  // D. settled event freezes card
  ui.handleEvent('approval.request', { prompt_id: 'qa-p2', command: 'git push' }, 'qa-sess');
  await sleep(20);
  const c2 = cards()[1];
  ui.handleEvent('approval.settled', { prompt_id: 'qa-p2' }, 'qa-sess');
  await sleep(20);
  out.D_settled = {
    hasClass: c2.classList.contains('settled') && c2.classList.contains('answered'),
    disabled: Array.from(c2.querySelectorAll('button')).every(b => b.disabled),
    text: c2.querySelector('.pc-btns').textContent.trim(),
    pending: ui.state.pending.length,
  };

  // E. multi-select clarify: toggles don't submit; explicit Send encodes JSON array
  ui.handleEvent('clarify.request', {
    prompt_id: 'qa-c1', question: 'Which tools should I enable?',
    choices: ['Alpha', 'Beta', 'Gamma'], multi_select: true,
  }, 'qa-sess');
  await sleep(20);
  const c3 = cards()[2];
  const btns3 = Array.from(c3.querySelectorAll('.pc-btns .btn'));
  const before = sent.filter(x => x.method).length;
  btns3[0].click(); btns3[2].click();
  await sleep(20);
  out.E_toggle = {
    noRpcYet: sent.filter(x => x.method).length === before,
    selected: c3.querySelectorAll('.pc-btns .btn.sel').length,
    sendDisabled: c3.querySelector('.pc-send').disabled,
  };
  c3.querySelector('.pc-send').click();
  await sleep(20);
  out.E_rpc = lastRpc() ? { method: lastRpc().method, answer: lastRpc().params.answer, prompt_id: lastRpc().params.prompt_id } : null;
  resolveRpc({ status: 'ok' });
  await sleep(20);
  out.E_after = { status: (c3.querySelector('.pc-status') || {}).textContent, answered: c3.classList.contains('answered') };

  // F. free-text clarify has input + Send
  ui.handleEvent('clarify.request', { prompt_id: 'qa-c2', question: 'What should I name the branch?' }, 'qa-sess');
  await sleep(20);
  const c4 = cards()[3];
  const inp = c4.querySelector('input.cq-other');
  inp.value = 'feat/polish'; inp.dispatchEvent(new Event('input', { bubbles: true }));
  const send4 = c4.querySelector('.pc-send');
  out.F_hasSend = !!send4 && !send4.disabled;
  send4.click();
  await sleep(20);
  out.F_rpc = lastRpc() ? { method: lastRpc().method, answer: lastRpc().params.answer } : null;
  resolveRpc({ status: 'ok' });
  await sleep(20);

  // G. rpc error keeps card retryable with inline error
  ui.handleEvent('approval.request', { prompt_id: 'qa-p3', command: 'curl example.com' }, 'qa-sess');
  await sleep(20);
  const c5 = cards()[4];
  c5.querySelectorAll('.pc-btns .btn')[0].click();
  await sleep(20);
  ui.onFrame(JSON.stringify({ id: lastRpc().id, error: { message: 'boom' } }));
  await sleep(20);
  out.G_error = {
    err: c5.querySelector('.pc-err').textContent,
    retryButtons: c5.querySelectorAll('.pc-btns .btn').length,
    answered: c5.classList.contains('answered'),
  };
  c5.querySelectorAll('.pc-btns .btn')[0].click();
  await sleep(20);
  resolveRpc({ status: 'ok' });
  await sleep(20);
  out.G_retry = { text: c5.querySelector('.pc-btns').textContent.trim(), answered: c5.classList.contains('answered') };

  // H. legacy server request (request/result wire) still works
  ui.onFrame(JSON.stringify({ id: 'srv-9', method: 'approval', params: { kind: 'access', path: '/etc/hosts', access: 'read' } }));
  await sleep(20);
  const c6 = cards()[5];
  out.H_legacy = { title: c6.querySelector('.pc-title').textContent.trim(), main: c6.querySelector('.pc-cmd').textContent, desc: (c6.querySelector('.pc-desc') || {}).textContent || '' };
  c6.querySelectorAll('.pc-btns .btn')[0].click();
  await sleep(20);
  const res9 = sent.filter(x => x.id === 'srv-9').slice(-1)[0];
  out.H_result = res9 && res9.result;

  // leftover cards for screenshot: add a fresh approval + clarify
  ui.handleEvent('approval.request', { prompt_id: 'qa-shot1', kind: 'command', command: 'python3 -m pytest tests/', description: 'Run the test suite', risk: 'low' }, 'qa-sess');
  ui.handleEvent('clarify.request', { prompt_id: 'qa-shot2', question: 'Which branch should I push to?', choices: ['main', 'feat/polish'], multi_select: false }, 'qa-sess');
  await sleep(40);
  document.getElementById('transcript').scrollTop = document.getElementById('transcript').scrollHeight;
  out.overflowX = document.documentElement.scrollWidth > innerWidth;
  out.cardCount = cards().length;
  return out;
});
await page.screenshot({ path: outDir + '/mobile-prompts.png', fullPage: false });
const fails = [];
const r = res;
if (!r.A_card.exists || !r.A_card.title.includes('Approve command?') || r.A_card.cmd !== 'rm -rf /tmp/build-cache' || !r.A_card.banner) fails.push('A');
if (!r.B_rpc || r.B_rpc.method !== 'approval.respond' || r.B_rpc.params.prompt_id !== 'qa-p1' || r.B_rpc.params.session_id !== 'qa-sess' || r.B_rpc.params.execution_generation !== 3) fails.push('B_rpc');
if (!r.B_after.settled || r.B_after.pending !== 0 || r.B_after.bannerShown) fails.push('B_after');
if (!r.C_ignored) fails.push('C');
if (!r.D_settled.hasClass || !r.D_settled.disabled || r.D_settled.pending !== 0) fails.push('D');
if (!r.E_toggle.noRpcYet || r.E_toggle.selected !== 2 || r.E_toggle.sendDisabled) fails.push('E_toggle');
if (!r.E_rpc || r.E_rpc.answer !== '["Alpha","Gamma"]') fails.push('E_rpc');
if (!r.E_after.answered) fails.push('E_after');
if (!r.F_hasSend || !r.F_rpc || r.F_rpc.answer !== 'feat/polish') fails.push('F');
if (r.G_error.err !== 'Approval failed: boom' || r.G_error.retryButtons !== 2 || r.G_error.answered) fails.push('G_error');
if (!r.G_retry.answered) fails.push('G_retry');
if (!r.H_legacy.title.includes('Folder access') || r.H_legacy.main !== '/etc/hosts') fails.push('H_legacy');
if (!r.H_result || r.H_result.choice !== 'once') fails.push('H_result');
if (r.overflowX) fails.push('overflowX');
console.log(JSON.stringify({ res, errs, fails }, null, 2));
await browser.close();
process.exit(fails.length || errs.length ? 1 : 0);
