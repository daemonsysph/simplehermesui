import { esc, md, fmtDur, rpcErrorText, sessionRowId, sessionMatchesId, visibleSessions, inputAfterRetry, draftAfterSend, toolIdOf, toolNameOf, toolSummary, toolArgsText, toolResultText, capBlock, approvalChoiceLabel, approvalCardModel, clarifyQuestions, encodeClarifyAnswer, promptEventReq, promptSettledId, EMPTY_STARTERS, connView, SLASH_CMDS, slashQuery, slashMatches, slashKey, helpText, viewportMetrics, shouldFocusCard } from './lib.js';
const app = document.getElementById('app');
let refs = {};

const state = {
  authed: false, ws: null, wsState: 'idle', ready: false,
  sessions: [], active: null, msgs: [], working: false, turnStarted: 0,
  statusLine: '', thinking: '', tools: [], pending: [],
  model: '', tokens: null, seq: 0, rpcs: new Map(),
  curMsg: null, workEl: null, reconnectDelay: 1000,
  failedPrompt: null, emptyEl: null,
  slashItems: [], slashActive: -1,
};


/* ---------- login ---------- */
function renderLogin(err){
  app.innerHTML = `<div class="login"><form class="card" id="login-form">
    <div class="brand">Hermes</div>
    <div class="sub">Sign in to your gateway</div>
    <label for="login-user">Username</label>
    <input id="login-user" autocomplete="username" autocapitalize="none" required>
    <label for="login-pass">Password</label>
    <input id="login-pass" type="password" autocomplete="current-password" required>
    <div class="err" id="login-err">${err ? esc(err) : ''}</div>
    <button class="btn primary" type="submit">Sign in</button>
  </form></div>`;
  document.getElementById('login-form').onsubmit = async (e) => {
    e.preventDefault();
    const username = document.getElementById('login-user').value.trim();
    const password = document.getElementById('login-pass').value;
    const errEl = document.getElementById('login-err');
    errEl.textContent = '';
    try {
      const r = await fetch('/auth/password-login', { method:'POST', credentials:'include', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ provider:'basic', username, password, next:'' }) });
      if (!r.ok) {
        let d = ''; try { d = (await r.json()).detail || ''; } catch (e) {}
        errEl.textContent = r.status === 401 ? 'Invalid credentials' : r.status === 429 ? 'Too many attempts — try again shortly' : (d || ('Sign in failed (' + r.status + ')'));
        return;
      }
      state.authed = true; renderChat(); startTicker(); connect();
    } catch (err2) { errEl.textContent = 'Network error: ' + err2.message; }
  };
}

async function isAuthed(){
  // Proxy-local probe: always HTTP 200, so a logged-out visit logs no 401 console error.
  const r = await fetch('/api/ui/session', { credentials:'include' });
  if (r.status === 502) throw new Error('Gateway unreachable');
  let d = null;
  try { d = await r.json(); } catch (e) {}
  return !!(r.ok && d && d.authenticated);
}

async function boot(){
  bindViewport();
  let authed;
  try { authed = await isAuthed(); }
  catch (e) { renderLogin('Gateway unreachable'); return; }
  if (!authed) { state.authed = false; renderLogin(); return; }
  state.authed = true; renderChat(); startTicker(); connect();
}

/* ---------- draft persistence (never lose a failed send) ---------- */
function saveDraft(v){ try { if (v) localStorage.setItem('hermesui:draft', v); else localStorage.removeItem('hermesui:draft'); } catch(e){} }
function loadDraft(){ try { return localStorage.getItem('hermesui:draft') || ''; } catch(e){ return ''; } }
function clearDraft(){ try { localStorage.removeItem('hermesui:draft'); } catch(e){} }

