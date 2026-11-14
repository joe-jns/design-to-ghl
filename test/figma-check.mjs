// Checks a site produced by figma-import.mjs in a real browser (headless Chromium) at 1440 and 390 px:
// no horizontal overflow on a phone, sections stacked in order, headings tagged, buttons = <a> with only a
// label (+ at most one svg), images loaded. Full-page screenshots are written to <out dir>.
// Usage: node test/figma-check.mjs <site/index.html> <out dir>
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const [htmlPath, outDir] = process.argv.slice(2);
if (!htmlPath || !outDir) { console.log('Usage: node test/figma-check.mjs <site/index.html> <out dir>'); process.exit(1); }
fs.mkdirSync(outDir, { recursive: true });
const url = pathToFileURL(path.resolve(htmlPath)).href;
// PLAYWRIGHT_CHROMIUM_EXECUTABLE: optional path to an already installed Chromium
const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } : {});
let failed = 0;
const check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`); if (!ok) failed++; };

for (const [view, width] of [['desktop', 1440], ['mobile', 390]]) {
  const page = await browser.newPage({ viewport: { width, height: 900 }, deviceScaleFactor: 1 });
  await page.goto(url, { waitUntil: 'load' });
  await page.evaluate(async () => { await document.fonts.ready; });
  const r = await page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const over = [...document.querySelectorAll('body *')].filter((e) => { const b = e.getBoundingClientRect(); return b.width && getComputedStyle(e).display !== 'none' && b.right > vw + 0.5; })
      .map((e) => `${e.tagName.toLowerCase()}[${e.dataset.nodeId || ''}] right=${Math.round(e.getBoundingClientRect().right)}`);
    const secs = [...document.body.children].filter((e) => getComputedStyle(e).display !== 'none').map((e) => { const b = e.getBoundingClientRect(); return { id: e.id, top: b.top + scrollY, bottom: b.bottom + scrollY, width: b.width }; });
    const links = [...document.querySelectorAll('a')].map((a) => ({ text: a.textContent.trim(), href: a.getAttribute('href'), kids: [...a.children].map((c) => c.tagName.toLowerCase()), display: getComputedStyle(a).display }));
    return {
      scrollWidth: document.documentElement.scrollWidth, vw, over: over.slice(0, 10), secs, links,
      h1: [...document.querySelectorAll('h1')].map((h) => h.textContent), h2: [...document.querySelectorAll('h2')].map((h) => h.textContent),
      imgs: [...document.images].map((i) => ({ src: i.getAttribute('src'), ok: i.complete && i.naturalWidth > 0 })),
      fonts: [...document.fonts].filter((f) => f.status === 'loaded').map((f) => `${f.family} ${f.weight} ${f.style}`),
    };
  });
  console.log(`\n— ${view} (${width}px), page ${r.scrollWidth}px wide`);
  check(r.scrollWidth <= r.vw, `no horizontal overflow (scrollWidth ${r.scrollWidth} ≤ ${r.vw})${r.over.length ? ' — overflowing: ' + r.over.join(', ') : ''}`);
  check(r.secs.every((s, i) => i === 0 || s.top >= r.secs[i - 1].bottom - 1) && r.secs.every((s) => Math.abs(s.width - r.vw) < 1), `${r.secs.length} sections stacked, full width: ${r.secs.map((s) => `#${s.id}@${Math.round(s.top)}`).join(' ')}`);
  check(r.h1.length === 1, `one h1: ${JSON.stringify(r.h1)}`);
  console.log(`      h2: ${JSON.stringify(r.h2)}`);
  check(r.links.every((l) => l.kids.every((k) => k === 'svg') && l.kids.length <= 1 && l.text), `buttons are <a> with only a label (+ ≤ 1 svg): ${r.links.map((l) => `"${l.text}"→${l.href} [${l.kids.join(',')}] ${l.display}`).join(' | ')}`);
  check(r.imgs.every((i) => i.ok), `${r.imgs.length} images loaded`);
  console.log(`      fonts loaded: ${[...new Set(r.fonts)].join(', ')}`);
  const shot = path.join(outDir, `figma-${view}.png`);
  await page.screenshot({ path: shot, fullPage: true });
  console.log(`      screenshot ${shot}`);
  await page.close();
}
await browser.close();
console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
process.exit(failed ? 1 : 0);
