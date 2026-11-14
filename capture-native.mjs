// "native" mode (existing site → native GHL blocks): builds <work>/capture-native.js, which records on the
// source page the element tree with, for each element: tag, classes, useful attributes, box (page coordinates),
// useful computed styles (non-default values only), ::before/::after pseudo-elements.
// The tree is recorded twice (desktop then mobile, same tree); each <dialog> is opened while it is measured.
// SVGs are kept whole (markup), not walked.
// Output (local server): native/page.json, native/site-desktop.png, native/site-mobile.png
//   page.json = { url, title, views: { desktop|mobile: { width, height, background, tree, dialogs } },
//                 css: [{ href, text }], scripts: [{ src, type, text }] }
// Usage: node capture-native.mjs <config.json>
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig, sourceUrl, desktopWidth, SERVER } from './lib/config.mjs';

const { cfg, W } = loadConfig(process.argv[2]);
const url = sourceUrl(cfg);

// Runs in the page: records the whole tree under body (or under a given element), keys = path.
const record = function (rootSel) {
  const PROPS = ['display', 'position', 'top', 'right', 'bottom', 'left', 'zIndex', 'float',
    'flexDirection', 'flexWrap', 'justifyContent', 'alignItems', 'alignSelf', 'alignContent', 'flexGrow', 'flexShrink', 'flexBasis', 'order',
    'rowGap', 'columnGap', 'gridTemplateColumns', 'gridTemplateRows', 'gridColumn', 'gridRow', 'gridAutoFlow',
    'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'marginTop', 'marginRight', 'marginBottom', 'marginLeft',
    'width', 'height', 'minWidth', 'maxWidth', 'minHeight', 'maxHeight', 'boxSizing', 'overflow', 'overflowX', 'overflowY',
    'backgroundColor', 'backgroundImage', 'backgroundSize', 'backgroundPosition', 'backgroundRepeat', 'backgroundClip', 'webkitBackgroundClip', 'webkitTextFillColor',
    'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth', 'borderTopStyle', 'borderRightStyle', 'borderBottomStyle', 'borderLeftStyle',
    'borderTopColor', 'borderRightColor', 'borderBottomColor', 'borderLeftColor',
    'borderTopLeftRadius', 'borderTopRightRadius', 'borderBottomRightRadius', 'borderBottomLeftRadius',
    'boxShadow', 'opacity', 'transform', 'filter', 'backdropFilter', 'mixBlendMode', 'outline',
    'color', 'fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'lineHeight', 'letterSpacing', 'wordSpacing', 'textTransform', 'textAlign',
    'textDecorationLine', 'textDecorationColor', 'textShadow', 'whiteSpace', 'textWrap', 'verticalAlign', 'listStyleType', 'visibility', 'objectFit', 'objectPosition',
    'aspectRatio', 'cursor', 'fill', 'stroke', 'content', 'inset', 'transition', 'animationName', 'pointerEvents'];
  const DEF = new Set(['none', 'normal', 'auto', '0px', 'rgba(0, 0, 0, 0)', 'static', 'visible', 'nowrap', 'row', 'stretch', 'baseline', 'start', '0', '1', 'repeat', 'border-box', 'content-box', '0% 0%', 'medium', 'solid', 'disc', 'fill', 'ease', 'all 0s ease 0s', 'separate', '50% 50%']);
  const keep = { overflowX: 1, position: 1, display: 1, color: 1, fontFamily: 1, fontSize: 1, fontWeight: 1, lineHeight: 1, textAlign: 1, flexDirection: 1, opacity: 1, letterSpacing: 1, whiteSpace: 1, flexWrap: 1, alignItems: 1, justifyContent: 1, boxSizing: 1 };
  const styl = (cs) => { const o = {}; for (const p of PROPS) { const v = cs[p]; if (v === undefined || v === '') continue; if (!keep[p] && DEF.has(v)) continue; o[p] = v; } return o; };
  const out = {};
  const ATTRS = /^(href|src|poster|alt|role|aria-label|id|type|target|title|data-[\w-]+|controls|viewBox|for|datetime|lang)$/;
  const walk = (el, k, parentK) => {
    const tag = el.tagName.toLowerCase();
    if (/^(script|style|noscript|template|link|meta|head)$/.test(tag)) return;
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    const rec = { k, p: parentK, tag, cls: typeof el.className === 'string' ? el.className : (el.getAttribute('class') || ''), box: [r.left + scrollX, r.top + scrollY, r.width, r.height].map((v) => Math.round(v * 100) / 100), cs: styl(cs), attrs: {}, kids: [], txt: [] };
    for (const a of el.attributes) if (ATTRS.test(a.name)) rec.attrs[a.name] = a.value;
    for (const ps of ['::before', '::after', '::marker']) {
      const pc = getComputedStyle(el, ps);
      if (ps === '::marker' ? (tag === 'li' && pc.content !== 'none' && cs.display === 'list-item' && cs.listStyleType !== 'none') : (pc.content && pc.content !== 'none' && pc.content !== 'normal')) rec[ps.slice(2)] = styl(pc);
    }
    // text nodes (with their box) to recognise text mixed with inline tags
    let i = 0;
    for (const n of el.childNodes) {
      if (n.nodeType === 3) { if (n.textContent.trim() || (n.textContent.length && el.childNodes.length > 1)) { const rg = document.createRange(); rg.selectNodeContents(n); const b = rg.getBoundingClientRect(); rec.kids.push({ text: n.textContent, box: [b.left + scrollX, b.top + scrollY, b.width, b.height].map((v) => Math.round(v * 100) / 100) }); } continue; }
      if (n.nodeType !== 1) continue;
      const ck = k + '.' + (i++);
      if (n.tagName.toLowerCase() === 'svg') {
        const sr = n.getBoundingClientRect(), scs = getComputedStyle(n);
        out[ck] = { k: ck, p: k, tag: 'svg', cls: n.getAttribute('class') || '', box: [sr.left + scrollX, sr.top + scrollY, sr.width, sr.height].map((v) => Math.round(v * 100) / 100), cs: styl(scs), attrs: { 'aria-label': n.getAttribute('aria-label') || undefined, role: n.getAttribute('role') || undefined }, svg: n.outerHTML, kids: [] };
        rec.kids.push({ el: ck });
        continue;
      }
      rec.kids.push({ el: ck });
      walk(n, ck, k);
    }
    rec.html = el.innerHTML.length < 4000 ? el.innerHTML : null;
    if (tag === 'img' && el.naturalWidth) rec.natural = [el.naturalWidth, el.naturalHeight]; // fixed height vs proportional
    out[k] = rec;
  };
  const root = rootSel ? document.querySelector(rootSel) : document.body;
  walk(root, rootSel || 'b', null);
  return out;
};