/* ---------- chat view ---------- */
function renderChat(){
  app.innerHTML = `
  <div class="chat">
    <header class="hdr">
      <button class="iconbtn" id="btn-menu" aria-label="Sessions">☰</button>
      <div class="hdr-mid">
        <div class="title" id="sess-title">Hermes</div>
        <div class="sub"><span class="dot warn" id="ws-dot"></span><span id="ws-label">Connecting…</span><span id="hdr-chip"></span></div>
      </div>
      <button class="iconbtn" id="btn-new" aria-label="New chat">+</button>
    </header>
    <div class="conn" id="conn" role="status" aria-live="polite" hidden><span id="conn-text"></span><button type="button" class="conn-retry" id="conn-retry">Retry now</button></div>
    <section class="transcript" id="transcript"><div class="col" id="col"></div></section>
    <div class="banner" id="banner"></div>
    <footer class="composer"><div class="comp-wrap">
      <div class="slash-pop" id="slash-pop" role="listbox" aria-label="Slash commands"></div>
      <textarea id="input" rows="1" placeholder="Message Hermes…" autocomplete="off" enterkeyhint="send" aria-autocomplete="list" aria-controls="slash-pop" aria-expanded="false"></textarea>
      <button class="btn primary send" id="btn-send">Send</button>
    </div></footer>
    <div class="scrim" id="scrim"></div>
    <aside class="drawer" id="drawer" role="dialog" aria-modal="true" aria-label="Sessions">
      <div class="drawer-head"><div class="brand small">Hermes</div><button class="iconbtn" id="btn-close-drawer" aria-label="Close">✕</button></div>
      <button class="btn primary block" id="btn-new2">＋ New chat</button>
      <div class="sess-list" id="sess-list"></div>
      <div class="drawer-foot"><button class="btn block" id="btn-logout">Sign out</button></div>
    </aside>
  </div>`;
  refs = {
    transcript: document.getElementById('transcript'),
    col: document.getElementById('col'),
    input: document.getElementById('input'),
    btnSend: document.getElementById('btn-send'),
    banner: document.getElementById('banner'),
    conn: document.getElementById('conn'),
    connText: document.getElementById('conn-text'),
    slashPop: document.getElementById('slash-pop'),
    drawer: document.getElementById('drawer'),
    scrim: document.getElementById('scrim'),
    sessList: document.getElementById('sess-list'),
    wsDot: document.getElementById('ws-dot'),
    wsLabel: document.getElementById('ws-label'),
    title: document.getElementById('sess-title'),
    chip: document.getElementById('hdr-chip'),
  };
  document.getElementById('btn-menu').onclick = openDrawer;
  document.getElementById('btn-close-drawer').onclick = closeDrawer;
  refs.scrim.onclick = closeDrawer;
  refs.drawer.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); closeDrawer(); } });
  document.getElementById('btn-new').onclick = newSession;
  document.getElementById('btn-new2').onclick = () => { closeDrawer(); newSession(); };
  document.getElementById('btn-logout').onclick = async () => { try { await fetch('/auth/logout', { method:'POST', credentials:'include' }); } catch(e){} location.reload(); };
  refs.btnSend.onclick = () => { if (state.working) stopTurn(); else send(); };
  const connRetry = document.getElementById('conn-retry');
  if (connRetry) connRetry.onclick = () => { if (state.ready) return; state.reconnectDelay = 1000; connect(); };
  refs.banner.onclick = () => { const el = refs.col && refs.col.querySelector('.prompt-card:not(.answered):not(.settled)'); if (el && el.scrollIntoView) el.scrollIntoView({ block:'center', behavior:'smooth' }); else scrollBottom(true); };
  state.slashItems = []; state.slashActive = -1;
  refs.input.addEventListener('input', () => { autosize(); renderSlash(); saveDraft(refs.input.value); updateSendBtn(); });
  refs.input.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    if (refs.slashPop && refs.slashPop.classList.contains('show')) {
      const k = slashKey(e.key, refs.input.value, state.slashItems, state.slashActive);
      if (k.action === 'close') { e.preventDefault(); hideSlash(); return; }
      if (k.action === 'move') { e.preventDefault(); state.slashActive = k.index; paintSlashActive(); return; }
      if (k.action === 'accept') { e.preventDefault(); acceptSlash(k.index); return; }
      // 'send' and 'none' fall through to the normal Enter handling below
    }
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); if (state.working) stopTurn(); else send(); }
  });
  updateHeader(); setWs(state.wsState);
  bindViewport();
  removeEmpty();
  if (!state.msgs.length) renderEmptyState();
  updateSendBtn();
  autosize();
  if (refs.input && !refs.input.value) { const d = loadDraft(); if (d) { refs.input.value = d; autosize(); } }
  updateSendBtn();
}
/* ---------- empty state ---------- */
function removeEmpty(){
  if (state.emptyEl) { state.emptyEl.remove(); state.emptyEl = null; }
  const stale = refs.col && refs.col.querySelector('#empty-state');
  if (stale) stale.remove();
}
function renderEmptyState(){
  if (!refs.col || state.emptyEl) return;
  if (state.msgs.length || refs.col.querySelector('.msg, .work, .prompt-card')) return;
  const el = document.createElement('div');
  el.className = 'empty';
  el.id = 'empty-state';
  el.innerHTML = `<div class="empty-brand">Hermes</div>` +
    `<div class="empty-title">What can I help with?</div>` +
    `<div class="empty-sub">Ask anything, or start from one of these:</div>` +
    `<div class="empty-chips"></div>`;
  const chips = el.querySelector('.empty-chips');
  EMPTY_STARTERS.forEach(text => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'empty-chip'; b.textContent = text;
    b.onclick = () => {
      if (!refs.input) return;
      refs.input.value = text;
      saveDraft(text);
      autosize();
      refs.input.focus();
      renderSlash();
    };
    chips.appendChild(b);
  });
  refs.col.appendChild(el);
  state.emptyEl = el;
}
let drawerReturnFocus = null;
function openDrawer(){
  drawerReturnFocus = document.activeElement;
  refs.drawer.classList.add('open'); refs.scrim.classList.add('show');
  const close = document.getElementById('btn-close-drawer');
  if (close) close.focus();
}
function closeDrawer(){
  if (!refs.drawer.classList.contains('open')) return;
  refs.drawer.classList.remove('open'); refs.scrim.classList.remove('show');
  const back = drawerReturnFocus || document.getElementById('btn-menu');
  drawerReturnFocus = null;
  if (back && back.focus && document.contains(back)) back.focus();
}

