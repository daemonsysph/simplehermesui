import test from 'node:test';
import assert from 'node:assert/strict';
import { esc, md, fmtDur } from '../www/lib.js';

test('esc escapes html metacharacters', () => {
  assert.equal(esc('<a href="x">&</a>'), '&lt;a href=&quot;x&quot;&gt;&amp;&lt;/a&gt;');
  assert.equal(esc(null), '');
});

test('md renders fenced code blocks with escaped content', () => {
  const out = md('before\n```js\nconst a = "<b>";\n```\nafter');
  assert.match(out, /<pre><code>const a = &quot;&lt;b&gt;&quot;;\n<\/code><\/pre>/);
  assert.ok(!out.includes('<b>'));
});

test('md renders inline code and bold', () => {
  assert.equal(md('run `ls` and **careful**'), 'run <code>ls</code> and <strong>careful</strong>');
});

test('md escapes raw html in plain text', () => {
  assert.equal(md('<script>x</script>'), '&lt;script&gt;x&lt;/script&gt;');
});

test('fmtDur formats seconds and minutes', () => {
  assert.equal(fmtDur(0), '0s');
  assert.equal(fmtDur(4000), '4s');
  assert.equal(fmtDur(65000), '1m 5s');
  assert.equal(fmtDur(-100), '0s');
});
