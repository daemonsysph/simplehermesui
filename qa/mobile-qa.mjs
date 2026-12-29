
import puppeteer from '/tmp/qa/node_modules/puppeteer-core/lib/esm/puppeteer/puppeteer-core.js';
const CHROME = '/root/.cache/puppeteer/chrome/linux-159.0.8152.0/chrome-linux64/chrome';
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox','--disable-gpu'] });
const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
await page.goto('http://hermesui.lan/', { waitUntil: 'networkidle2', timeout: 20000 });
await page.screenshot({ path: process.argv[2] + '/mobile-login.png' });
const login = await page.evaluate(() => ({
  title: document.title,
  vw: innerWidth, vh: innerHeight,
  overflowX: document.documentElement.scrollWidth > innerWidth,
  buttons: [...document.querySelectorAll('button')].map(b => ({t: b.textContent.trim().slice(0,20), w: Math.round(b.getBoundingClientRect().width), h: Math.round(b.getBoundingClientRect().height)})),
  inputs: [...document.querySelectorAll('input')].map(i => ({ph: i.placeholder, h: Math.round(i.getBoundingClientRect().height), fs: getComputedStyle(i).fontSize})),
}));
// Render the chat shell via QA hook (no auth needed)
const chat = await page.evaluate(() => {
  try {
    window.__ui.renderChat();
  } catch (e) { return { error: String(e) }; }
  const ta = document.querySelector('.composer textarea');
  const send = document.querySelector('.composer button, #btn-send');
  if (!ta) return { error: 'no textarea' };
  const cs = getComputedStyle(ta);
  const r = ta.getBoundingClientRect();
  return {
    placeholder: ta.placeholder,
    ta: { w: Math.round(r.width), h: Math.round(r.height), clientH: ta.clientHeight, scrollH: ta.scrollHeight, font: cs.fontSize, line: cs.lineHeight, padT: cs.paddingTop, padB: cs.paddingBottom, box: cs.boxSizing },
    send: send ? { w: Math.round(send.getBoundingClientRect().width), h: Math.round(send.getBoundingClientRect().height), text: send.textContent.trim() } : null,
    overflowX: document.documentElement.scrollWidth > innerWidth,
    bodyH: document.body.scrollHeight, vh: innerHeight,
  };
});
await page.screenshot({ path: process.argv[2] + '/mobile-chat.png' });
console.log(JSON.stringify({ login, chat }, null, 2));
await browser.close();