/* ---------- keyboard / visual viewport ---------- */
let viewportBound = false;
function syncViewport(){
  if (typeof window === 'undefined' || !window.visualViewport) return null;
  const m = viewportMetrics(window.visualViewport, window);
  if (m.height > 0) document.documentElement.style.setProperty('--vvh', m.height + 'px');
  document.documentElement.classList.toggle('kb-open', m.kb);
  return m;
}
function bindViewport(){
  if (viewportBound || typeof window === 'undefined' || !window.visualViewport) return;
  viewportBound = true;
  const onChange = () => {
    const wasNear = isNearBottom();
    const prev = state.vvh || 0;
    const m = syncViewport();
    if (!m || !m.height) return;
    // On-screen keyboard opened: keep the composer and latest message in view.
    if (wasNear && prev && m.height < prev - 60) scrollBottom(true);
    state.vvh = m.height;
  };
  window.visualViewport.addEventListener('resize', onChange);
  window.visualViewport.addEventListener('scroll', onChange);
  window.addEventListener('resize', onChange);
  const m = syncViewport();
  if (m) state.vvh = m.height;
}
function isNearBottom(){ const tr = refs.transcript; return !tr || tr.scrollHeight - tr.scrollTop - tr.clientHeight < 180; }
function autosize(){
  const t = refs.input; if (!t) return;
  t.style.height = 'auto';
  const vh = (window.visualViewport && window.visualViewport.height) || window.innerHeight || 0;
  t.style.height = Math.min(t.scrollHeight, Math.max(120, vh * 0.4)) + 'px';
}
function hideSlash(){
  state.slashItems = []; state.slashActive = -1;
  if (refs.slashPop) {
    refs.slashPop.classList.remove('show');
    refs.slashPop.innerHTML = '';
  }
  if (refs.input) {
    refs.input.setAttribute('aria-expanded', 'false');
    refs.input.removeAttribute('aria-activedescendant');
  }
}
function paintSlashActive(){
  if (!refs.slashPop) return;
  refs.slashPop.querySelectorAll('.slash-row').forEach((r, i) => {
    const on = i === state.slashActive;
    r.classList.toggle('active', on);
    r.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  if (!refs.input) return;
  if (state.slashActive >= 0) refs.input.setAttribute('aria-activedescendant', 'slash-opt-' + state.slashActive);
  else refs.input.removeAttribute('aria-activedescendant');
}
// Complete the palette's idx-th command into the composer. Known commands take
// no arguments, so no trailing space: Enter can run it right away.
function acceptSlash(idx){
  const item = state.slashItems[idx];
  if (!item || !refs.input) return;
  refs.input.value = item.cmd;
  saveDraft(item.cmd);
  autosize();
  hideSlash();
  refs.input.focus();
}
function renderSlash(){
  if (!refs.input || !refs.slashPop) return;
  const t = refs.input.value;
  if (!slashQuery(t)) { hideSlash(); return; }
  const items = slashMatches(t, SLASH_CMDS);
  if (!items.length) {
    state.slashItems = []; state.slashActive = -1;
    refs.slashPop.innerHTML = `<div class="slash-hint" role="status">No matching command — press Enter to send <b>${esc(slashQuery(t))}</b> to Hermes, or type /help.</div>`;
    refs.slashPop.classList.add('show');
    refs.input.setAttribute('aria-expanded', 'true');
    refs.input.removeAttribute('aria-activedescendant');
    return;
  }
  state.slashItems = items;
  if (state.slashActive >= items.length) state.slashActive = -1;
  refs.slashPop.innerHTML = items.map((c, i) => {
    const on = i === state.slashActive;
    return `<div class="slash-row${on ? ' active' : ''}" id="slash-opt-${i}" role="option" aria-selected="${on ? 'true' : 'false'}" data-idx="${i}"><b>${esc(c.cmd)}</b><span>${esc(c.desc)}</span></div>`;
  }).join('');
  refs.slashPop.classList.add('show');
  refs.input.setAttribute('aria-expanded', 'true');
  paintSlashActive();
  refs.slashPop.querySelectorAll('.slash-row').forEach(r => {
    r.onmousedown = (e) => e.preventDefault(); // keep focus in the textarea
    r.onclick = () => acceptSlash(Number(r.dataset.idx));
  });
}
function scrollBottom(force){
  const tr = refs.transcript; if (!tr) return;
  if (force || isNearBottom()) tr.scrollTop = tr.scrollHeight;
}
function updateHeader(){
  if (!refs.title) return;
  refs.title.textContent = state.active ? (state.active.title || 'New chat') : 'Hermes';
  const parts = [];
  if (state.model) parts.push(state.model);
  if (state.tokens) parts.push(state.tokens);
  refs.chip.textContent = parts.length ? ' · ' + parts.join(' · ') : '';
}
function updateSendBtn(){
  if (!refs.btnSend) return;
  refs.btnSend.textContent = state.working ? 'Stop' : 'Send';
  refs.btnSend.classList.toggle('danger', state.working);
  refs.btnSend.classList.toggle('primary', !state.working);
  // Offline: keep the button clickable so a tap re-focuses the draft and
  // surfaces the connection notice, but mark it aria-disabled and quiet.
  const offline = !state.working && !state.ready;
  const empty = !state.working && !!refs.input && !refs.input.value.trim();
  if (offline || empty) refs.btnSend.setAttribute('aria-disabled', 'true');
  else refs.btnSend.removeAttribute('aria-disabled');
}
let lastDiag = '';
function diagOnce(err){
  if (!err || err === lastDiag) return;
  lastDiag = err;
  if (refs.col) addMsg('system', 'Connection issue: ' + err);
}
function setWs(wsState){
  state.wsState = wsState;
  const view = connView(wsState, state.connectErr);
  if (refs.conn) {
    const showNotice = !!view.notice;
    refs.conn.hidden = !showNotice;
    if (refs.connText) refs.connText.textContent = view.notice;
  }
  updateSendBtn();
  if (!refs.wsDot) return;
  refs.wsDot.className = 'dot ' + view.cls;
  refs.wsLabel.textContent = view.label;
}

/* ---------- messages ---------- */
function addMsg(role, text, opts){
  opts = opts || {};
  removeEmpty();
  const wrap = document.createElement('div');
  wrap.className = 'msg ' + role;
  const who = role === 'user' ? 'You' : role === 'assistant' ? 'Hermes' : role === 'error' ? 'Error' : 'System';
  wrap.innerHTML = `<div class="who">${who}</div><div class="body"></div>`;
  const bodyEl = wrap.querySelector('.body');
  const msg = { role, text: text || '', bodyEl, el: wrap, streaming: !!opts.streaming };
  renderMsgBody(msg);
  refs.col.appendChild(wrap);
  state.msgs.push(msg);
  scrollBottom(false);
  return msg;
}
if (typeof globalThis !== 'undefined') {
  globalThis.__onKatexReady = () => {
    if (!state || !state.msgs) return;
    for (const m of state.msgs) if (m.role === 'assistant') renderMsgBody(m);
  };
}

function renderMsgBody(msg){
  msg.bodyEl.innerHTML = msg.role === 'assistant' ? md(msg.text) + (msg.streaming ? '<span class="caret"></span>' : '') : esc(msg.text);
  if (msg.streaming) scrollBottom(false);
}

/* ---------- work block / tools ---------- */
function ensureWorkBlock(){
  removeEmpty();
  if (state.workEl && state.workEl.isConnected && !state.workEl.classList.contains('done')) return state.workEl;
  const el = document.createElement('div');
  el.className = 'work live';
  el.innerHTML = `<div class="work-head"><span class="pd"></span><span class="work-label"></span></div><div class="work-tools"></div>`;
  el.querySelector('.work-head').onclick = () => { if (el.classList.contains('done')) el.classList.toggle('collapsed'); };
  refs.col.appendChild(el);
  state.workEl = el;
  state.tools = [];
  updateWorkLabel();
  scrollBottom(false);
  return el;
}
function updateWorkLabel(){
  const el = state.workEl; if (!el) return;
  const label = el.querySelector('.work-label'); if (!label) return;
  if (el.classList.contains('done')) return;
  const elapsed = state.turnStarted ? Date.now() - state.turnStarted : 0;
  const running = state.tools.filter(t => t.state === 'running').length;
  let text;
  if (state.statusLine) text = state.statusLine;
  else if (running) text = `Working… ${fmtDur(elapsed)} · ${running} tool${running > 1 ? 's' : ''}`;
  else text = `Thinking… ${fmtDur(elapsed)}`;
  label.textContent = text;
}
function finishWorkBlock(showDone){
  const el = state.workEl;
  if (!el) return;
  el.classList.remove('live');
  el.classList.add('done', 'collapsed');
  const elapsed = state.turnStarted ? Date.now() - state.turnStarted : (state.turnEnded || 0);
  const label = el.querySelector('.work-label');
  if (label) {
    const n = state.tools.length;
    label.textContent = showDone === false ? 'Stopped' : (`Worked for ${fmtDur(elapsed)}` + (n ? ` · ${n} tool${n > 1 ? 's' : ''}` : ''));
  }
}
function toolStart(p){
  ensureWorkBlock();
  const name = toolNameOf(p);
  const id = toolIdOf(p) || ('t' + state.tools.length);
  if (state.tools.some(t => t.id === id)) return;
  const row = { id, name, detail: toolSummary(p), argsText: toolArgsText(p), resultText: '', diff: '', state: 'running', duration: 0 };
  state.tools.push(row);
  const toolsEl = state.workEl.querySelector('.work-tools');
  const div = document.createElement('div');
  div.className = 'toolrow'; div.dataset.id = id;
  div.innerHTML = `<button type="button" class="tool-head" aria-expanded="false">` +
    `<span class="tstate">●</span><span class="tname">${esc(name)}</span>` +
    `<span class="tdetail">${esc(row.detail)}</span><span class="tchev" aria-hidden="true">▸</span></button>` +
    `<div class="tool-panel" hidden>` +
    `<div class="tool-sec targs" hidden><div class="tool-sec-label">Arguments</div><pre class="tool-pre"></pre></div>` +
    `<div class="tool-sec tres" hidden><div class="tool-sec-label">Result</div><pre class="tool-pre"></pre></div>` +
    `<div class="tool-sec tdiff" hidden><div class="tool-sec-label">Diff</div><pre class="tool-pre"></pre></div>` +
    `</div>`;
  div.querySelector('.tool-head').addEventListener('click', () => {
    const open = div.classList.toggle('open');
    div.querySelector('.tool-panel').hidden = !open;
    div.querySelector('.tool-head').setAttribute('aria-expanded', open ? 'true' : 'false');
  });
  toolsEl.appendChild(div);
  paintToolPanel(row, div);
  updateWorkLabel(); scrollBottom(false);
}
function paintToolPanel(row, div){
  if (!div) return;
  const set = (sel, text) => {
    const sec = div.querySelector(sel);
    if (!sec) return;
    sec.hidden = !text;
    if (text) sec.querySelector('.tool-pre').textContent = text;
  };
  set('.targs', row.argsText);
  set('.tres', row.resultText);
  set('.tdiff', row.diff);
  const head = div.querySelector('.tool-head');
  if (head && row.detail) head.querySelector('.tdetail').textContent = row.detail;
  if (head && !row.argsText && !row.resultText && !row.diff) head.classList.add('plain');
}
function toolDone(p){
  const id = toolIdOf(p);
  let row = id ? state.tools.find(t => t.id === id) : null;
  if (!row) row = state.tools.find(t => t.state === 'running') || state.tools[state.tools.length - 1];
  if (!row) { toolStart(p); row = state.tools[state.tools.length - 1]; }
  if (row) {
    row.state = 'done';
    if (typeof p.duration_s === 'number') row.duration = p.duration_s;
    const args = toolArgsText(p); if (args) row.argsText = args;
    const res = toolResultText(p); if (res) row.resultText = capBlock(res);
    if (typeof p.inline_diff === 'string' && p.inline_diff) row.diff = capBlock(p.inline_diff);
    if (!row.detail) row.detail = toolSummary(p);
    const el = state.workEl && state.workEl.querySelector(`.toolrow[data-id="${(window.CSS && CSS.escape) ? CSS.escape(row.id) : row.id}"]`);
    if (el) {
      const failed = !!p.is_error;
      el.classList.add(failed ? 'err' : 'ok');
      el.querySelector('.tstate').textContent = failed ? '✗' : '✓';
      const d = row.duration > 0 ? (row.duration >= 1 ? ' · ' + fmtDur(row.duration * 1000) : ' · ' + Math.round(row.duration * 1000) + 'ms') : '';
      const head = el.querySelector('.tool-head');
      if (head && d) {
        let durEl = head.querySelector('.tdur');
        if (!durEl) { durEl = document.createElement('span'); durEl.className = 'tdur'; head.insertBefore(durEl, head.querySelector('.tchev')); }
        durEl.textContent = d;
      }
      paintToolPanel(row, el);
    }
  }
  updateWorkLabel();
}

/* ---------- pending prompts ---------- */
function updateBanner(){
  const n = state.pending.filter(r => !r.answered).length;
  if (!refs.banner) return;
  refs.banner.textContent = n ? `Waiting on you — ${n} pending ${n > 1 ? 'requests' : 'request'} ▾` : '';
  refs.banner.classList.toggle('show', n > 0);
}
function pendingCard(id){
  if (!refs.col) return null;
  const escId = (window.CSS && CSS.escape) ? CSS.escape(String(id)) : String(id);
  return refs.col.querySelector(`.prompt-card[data-prompt-id="${escId}"]`);
}
function addPending(req){
  if (!req || !req.id || state.pending.some(r => r.id === req.id)) return false;
  state.pending.push(req); updateBanner(); return true;
}
function clearPending(id){
  state.pending = state.pending.filter(r => r.id !== id); updateBanner();
}
// A prompt can settle elsewhere (timeout, another client, /stop) or be cancelled:
// remove it from pending and freeze its card instead of leaving dead buttons.
function settlePrompt(id, label){
  id = String(id || '');
  if (!id) return;
  const req = state.pending.find(r => r.id === id);
  if (req) req.answered = true;
  clearPending(id);
  const card = pendingCard(id);
  if (!card || card.classList.contains('settled')) return;
  const hadFocus = card.contains(document.activeElement);
  card.classList.add('answered', 'settled');
  card.querySelectorAll('button, input, textarea').forEach(el => { el.disabled = true; });
  card.querySelectorAll('.pc-btns').forEach(b => { b.innerHTML = `<span class="pc-ans">${esc(label || 'Resolved elsewhere')}</span>`; });
  if (hadFocus) focusCardEl(card);
}
// Put keyboard focus on a prompt card (announces it, keeps focus visible and
// never stranded on a newly disabled button). tabindex -1: not in tab order.
function focusCardEl(card){
  if (!card) return;
  card.tabIndex = -1;
  try { card.focus({ preventScroll: true }); } catch (e) { card.focus(); }
}
function showPromptCard(req){
  if (!req || !req.id) return;
  if (pendingCard(req.id)) return;
  if (!addPending(req)) return;
  removeEmpty();
  const card = req.method === 'approval' ? renderApprovalCard(req) : renderClarifyCard(req);
  const draft = refs.input ? refs.input.value : '';
  if (card && shouldFocusCard(document.activeElement, draft)) focusCardEl(card);
}

function paintApprovalButtons(req, btns, card){
  const m = approvalCardModel(req.params || {});
  btns.innerHTML = '';
  m.choices.forEach(c => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn ' + (c === 'deny' ? 'danger' : 'primary');
    b.textContent = approvalChoiceLabel(c);
    b.onclick = () => {
      if (req.answered) return;
      if (req.canonical) { answerCanonicalApproval(req, c, card, btns); return; }
      req.answered = true;
      btns.innerHTML = `<span class="pc-ans">${c === 'deny' ? 'Denied' : 'Approved'} (${esc(c)})</span>`;
      card.classList.add('answered');
      sendResult(req.id, { choice: c });
      clearPending(req.id);
    };
    btns.appendChild(b);
  });
}
function renderApprovalCard(req){
  const m = approvalCardModel(req.params || {});
  const card = document.createElement('div');
  card.className = 'prompt-card';
  card.dataset.promptId = req.id;
  card.innerHTML = `<div class="pc-title">⚠ ${esc(m.title)}</div>` +
    (m.main ? `<pre class="pc-cmd">${esc(m.main)}</pre>` : '') +
    (m.desc ? `<div class="pc-desc">${esc(m.desc)}</div>` : '') +
    `<div class="pc-btns"></div><div class="pc-err" role="alert"></div>`;
  paintApprovalButtons(req, card.querySelector('.pc-btns'), card);
  refs.col.appendChild(card);
  scrollBottom(true);
  return card;
}

function renderClarifyCard(req){
  const qs = clarifyQuestions(req.params || {});
  const answers = {};
  const card = document.createElement('div');
  card.className = 'prompt-card';
  card.dataset.promptId = req.id;
  card.innerHTML = `<div class="pc-title">Hermes asks</div><div class="pc-err" role="alert"></div>`;
  let finished = false;
  function restore(){
    finished = false; req.answered = false;
    card.classList.remove('answered');
    card.querySelectorAll('button, input').forEach(el => { el.disabled = false; });
  }
  function maybeSend(){
    if (finished) return;
    const done = qs.every(q => {
      const v = answers[q.qid];
      return Array.isArray(v) ? v.length > 0 : (typeof v === 'string' && v.trim() !== '');
    });
    if (!done) return;
    finished = true; req.answered = true;
    card.querySelectorAll('button, input').forEach(el => { el.disabled = true; });
    const encoded = {};
    qs.forEach(q => { encoded[q.qid] = encodeClarifyAnswer(q.multi_select, answers[q.qid]); });
    if (req.canonical) {
      const first = qs[0];
      answerCanonicalClarify(req, first && first.qid, encoded[first && first.qid], card, restore);
      return;
    }
    card.classList.add('answered');
    sendResult(req.id, { answers: encoded });
    clearPending(req.id);
  }
  qs.forEach(q => {
    const block = document.createElement('div'); block.className = 'cq';
    block.innerHTML = `<div class="cq-q">${esc(q.question || '')}</div>`;
    const btns = document.createElement('div'); btns.className = 'pc-btns';
    const isMulti = q.multi_select && q.choices.length > 0;
    if (q.choices.length) {
      q.choices.forEach(ch => {
        const b = document.createElement('button'); b.type = 'button'; b.className = 'btn'; b.textContent = ch;
        b.onclick = () => {
          if (finished) return;
          if (isMulti) {
            // Multi-select: toggle, then an explicit send — clicking one choice must not submit.
            b.classList.toggle('sel');
            answers[q.qid] = Array.from(btns.querySelectorAll('.btn.sel')).map(x => x.textContent);
            const send = block.querySelector('.pc-send');
            if (send) send.disabled = answers[q.qid].length === 0;
            return;
          }
          Array.from(btns.querySelectorAll('.btn')).forEach(x => x.classList.remove('sel'));
          b.classList.add('sel');
          answers[q.qid] = ch;
          maybeSend();
        };
        btns.appendChild(b);
      });
      if (isMulti) {
        const send = document.createElement('button');
        send.type = 'button'; send.className = 'btn primary pc-send'; send.textContent = 'Send selections'; send.disabled = true;
        send.onclick = () => { if (Array.isArray(answers[q.qid]) && answers[q.qid].length) maybeSend(); };
        btns.appendChild(send);
      }
    }
    const inp = document.createElement('input'); inp.className = 'cq-other'; inp.placeholder = 'Other…';
    inp.oninput = () => {
      const v = inp.value.trim();
      if (v) answers[q.qid] = v;
      else if (typeof answers[q.qid] === 'string') delete answers[q.qid];
    };
    inp.onchange = () => { if (inp.value.trim()) maybeSend(); };
    inp.onkeydown = (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); if (inp.value.trim()) maybeSend(); } };
    block.append(btns, inp);
    if (!q.choices.length) {
      const send = document.createElement('button');
      send.type = 'button'; send.className = 'btn primary pc-send'; send.textContent = 'Send';
      send.onclick = () => { if (inp.value.trim()) maybeSend(); };
      block.appendChild(send);
    }
    card.appendChild(block);
  });
  refs.col.appendChild(card);
  scrollBottom(true);
  return card;
}

