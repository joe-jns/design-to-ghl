// "native" mode: builds <work>/compare-native.js, which measures in the GHL preview (desktop then mobile) the box
// of every native block listed in map.json (site key → GHL id), screenshots the page (ghl-desktop.png,
// ghl-mobile.png) and writes native/ghl-boxes.json. Then `node compare-native.mjs <cfg> --report` compares with
// the site capture and lists the differences > 2 px, from the top of the page down.
// Usage: node compare-native.mjs <config.json> [--report]
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig, previewUrl, desktopWidth, SERVER } from './lib/config.mjs';

const { cfg, W } = loadConfig(process.argv[2]);
const J = (...f) => {
  const p = path.join(W, ...f);
  if (!fs.existsSync(p)) { console.error(`error: ${p} not found — run the ${f.includes('ghl-boxes.json') ? '"compare" script' : f.includes('map.json') ? '"convert" step' : '"capture" script'} first`); process.exit(1); }
  return JSON.parse(fs.readFileSync(p, 'utf8'));
};

if (process.argv.includes('--report')) {
  const cap = J('native', 'page.json');
  const g = J('native', 'ghl-boxes.json');
  const map = J('map.json');
  const views = cap.views || cap.vues; // older captures used French keys
  for (const v of ['desktop', 'mobile']) {
    const view = views[v], A = view.tree || view.arbre, out = [];
    for (const [k, id] of Object.entries(map)) {
      const s = A[k], b = g[v][id];
      if (!s || !b || s.box[2] < 1 || s.box[3] < 1) continue;
      if (b.w === 0 && b.h === 0) { out.push({ k, id, tag: s.tag + '.' + s.cls.split(' ')[0], y: s.box[1], missing: true }); continue; }
      const d = { dx: Math.round(b.x - s.box[0]), dy: Math.round(b.y - s.box[1]), dw: Math.round(b.w - s.box[2]), dh: Math.round(b.h - s.box[3]) };
      if (Object.values(d).some((x) => Math.abs(x) > 2)) out.push({ k, id, tag: s.tag + '.' + s.cls.split(' ')[0], y: Math.round(s.box[1]), ...d });
    }
    out.sort((a, b) => a.y - b.y);
    console.log(`\n=== ${v}: ${out.length} difference(s) > 2 px over ${Object.keys(map).length} blocks; height site ${view.height ?? view.hauteur} / GHL ${g[v].__height}`);
    // only the first N (a shift usually causes the following ones); env N to show more
    for (const o of out.slice(0, +(process.env.N || 40))) console.log(o.missing ? `  y${o.y} ${o.k} ${o.tag} → ${o.id} MISSING` : `  y${o.y} ${o.k} ${o.tag} → ${o.id}  dx${o.dx} dy${o.dy} dw${o.dw} dh${o.dh}`);
  }
  process.exit(0);
}

const preview = previewUrl(cfg, 'compare');
const map = J('map.json');
const ids = [...new Set(Object.values(map))].filter((id) => !id.startsWith('hl_main_popup'));
const code = `async (page) => {
  const ids = ${JSON.stringify(ids)};
  const res = {};
  for (const [name, w] of [['desktop', ${desktopWidth(cfg)}], ['mobile', 390]]) {
    const p = await page.context().newPage();
    await p.setViewportSize({ width: w, height: 900 });
    const resp = await p.goto(${JSON.stringify(preview)} + '?t=' + Date.now(), { waitUntil: 'networkidle', timeout: 60000 });
    if (resp && resp.status() >= 400) { await p.close(); return { error: 'the preview ' + ${JSON.stringify(preview)} + ' answered HTTP ' + resp.status() + ' — check "previewDomain" (a domain connected to this funnel/website in GHL) and "pageId"' }; }
    // right after a save, the preview may serve an incomplete version: reload until the native styles are
    // applied (font of the first heading ≠ the browser's default font)
    for (let i = 0; i < 6; i++) {
      await p.waitForTimeout(2500);
      const ok = await p.evaluate(() => { const t = document.querySelector('.c-heading :is(h1,h2,h3)'); return !t || !/Times|serif$/.test(getComputedStyle(t).fontFamily); });
      if (ok) break;
      await p.reload({ waitUntil: 'networkidle' });
    }
    await p.addStyleTag({ content: '::-webkit-scrollbar{display:none}html{scrollbar-width:none}' });
    await p.evaluate(async () => { await document.fonts.ready; for (let y = 0; y < document.body.scrollHeight; y += 700) { scrollTo(0, y); await new Promise(r => setTimeout(r, 90)); } scrollTo(0, 0); await new Promise(r => setTimeout(r, 1500)); });
    await page.request.post(${JSON.stringify(SERVER)} + 'ghl-' + name + '.png', { data: await p.screenshot({ fullPage: true }) });
    res[name] = await p.evaluate((ids) => {
      const o = { __height: document.documentElement.scrollHeight };
      for (const id of ids) {
        const el = document.getElementById(id); if (!el) continue;
        let t = el;
        if (/^(heading|paragraph|sub-heading)-/.test(id)) t = el.querySelector(':scope > .text-output') || el;
        else if (/^bulletList-/.test(id)) t = el.querySelector('ul') || el;
        else if (/^button-/.test(id)) t = document.getElementById(id + '_btn') || el;
        else if (/^svg-/.test(id)) t = el.querySelector('svg') || el;
        else if (/^image-/.test(id)) t = el.querySelector('img') || el;
        const b = t.getBoundingClientRect();
        o[id] = { x: b.left + scrollX, y: b.top + scrollY, w: b.width, h: b.height };
      }
      return o;
    }, ids);
    await p.close();
  }
  await page.request.post(${JSON.stringify(SERVER)} + 'native/ghl-boxes.json', { data: JSON.stringify(res) });
  return { desktop: res.desktop.__height, mobile: res.mobile.__height, measured: Object.keys(res.desktop).length };
}`;
const out = path.join(W, 'compare-native.js');
fs.writeFileSync(out, code);
console.log(out + ' ready (' + ids.length + ' blocks)');
