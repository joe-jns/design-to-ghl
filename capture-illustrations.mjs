// "native" mode: builds <work>/capture-illustrations.js, which photographs (×2, sharp) each illustration of the
// site made in HTML and declared as an image (role="img"), listed by native.mjs in native/captures.json
// ({ "<key>.png": { selector, k } }). The images then go to the site's Media folder (step "upload") and become
// native Image blocks.
// Usage: node capture-illustrations.mjs <config.json>
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig, sourceUrl, desktopWidth, SERVER } from './lib/config.mjs';

const { cfg, W } = loadConfig(process.argv[2]);
const listFile = path.join(W, 'native', 'captures.json');
if (!fs.existsSync(listFile)) { console.error('error: ' + listFile + ' not found — run the "convert" step first'); process.exit(1); }
const raw = JSON.parse(fs.readFileSync(listFile, 'utf8'));
// key → CSS selector (older captures.json files used "selecteur")
const list = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, v.selector ?? v.selecteur]));
const width = desktopWidth(cfg);
const code = `async (page) => {
  const list = ${JSON.stringify(list)};
  // a 2× device scale factor needs its own context; a persistent context (standalone "run") has no browser()
  // to create one from, so the same page is emulated at 2× through the DevTools protocol instead
  const browser = page.context().browser();
  const ctx = browser ? await browser.newContext({ deviceScaleFactor: 2, viewport: { width: ${width}, height: 900 } }) : null;
  const p = ctx ? await ctx.newPage() : await page.context().newPage();
  await p.emulateMedia({ reducedMotion: 'reduce' }); // final state, no entrance animation
  let cdp = null;
  if (!ctx) {
    cdp = await page.context().newCDPSession(p);
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: ${width}, height: 900, deviceScaleFactor: 2, mobile: false });
  }
  await p.goto(${JSON.stringify(sourceUrl(cfg))}, { waitUntil: 'networkidle', timeout: 60000 });
  await p.evaluate(async () => { await document.fonts.ready; for (let y = 0; y < document.body.scrollHeight; y += 600) { scrollTo(0, y); await new Promise(r => setTimeout(r, 80)); } scrollTo(0, 0); await new Promise(r => setTimeout(r, 1200)); });
  const done = [];
  for (const [key, selector] of Object.entries(list)) {
    const el = p.locator(selector).first();
    if (!(await el.count())) { done.push(key + ': not found'); continue; }
    // an illustration shown on phones only (a phone variant of the section): photographed at phone width
    const phone = !(await el.isVisible());
    const vw = async (w) => { if (cdp) await cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: 900, deviceScaleFactor: 2, mobile: false }); else await p.setViewportSize({ width: w, height: 900 }); await p.waitForTimeout(500); };
    if (phone) await vw(390);
    await el.scrollIntoViewIfNeeded(); await p.waitForTimeout(300);
    // photographed alone, on a transparent background: what lies behind it on the page (section background, other
    // layers of a split illustration) stays out of the picture, the page behind it in GHL shows through
    await el.evaluate((e) => { e.setAttribute('data-dtg-shot', ''); const st = document.createElement('style'); st.id = 'dtg-shot'; st.textContent = 'html,body{background:transparent !important}body *{visibility:hidden !important}[data-dtg-shot],[data-dtg-shot] *{visibility:visible !important}'; document.head.appendChild(st); });
    const shot = await el.screenshot({ animations: 'disabled', omitBackground: true });
    await el.evaluate((e) => { e.removeAttribute('data-dtg-shot'); document.getElementById('dtg-shot').remove(); });
    await page.request.post(${JSON.stringify(SERVER)} + key, { data: shot });
    if (phone) await vw(${width});
    done.push(key);
  }
  if (ctx) await ctx.close(); else await p.close();
  return done;
}`;
const out = path.join(W, 'capture-illustrations.js');
fs.writeFileSync(out, code);
console.log(`${out} ready: ${Object.keys(list).length} illustration(s)`);