function renderCanonicalPrompt(pr){
  if (!pr || !pr.prompt_id) return;
  const method = pr.kind === 'clarify' ? 'clarify' : 'approval';
  showPromptCard({ id: String(pr.prompt_id), method, params: pr, canonical: true });
}
async function answerCanonicalApproval(req, choice, card, btns){
  req.answered = true;
  const errEl = card.querySelector('.pc-err'); if (errEl) errEl.textContent = '';
  btns.innerHTML = `<span class="pc-ans">Sending ${esc(approvalChoiceLabel(choice))}…</span>`;
  try {
    const res = await rpc('approval.respond', { session_id: state.active.id, execution_generation: (req.params && req.params.execution_generation) || state.execGen || 0, prompt_id: req.id, choice });
    const already = !!(res && res.status === 'already_resolved');
    btns.innerHTML = `<span class="pc-ans">${already ? 'Already resolved elsewhere' : (choice === 'deny' ? 'Denied' : 'Approved') + ' (' + esc(choice) + ')'}</span>`;
    card.classList.add('answered');
    clearPending(req.id);
  } catch (e) {
    req.answered = false;
    card.classList.remove('answered');
    paintApprovalButtons(req, btns, card);
    if (errEl) errEl.textContent = 'Approval failed: ' + e.message;
  }
}
async function answerCanonicalClarify(req, qid, answer, card, restore){
  req.answered = true;
  const errEl = card.querySelector('.pc-err'); if (errEl) errEl.textContent = '';
  try {
    const res = await rpc('clarify.respond', { session_id: state.active.id, execution_generation: (req.params && req.params.execution_generation) || state.execGen || 0, prompt_id: req.id, answer: String(answer ?? '') });
    const already = !!(res && res.status === 'already_resolved');
    card.classList.add('answered');
    let st = card.querySelector('.pc-status');
    if (!st) { st = document.createElement('div'); st.className = 'pc-ans pc-status'; card.appendChild(st); }
    st.textContent = already ? 'Already resolved elsewhere' : 'Answered';
    clearPending(req.id);
  } catch (e) {
    if (restore) restore(); else req.answered = false;
    if (errEl) errEl.textContent = 'Clarify failed: ' + e.message;
  }
}

