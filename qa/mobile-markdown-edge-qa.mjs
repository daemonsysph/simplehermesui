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
  ui.renderChat();
  // 1) streaming message with an unclosed fence
  const m = ui.addMsg('assistant', 'Streaming code:\n```js\nconst a = 1;\nif (a < 2) {');
  await new Promise(r => setTimeout(r, 300));
  const streamingBlock = document.querySelector('.code-block.streaming');
  const streaming = {
    present: !!streamingBlock,
    lang: streamingBlock ? streamingBlock.querySelector('.code-lang').textContent : null,
    code: streamingBlock ? streamingBlock.querySelector('code').textContent : null,
    copy: streamingBlock ? !!streamingBlock.querySelector('.copy') : false,
  };
  // 2) nested inline code + 4-backtick fence + currency
  ui.addMsg('assistant',
    'Nested ticks: use ``a ` b`` here.\n\n' +
    '````md\n```js\nx\n```\n````\n\n' +
    'Prices: $5-$10 and $100, $200 total. Math still works: $E = mc^2$.');
  await new Promise(r => setTimeout(r, 400));
  const blocks = [...document.querySelectorAll('.code-block')];
  const last = blocks[blocks.length - 1];
  const bodies = [...document.querySelectorAll('.msg .body')];
  const tail = bodies[bodies.length - 1];
  const edge = {
    codeBlocks: blocks.length,
    fourTickContent: last ? last.querySelector('code').textContent : null,
    nestedCode: tail.querySelector('code') ? tail.querySelector('code').textContent : null,
    katexInTail: tail.querySelectorAll('.katex').length,
    hasRawDollarPair: tail.textContent.includes('$5-$10') && tail.textContent.includes('$100, $200'),
  };
  const tr = document.getElementById('transcript');
  tr.scrollTop = tr.scrollHeight;
  return {
    streaming, edge,
    overflowX: document.documentElement.scrollWidth > innerWidth,
  };
});
await page.screenshot({ path: outDir + '/mobile-markdown-edge.png', fullPage: false });
console.log(JSON.stringify({ res, errs }, null, 2));
await browser.close();