const code = `async (page) => {
  const record = ${record.toString()};
  const post = (f, data) => page.request.post(${JSON.stringify(SERVER)} + 'native/' + f, { data });
  const p = await page.context().newPage();
  // final state of the page: sites skip their entrance animations (hidden headings, clipped photos) in reduced motion
  await p.emulateMedia({ reducedMotion: 'reduce' });
  const res = { url: ${JSON.stringify(url)}, views: {} };
  // 1024 (real sites only): does each value stay fixed on large screens, or follow the width?
  for (const [name, w] of [['desktop', ${desktopWidth(cfg)}], ['mobile', 390]${cfg.source === 'figma' || desktopWidth(cfg) <= 1100 ? '' : ", ['tablet', 1024]"}]) {
    await p.setViewportSize({ width: w, height: 900 });
    if (name === 'desktop') await p.goto(res.url, { waitUntil: 'networkidle', timeout: 60000 });
    else await p.reload({ waitUntil: 'networkidle' });
    await p.addStyleTag({ content: '::-webkit-scrollbar{display:none}html{scrollbar-width:none}' });
    await p.waitForTimeout(1500);
    await p.evaluate(async () => { await document.fonts.ready; for (let y = 0; y < document.body.scrollHeight; y += 600) { scrollTo(0, y); await new Promise(r => setTimeout(r, 80)); } scrollTo(0, 0); await new Promise(r => setTimeout(r, 1500)); });
    await post('site-' + name + '.png', await p.screenshot({ fullPage: true }));
    const tree = await p.evaluate(record, null);
    // dialogs: opened one at a time while measured (coordinates of the open dialog)
    const ids = await p.evaluate(() => [...document.querySelectorAll('dialog')].map((d) => d.id).filter(Boolean));
    const dialogs = {};
    for (const id of ids) {
      await p.evaluate((id) => { const d = document.getElementById(id); d.querySelector('iframe[data-src]')?.removeAttribute('data-src'); d.showModal(); }, id);
      await p.waitForTimeout(250);
      dialogs[id] = await p.evaluate((a) => { const f = new Function('return ' + a.f)(); return f('#' + a.id); }, { f: record.toString(), id });
      await p.evaluate((id) => document.getElementById(id).close(), id);
    }
    res.views[name] = { width: w, height: await p.evaluate(() => document.documentElement.scrollHeight), background: await p.evaluate(() => getComputedStyle(document.body).backgroundColor), tree, dialogs };
  }
  res.title = await p.title();
  res.css = await p.evaluate(async () => { const o = []; for (const l of document.querySelectorAll('link[rel="stylesheet"]')) { try { o.push({ href: l.href, text: await (await fetch(l.href)).text() }); } catch {} } for (const s of document.querySelectorAll('style')) o.push({ href: null, text: s.textContent }); return o; });
  res.scripts = await p.evaluate(() => [...document.querySelectorAll('script')].map((s) => ({ src: s.src || null, type: s.type || '', text: s.src ? '' : s.textContent })));
  await post('page.json', JSON.stringify(res));
  await p.close();
  const d = res.views.desktop, m = res.views.mobile;
  return { title: res.title, elements: Object.keys(d.tree).length, dialogs: Object.keys(d.dialogs).length, heights: [d.height, m.height], size: JSON.stringify(res).length };
}`;
fs.mkdirSync(path.join(W, 'native'), { recursive: true });
const out = path.join(W, 'capture-native.js');
fs.writeFileSync(out, code);
console.log(out + ' ready (' + url + ')');