function handleServerRequest(f){
  const method = f.method, params = f.params || {};
  if (method === 'approval') { showPromptCard({ id: f.id, method, params }); return; }
  if (method === 'clarify') { showPromptCard({ id: f.id, method, params }); return; }
  try { state.ws.send(JSON.stringify({ jsonrpc:'2.0', id: f.id, error: { code:-32601, message:'unsupported by hermesui: ' + method } })); } catch (e) {}
}
function sendResult(id, result){
  try { state.ws.send(JSON.stringify({ jsonrpc:'2.0', id, result })); } catch (e) {}
}

/* ---------- gateway rpc ---------- */
function rpc(method, params){
  return new Promise((resolve, reject) => {
    if (!state.ws || state.ws.readyState !== 1) return reject(new Error('not connected'));
    const id = 'w' + (++state.seq);
    state.rpcs.set(id, { resolve, reject });
    state.ws.send(JSON.stringify({ jsonrpc:'2.0', id, method, params: params || {} }));
  });
}

async function connect(){
  if (state.ws && (state.ws.readyState === 0 || state.ws.readyState === 1)) return;
  setWs('connecting');
  let ticket = null, authDead = false;
  const errs = [];
  const attempts = [
    async () => { const r = await fetch('/api/webapp/socket-ticket?socket=gateway', { method:'POST', credentials:'include' }); if (r.ok) return (await r.json()).ticket; if (r.status === 401) authDead = true; errs.push('webapp-ticket:' + r.status); return null; },
    async () => { const r = await fetch('/api/webapp/socket-ticket', { method:'POST', credentials:'include', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ sockets:['gateway'] }) }); if (r.ok) { const j = await r.json(); return (j.tickets && j.tickets[0] && j.tickets[0].ticket) || j.ticket || null; } errs.push('webapp-batch:' + r.status); return null; },
    async () => { const r = await fetch('/api/auth/ws-ticket', { method:'POST', credentials:'include' }); if (r.ok) return (await r.json()).ticket; errs.push('auth-ticket:' + r.status); return null; },
  ];
  for (const a of attempts) {
    try { ticket = await a(); } catch (e) { errs.push('err:' + e.message); }
    if (ticket || authDead) break;
  }
  if (authDead) { renderLogin('Session expired — sign in again'); return; }
  if (!ticket) { state.connectErr = errs.join(' '); diagOnce(state.connectErr); setWs('reconnecting'); scheduleReconnect(); return; }
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const ws = new WebSocket(`${proto}://${location.host}/api/ws?ticket=${encodeURIComponent(ticket)}`);
  state.ws = ws; state.ready = false;
  ws.onmessage = (e) => onFrame(e.data);
  ws.onerror = () => {};
  ws.onclose = async (e) => {
    state.ws = null; state.ready = false;
    state.connectErr = 'ws closed ' + e.code + (e.reason ? ' ' + e.reason : '');
    diagOnce(state.connectErr);
    if (e.code === 4401) {
      try { if (!(await isAuthed())) { renderLogin('Session expired — sign in again'); return; } } catch (err) { renderLogin('Gateway unreachable'); return; }
    }
    if (state.authed) { setWs('reconnecting'); scheduleReconnect(); }
  };
}
function scheduleReconnect(){
  const d = state.reconnectDelay;
  state.reconnectDelay = Math.min(state.reconnectDelay * 2, 10000);
  setTimeout(() => { if (state.authed) connect(); }, d);
}

