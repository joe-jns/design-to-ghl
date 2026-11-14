// "code" mode: builds <work>/compare.js, which screenshots the source site AND the GHL preview, desktop
// (1440) and mobile (390), under the same conditions (900 px high window, fonts ready, full scroll to trigger
// reveal animations), then checks that the site's dialogs open the same way (elements matching
// "dialogTriggers" in the config). Writes site-desktop.png, site-mobile.png, ghl-desktop.png, ghl-mobile.png,
// behaviours.json.
// Usage: node compare-code.mjs <config.json>
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig, sourceUrl, previewUrl, desktopWidth, SERVER } from './lib/config.mjs';

const { cfg, W } = loadConfig(process.argv[2]);
const preview = previewUrl(cfg, 'compare');
const url = sourceUrl(cfg);
// Dialog triggers to try: those of the config, otherwise the popup markers native.mjs understands
// (data-commande / data-faq) and common "opens a dialog" attributes
const triggers = cfg.dialogTriggers || ['[data-commande]', '[data-faq]', '[aria-haspopup="dialog"]', '[commandfor]'];
const code = `async (page) => {
  const post = (f, data) => page.request.post(${JSON.stringify(SERVER)} + f, { data });
  const out = {};
  for (const [k, url] of [['site', ${JSON.stringify(url)}], ['ghl', ${JSON.stringify(preview)} + '?t=' + Date.now()]]) {
    for (const [name, w] of [['desktop', ${desktopWidth(cfg)}], ['mobile', 390]]) {
      const p = await page.context().newPage();
      await p.setViewportSize({ width: w, height: 900 });
      const resp = await p.goto(url, { waitUntil: 'networkidle', timeout: 60000 });
      if (resp && resp.status() >= 400) { await p.close(); return { error: url + ' answered HTTP ' + resp.status() + (k === 'ghl' ? ' — check "previewDomain" (a domain connected to this funnel/website in GHL) and "pageId"' : '') }; }
      await p.addStyleTag({ content: '::-webkit-scrollbar{display:none}html{scrollbar-width:none}' });
      await p.waitForTimeout(2500);
      await p.evaluate(async () => { await document.fonts.ready; for (let y = 0; y < document.body.scrollHeight; y += 700) { scrollTo(0, y); await new Promise(r => setTimeout(r, 100)); } scrollTo(0, 0); await new Promise(r => setTimeout(r, 2000)); });
      await post(k + '-' + name + '.png', await p.screenshot({ fullPage: true }));
      const r = await p.evaluate(() => ({ h: document.documentElement.scrollHeight, overflow: document.documentElement.scrollWidth > innerWidth }));
      if (name === 'desktop') {
        r.dialogs = {};
        for (const sel of ${JSON.stringify(triggers)}) {
          const b = p.locator(sel).first();
          if (!(await b.count())) { r.dialogs[sel] = 'absent'; continue; }
          await b.scrollIntoViewIfNeeded(); await b.click(); await p.waitForTimeout(1500);
          r.dialogs[sel] = await p.evaluate(() => [...document.querySelectorAll('dialog')].filter(d => d.open).map(d => (d.id || d.className) + (d.querySelector('iframe') ? ' (iframe ' + Math.round(d.querySelector('iframe').getBoundingClientRect().height) + ' px)' : '')).join(', ') || 'no dialog');
          await p.keyboard.press('Escape'); await p.waitForTimeout(600);
        }
      }
      out[k + '-' + name] = r;
      await p.close();
    }
  }
  await post('behaviours.json', JSON.stringify(out, null, 1));
  return out;
}`;
const out = path.join(W, 'compare.js');
fs.writeFileSync(out, code);
console.log(out + ' ready (site ' + url + ' / preview ' + preview + ')');
