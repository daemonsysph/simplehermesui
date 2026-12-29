import test from 'node:test';
import assert from 'node:assert/strict';
import { esc, md, fmtDur, sessionRowId, sessionMatchesId, visibleSessions, rpcErrorText, inputAfterRetry, draftAfterSend, toolIdOf, toolNameOf, toolSummary, toolArgsText, toolResultText, prettyJson, capBlock, approvalChoiceLabel, approvalCardModel, clarifyQuestions, encodeClarifyAnswer, promptEventReq, promptSettledId, EMPTY_STARTERS, connView, SLASH_CMDS, slashQuery, slashMatches, slashKey, helpText, viewportMetrics, shouldFocusCard, ensureKatex } from '../www/lib.js';

test('esc escapes html metacharacters', () => {
  assert.equal(esc('<a href="x">&</a>'), '&lt;a href=&quot;x&quot;&gt;&amp;&lt;/a&gt;');
  assert.equal(esc(null), '');
});

test('md renders fenced code blocks with lang header + escaped content', () => {
  const out = md('before\n```js\nconst a = "<b>";\n```\nafter');
  assert.match(out, /<div class="code-block"><div class="code-head"><span class="code-lang">js<\/span><button class="copy" type="button">Copy<\/button><\/div><pre><code class="lang-js">const a = &quot;&lt;b&gt;&quot;;<\/code><\/pre><\/div>/);
  assert.ok(!out.includes('<b>'));
  assert.ok(out.startsWith('before'));
  assert.ok(out.endsWith('after'));
});

test('md renders inline code and bold', () => {
  assert.equal(md('run `ls` and **careful**'), 'run <code>ls</code> and <strong>careful</strong>');
});

test('md escapes raw html in plain text', () => {
  assert.equal(md('<script>x</script>'), '&lt;script&gt;x&lt;/script&gt;');
});

test('md renders inline and display math via katex when loaded', () => {
  globalThis.katex = { renderToString: (tex, opts) => `<span data-math="${opts.displayMode ? 'D' : 'I'}">${tex}</span>` };
  assert.equal(md('energy $E=mc^2$ ok'), 'energy <span data-math="I">E=mc^2</span> ok');
  assert.equal(md('$$\\int_0^1 x dx$$'), '<span data-math="D">\\int_0^1 x dx</span>');
  assert.equal(md('\\(a+b\\) and \\[c\\]'), '<span data-math="I">a+b</span> and <span data-math="D">c</span>');
  // no math inside inline code or fences
  assert.match(md('`$x$`'), /<code>\$x\$<\/code>/);
  assert.match(md('```tex\n$x$\n```'), /<code class="lang-tex">\$x\$<\/code>/);
  delete globalThis.katex;
});

test('md leaves math untouched when katex is unavailable', () => {
  assert.equal(md('cost $5 only'), 'cost $5 only');
});