function onFrame(raw){
  let f; try { f = JSON.parse(raw); } catch (e) { return; }
  if (f.id != null && f.method == null && ('result' in f || 'error' in f)) {
    const p = state.rpcs.get(f.id);
    if (p) { state.rpcs.delete(f.id); if (f.error) p.reject(new Error(rpcErrorText(f.error))); else p.resolve(f.result); }
    return;
  }
  if (f.id != null && f.method && f.method !== 'event') { handleServerRequest(f); return; }
  if (f.method === 'event' && f.params) { handleEvent(f.params.type, f.params.payload || {}, f.params.session_id); return; }
}

function handleEvent(type, p, sid){
  if (p && p.execution_generation != null) state.execGen = p.execution_generation;
  switch (type) {
    case 'gateway.ready':
      if (!state.ready) { state.ready = true; state.reconnectDelay = 1000; setWs('open'); onReady(); }
      break;
    case 'message.start':
      if (state.working) ensureWorkBlock();
      break;
    case 'message.delta': {
      if (typeof p.text !== 'string' || p.text === '') break;
      if (state.workEl && !state.workEl.classList.contains('done')) {
        // first text means thinking phase is over for the label
        state.statusLine = '';
      }
      if (!state.curMsg) state.curMsg = addMsg('assistant', '', { streaming:true });
      state.curMsg.text += p.text;
      renderMsgBody(state.curMsg);
      break;
    }
    case 'message.interim':
      if (typeof p.text === 'string' && p.text.trim()) addMsg('assistant', p.text);
      break;
    case 'thinking.delta':
    case 'reasoning.delta':
      if (typeof p.text === 'string') { state.thinking += p.text; updateWorkLabel(); }
      break;
    case 'message.complete':
      finishTurn(p);
      break;
    case 'tool.start':
      toolStart(p);
      break;
    case 'tool.complete':
      toolDone(p);
      break;
    case 'status.update':
      if (p.text) { state.statusLine = p.text; if (state.working) updateWorkLabel(); }
      break;
    case 'error':
      addMsg('error', p.message || 'Error');
      break;
    case 'session.title':
      if (state.active && (!p.session_id || p.session_id === state.active.id || p.session_id === state.active.stored_id)) {
        state.active.title = p.title || state.active.title;
        updateHeader();
      }
      break;
    case 'session.usage': {
      const u = p.usage || p || {};
      const tok = u.context_tokens || u.total_tokens || p.context_tokens || p.total_tokens;
      if (tok) { state.tokens = Math.round(tok / 1000) + 'k ctx'; updateHeader(); }
      if (u.model || p.model) { state.model = u.model || p.model; updateHeader(); }
      break;
    }
    case 'approval.request':
    case 'clarify.request': {
      const req = promptEventReq(type, p);
      const forActive = !sid || !state.active || sid === state.active.id || sid === state.active.stored_id;
      if (req && forActive) showPromptCard(req);
      break;
    }
    case 'approval.settled':
    case 'clarify.settled':
    case 'request.cancel':
    case 'approval.cancelled':
    case 'approval.received': {
      const rid = promptSettledId(type, p);
      if (rid) settlePrompt(rid, type === 'request.cancel' ? (p.reason || 'Cancelled') : 'Resolved elsewhere');
      break;
    }
    case 'sessions.changed':
      loadSessions();
      break;
    default:
      break;
  }
}

