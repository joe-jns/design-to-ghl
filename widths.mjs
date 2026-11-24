// "All widths" check: screenshots the source site and the GHL preview at several widths (phones 360-430,
// laptops 1280, large screens 1920) under the same conditions → <work>/widths/site-<w>.png, ghl-<w>.png.
// Measuring at 1440 / 390 is not enough: a layout in fixed pixels is exact there but shifted everywhere else.
// Usage: node widths.mjs <config.json> [w1,w2,…] [--local] → <work>/widths.js (browser script; --local: the local page)
//        node widths.mjs <config.json> --report [w1,…] → diff-pixels.py for each width (widths/diff-<w>.png)
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { SHOT } from './lib/shot.mjs';
import { loadConfig, sourceUrl, previewUrl, SERVER } from './lib/config.mjs';

const { cfg, W } = loadConfig(process.argv[2]);
const report = process.argv.includes('--report');
const list = process.argv.slice(3).find((a) => /^\d+(,\d+)*$/.test(a));
const widths = (list || '360,375,412,430,1280,1920').split(',').map(Number);

if (report) {
  const here = path.dirname(fileURLToPath(import.meta.url));
  let status = 0;
  for (const w of widths) {
    if (!fs.existsSync(path.join(W, 'widths', `ghl-${w}.png`))) { console.log(`— ${w}: no capture (run widths.js first)`); continue; }
    console.log(`— ${w}`);
    const r = spawnSync(process.env.PYTHON || 'python', [path.join(here, 'diff-pixels.py'), path.join(W, 'widths'), `site-${w}.png`, `ghl-${w}.png`, `diff-${w}.png`], { stdio: 'inherit', env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
    if (r.status) status = r.status;
  }
  process.exit(status);
}

const preview = previewUrl(cfg, 'widths');
// --local: the page built by local.mjs is served on the preview URL (nothing sent to GHL)
const LOCAL = process.argv.includes('--local');
if (LOCAL && !fs.existsSync(path.join(W, 'local', 'preview.html'))) { console.error('error: no local page yet — run the "local" step first'); process.exit(1); }
const code = `async (page) => {${SHOT}
  const out = {};
  const localHtml = ${LOCAL} ? await (await page.request.get(${JSON.stringify(SERVER)} + 'local/preview.html?t=' + Date.now())).text() : null;
  for (const w of ${JSON.stringify(widths)}) {
    for (const [k, url] of [['site', ${JSON.stringify(sourceUrl(cfg))}], ['ghl', ${JSON.stringify(preview)} + '?t=' + Date.now()]]) {
      const p = await page.context().newPage();
      await p.emulateMedia({ reducedMotion: 'reduce' }); // same final state as the capture
      await p.setViewportSize({ width: w, height: 900 });
      if (localHtml && k === 'ghl') await p.route(${JSON.stringify(preview)} + '*', (rt) => rt.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: localHtml }));
      await p.goto(url, { waitUntil: 'networkidle', timeout: 60000 });
      await p.addStyleTag({ content: '::-webkit-scrollbar{display:none}html{scrollbar-width:none}' });
      await p.waitForTimeout(k === 'ghl' ? 3500 : 1500);
      // images loaded on scroll (loading=lazy): loaded now, like in the capture (otherwise the page is shorter)
      await p.evaluate(async () => { for (const i of document.querySelectorAll('img[loading=lazy]')) i.loading = 'eager'; await Promise.all([...document.images].map((i) => (i.complete ? null : i.decode().catch(() => null)))); });
      await p.evaluate(async () => { await document.fonts.ready; for (let y = 0; y < document.body.scrollHeight; y += 700) { scrollTo(0, y); await new Promise(r => setTimeout(r, 60)); } scrollTo(0, 0); await new Promise(r => setTimeout(r, 1200)); });
      await page.request.post(${JSON.stringify(SERVER)} + 'widths/' + k + '-' + w + '.png', { data: await fullShot(p) });
      const r = await p.evaluate(() => ({ h: document.documentElement.scrollHeight, overflow: document.documentElement.scrollWidth - innerWidth }));
      out[w] = { ...(out[w] || {}), [k]: { h: r.h, overflow: Math.max(0, r.overflow) } };
      await p.close();
    }
  }
  await page.request.post(${JSON.stringify(SERVER)} + 'widths/result.json', { data: JSON.stringify({ source: ${LOCAL} ? 'local' : 'ghl', at: new Date().toISOString(), widths: out }) });
  return out;
}`;
fs.mkdirSync(path.join(W, 'widths'), { recursive: true });
const out = path.join(W, 'widths.js');
fs.writeFileSync(out, code);
console.log(out + ' ready (' + widths.join(', ') + (LOCAL ? ', local page' : '') + ')');
