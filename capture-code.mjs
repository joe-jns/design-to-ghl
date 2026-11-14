// "code" mode (existing site → Custom HTML blocks): builds <work>/capture-code.js, which records on the source
// page, AFTER loading (scripts have run: decoded e-mails, etc.), the HTML of every top-level block (sections of
// <main>, header, footer, <dialog>s), the stylesheets and the inline scripts.
// Result sent to the local server: code-capture/page.json (+ code-capture/site-desktop.png)
// Usage: node capture-code.mjs <config.json>
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig, sourceUrl, desktopWidth, SERVER } from './lib/config.mjs';

const { cfg, W } = loadConfig(process.argv[2]);
const url = sourceUrl(cfg);
const code = `async (page) => {
  const p = await page.context().newPage();
  await p.setViewportSize({ width: ${desktopWidth(cfg)}, height: 900 });
  await p.goto(${JSON.stringify(url)}, { waitUntil: 'networkidle', timeout: 60000 });
  await p.waitForTimeout(1500);
  const data = await p.evaluate(async () => {
    const abs = (u) => { try { return new URL(u, location.href).href; } catch { return u; } };
    const css = [];
    for (const l of document.querySelectorAll('link[rel="stylesheet"]')) { try { css.push({ href: abs(l.getAttribute('href')), text: await (await fetch(l.href)).text() }); } catch {} }
    for (const s of document.querySelectorAll('style')) css.push({ href: null, text: s.textContent });
    const scripts = [...document.querySelectorAll('script')].map((s) => ({ src: s.src || null, type: s.type || '', text: s.src ? '' : s.textContent, attrs: [...s.attributes].map((a) => [a.name, a.value]) }));
    // top-level blocks: direct children of body, and sections of <main>
    const blocks = [];
    for (const el of document.body.children) {
      if (/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|LINK)$/.test(el.tagName)) continue;
      if (el.tagName === 'MAIN') { for (const c of el.children) blocks.push({ tag: c.tagName.toLowerCase(), inMain: true, className: c.className, id: c.id, h: Math.round(c.getBoundingClientRect().height), html: c.outerHTML }); }
      else blocks.push({ tag: el.tagName.toLowerCase(), inMain: false, className: el.className, id: el.id, h: Math.round(el.getBoundingClientRect().height), html: el.outerHTML });
    }
    const bcs = getComputedStyle(document.body), hcs = getComputedStyle(document.documentElement);
    return { url: location.href, title: document.title, lang: document.documentElement.lang, htmlClass: document.documentElement.className, bodyClass: document.body.className,
      background: bcs.backgroundColor !== 'rgba(0, 0, 0, 0)' ? bcs.backgroundColor : hcs.backgroundColor, color: bcs.color, font: bcs.fontFamily,
      height: document.documentElement.scrollHeight, css, scripts, blocks };
  });
  await page.request.post(${JSON.stringify(SERVER)} + 'code-capture/page.json', { data: JSON.stringify(data) });
  await p.addStyleTag({ content: '::-webkit-scrollbar{display:none}html{scrollbar-width:none}' });
  await page.request.post(${JSON.stringify(SERVER)} + 'code-capture/site-desktop.png', { data: await p.screenshot({ fullPage: true }) });
  await p.close();
  return { title: data.title, blocks: data.blocks.map((b) => b.tag + (b.id ? '#' + b.id : '') + '.' + String(b.className).split(' ')[0] + ' ' + b.h + 'px'), css: data.css.map((c) => (c.href || 'style') + ' ' + c.text.length), scripts: data.scripts.length, height: data.height };
}`;
fs.mkdirSync(path.join(W, 'code-capture'), { recursive: true });
const out = path.join(W, 'capture-code.js');
fs.writeFileSync(out, code);
console.log(out + ' ready (' + url + ')');