async function onReady(){
  try { await rpc('client.capabilities', { server_requests: true }); } catch (e) {}
  await loadSessions();
  let target = state.active && state.active.id;
  if (!target) target = localStorage.getItem('hermesui.last');
  if (target) {
    const row = state.sessions.find(s => sessionMatchesId(s, target));
    const ok = await openSession(row ? sessionRowId(row) : target, true);
    if (ok) return;
    try { localStorage.removeItem('hermesui.last'); } catch (e) {}
  }
  if (state.sessions.length) await openSession(sessionRowId(state.sessions[0]), true);
  else await newSession();
}

async function loadSessions(){
  try {
    const res = await rpc('session.list', { scope: 'stored', limit: 50 });
    state.sessions = (res && res.sessions) || [];
    renderSessions();
  } catch (e) { /* ignore */ }
}
function renderSessions(){
  if (!refs.sessList) return;
  if (!state.sessions.length) { refs.sessList.innerHTML = `<div class="sub" style="padding:8px 10px">No saved sessions yet. Start a chat and it will show up here.</div>`; return; }
  const rows = visibleSessions(state.sessions, state.active);
  refs.sessList.innerHTML = rows.map(s => {
    const sid = sessionRowId(s);
    const sel = state.active && (sessionMatchesId(s, state.active.stored_id) || sessionMatchesId(s, state.active.id)) ? ' sel' : '';
    const title = s.title || 'Untitled';
    return `<div class="sess${sel}" data-id="${esc(sid)}"><div class="st">${esc(title)}</div><div class="sp">${esc(s.preview || '')}</div></div>`;
  }).join('');
  refs.sessList.querySelectorAll('.sess').forEach(el => el.onclick = () => { closeDrawer(); openSession(el.dataset.id); });
}

async function newSession(){
  if (!state.ready) return;
  try {
    const r = await rpc('session.create', {});
    state.active = { id: r.session_id, stored_id: r.stored_session_id || r.session_id, title: (r.info && r.info.title) || 'New chat' };
    state.execGen = r.execution_generation || 0;
    if (r.info && r.info.model) state.model = r.info.model;
    localStorage.setItem('hermesui.last', state.active.stored_id || state.active.id);
    resetView(); updateHeader(); updateSendBtn();
    await loadSessions();
  } catch (e) { addMsg('error', 'Could not create session: ' + e.message); }
}
function resetView(){
  state.msgs = []; state.curMsg = null; state.workEl = null; state.tools = [];
  state.pending = []; state.statusLine = ''; state.thinking = '';
  state.working = false; state.turnStarted = 0; state.emptyEl = null;
  if (refs.col) refs.col.innerHTML = '';
  updateBanner(); updateSendBtn();
  renderEmptyState();
}

async function openSession(id, silent){
  if (!state.ready) return false;
  try {
    const snap = await rpc('session.resume', { session_id: id });
    const info = snap.info || {};
    state.active = { id: snap.session_id || id, stored_id: snap.stored_session_id || id, title: info.title || info.name || 'Hermes' };
    localStorage.setItem('hermesui.last', state.active.stored_id || state.active.id);
    resetView();
    if (info.model) state.model = info.model;
    updateHeader();
    const msgs = snap.messages || [];
    for (const m of msgs) {
      const role = m.role === 'user' ? 'user' : m.role === 'system' ? 'system' : 'assistant';
      let text = m.content != null ? m.content : (m.text != null ? m.text : '');
      if (typeof text !== 'string') { try { text = JSON.stringify(text); } catch (e) { text = ''; } }
      if (text && text.trim()) addMsg(role, text);
    }
    state.execGen = snap.execution_generation || 0;
    if (snap.running) {
      state.working = true;
      state.turnStarted = snap.turn_started_at ? snap.turn_started_at * 1000 : Date.now();
      ensureWorkBlock(); updateSendBtn();
    }
    if (snap.inflight && snap.inflight.assistant) {
      state.curMsg = addMsg('assistant', snap.inflight.assistant, { streaming: !!snap.inflight.streaming });
    }
    if (snap.open_requests) {
      for (const r of snap.open_requests) handleServerRequest({ id: r.id, method: r.method, params: r.params || {} });
    }
    for (const pr of (snap.prompts || [])) renderCanonicalPrompt(pr);
    renderSessions();
    scrollBottom(true);
    return true;
  } catch (e) { addMsg('error', 'Could not open session: ' + e.message); return false; }
}