test('md renders an unclosed fence while streaming instead of escaping it', () => {
  const out = md('here is code:\n```js\nconst a = 1;\nif (a < 2) {');
  assert.match(out, /^here is code:<div class="code-block streaming">/);
  assert.match(out, /<code class="lang-js">const a = 1;\nif \(a &lt; 2\) \{<\/code><\/pre><\/div>$/);
});

test('md handles 4-backtick fences that contain triple backticks', () => {
  const out = md('````md\n```js\nx\n```\n````');
  assert.equal((out.match(/code-block/g) || []).length, 1);
  assert.match(out, /<code class="lang-md">```js\nx\n```<\/code>/);
});

test('md supports multi-backtick inline code spans with nested single backticks', () => {
  assert.equal(md('use ``a ` b`` now'), 'use <code>a ` b</code> now');
  assert.equal(md('`` `x` ``'), '<code>`x`</code>');
  assert.equal(md('a ` b'), 'a ` b');
});

test('md treats currency amounts as text, not math', () => {
  globalThis.katex = { renderToString: (tex, opts) => `<span data-math="${opts.displayMode ? 'D' : 'I'}">${tex}</span>` };
  assert.equal(md('price $5-$10 per seat'), 'price $5-$10 per seat');
  assert.equal(md('between $5 and $10 today'), 'between $5 and $10 today');
  assert.equal(md('$100, $200 total'), '$100, $200 total');
  assert.equal(md('only $5$ left'), 'only $5$ left');
  assert.equal(md('it costs $5 and $x$'), 'it costs $5 and <span data-math="I">x</span>');
  assert.equal(md('$2+2$'), '<span data-math="I">2+2</span>');
  delete globalThis.katex;
});

test('fmtDur formats seconds and minutes', () => {
  assert.equal(fmtDur(0), '0s');
  assert.equal(fmtDur(4000), '4s');
  assert.equal(fmtDur(65000), '1m 5s');
  assert.equal(fmtDur(-100), '0s');
});

test('retry clears the restored composer text only when unchanged', () => {
  assert.equal(inputAfterRetry('hello', 'hello'), '');
  assert.equal(inputAfterRetry('new draft', 'hello'), 'new draft');
  assert.equal(inputAfterRetry('', 'hello'), '');
  assert.equal(inputAfterRetry('hello there', 'hello'), 'hello there');
});

test('a successful send clears the draft only if it still holds the sent text', () => {
  assert.equal(draftAfterSend('hello', 'hello'), '');
  assert.equal(draftAfterSend('', 'hello'), '');
  assert.equal(draftAfterSend('new draft', 'hello'), 'new draft');
});

test('toolIdOf prefers canonical tool_id over legacy ids', () => {
  assert.equal(toolIdOf({ tool_id: 'a', call_id: 'b', id: 'c' }), 'a');
  assert.equal(toolIdOf({ call_id: 'b' }), 'b');
  assert.equal(toolIdOf({}), '');
  assert.equal(toolIdOf(null), '');
});
test('toolSummary picks preview, then telling arg, then compact args', () => {
  assert.equal(toolNameOf({ name: 'terminal' }), 'terminal');
  assert.equal(toolNameOf({}), 'tool');
  assert.equal(toolSummary({ preview: 'ls -la\n/tmp' }), 'ls -la /tmp');
  assert.equal(toolSummary({ args: { path: '/etc/hosts', limit: 5 } }), '/etc/hosts');
  assert.equal(toolSummary({ args: { a: 1, b: 2 } }), '{"a":1,"b":2}');
  assert.equal(toolSummary({ args_text: '{"x": 1}' }), '{"x": 1}');
});
test('prettyJson pretty-prints values and JSON strings, leaves plain text alone', () => {
  assert.equal(prettyJson({ a: 1 }), '{\n  "a": 1\n}');
  assert.equal(prettyJson('{"a":1,"b":[2,3]}'), '{\n  "a": 1,\n  "b": [\n    2,\n    3\n  ]\n}');
  assert.equal(prettyJson('plain text'), 'plain text');
  assert.equal(prettyJson('[not json'), '[not json');
  assert.equal(prettyJson(null), '');
});
test('toolArgsText and toolResultText feed the expandable panel', () => {
  assert.equal(toolArgsText({ args: { command: 'echo hi', timeout: 5 } }), '{\n  "command": "echo hi",\n  "timeout": 5\n}');
  assert.equal(toolArgsText({ args_text: '{"k":1}' }), '{\n  "k": 1\n}');
  assert.equal(toolArgsText({ args_text: 'raw args' }), 'raw args');
  assert.equal(toolResultText({ result: '{"ok":true,"n":3}' }), '{\n  "ok": true,\n  "n": 3\n}');
  assert.equal(toolResultText({ result: null, result_text: 'plain out' }), 'plain out');
  assert.equal(toolResultText({ result: null, summary: 'done' }), 'done');
  assert.equal(toolResultText({}), '');
});
test('capBlock truncates huge output and says how much was cut', () => {
  assert.equal(capBlock('abc', 10), 'abc');
  assert.equal(capBlock('abcdef', 3), 'abc\n… 3 more characters');
});
test('approvalCardModel handles canonical command, legacy access and network cards', () => {
  const c = approvalCardModel({ kind: 'approval', prompt_id: 'p1', command: 'rm -rf build', description: 'Cleans build dir', choices: ['once', 'session', 'deny'] });
  assert.equal(c.title, 'Approve command?');
  assert.equal(c.main, 'rm -rf build');
  assert.match(c.desc, /Cleans build dir/);
  assert.deepEqual(c.choices, ['once', 'session', 'deny']);
  const a = approvalCardModel({ kind: 'access', path: '/srv/app', access: 'read_write', risk: 'Writes files' });
  assert.equal(a.title, 'Folder access'); assert.equal(a.main, '/srv/app');
  assert.match(a.desc, /Writes files/); assert.match(a.desc, /read write/);
  const n = approvalCardModel({ kind: 'network', host: 'api.example.com', label: 'API', risk: 'Sends data' });
  assert.equal(n.title, 'Network access'); assert.equal(n.main, 'api.example.com');
  assert.match(n.desc, /Sends data/);
  assert.deepEqual(approvalCardModel({}).choices, ['once', 'deny']);
  assert.equal(approvalChoiceLabel('always'), 'Always allow');
  assert.equal(approvalChoiceLabel('custom'), 'custom');
});
test('clarifyQuestions normalizes canonical prompt and legacy questions array', () => {
  const canon = clarifyQuestions({ kind: 'clarify', prompt_id: 'p9', question: 'Pick one', choices: ['a', 'b'], multi_select: false });
  assert.deepEqual(canon, [{ qid: 'p9', question: 'Pick one', choices: ['a', 'b'], multi_select: false }]);
  const legacy = clarifyQuestions({ questions: [{ qid: 'q0', question: 'Q?', choices: null }, { qid: 'q1', question: 'M?', choices: ['x', 'y'], multi_select: true }] });
  assert.equal(legacy.length, 2);
  assert.deepEqual(legacy[0].choices, []);
  assert.equal(legacy[1].multi_select, true);
  assert.deepEqual(clarifyQuestions({}), []);
});
test('encodeClarifyAnswer sends multi-select as a JSON array string, single as raw', () => {
  assert.equal(encodeClarifyAnswer(true, ['ham', 'basil']), '["ham","basil"]');
  assert.equal(encodeClarifyAnswer(true, 'solo'), '["solo"]');
  assert.equal(encodeClarifyAnswer(false, 'red'), 'red');
  assert.equal(encodeClarifyAnswer(false, ''), '');
});
test('promptEventReq maps canonical request events and rejects other shapes', () => {
  assert.equal(promptEventReq('approval.request', { prompt_id: 'p1', command: 'ls', choices: ['once', 'deny'] }).method, 'approval');
  assert.equal(promptEventReq('clarify.request', { prompt_id: 'p2', question: 'Q?' }).method, 'clarify');
  assert.equal(promptEventReq('approval.request', {}), null);
  assert.equal(promptEventReq('message.delta', { prompt_id: 'p1' }), null);
});
test('promptSettledId resolves ids for settled, cancel, and old-wire events', () => {
  assert.equal(promptSettledId('approval.settled', { prompt_id: 'p1' }), 'p1');
  assert.equal(promptSettledId('clarify.settled', { prompt_id: 'p2' }), 'p2');
  assert.equal(promptSettledId('request.cancel', { id: 'srq-3' }), 'srq-3');
  assert.equal(promptSettledId('approval.cancelled', { request_id: 'r1' }), 'r1');
  assert.equal(promptSettledId('approval.received', { prompt_id: 'p4' }), 'p4');
  assert.equal(promptSettledId('message.delta', { prompt_id: 'p1' }), '');
});
test('connView gives header label and draft-safe notice per websocket state', () => {
  const open = connView('open');
  assert.deepEqual(open, { cls: 'ok', label: 'Connected', notice: '' });
  // connecting must not flash an offline warning during boot
  assert.equal(connView('connecting').notice, '');
  assert.equal(connView('idle').notice, '');
  const retry = connView('reconnecting', 'ws closed 1006');
  assert.equal(retry.cls, 'warn');
  assert.equal(retry.label, 'Reconnecting… (ws closed 1006)');
  assert.match(retry.notice, /retrying/i);
  assert.match(retry.notice, /draft is kept/i);
  const long = connView('reconnecting', 'x'.repeat(120));
  assert.equal(long.label.length, 'Reconnecting…'.length + 3 + 70);
  const off = connView('offline', 'ignored');
  assert.equal(off.cls, 'bad');
  assert.equal(off.label, 'Offline');
  assert.match(off.notice, /Offline/);
  assert.equal(connView('bogus').label, 'Not connected');
});
test('EMPTY_STARTERS offers full, sendable starter prompts', () => {
  assert.ok(Array.isArray(EMPTY_STARTERS));
  assert.ok(EMPTY_STARTERS.length >= 2 && EMPTY_STARTERS.length <= 4);
  for (const s of EMPTY_STARTERS) {
    assert.equal(typeof s, 'string');
    assert.ok(s.trim().length >= 8, 'starter should be a complete prompt');
  }
});

test('slashQuery only matches a bare slash token', () => {
  assert.equal(slashQuery('/'), '/');
  assert.equal(slashQuery('/HE'), '/he');
  assert.equal(slashQuery('  /he'), '');
  assert.equal(slashQuery('/help me'), '');
  assert.equal(slashQuery('hello'), '');
  assert.equal(slashQuery(''), '');
  assert.equal(slashQuery(null), '');
});
test('slashMatches filters commands by prefix', () => {
  assert.deepEqual(slashMatches('/').map(c => c.cmd), SLASH_CMDS.map(c => c.cmd));
  assert.deepEqual(slashMatches('/s').map(c => c.cmd), ['/stop', '/sessions']);
  assert.deepEqual(slashMatches('/he').map(c => c.cmd), ['/help']);
  assert.deepEqual(slashMatches('/zzz'), []);
  assert.deepEqual(slashMatches('/help now'), []);
  // custom command list
  assert.deepEqual(slashMatches('/a', [{ cmd: '/alpha', desc: 'x' }]).map(c => c.cmd), ['/alpha']);
});
test('slashKey moves, accepts, sends exact commands, and dismisses', () => {
  const items = slashMatches('/');
  assert.deepEqual(slashKey('ArrowDown', '/', items, -1), { action: 'move', index: 0 });
  assert.deepEqual(slashKey('ArrowDown', '/', items, items.length - 1), { action: 'move', index: 0 });
  assert.deepEqual(slashKey('ArrowUp', '/', items, -1), { action: 'move', index: items.length - 1 });
  assert.deepEqual(slashKey('ArrowUp', '/', items, 0), { action: 'move', index: items.length - 1 });
  assert.deepEqual(slashKey('Tab', '/he', slashMatches('/he'), -1), { action: 'accept', index: 0 });
  assert.deepEqual(slashKey('Enter', '/he', slashMatches('/he'), -1), { action: 'accept', index: 0 });
  assert.deepEqual(slashKey('Enter', '/help', items, -1), { action: 'send', index: -1 });
  assert.deepEqual(slashKey('Enter', '/s', slashMatches('/s'), 1), { action: 'accept', index: 1 });
  assert.deepEqual(slashKey('Escape', '/he', items, 0), { action: 'close', index: -1 });
  // unknown command hint (no matches) leaves Enter to send normally
  assert.deepEqual(slashKey('Enter', '/zzz', [], -1), { action: 'none', index: -1 });
  assert.deepEqual(slashKey('ArrowDown', '/zzz', [], -1), { action: 'none', index: -1 });
});
test('helpText lists every slash command plus the send-to-Hermes note', () => {
  const t = helpText();
  for (const c of SLASH_CMDS) assert.ok(t.includes(c.cmd), 'help includes ' + c.cmd);
  assert.ok(t.split('\n').length >= SLASH_CMDS.length + 2);
  assert.match(t, /sent to Hermes/);
  assert.ok(helpText([{ cmd: '/x', desc: 'do x' }]).includes('/x — do x'));
});

test('viewportMetrics reports the visual viewport height and keyboard state', () => {
  assert.deepEqual(viewportMetrics({ height: 844.4 }, { innerHeight: 844 }), { height: 844, kb: false });
  assert.deepEqual(viewportMetrics({ height: 520 }, { innerHeight: 844 }), { height: 520, kb: true });
  // small chrome-only differences are not a keyboard
  assert.deepEqual(viewportMetrics({ height: 800 }, { innerHeight: 844 }), { height: 800, kb: false });
  // falls back to innerHeight when visualViewport is missing
  assert.deepEqual(viewportMetrics(null, { innerHeight: 600 }), { height: 600, kb: false });
});

test('shouldFocusCard focuses new cards unless the user is typing a draft', () => {
  const input = { id: 'input', tagName: 'TEXTAREA' };
  assert.equal(shouldFocusCard(input, ''), true);
  assert.equal(shouldFocusCard(input, '   '), true);
  assert.equal(shouldFocusCard(input, 'half a thought'), false);
  assert.equal(shouldFocusCard({ id: 'btn-send', tagName: 'BUTTON' }, 'draft'), true);
  assert.equal(shouldFocusCard(null, 'draft'), true);
  assert.equal(shouldFocusCard({ id: 'other', tagName: 'TEXTAREA' }, ''), true);
});

test('ensureKatex resolves null without a DOM and is idempotent', async () => {
  assert.equal(await ensureKatex(), null);
  assert.equal(await ensureKatex(), null);
});

test('md renders headings, hr, blockquote, lists', () => {
  assert.equal(md('# Title'), '<h1>Title</h1>');
  assert.equal(md('### Sub **bold**'), '<h3>Sub <strong>bold</strong></h3>');
  assert.equal(md('---'), '<hr>');
  assert.equal(md('> quoted line'), '<blockquote>quoted line</blockquote>');
  assert.equal(md('- one\n- two'), '<ul><li>one</li><li>two</li></ul>');
  assert.equal(md('1. a\n2. b'), '<ol><li>a</li><li>b</li></ol>');
  assert.equal(md('3. c'), '<ol start="3"><li>c</li></ol>');
  assert.equal(md('- one\n  continued'), '<ul><li>one\ncontinued</li></ul>');
});

test('md renders links safely and italics/strike', () => {
  assert.equal(md('[docs](https://example.com/a?b=1&c=2)'),
    '<a href="https://example.com/a?b=1&amp;c=2" target="_blank" rel="noopener noreferrer">docs</a>');
  assert.equal(md('[x](javascript:alert(1))'), '[x](javascript:alert(1))');
  assert.equal(md('*it* and _also_ and ~~gone~~'), '<em>it</em> and <em>also</em> and <del>gone</del>');
  assert.equal(md('snake_case_name and 2 * 3 * 4'), 'snake_case_name and 2 * 3 * 4');
});

test('md keeps markdown syntax literal inside code and math', () => {
  assert.equal(md('`# not a heading`'), '<code># not a heading</code>');
  assert.match(md('```md\n- item\n# head\n```'), /<code class="lang-md">- item\n# head<\/code>/);
  assert.equal(md('# head with $x$'), '<h1>head with $x$</h1>');
});

test('rpcErrorText keeps message and appends gateway detail/reason', () => {
  assert.equal(rpcErrorText({ code: 4001, message: 'invalid_params' }), 'invalid_params');
  assert.equal(rpcErrorText({ code: 4001, message: 'invalid_params', data: { detail: 'text: required' } }), 'invalid_params: text: required');
  assert.equal(rpcErrorText({ message: 'invalid_params', data: { reason: 'missing_field' } }), 'invalid_params: missing_field');
  assert.equal(rpcErrorText({ message: 'invalid_params', data: 'no such session' }), 'invalid_params: no such session');
  assert.equal(rpcErrorText({ message: 'No session' }), 'No session');
  assert.equal(rpcErrorText(null), 'request failed');
});

test('sessionRowId prefers resolved_id then id then session_id (official Desktop order)', () => {
  assert.equal(sessionRowId({ resolved_id: 'R', id: 'I', session_id: 'S' }), 'R');
  assert.equal(sessionRowId({ id: 'I', session_id: 'S' }), 'I');
  assert.equal(sessionRowId({ session_id: 'S' }), 'S');
  assert.equal(sessionRowId(null), '');
});

test('sessionMatchesId matches any of the row ids', () => {
  const row = { resolved_id: 'R', id: 'I', session_id: 'S' };
  assert.ok(sessionMatchesId(row, 'S') && sessionMatchesId(row, 'I') && sessionMatchesId(row, 'R'));
  assert.ok(!sessionMatchesId(row, 'X'));
});

test('visibleSessions hides abandoned empty shells but keeps the active chat', () => {
  const rows = [
    { session_id: 'a', message_count: 4 },
    { session_id: 'b', message_count: 0 },
    { session_id: 'c', message_count: 0 },
    { session_id: 'd', message_count: 0, running: true },
  ];
  assert.deepEqual(visibleSessions(rows, { id: 'b' }).map(r => r.session_id), ['a', 'b', 'd']);
  assert.deepEqual(visibleSessions(rows, null).map(r => r.session_id), ['a', 'd']);
  assert.deepEqual(visibleSessions([{ session_id: 'x', message_count: 0 }], null).map(r => r.session_id), ['x']);
});
