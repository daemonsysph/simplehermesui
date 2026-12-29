
import puppeteer from '/tmp/qa/node_modules/puppeteer-core/lib/esm/puppeteer/puppeteer-core.js';
const CHROME = '/root/.cache/puppeteer/chrome/linux-159.0.8152.0/chrome-linux64/chrome';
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
  const msg = 'Inline math: $E = mc^2$ and $\\alpha^2 + \\beta^2 = \\gamma^2$\n\n' +
    '$$\\int_0^1 x^2\\,dx = \\frac{1}{3}$$\n\n' +
    '```python\ndef fib(n):\n    return n if n < 2 else fib(n - 1) + fib(n - 2)\n```\n\n' +
    'Inline code: `npm test` and **bold**.';
  ui.addMsg('assistant', msg);
  await new Promise(r => setTimeout(r, 600));
  const ta = document.querySelector('.composer textarea');
  const cs = getComputedStyle(ta); const r = ta.getBoundingClientRect();
  const kb = document.querySelector('.code-block');
  const katexCount = document.querySelectorAll('.katex').length;
  const disp = document.querySelectorAll('.katex-display').length;
  const codeText = kb ? kb.querySelector('code').textContent : null;
  const copyBtn = kb ? !!kb.querySelector('.copy') : false;
  document.getElementById('transcript').scrollTop = 0;
  return {
    katexCount, disp, copyBtn,
    codeHasAngle: codeText ? codeText.includes('return') : false,
    codeLabel: kb ? kb.querySelector('.code-lang').textContent : null,
    overflowX: document.documentElement.scrollWidth > innerWidth,
    ta: { h: Math.round(r.height), clientH: ta.clientHeight, scrollH: ta.scrollHeight, placeholder: ta.placeholder },
    katexFontHost: getComputedStyle(document.querySelector('.katex') || document.body).fontFamily,
  };
});
await page.screenshot({ path: process.argv[2] + '/mobile-chat-math.png', fullPage: false });
console.log(JSON.stringify({ res, errs }, null, 2));
await browser.close();