async function send(){
  if (!state.ready || !state.active) {
    if (refs.input && refs.input.value.trim()) { refs.input.focus(); if (refs.conn) refs.conn.scrollIntoView({ block:'nearest' }); }
    return;
  }
  const ta = refs.input; const text = ta.value.trim();
  if (!text || state.working) return;
  ta.value = ''; autosize(); clearDraft(); updateSendBtn(); hideSlash();
  if (text.startsWith('/')) {
    const cmd = text.split(/\s+/)[0].toLowerCase();
    if (cmd === '/new') { await newSession(); return; }
    if (cmd === '/stop') { await stopTurn(); return; }
    if (cmd === '/sessions') { await loadSessions(); addMsg('system', 'Sessions reloaded.'); return; }
    if (cmd === '/help') { addMsg('system', helpText()); return; }
    const userMsg = addMsg('user', text);
    startTurnLocal();
    try { await rpc('slash.exec', { session_id: state.active.id, command: text }); }
    catch (e) { state.working = false; state.turnStarted = 0; finishWorkBlock(false); updateSendBtn(); await promptSubmit(text, false, userMsg); }
    return;
  }
  const userMsg = addMsg('user', text);
  await promptSubmit(text, false, userMsg);
}

function startTurnLocal(){
  state.working = true; state.turnStarted = Date.now(); state.statusLine = '';
  ensureWorkBlock(); updateSendBtn();
}
function newSubmissionId(){
  return (globalThis.crypto && crypto.randomUUID) ? crypto.randomUUID() : ('s' + Date.now() + Math.random().toString(36).slice(2, 10));
}
function addRetryError(message, failed){
  const msg = addMsg('error', message);
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'btn retry'; b.textContent = 'Retry';
  b.setAttribute('aria-label', 'Retry sending your message');
  b.onclick = () => { if (b.disabled) return; b.disabled = true; retryFailed(msg, b, failed); };
  msg.bodyEl.appendChild(document.createTextNode(' '));
  msg.bodyEl.appendChild(b);
  return msg;
}
async function promptSubmit(text, alreadyStarted, userMsg){
  if (!alreadyStarted) startTurnLocal();
  const submissionId = newSubmissionId();
  try {
    const res = await rpc('prompt.submit', { session_id: state.active.id, text, submission_id: submissionId });
    if (res && res.execution_generation != null) state.execGen = res.execution_generation;
    if (userMsg) userMsg.el.classList.remove('failed');
    loadSessions().catch(() => {});
    state.failedPrompt = null;
    // Composer was cleared when the prompt was taken; on retry also clear a
    // restored copy, but never text the user typed since.
    if (refs.input && refs.input.value === text) { refs.input.value = ''; autosize(); }
    const keep = draftAfterSend(loadDraft(), text);
    if (keep) saveDraft(keep); else clearDraft();
  } catch (e) {
    state.working = false; state.turnStarted = 0;
    finishWorkBlock(false); updateSendBtn();
    if (refs.input && !refs.input.value) { refs.input.value = text; saveDraft(text); autosize(); updateSendBtn(); refs.input.focus(); }
    if (userMsg) userMsg.el.classList.add('failed');
    const failed = { text, msg: userMsg || null };
    state.failedPrompt = failed;
    addRetryError('Send failed: ' + e.message, failed);
  }
}
async function retryFailed(errMsg, btn, failed){
  failed = failed || state.failedPrompt;
  if (!failed || state.working || !state.active || !state.ready) { if (btn) btn.disabled = false; return; }
  if (errMsg) {
    const i = state.msgs.indexOf(errMsg);
    if (i >= 0) state.msgs.splice(i, 1);
    errMsg.el.remove();
  }
  if (refs.input) {
    const next = inputAfterRetry(refs.input.value, failed.text);
    if (next !== refs.input.value) { refs.input.value = next; autosize(); }
  }
  const keep = draftAfterSend(loadDraft(), failed.text);
  if (keep) saveDraft(keep); else clearDraft();
  state.failedPrompt = null;
  await promptSubmit(failed.text, false, failed.msg);
}
async function stopTurn(){
  if (!state.active) return;
  try { await rpc('session.interrupt', { session_id: state.active.id, execution_generation: state.execGen || 0 }); }
  catch (e) { addMsg('error', 'Stop failed: ' + e.message); }
}

function finishTurn(p){
  if (state.curMsg) {
    if (typeof p.text === 'string' && p.text.length > state.curMsg.text.length) state.curMsg.text = p.text;
    state.curMsg.streaming = false;
    renderMsgBody(state.curMsg);
    state.curMsg = null;
  } else if (typeof p.text === 'string' && p.text.trim()) {
    addMsg('assistant', p.text);
  }
  if (p.error) addMsg('error', String(p.error));
  else if (p.status === 'interrupted') addMsg('system', 'Stopped.');
  else if (p.status === 'error') addMsg('error', p.failure_reason || 'Turn failed.');
  state.turnEnded = state.turnStarted ? (Date.now() - state.turnStarted) : 0;
  finishWorkBlock(p.status !== 'interrupted');
  state.working = false; state.turnStarted = 0; state.statusLine = ''; state.thinking = '';
  updateSendBtn(); scrollBottom(false);
}

/* ---------- ticker ---------- */
let tickerOn = false;
function startTicker(){
  if (tickerOn) return; tickerOn = true;
  setInterval(() => { if (state.working) updateWorkLabel(); }, 250);
}

boot();


if (typeof document !== 'undefined') {
  document.addEventListener('click', (e) => {
    const b = e.target && e.target.closest ? e.target.closest('.code-block .copy') : null;
    if (!b) return;
    const block = b.closest('.code-block');
    const code = block && block.querySelector('code');
    if (!code) return;
    const done = () => { const old = b.textContent; b.textContent = 'Copied'; setTimeout(() => { b.textContent = old; }, 1200); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(code.textContent).then(done).catch(() => {});
  });
}
if (typeof window !== 'undefined') window.__ui = { renderChat, renderLogin, autosize, state, handleEvent, onFrame, openSession, addMsg, setWs, resetView, syncViewport, openDrawer, closeDrawer, renderSessions, loadSessions, newSession };
