
import puppeteer from '/tmp/qa/node_modules/puppeteer-core/lib/esm/puppeteer/puppeteer-core.js';
const CHROME = '/root/.cache/puppeteer/chrome/linux-159.0.8152.0/chrome-linux64/chrome';
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox','--disable-gpu'] });
const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const errs = [];
page.on('pageerror', e => errs.push(String(e)));
await page.goto('http://hermesui.lan/', { waitUntil: 'networkidle2', timeout: 20000 });
const res = await page.evaluate(async () => {
  const ui = window.__ui;
  ui.renderChat();
  const msg = '# Heading One\n\n## Heading Two with **bold** and *italic*\n\n> Quoted note with ~~strike~~ and `code`\n\n- First item\n- Second item\n  continued line\n\n1. Step one\n2. Step two\n\n---\n\nLink: [docs](https://example.com/a?b=1&c=2) and snake_case_name stays plain.\n\nInline math $a^2+b^2=c^2$ works too.';
  ui.addMsg('assistant', msg);
  await new Promise(r => setTimeout(r, 500));
  const q = s => document.querySelectorAll(s).length;
  return { h1: q('h1'), h2: q('h2'), ul: q('ul'), ol: q('ol'), li: q('li'), bq: q('blockquote'), hr: q('hr'), a: q('a'), em: q('em'), del: q('del'), strong: q('strong'), katex: q('.katex'),
    link: (document.querySelector('.msg .body a') || {}).outerHTML, overflowX: document.documentElement.scrollWidth > innerWidth };
});
await page.screenshot({ path: process.argv[2] + '/mobile-markdown.png' });
console.log(JSON.stringify({ res, errs }, null, 2));
await browser.close();
