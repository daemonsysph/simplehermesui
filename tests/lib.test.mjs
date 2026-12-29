import test from 'node:test';
import assert from 'node:assert/strict';
import { esc, md, fmtDur } from '../www/lib.js';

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

test('fmtDur formats seconds and minutes', () => {
  assert.equal(fmtDur(0), '0s');
  assert.equal(fmtDur(4000), '4s');
  assert.equal(fmtDur(65000), '1m 5s');
  assert.equal(fmtDur(-100), '0s');
});
