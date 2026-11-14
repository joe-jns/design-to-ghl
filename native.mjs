// "native" mode: existing site → GHL page made of NATIVE blocks as much as possible (sections, nested rows, columns,
// headings, paragraphs, buttons, bullet lists, SVG, images, native popups), placed to the pixel from the site
// capture (native/page.json, desktop + mobile). Custom CSS only carries what the native settings cannot do
// (gradients, shadows, borders, exact positions). Custom Code: only when no native block can do it
// (e.g. a form from another GHL account), flagged in the report.
// Usage: node native.mjs <config.json>   → <work>/body.json, map.json (site key → GHL id), report.md
import fs from 'node:fs';
import path from 'node:path';
import * as G from './lib/ghl.mjs';
import { workdir } from './lib/workdir.mjs';

const cfgPath = process.argv[2];
const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
// url("…") references replaced by their GHL Media copy when one was uploaded (cfg.images[absolute url])
const mediaUrls = (css) => String(css).replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, (all, q, u) => ((cfg.images || {})[u] ? `url("${cfg.images[u]}")` : all));
const W = workdir(cfgPath);

/** Capture JSON → English shape. Also accepts the legacy French keys (vues/arbre/fenetres/largeur/hauteur/fond/titre/texte). */
function readCapture(c) {
  const views = c.views || c.vues;
  const view = (v) => ({
    width: v.width ?? v.largeur, height: v.height ?? v.hauteur, background: v.background ?? v.fond,
    tree: v.tree || v.arbre, dialogs: v.dialogs || v.fenetres || {},
  });
  return {
    url: c.url, title: c.title ?? c.titre,
    views: { desktop: view(views.desktop), mobile: view(views.mobile) },
    css: (c.css || []).map((x) => ({ href: x.href, text: x.text ?? x.texte })),
    scripts: (c.scripts || []).map((s) => ({ src: s.src, type: s.type, text: s.text ?? s.texte })),
  };
}
const cap = readCapture(JSON.parse(fs.readFileSync(path.join(W, 'native', 'page.json'), 'utf8')));
const VD = cap.views.desktop, VM = cap.views.mobile;
const notes = [];
const P = new G.Page();
const MAP = {};            // site key → GHL id (for the comparison step)
const CSS = [], CSSM = []; // desktop rules (all sizes) / mobile rules
const mob = (s) => CSSM.push(s);
const BP = 767;
// element hidden in one view only: rule limited to that view (the mobile rule already lives inside @media mobile)
const hideRule = (v, sel) => (v === 'd' ? `@media (min-width:${BP + 1}px){${sel}{display:none !important}}` : `${sel}{display:none !important}`);

// ——— Reading the capture ———
const rec = (v, k) => {
  const V = v === 'm' ? VM : VD;
  if (V.tree[k]) return V.tree[k];
  if (k.startsWith('#')) { const id = k.slice(1).split('.')[0]; return V.dialogs[id]?.[k]; }
  return undefined;
};
const n = (v) => parseFloat(v) || 0;
const B = (r) => ({ x: r.box[0], y: r.box[1], w: r.box[2], h: r.box[3], r: r.box[0] + r.box[2], b: r.box[1] + r.box[3] });
const visible = (r) => r && r.box[2] > 0.5 && r.box[3] > 0.5 && r.cs.display !== 'none' && r.cs.visibility !== 'hidden';
const flowKids = (r, v) => r.kids.filter((c) => c.el).map((c) => rec(v, c.el)).filter((c) => c && visible(c) && !/absolute|fixed/.test(c.cs.position));
const absKids = (r, v) => r.kids.filter((c) => c.el).map((c) => rec(v, c.el)).filter((c) => c && visible(c) && /absolute|fixed/.test(c.cs.position));
const textOf = (r, v = 'd') => r.kids.map((c) => (c.text !== undefined ? c.text : (c.el && rec(v, c.el) && rec(v, c.el).tag !== 'svg' ? textOf(rec(v, c.el), v) : ''))).join('');
const INLINE = /^(span|b|strong|em|i|s|small|a|br|u|mark|sup|sub|code|abbr|time|del|ins|q|cite|label|wbr)$/;
const HEADING_FONT = cfg.headings || null;
const firstFamily = (f) => String(f || '').split(',')[0].trim().replace(/^["']|["']$/g, '');

// "inline" content: text tags only, at most one SVG icon at the start or at the end
function inlineOnly(r, v = 'd', depth = 0) {
  for (const c of r.kids) {
    if (!c.el) continue;
    const k = rec(v, c.el); if (!k) continue;
    if (k.tag === 'svg') { if (depth > 0) return false; continue; }
    if (!INLINE.test(k.tag)) return false;
    // a link that looks like a button (inline-block, background) stays a native button: never absorbed into a text
    if ((k.tag === 'a' || k.tag === 'button') && !/^inline$/.test(k.cs.display) && (k.cs.backgroundColor || k.cs.backgroundImage || n(k.cs.borderTopWidth))) return false;
    if (/flex|grid/.test(k.cs.display) && k.kids.some((x) => x.el)) return false;
    if (!inlineOnly(k, v, depth + 1)) return false;
  }
  return true;
}
const svgKids = (r) => r.kids.filter((c) => c.el && rec('d', c.el)?.tag === 'svg').map((c) => rec('d', c.el));
function iconOf(r) {
  const s = svgKids(r);
  if (s.length !== 1) return s.length ? 'many' : null;
  const els = r.kids.filter((c) => c.el || (c.text && c.text.trim()));
  const i = els.findIndex((c) => c.el === s[0].k);
  return i === 0 ? { svg: s[0], side: 'start' } : i === els.length - 1 ? { svg: s[0], side: 'end' } : 'middle';
}
const isText = (r) => !/^(ul|ol|table|svg|img|video|iframe|button|select|input|textarea|dialog)$/.test(r.tag) && textOf(r).trim() && inlineOnly(r) && !['many', 'middle'].includes(iconOf(r));
// data-commande / data-faq / data-fermer: attributes of the source site's own markup (popup triggers / close cross)
const isClick = (r) => (r.tag === 'a' || r.tag === 'button') && (r.attrs['data-commande'] !== undefined || r.attrs['data-faq'] || r.attrs.href || r.tag === 'button');
const isButton = (r) => isClick(r) && !/^inline$/.test(r.cs.display) && inlineOnly(r) && textOf(r).trim();
const isList = (r) => /^(ul|ol)$/.test(r.tag) && r.kids.filter((c) => c.el).length > 0 && r.kids.filter((c) => c.el).every((c) => { const li = rec('d', c.el); return li && li.tag === 'li' && isText(li); });
const iconBox = (r) => r.tag !== 'svg' && !textOf(r).trim() && svgKids(r).length === 1 && r.kids.filter((c) => c.el).length === 1;
const hasVis = (r) => { const c = r.cs; return !!(c.backgroundColor || c.backgroundImage || n(c.borderTopWidth) || n(c.borderBottomWidth) || n(c.borderLeftWidth) || n(c.borderRightWidth) || c.boxShadow || c.backdropFilter || r.before || r.after || (c.overflow && c.overflow !== 'visible')); };

// ——— Colours and SVG ———
const svgCode = (s) => {
  const col = s.cs.color || '#000';
  let m = s.svg.replace(/currentColor/g, col);
  if (!/\swidth=/.test(m.slice(0, m.indexOf('>')))) m = m.replace('<svg', `<svg width="${Math.round(s.box[2] * 100) / 100}" height="${Math.round(s.box[3] * 100) / 100}"`);
  if (!/xmlns=/.test(m)) m = m.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
  // inherited colour (fill/stroke not set): the computed one
  if (s.cs.fill && !/fill=/.test(m.slice(0, m.indexOf('>')))) m = m.replace('<svg', `<svg fill="${s.cs.fill === 'currentcolor' ? col : s.cs.fill}"`);
  return m;
};
const dataUrl = (svg) => G.svgDataUrl(svg);

// ——— "Visual" styles of a box → CSS ———
const borderPx = (w) => { const v = n(w); return v >= 0.75 && Math.abs(v - Math.round(v)) < 0.3 ? Math.round(v) : r2(v); };
function visualCss(c, { noBackground = false } = {}) {
  const o = [];
  if (!noBackground && c.backgroundColor) o.push(`background-color:${c.backgroundColor}`);
  // background images of a local / Figma source point to the local server: use their GHL Media copy (key = absolute URL)
  if (c.backgroundImage) o.push(`background-image:${mediaUrls(c.backgroundImage)}`);
  if (c.backgroundImage) { if (c.backgroundSize) o.push(`background-size:${c.backgroundSize}`); if (c.backgroundPosition) o.push(`background-position:${c.backgroundPosition}`); if (c.backgroundRepeat) o.push(`background-repeat:${c.backgroundRepeat}`); }
  // width measured on a screen with a non-integer scale (e.g. 1.81 px for 2 px): snapped back to the declared integer
  for (const s of ['Top', 'Right', 'Bottom', 'Left']) if (n(c[`border${s}Width`])) o.push(`border-${s.toLowerCase()}:${borderPx(c[`border${s}Width`])}px ${c[`border${s}Style`] || 'solid'} ${c[`border${s}Color`]}`);
  const rad = ['TopLeft', 'TopRight', 'BottomRight', 'BottomLeft'].map((s) => c[`border${s}Radius`] || '0px');
  if (rad.some((x) => n(x))) o.push(`border-radius:${rad.join(' ')}`);
  if (c.boxShadow) o.push(`box-shadow:${c.boxShadow}`);
  if (c.backdropFilter) o.push(`backdrop-filter:${c.backdropFilter};-webkit-backdrop-filter:${c.backdropFilter}`);
  if (c.filter) o.push(`filter:${c.filter}`);
  if (c.opacity && c.opacity !== '1') o.push(`opacity:${c.opacity}`);
  if (c.overflow && c.overflow !== 'visible') o.push(`overflow:${c.overflow}`);
  // translation is already part of the measured position: only rotations / scales are copied
  if (c.transform && !/^matrix\(1, 0, 0, 1,/.test(c.transform) && !/^translate/.test(c.transform)) o.push(`transform:${c.transform}`);
  if (c.mixBlendMode) o.push(`mix-blend-mode:${c.mixBlendMode}`);
  return o;
}
const borders = (c) => ({ t: n(c.borderTopWidth), r: n(c.borderRightWidth), b: n(c.borderBottomWidth), l: n(c.borderLeftWidth) });
const pad = (c) => ({ t: n(c.paddingTop), r: n(c.paddingRight), b: n(c.paddingBottom), l: n(c.paddingLeft) });
/** content box (inside border and padding) */
const contentBox = (r) => { const b = B(r), d = borders(r.cs), p = pad(r.cs); return { x: b.x + d.l + p.l, y: b.y + d.t + p.t, r: b.r - d.r - p.r, b: b.b - d.b - p.b, w: b.w - d.l - d.r - p.l - p.r }; };
const r2 = (v) => Math.round(v * 100) / 100;

// pseudo-elements and decorations (absolute children without content) → ::before / ::after of the GHL element
function pseudoCss(sel, ps, ownerBox) {
  const o = [`content:${ps.content}`];
  for (const p of ['position', 'top', 'right', 'bottom', 'left', 'width', 'height', 'display', 'zIndex', 'color', 'fontSize', 'fontWeight', 'fontFamily', 'lineHeight', 'letterSpacing', 'textTransform', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'marginTop', 'marginRight', 'marginBottom', 'marginLeft', 'inset', 'pointerEvents', 'animationName'])
    if (ps[p] !== undefined && !(p === 'display' && ps[p] === 'inline')) o.push(`${p.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase())}:${ps[p]}`);
  o.push(...visualCss(ps));
  return `${sel}{${o.join(';')}}`;
}
function decorCss(sel, d, ownerBox) {
  const b = B(d);
  const o = ['content:""', 'position:absolute', `left:${r2(b.x - ownerBox.x)}px`, `top:${r2(b.y - ownerBox.y)}px`, `width:${r2(b.w)}px`, `height:${r2(b.h)}px`, 'pointer-events:none', `z-index:${d.cs.zIndex && d.cs.zIndex !== 'auto' ? d.cs.zIndex : 0}`];
  o.push(...visualCss(d.cs));
  return `${sel}{${o.join(';')}}`;
}

// ——— Text: native HTML (inline tags kept, styles that differ from the parent in style="") ———
const INLINE_PROPS = ['marginLeft', 'marginRight', 'marginTop', 'marginBottom', 'color', 'backgroundImage', 'backgroundColor', 'webkitBackgroundClip', 'backgroundClip', 'webkitTextFillColor', 'fontSize', 'fontWeight', 'fontStyle', 'fontFamily', 'letterSpacing', 'textTransform', 'textDecorationLine', 'display', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'borderTopLeftRadius', 'opacity', 'whiteSpace', 'lineHeight', 'verticalAlign', 'textShadow'];
const kebab = (p) => p.replace(/^webkit/, '-webkit').replace(/[A-Z]/g, (m) => '-' + m.toLowerCase());
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
function absUrl(u) { try { return new URL(u, cap.url).href; } catch { return u; } }
// sel = CSS selector of this level (for mobile fixes of inline tags)
function htmlOf(r, parentCs, v = 'd', sel = null) {
  let s = '';
  const rank = {};
  for (const c of r.kids) {
    if (c.text !== undefined) { s += esc(c.text); continue; }
    const k = rec(v, c.el); if (!k || k.tag === 'svg') continue;
    if (k.tag === 'br') { s += '<br>'; continue; }
    const st = [];
    // tags with a default style (em italic, b bold, s struck, small smaller…): the real style is always written
    const UA = /^(em|i|b|strong|s|u|del|a|small|mark|code|sub|sup|cite|q)$/.test(k.tag);
    for (const p of INLINE_PROPS) {
      const a = k.cs[p], b = parentCs[p];
      if (p === 'display') { if (a && a !== 'inline') st.push(`display:${a}`); continue; }
      if (/^margin/.test(p)) { if (a && n(a)) st.push(`${kebab(p)}:${a}`); continue; }
      if (a === undefined) { if (UA && p === 'textDecorationLine') st.push('text-decoration:none'); continue; }
      if (a !== b || (UA && /^(fontStyle|fontWeight|fontSize|color|textDecorationLine)$/.test(p))) {
        // size relative to the parent text (follows the native mobile size); letter spacing likewise
        if (p === 'fontSize') { st.push(`font-size:${r2(n(a) / n(parentCs.fontSize) * 1000) / 1000}em`); continue; }
        if (p === 'lineHeight') { if (a !== 'normal') st.push(`line-height:${r2(n(a) / n(k.cs.fontSize) * 1000) / 1000}`); continue; }
        st.push(`${p === 'textDecorationLine' ? 'text-decoration' : kebab(p)}:${a}`);
      }
    }
    if (UA && !k.cs.fontStyle) st.push(`font-style:${parentCs.fontStyle || 'normal'}`);
    if (k.cs.borderTopLeftRadius) st.push(`border-radius:${k.cs.borderTopLeftRadius}`);
    const tag = k.tag === 'a' ? 'a' : /^(b|strong|em|i|s|u|sup|sub|small|code|mark|del)$/.test(k.tag) ? k.tag : 'span';
    const href = k.tag === 'a' && k.attrs.href ? ` href="${absUrl(k.attrs.href)}"` : '';
    rank[tag] = (rank[tag] || 0) + 1;
    const here = sel ? `${sel}>${tag}:nth-of-type(${rank[tag]})` : null;
    // different relative size on mobile (e.g. "297 €": 56/16 on desktop, 44/15 on mobile): targeted mobile rule
    const km = rec('m', k.k), rm = rec('m', r.k);
    if (here && km && rm && visible(km) && n(rm.cs.fontSize)) { const rd = n(k.cs.fontSize) / n(r.cs.fontSize), rmo = n(km.cs.fontSize) / n(rm.cs.fontSize); if (Math.abs(rd - rmo) > 0.01) mob(`${here}{font-size:${r2(rmo * 1000) / 1000}em !important}`); }
    s += `<${tag}${href}${st.length ? ` style="${st.join(';').replace(/"/g, "'")}"` : ''}>${htmlOf(k, k.cs, v, here)}</${tag}>`;
  }
  return s;
}
const lh = (c) => (c.lineHeight === 'normal' ? n(c.fontSize) * 1.2 : n(c.lineHeight));
const ls = (c) => (c.letterSpacing === 'normal' ? 0 : n(c.letterSpacing));

// headline font: the one of h1/h2; content font: the one of body
const headingFamily = HEADING_FONT || firstFamily(Object.values(VD.tree).find((r) => /^h[12]$/.test(r.tag))?.cs.fontFamily) || 'Inter';
const bodyFamily = firstFamily(VD.tree.b.cs.fontFamily) || 'Inter';
const fontVar = (c) => (firstFamily(c.fontFamily) === headingFamily ? 'var(--headlinefont)' : 'var(--contentfont)');
const fontFamilyCss = (id, c) => { const f = firstFamily(c.fontFamily); if (f !== headingFamily && f !== bodyFamily) CSS.push(`#${id} *{font-family:${c.fontFamily} !important}`); };

// ——— Native elements ———
function textEl(r) {
  const c = r.cs, mr = rec('m', r.k);
  const tag = /^h[1-6]$/.test(r.tag) ? r.tag : 'p';
  const meta = tag === 'p' ? 'paragraph' : 'heading';
  const e = P.make(meta, r.cls.split(' ')[0] || r.tag);
  e.tag = tag;
  e.extra.text = { value: `<${tag}>${htmlOf(r, c, 'd', `#${e.id} ${tag}`)}</${tag}>` };
  e.extra.typography = { value: fontVar(c) };
  e.extra.desktopFontSize = G.px(n(c.fontSize));
  e.extra.mobileFontSize = G.px(mr ? n(mr.cs.fontSize) : n(c.fontSize));
  Object.assign(e.styles, {
    color: { value: c.color }, boldTextColor: { value: c.color }, italicTextColor: { value: c.color }, underlineTextColor: { value: c.color }, linkTextColor: { value: c.color },
    fontWeight: { value: String(c.fontWeight), desktop: String(c.fontWeight) },
    letterSpacing: { value: String(ls(c)), unit: 'px' },
    lineHeight: { value: r2(lh(c) / n(c.fontSize) * 1000) / 1000, unit: 'em' },
    textAlign: { value: /center|right|left|justify/.test(c.textAlign) ? c.textAlign.replace('start', 'left') : 'left' },
    textTransform: { value: c.textTransform || 'none' },
    paddingTop: G.px(0), paddingRight: G.px(0), paddingBottom: G.px(0), paddingLeft: G.px(0),
    backgroundColor: { value: 'var(--transparent)' },
  });
  e.wrapper.marginTop = G.px(0); e.wrapper.marginBottom = G.px(0);
  fontFamilyCss(e.id, c);
  const T = `#${e.id} :is(h1,h2,h3,h4,h5,h6,p)`;
  const base = [`font-style:${c.fontStyle || 'normal'}`, `line-height:${lh(c)}px`];
  if (c.whiteSpace && c.whiteSpace !== 'normal') base.push(`white-space:${c.whiteSpace}`);
  if (c.textWrap && c.textWrap !== 'wrap') base.push(`text-wrap:${c.textWrap}`);
  if (c.textDecorationLine) base.push(`text-decoration:${c.textDecorationLine}`);
  if (c.textShadow) base.push(`text-shadow:${c.textShadow}`);
  if (c.webkitTextFillColor && c.webkitTextFillColor !== c.color) base.push(`-webkit-text-fill-color:${c.webkitTextFillColor}`);
  // text laid out in flex / grid on the site (tile, "label … value" line): same layout on the <p>
  const layoutCss = (x) => { if (!/flex|grid/.test(x.display || '')) return []; const o = [`display:${x.display.replace('inline-', '')}`]; for (const q of ['flexDirection', 'flexWrap', 'justifyContent', 'alignItems', 'rowGap', 'columnGap', 'gridTemplateColumns']) if (x[q]) o.push(`${kebab(q)}:${x[q]}`); return o; };
  base.push(...layoutCss(c));
  // a single line on the site: never wrapped (view by view)
  if (singleLine(r)) base.push('white-space:nowrap');
  CSS.push(`${T}{${base.join(';')}}`);
  if (mr && visible(mr)) { const m = [...layoutCss(mr.cs)]; m.push(`white-space:${mr.cs.whiteSpace || 'normal'}`); mob(`${T}{${m.join(';')}}`); }
  if (mr) { const m = []; if (lh(mr.cs) !== lh(c)) m.push(`line-height:${lh(mr.cs)}px`); if (ls(mr.cs) !== ls(c)) m.push(`letter-spacing:${ls(mr.cs)}px !important`); if (mr.cs.textAlign !== c.textAlign) m.push(`text-align:${mr.cs.textAlign} !important`); if (m.length) mob(`${T}{${m.join(';')}}`); }
  // the text's box (badge, pill…): padding, background, border on .text-output
  const vis = visualCss(c);
  const p = pad(c);
  if (vis.length || p.t || p.r || p.b || p.l) {
    // content centred in its box (round pill, tag): like on the site
    const centred = (x) => /flex|grid/.test(x.display || '') ? ['display:flex', `align-items:${/center/.test(x.alignItems || '') ? 'center' : 'flex-start'}`, `justify-content:${/center/.test(x.justifyContent || '') || /center/.test(x.textAlign || '') ? 'center' : 'flex-start'}`] : [];
    CSS.push(`#${e.id}>.text-output{${[...vis, `padding:${p.t}px ${p.r}px ${p.b}px ${p.l}px`, 'box-sizing:border-box', `min-height:${r2(r.box[3])}px`, ...centred(c)].join(';')}}`);
    if (mr && visible(mr)) mob(`#${e.id}>.text-output{min-height:${r2(mr.box[3])}px}`);
    if (mr) { const pm = pad(mr.cs); if (pm.t !== p.t || pm.r !== p.r || pm.b !== p.b || pm.l !== p.l) mob(`#${e.id}>.text-output{padding:${pm.t}px ${pm.r}px ${pm.b}px ${pm.l}px}`); }
  }
  for (const ps of ['before', 'after']) if (r[ps]) CSS.push(pseudoCss(`#${e.id}>.text-output::${ps}`, r[ps]));
  if (r.before || r.after) CSS.push(`#${e.id}>.text-output{position:relative}`);
  // SVG icon at the start / at the end
  const ic = iconOf(r);
  if (ic && typeof ic === 'object') textIcon(e, r, ic, T);
  return e;
}
function textIcon(e, r, ic, T) {
  const s = ic.svg, sb = B(s), cb = contentBox(r);
  const flex = /flex|grid/.test(r.cs.display);
  const url = dataUrl(svgCode(s));
  const pos = (rr, ss, view) => {
    const b = B(ss), c = contentBox(rr);
    const gap = ic.side === 'start' ? n(rr.cs.columnGap) || Math.max(0, (rr.kids.find((x) => x.text && x.text.trim())?.box[0] ?? b.r) - b.r) : 0;
    return { top: r2(b.y - c.y), left: r2(b.x - c.x), w: r2(b.w), h: r2(b.h), gap: r2(gap) };
  };
  const d = pos(r, s, 'd');
  const ps = ic.side === 'start' ? 'before' : 'after';
  if (flex) {
    CSS.push(`${T}{position:relative;padding-${ic.side === 'start' ? 'left' : 'right'}:${r2(d.w + d.gap)}px}${T}::${ps}{content:"";position:absolute;${ic.side === 'start' ? 'left:0' : 'right:0'};top:${d.top}px;width:${d.w}px;height:${d.h}px;background:${url} center/contain no-repeat}`);
  } else {
    CSS.push(`${T}::${ps}{content:"";display:inline-block;vertical-align:top;position:relative;top:${d.top}px;width:${d.w}px;height:${d.h}px;margin-${ic.side === 'start' ? 'right' : 'left'}:${d.gap}px;background:${url} center/contain no-repeat}`);
  }
  const mr = rec('m', r.k), ms = rec('m', s.k);
  if (mr && ms && visible(ms)) { const m = pos(mr, ms, 'm'); if (m.top !== d.top || m.w !== d.w) mob(`${T}::${ps}{top:${m.top}px;width:${m.w}px;height:${m.h}px}${flex ? `${T}{padding-left:${r2(m.w + m.gap)}px}` : ''}`); }
}

/** grid columns computed in px that fill the box (1fr, repeat(3,1fr)…) → fr shares, so the grid follows the width */
function fluidTracks(rr) {
  const t = String(rr.cs.gridTemplateColumns || '');
  if (!/^[\d.]+px( [\d.]+px)*$/.test(t)) return t;
  const w = t.split(' ').map(parseFloat), c = contentBox(rr), gap = n(rr.cs.columnGap) * (w.length - 1);
  if (Math.abs(w.reduce((a, b) => a + b, 0) + gap - (c.r - c.x)) > 2) return t;
  return w.map((x) => `minmax(0,${Math.round(x / w[0] * 1000) / 1000}fr)`).join(' ');
}
function listEl(r) {
  const c = r.cs, mr = rec('m', r.k);
  const lis = r.kids.filter((x) => x.el).map((x) => rec('d', x.el));
  const li0 = lis[0];
  const e = P.make('bulletList', r.cls.split(' ')[0] || 'list');
  const LT = r.tag === 'ol' ? 'ol' : 'ul';
  const numbered = lis.some((li) => li.marker) && !lis.some((li) => { const ic = iconOf(li); return ic && typeof ic === 'object'; });
  e.extra.text = { value: `<${LT}>${lis.map((li) => `<li>${htmlOf(li, li.cs)}</li>`).join('')}</${LT}>` };
  e.extra.typography = { value: fontVar(li0.cs) };
  e.extra.desktopFontSize = G.px(n(li0.cs.fontSize));
  const mli0 = mr ? rec('m', li0.k) : null;
  e.extra.mobileFontSize = G.px(mli0 ? n(mli0.cs.fontSize) : n(li0.cs.fontSize));
  e.extra.itemSpacing = { value: 0, unit: 'px' };
  Object.assign(e.styles, {
    color: { value: li0.cs.color }, boldTextColor: { value: li0.cs.color }, italicTextColor: { value: li0.cs.color }, linkTextColor: { value: li0.cs.color }, iconColor: { value: li0.cs.color },
    fontWeight: { value: String(li0.cs.fontWeight) }, lineHeight: { value: r2(lh(li0.cs) / n(li0.cs.fontSize) * 1000) / 1000, unit: 'em' },
    letterSpacing: { value: String(ls(li0.cs)), unit: 'px' }, textAlign: { value: (li0.cs.textAlign || 'left').replace('start', 'left') }, textTransform: { value: li0.cs.textTransform || 'none' },
    paddingTop: G.px(0), paddingBottom: G.px(0), paddingLeft: G.px(0), paddingRight: G.px(0), backgroundColor: { value: 'var(--transparent)' },
  });
  e.wrapper.marginTop = G.px(0); e.wrapper.marginBottom = G.px(0);
  fontFamilyCss(e.id, li0.cs);
  const U = `#${e.id} :is(ul,ol)`, L = `#${e.id} :is(ul,ol)>li`;
  // list layout (grid, flex) copied as is, desktop then mobile
  const lay = (rr) => { const x = rr.cs, o = [`display:${x.display}`, 'margin:0', 'padding:0', 'list-style:none']; for (const p of ['flexDirection', 'flexWrap', 'justifyContent', 'alignItems', 'rowGap', 'columnGap', 'gridTemplateColumns', 'gridAutoFlow']) if (x[p]) o.push(`${kebab(p)}:${p === 'gridTemplateColumns' ? fluidTracks(rr) : x[p]}`); return o.join(';'); };
  CSS.push(`#${e.id}>.text-output{padding:0 !important}${U}{${lay(r)}}`);
  if (mr) mob(`${U}{${lay(mr)}}`);
  const liCss = (li) => { const x = li.cs, o = [`display:${x.display === 'list-item' ? 'block' : x.display}`, 'margin:0', `line-height:${lh(x)}px`, 'position:relative']; for (const p of ['flexDirection', 'alignItems', 'justifyContent', 'columnGap', 'rowGap']) if (x[p]) o.push(`${kebab(p)}:${x[p]}`); const p = pad(x); o.push(`padding:${p.t}px ${p.r}px ${p.b}px ${p.l}px`); o.push(...visualCss(x)); return o.join(';'); };
  CSS.push(`${L}{${liCss(li0)}}${L}::before{display:none !important}`);
  // block list: gap measured between two lines (margins of the site's <li>)
  for (const [v, rr] of [['d', r], ['m', mr]]) {
    if (!rr || /grid|flex/.test(rr.cs.display)) continue;
    const ls2 = rr.kids.filter((x) => x.el).map((x) => rec(v, x.el)).filter(visible);
    if (ls2.length > 1) (v === 'd' ? CSS : CSSM).push(`${L}+li{margin-top:${r2(B(ls2[1]).y - B(ls2[0]).b)}px !important}`);
  }
  // the site's numbers (::marker): numbered list, indent = text position
  if (numbered) {
    const indent = r2(B(li0).x - B(r).x);
    CSS.push(`${U}{list-style:${li0.cs.listStyleType || 'decimal'} outside !important;padding-left:${indent}px !important}${L}{display:list-item !important;list-style:inherit !important}${L}::marker{font-family:${li0.marker.fontFamily || li0.cs.fontFamily};font-size:${li0.marker.fontSize || li0.cs.fontSize};color:${li0.marker.color || li0.cs.color};font-weight:${li0.marker.fontWeight || li0.cs.fontWeight}}`);
    if (mr) { const mli = rec('m', li0.k); if (mli) mob(`${U}{padding-left:${r2(B(mli).x - B(mr).x)}px !important}`); }
  }
  if (mli0) mob(`${L}{${liCss(mli0)}}`);
  // each bullet's icon: the site's own (SVG), as ::before (hides the native icon)
  lis.forEach((li, i) => {
    const ic = iconOf(li);
    const sel = `${L}:nth-child(${i + 1})`;
    if (!ic || typeof ic !== 'object') return;
    const s = ic.svg, sb = B(s), cb = contentBox(li);
    const flex = /flex|grid/.test(li.cs.display);
    const txt = li.kids.find((x) => x.text && x.text.trim());
    const gap = n(li.cs.columnGap) || (txt ? Math.max(0, txt.box[0] - sb.r) : 0);
    const decl = `content:"" !important;display:block !important;flex:none;width:${r2(sb.w)}px;height:${r2(sb.h)}px;background:${dataUrl(svgCode(s))} center/contain no-repeat !important;font-size:0`;
    if (flex) CSS.push(`${sel}::before{${decl};margin-top:${r2(sb.y - cb.y - (n(li.cs.alignItems === 'center') ? 0 : 0))}px;align-self:flex-start}`);
    else CSS.push(`${sel}{padding-left:${r2(sb.w + gap)}px}${sel}::before{${decl};position:absolute;left:0;top:${r2(sb.y - cb.y)}px}`);
    if (flex && !n(li.cs.columnGap) && gap) CSS.push(`${sel}{column-gap:${r2(gap)}px}`);
    const mli = rec('m', li.k), ms = rec('m', s.k);
    if (mli && ms && visible(ms)) { const mb = B(ms), mc = contentBox(mli); mob(`${sel}::before{width:${r2(mb.w)}px;height:${r2(mb.h)}px;${flex ? `margin-top:${r2(mb.y - mc.y)}px` : `top:${r2(mb.y - mc.y)}px`}}`); }
  });
  // bullet offset within its line (align-items center: the ::before follows)
  if (lis.some((li) => /center/.test(li.cs.alignItems || ''))) CSS.push(`${L}::before{margin-top:0 !important;align-self:center !important}`);
  return e;
}

function svgEl(s, box) {
  const e = P.make('svg', s.cls.split(' ')[0] || 'icon');
  const b = B(s);
  e.extra.svgProperties = { value: { url: '', width: r2(b.w), height: r2(b.h), svgCode: svgCode(s) } };
  e.styles = { textAlign: { value: 'left' }, marginTop: G.px(0), marginBottom: G.px(0), marginRight: G.px(0), marginLeft: G.px(0) };
  CSS.push(`#${e.id}{line-height:0}#${e.id} svg{display:block;width:${r2(b.w)}px;height:${r2(b.h)}px}`);
  const ms = rec('m', s.k);
  if (ms && visible(ms) && (r2(B(ms).w) !== r2(b.w) || r2(B(ms).h) !== r2(b.h))) mob(`#${e.id} svg{width:${r2(B(ms).w)}px;height:${r2(B(ms).h)}px}`);
  // fluid SVG on the site (width="100%": full-width rule) → 100 % in GHL too (intent, not measurement)
  if (/^<svg[^>]*\swidth="100%"/.test(s.svg)) { CSS.push(`#${e.id}[id]{width:100% !important;max-width:100% !important}#${e.id}[id] svg{width:100% !important}`); }
  if (box) {
    // icon box (background, radius, padding): on the element itself
    const bb = B(box), p = pad(box.cs);
    CSS.push(`#${e.id}{${[...visualCss(box.cs), 'box-sizing:border-box', `width:${r2(bb.w)}px`, `height:${r2(bb.h)}px`, `padding:${r2(b.y - bb.y - borders(box.cs).t)}px 0 0 ${r2(b.x - bb.x - borders(box.cs).l)}px`].join(';')}}`);
    const mbx = rec('m', box.k);
    if (mbx && visible(mbx) && ms) { const m = B(mbx), mb = B(ms); mob(`#${e.id}{width:${r2(m.w)}px;height:${r2(m.h)}px;padding:${r2(mb.y - m.y - borders(mbx.cs).t)}px 0 0 ${r2(mb.x - m.x - borders(mbx.cs).l)}px}`); }
  }
  return e;
}

const POPUP = (id) => 'hl_main_popup-' + id.replace(/[^A-Za-z0-9]/g, '').slice(0, 20).padEnd(10, 'x');
function action(r) {
  // data-commande opens the site's <dialog id="commande">; data-faq="<id>" opens <dialog id="<id>">
  if (r.attrs['data-commande'] !== undefined) return { action: 'openPopup', popupId: POPUP('commande') };
  if (r.attrs['data-faq']) return { action: 'openPopup', popupId: POPUP(r.attrs['data-faq']) };
  if (r.attrs.href) { const u = r.attrs.href; if (u === '#') return { action: 'none' }; if (u.startsWith('#')) return { action: 'scroll-to-element', target: u.slice(1) }; if (u.startsWith('tel:')) return { action: 'click-to-call', tel: u.slice(4) }; if (u.startsWith('mailto:')) return { action: 'click-to-mail', mail: u.slice(7) }; return { action: 'url', url: absUrl(u) }; }
  return { action: 'none' };
}
// text on a single line on the site (content height < 1.5 line-height)
// one line on the site, or only lines ended by <br> (a text sized to its content: never re-wrapped by a sub-pixel)
const singleLine = (r) => { const p = pad(r.cs), d = borders(r.cs); const brs = (String(r.html || '').match(/<br\s*\/?>/gi) || []).length; return r.box[3] - p.t - p.b - d.t - d.b < (brs + 1.5) * lh(r.cs); };
function buttonEl(r) {
  const c = r.cs, mr = rec('m', r.k);
  const e = P.make('button', r.cls.split(' ')[0] || 'button');
  const label = textOf(r).replace(/[ \t\n\r]+/g, ' ').trim(); // non-breaking spaces kept
  e.extra.text = { value: label };
  e.extra.typography = { value: fontVar(c) };
  e.extra.desktopFontSize = G.px(n(c.fontSize));
  e.extra.mobileFontSize = G.px(mr ? n(mr.cs.fontSize) : n(c.fontSize));
  const a = action(r);
  e.extra.action = { value: a.action };
  e.extra.popupId = { value: a.popupId || '' };
  if (a.action === 'url') e.extra.visitWebsite = { value: { url: a.url, newTab: r.attrs.target === '_blank' } };
  if (a.action === 'scroll-to-element') e.extra.scrollToElement = { value: a.target };
  if (a.action === 'click-to-call') e.extra.phoneNumber = { value: a.tel };
  if (a.action === 'click-to-mail') e.extra.emailAddress = { value: a.mail };
  const p = pad(c), d = borders(c);
  Object.assign(e.styles, {
    backgroundColor: { value: c.backgroundColor || 'var(--transparent)' }, color: { value: c.color }, secondaryColor: { value: c.color }, iconColor: { value: c.color },
    paddingTop: G.px(p.t), paddingRight: G.px(p.r), paddingBottom: G.px(p.b), paddingLeft: G.px(p.l),
    fontWeight: { value: String(c.fontWeight), desktop: String(c.fontWeight) },
    borderColor: { value: d.t ? c.borderTopColor : 'var(--transparent)' }, borderWidth: { value: borderPx(d.t) + 'px' }, borderStyle: { value: d.t ? (c.borderTopStyle || 'solid') : 'none' },
    borderRadius: { value: c.borderTopLeftRadius || '0px' }, letterSpacing: { value: String(ls(c)), unit: 'px' }, textTransform: { value: c.textTransform || 'none' },
    boxShadow: { value: c.boxShadow || 'none' },
  });
  if (mr) { const pm = pad(mr.cs); e.mobileStyles = { paddingTop: G.px(pm.t), paddingRight: G.px(pm.r), paddingBottom: G.px(pm.b), paddingLeft: G.px(pm.l) }; }
  e.wrapper.marginTop = G.px(0); e.wrapper.marginBottom = G.px(0);
  fontFamilyCss(e.id, c);
  const Bt = `#${e.id}_btn`;
  const b = B(r);
  CSS.push(`${Bt}{${[...visualCss(c, { noBackground: !c.backgroundImage }), 'box-sizing:border-box', `width:${/^inline/.test(c.display) ? 'fit-content' : '100%'}`, 'max-width:100%', `min-height:${r2(b.h)}px`, `text-align:${c.textAlign || 'center'}`, 'display:block'].join(';')}}#${e.id} .main-heading-group{display:block}#${e.id} .main-heading-button{line-height:${lh(c)}px;white-space:${singleLine(r) ? 'nowrap' : (c.whiteSpace || 'normal')};font-style:${c.fontStyle || 'normal'}}#${e.id} .button-icon-start,#${e.id} .button-icon-end{display:none}`);
  if (mr && visible(mr)) mob(`#${e.id} .main-heading-button{white-space:${mr.cs.whiteSpace || 'normal'}}${Bt}{width:${/^inline/.test(mr.cs.display) ? 'fit-content' : '100%'};min-height:${r2(B(mr).h)}px}#${e.id} .main-heading-button{line-height:${lh(mr.cs)}px}`);
  // icon (or thumbnail) at the start / end of the button: the site's SVG as ::before / ::after of the native label
  const ic = iconOf(r);
  if (ic && typeof ic === 'object') {
    const sb = B(ic.svg), tb = textBoxes(r)[0];
    const gap = tb ? Math.max(0, ic.side === 'end' ? sb.x - (tb[0] + tb[2]) : tb[0] - (sb.x + sb.w)) : 8;
    const ps = ic.side === 'end' ? 'after' : 'before';
    CSS.push(`#${e.id} .main-heading-button{display:inline-flex;align-items:center;column-gap:${r2(gap)}px;vertical-align:middle}#${e.id} .main-heading-button::${ps}{content:'';flex:none;width:${r2(sb.w)}px;height:${r2(sb.h)}px;background:${dataUrl(svgCode(ic.svg))} center/contain no-repeat}`);
  }
  return e;
}

// composite clickable element (card): the card as native blocks + a transparent native button covering it
function overlayButton(r, colId) {
  const e = P.make('button', 'overlay');
  e.extra.text = { value: textOf(r).replace(/\s+/g, ' ').trim().slice(0, 120) };
  const a = action(r);
  e.extra.action = { value: a.action }; e.extra.popupId = { value: a.popupId || '' };
  if (a.action === 'url') e.extra.visitWebsite = { value: { url: a.url, newTab: false } };
  if (a.action === 'scroll-to-element') e.extra.scrollToElement = { value: a.target };
  if (a.action === 'click-to-call') e.extra.phoneNumber = { value: a.tel };
  if (a.action === 'click-to-mail') e.extra.emailAddress = { value: a.mail };
  Object.assign(e.styles, { backgroundColor: { value: 'var(--transparent)' }, borderWidth: { value: '0px' }, borderStyle: { value: 'none' }, paddingTop: G.px(0), paddingBottom: G.px(0), paddingLeft: G.px(0), paddingRight: G.px(0) });
  CSS.push(`#${colId}{position:relative}#${e.id}{position:absolute !important;inset:0;z-index:5;margin:0 !important}#${e.id}_btn{width:100%;height:100%;opacity:0;cursor:pointer}`);
  return e;
}

// ——— Placement: measured margins (vertical) + offsets / widths (horizontal) ———
function placeVertically(items, cont, v, colId) {
  // items: [{ id, k, kind }]; cont = content box of the column
  let prev = null;
  const out = [];
  for (const it of items) {
    const r = rec(v, it.k); if (!visible(r)) continue;
    const b = it.box ? it.box(v) : lineBox(r);
    const mt = r2(b.y - (prev ? prev.b : cont.y));
    const left = r2(b.x - cont.x), w = r2(b.w);
    out.push({ ...it, mt, left, w, full: Math.abs(w - cont.w) < 1.5 && Math.abs(left) < 1 });
    prev = b;
  }
  return out;
}
function verticalRules(colId, items, cont, v) {
  const L = placeVertically(items, cont, v, colId);
  const R = [];
  for (const it of L) {
    const sel = `#${it.id}`;
    const o = [`margin-top:${it.mt}px !important`];
    if (!it.full) {
      // fluid placement: centred → auto margins; flush right → auto left margin; wide → width in %;
      // otherwise a fixed offset. The page then stays right at every width (phones 360-430, laptops 1280-1920).
      const gapR = r2(cont.w - it.left - it.w);
      const centred = Math.abs(it.left - gapR) < 2, right = !centred && Math.abs(gapR) < 1.5;
      const wide = it.w > cont.w * 0.8;
      const Wpx = it.kind === 'text' ? r2(it.w + 1) : it.w;
      // the reason for the width on the site: max-width → same max-width; content size → fit-content; otherwise %
      const rr = rec(v, it.k), x = rr.cs, mw = /px$/.test(x.maxWidth || '') ? n(x.maxWidth) : 0;
      const fitsContent = /^inline/.test(x.display) || (/grid|flex/.test(x.display) && it.kind === 'list') || it.kind === 'button' || it.kind === 'svg' || it.kind === 'image';
      if (mw && Math.abs(mw - it.w) < 2) o.push('width:100% !important', `max-width:${r2(mw)}px !important`);
      // intent rather than measurement: a text takes its column (centred if centred), no measured width imposed
      else if (it.kind === 'text') o.push(singleLine(rr) ? 'width:fit-content !important' : 'width:100% !important', 'max-width:100% !important');
      else if (fitsContent) o.push(`width:${it.kind === 'text' || it.kind === 'list' || (it.kind === 'button' && /^inline/.test(x.display)) ? 'fit-content' : Wpx + 'px'} !important`, 'max-width:100% !important');
      else o.push(`width:${wide || v === 'm' ? r2(it.w / cont.w * 100) + '%' : Wpx + 'px'} !important`, 'max-width:100% !important');
      o.push(`margin-left:${centred || right ? 'auto' : wide ? r2(it.left / cont.w * 100) + '%' : it.left + 'px'} !important`, `margin-right:${centred ? 'auto' : '0'} !important`);
    }
    else o.push('margin-left:0 !important', 'margin-right:0 !important', 'width:100% !important');
    if (it.kind === 'text' && !it.full) o.push('align-self:flex-start');
    R.push(`${sel}{${o.join(';')}}`);
  }
  // elements hidden in this view
  for (const it of items) { const r = rec(v, it.k); if (!visible(r)) R.push(hideRule(v, `#${it.id}`)); }
  return R;
}

// ——— Building the GHL tree ———
// GHL node: { el, kids: [nodes] }; a column holds elements and nested rows.
const ALL = []; // every element created (for the section)
function mkCol(r, name) {
  const c = P.make('col', name || 'col');
  c.styles.width = { value: 100, unit: '%' };
  for (const s of ['Top', 'Right', 'Bottom', 'Left']) c.styles['padding' + s] = G.px(0);
  c.styles.backgroundColor = { value: (r && r.cs.backgroundColor) || 'var(--transparent)' };
  c.extra.columnLayout = { value: 'column' }; c.extra.justifyContentColumnLayout = { value: 'flex-start' }; c.extra.alignContentColumnLayout = { value: 'inherit' }; c.extra.forceColumnLayoutForMobile = { value: true };
  return c;
}
function mkRow(name) {
  const r = P.make('row', name || 'row');
  for (const s of ['Top', 'Right', 'Bottom', 'Left']) r.styles['padding' + s] = G.px(0);
  r.styles.backgroundColor = { value: 'var(--transparent)' };
  r.extra.rowWidth = { value: 100, unit: '%' };
  r.class.alignRow = { value: 'row-align-center' };
  r.wrapper.marginTop = G.px(0); r.wrapper.marginBottom = G.px(0);
  return r;
}
/** real height of a text (lines × line-height + padding + border): a text stretched in a grid cell has a box
 *  taller than its content; in GHL it is only as tall as its content. */
function textBoxes(r, v = 'd', out = []) { for (const c of r.kids) { if (c.text !== undefined) { if (c.text.trim() && c.box[3] > 0) out.push(c.box); } else { const k = rec(v, c.el); if (k && k.tag !== 'svg') textBoxes(k, v, out); } } return out; }
function textHeight(r) {
  if (!isText(r) || /flex|grid/.test(r.cs.display) || r.cs.display === 'inline') return null;
  const tb = textBoxes(r); if (!tb.length) return null;
  const top = Math.min(...tb.map((x) => x[1])), bot = Math.max(...tb.map((x) => x[1] + x[3]));
  const l = lh(r.cs), g = Math.min(l, n(r.cs.fontSize) * 1.25);
  const lineCount = Math.max(1, Math.round((bot - top - g) / l) + 1);
  const p = pad(r.cs), d = borders(r.cs);
  return lineCount * l + p.t + p.b + d.t + d.b;
}
/** "line" box: a text displayed inline (b, small, span) takes the whole line height in GHL,
 *  whereas its box measured on the site is only the glyph height (centred in the line). */
function lineBox(r) {
  const b = B(r);
  const real = textHeight(r);
  if (real && b.h > real + 2) return { ...b, h: real, b: b.y + real };
  if (r.cs.display !== 'inline' || !textOf(r).trim()) return b;
  const l = lh(r.cs), lineCount = Math.max(1, Math.round(b.h / l + 0.3));
  if (lineCount > 1 || l <= b.h) return b;
  const y = b.y - (l - b.h) / 2;
  return { ...b, y, h: l, b: y + l };
}
function visualLines(kids, v) {
  // groups boxes into visual lines (vertical overlap)
  const s = [...kids].sort((a, b) => B(a).y - B(b).y || B(a).x - B(b).x);
  const L = [];
  // same line = vertical overlap (whatever the x order); then sorted left to right
  for (const k of s) { const b = B(k), last = L[L.length - 1]; if (last && b.y < last.b - 1) { last.items.push(k); last.b = Math.max(last.b, b.b); last.y = Math.min(last.y, b.y); } else L.push({ items: [k], y: b.y, b: b.b }); }
  for (const l of L) l.items.sort((a, b) => B(a).x - B(b).x);
  return L;
}
const horizontal = (r, v = 'd') => { const k = flowKids(r, v); return k.length > 1 && visualLines(k, v).some((l) => l.items.length > 1); };

/** Fills the GHL column `col` with the content of the site box `r` (the column stands for it). */
function fillColumn(col, r, opts = {}) {
  const items = []; // { id, k, kind, el }
  const push = (el, k, kind, box) => { items.push({ id: el.id, k, kind, el, box }); };
  const visit = (box) => {
    for (const c of flowKids(box, 'd')) element(c);
  };
  const element = (c) => {
    if (c.tag === 'svg') { const e = svgEl(c); MAP[c.k] = e.id; push(e, c.k, 'svg'); return; }
    if (c.attrs.role === 'img' && c.kids.some((x) => x.el)) { const e = capturedImage(c); if (e) { MAP[c.k] = e.id; push(e, c.k, 'image'); } return; }
    if (c.tag === 'img') { const e = imageEl(c); MAP[c.k] = e.id; push(e, c.k, 'image'); return; }
    if (c.tag === 'iframe' || (c.kids.length === 1 && rec('d', c.kids[0].el || '')?.tag === 'iframe')) { const e = codeEl(c); MAP[c.k] = e.id; push(e, c.k, 'code'); return; }
    if (c.attrs['data-fermer'] !== undefined) return; // a popup's close cross: GHL's native cross replaces it
    if (isButton(c)) { const e = buttonEl(c); MAP[c.k] = e.id; push(e, c.k, 'button'); return; }
    if (isList(c)) { const e = listEl(c); MAP[c.k] = e.id; push(e, c.k, 'list'); return; }
    if (iconBox(c)) { const s = svgKids(c)[0]; const e = svgEl(s, c); MAP[s.k] = e.id; push(e, c.k, 'svg'); return; }
    if (isText(c) && !hasVis(c) || isText(c) && !isClick(c)) { const e = textEl(c); MAP[c.k] = e.id; push(e, c.k, 'text'); return; }
    // box: flattened if it is a plain wrapper, otherwise a nested row
    const ct = contentBox(r);
    const sameW = Math.abs(B(c).w - (ct.r - ct.x)) < 1.5 && Math.abs(B(c).x - ct.x) < 1;
    const flat = !hasVis(c) && !horizontal(c) && !isClick(c) && !absKids(c, 'd').length && sameW && !/flex|grid/.test(c.cs.display) && !n(c.cs.paddingTop) && !n(c.cs.paddingBottom) && !n(c.cs.paddingLeft);
    if (flat && rec('m', c.k) && !horizontal(rec('m', c.k), 'm')) { visit(c); return; }
    const row = nestedRow(c);
    MAP[c.k] = row.id;
    push(row, c.k, 'row');
  };
  visit(r);
  col.child = items.map((i) => i.id);
  // absolute elements with content (tags, badges): placed absolutely in the column
  for (const a of absKids(r, 'd')) {
    if (!textOf(a).trim() && !svgKids(a).length) continue; // decoration: handled by decorations()
    if (a.attrs['data-fermer'] !== undefined) continue;
    const e = isButton(a) ? buttonEl(a) : isText(a) ? textEl(a) : iconBox(a) ? svgEl(svgKids(a)[0], a) : null;
    if (!e) { notes.push(`Absolute element not converted: ${a.tag}.${a.cls}`); continue; }
    MAP[a.k] = e.id; col.child.push(e.id); ALL.push(e);
    for (const v of ['d', 'm']) { const ar = rec(v, a.k), rr = rec(v, r.k); if (!visible(ar) || !rr) continue; const ab = B(ar), rb = B(rr); const cx = Math.abs(ab.x + ab.w / 2 - (rb.x + rb.w / 2)) < 2; const oneLine = singleLine(ar); (v === 'd' ? CSS : CSSM).push(`${oneLine ? `#${e.id} :is(h1,h2,h3,h4,h5,h6,p){white-space:nowrap !important}` : ''}#${e.id}{position:absolute !important;${cx ? 'left:50%;transform:translateX(-50%)' : `left:${r2(ab.x - rb.x)}px`};top:${r2(ab.y - rb.y)}px;width:${oneLine ? 'max-content' : r2(ab.w + 1) + 'px'};max-width:none !important;margin:0 !important;z-index:${ar.cs.zIndex && ar.cs.zIndex !== 'auto' ? ar.cs.zIndex : 2}}`); }
    CSS.push(`#${col.id}{position:relative}`);
  }
  // clickable card: content + covering button
  if (isClick(r) && !isButton(r)) { const z = overlayButton(r, col.id); col.child.push(z.id); ALL.push(z); }
  for (const it of items) ALL.push(it.el);
  // desktop / mobile placement
  for (const v of ['d', 'm']) {
    const rr = rec(v, r.k); if (!rr || !visible(rr)) continue;
    const ct = contentBox(rr);
    const R = verticalRules(col.id, items, ct, v);
    // the box changes direction in this view (column on desktop, row on mobile): so does the GHL column
    if (horizontal(rr, v) && !horizontal(r, 'd')) {
      const x = rr.cs;
      R.push(`#${col.id}>.inner{flex-direction:row !important;flex-wrap:${x.flexWrap || 'nowrap'} !important;align-items:${x.alignItems || 'flex-start'} !important;justify-content:${x.justifyContent || 'flex-start'} !important;column-gap:${x.columnGap || '0px'};row-gap:${x.rowGap || '0px'}}`);
      for (const it of items) R.push(`#${it.id}{margin:0 !important;width:auto !important;max-width:none !important;flex:none}`);
    }
    (v === 'd' ? CSS : CSSM).push(...R);
  }
  return items;
}

function columnFor(r) {
  const col = mkCol(r, r.cls.split(' ')[0] || r.tag);
  MAP[r.k] = MAP[r.k] || col.id;
  boxStyle(col.id, r);
  decorations(col.id, r);
  fillColumn(col, r);
  ALL.push(col);
  return col;
}
/** the site box is taller than its content (fixed height, stretching): its minimum height matters */
function tallerThanContent(rr, v) {
  const kids = flowKids(rr, v); if (!kids.length) return true;
  const bottom = Math.max(...kids.map((k) => B(k).b + n(k.cs.marginBottom)));
  return B(rr).b - borders(rr.cs).b - pad(rr.cs).b - bottom > 2;
}
/** min-height declared by the site in px (0 if none) */
const siteMin = (rr) => (/px$/.test(rr.cs.minHeight || '') ? r2(n(rr.cs.minHeight)) : 0);
/** visuals, padding, height of a site box applied to a GHL column (desktop + mobile) */
function boxStyle(id, r) {
  for (const v of ['d', 'm']) {
    const rr = rec(v, r.k); if (!rr || !visible(rr)) { if (v === 'm' && rr) CSSM.push(`#${id}{display:none !important}`); continue; }
    const p = pad(rr.cs), b = B(rr);
    const o = [...visualCss(rr.cs), 'box-sizing:border-box', `padding:${p.t}px ${p.r}px ${p.b}px ${p.l}px !important`, v === 'm' && !tallerThanContent(rr, v) ? `min-height:${siteMin(rr)}px` : `min-height:${r2(b.h)}px`];
    (v === 'd' ? CSS : CSSM).push(`#${id}{${o.join(';')}}#${id}>.inner{min-height:0}`);
  }
}
function decorations(id, r) {
  const slots = ['::before', '::after'];
  const deco = absKids(r, 'd').filter((a) => !textOf(a).trim() && !svgKids(a).length);
  const ps = [];
  if (r.before) ps.push(['before', r.before]);
  if (r.after) ps.push(['after', r.after]);
  const freeSlots = slots.filter((s) => !ps.some(([p]) => '::' + p === s));
  for (const [p, st] of ps) CSS.push(pseudoCss(`#${id}::${p}`, st));
  deco.forEach((d, i) => {
    const s = freeSlots[i];
    if (!s) { notes.push(`Extra decoration dropped (no free pseudo-element): ${d.tag}.${d.cls} in ${r.tag}.${r.cls}`); return; }
    for (const v of ['d', 'm']) { const dr = rec(v, d.k), rr = rec(v, r.k); if (!dr || !rr) continue; if (!visible(dr)) { if (v === 'm') mob(`#${id}${s}{display:none}`); continue; } (v === 'd' ? CSS : CSSM).push(decorCss(`#${id}${s}`, dr, B(rr))); }
  });
  if (deco.length || ps.length) CSS.push(`#${id}{position:relative;${r.cs.overflow === 'hidden' || r.cs.overflowX === 'hidden' ? 'overflow:hidden;' : ''}}#${id}>.inner{position:relative;z-index:1}`);
}

/** Nested row for box `c`: one column per child if it is horizontal, otherwise a single column. */
function nestedRow(c) {
  const row = mkRow(c.cls.split(' ')[0] || c.tag);
  ALL.push(row);
  if (!horizontal(c)) {
    const col = columnFor(c);
    row.child = [col.id];
    placeRow(row, c, [{ col, k: c.k }], true);
    return row;
  }
  // horizontal box: the box's visuals on the row, one column per child
  boxStyle(row.id, c); decorations(row.id, c);
  const kids = flowKids(c, 'd');
  const cols = kids.map((k) => {
    if (isButton(k) || isText(k) || k.tag === 'svg' || isList(k) || iconBox(k) || k.tag === 'img') {
      const col = mkCol(null, 'cell');
      const e = k.tag === 'svg' ? svgEl(k) : iconBox(k) ? svgEl(svgKids(k)[0], k) : isButton(k) ? buttonEl(k) : isList(k) ? listEl(k) : k.tag === 'img' ? imageEl(k) : textEl(k);
      MAP[iconBox(k) ? svgKids(k)[0].k : k.k] = e.id; col.child = [e.id]; ALL.push(col, e);
      CSS.push(`#${col.id}{padding:0 !important}#${e.id}{margin:0 !important}`);
      if (isButton(k)) CSS.push(`#${e.id}_btn{width:100% !important}`);
      if (k.tag === 'svg' || iconBox(k)) CSS.push(`#${col.id}>.inner{align-items:flex-start}`);
      return { col, k: k.k };
    }
    return { col: columnFor(k), k: k.k };
  });
  row.child = cols.map((x) => x.col.id);
  placeRow(row, c, cols, false);
  return row;
}
/** Row CSS: wrapping, width and offset of each column (as a share of the box), desktop + mobile */
function placeRow(row, c, cols, single) {
  for (const v of ['d', 'm']) {
    const rc = rec(v, c.k); if (!rc || !visible(rc)) { if (v === 'm' && rc) mob(`#${row.id}{display:none !important}`); continue; }
    const R = v === 'd' ? CSS : CSSM;
    if (single) {
      // single-column row = the box itself (its width and position in its parent: via the vertical rules)
      R.push(`#${row.id}{width:100%}#${row.id}>.inner{display:block}#${cols[0].col.id}{width:100% !important}`);
      continue;
    }
    const ct = contentBox(rc), Wc = ct.r - ct.x;
    const kids = cols.map((x) => ({ ...x, r: rec(v, x.k) })).filter((x) => visible(x.r));
    const L = visualLines(kids.map((x) => x.r), v);
    R.push(`#${row.id}>.inner{display:flex !important;flex-direction:row !important;flex-wrap:wrap !important;align-items:flex-start !important;width:100%;padding:0}`);
    if (L.length > 1 && L.every((li) => li.items.length === 1)) R.push(`#${row.id}>.inner{flex-direction:column !important;flex-wrap:nowrap !important}`);
    // row that scrolls horizontally on the site (carousel): a single scrolling line, snapping on each cell
    if (/auto|scroll/.test(rc.cs.overflowX || '') || /\s(auto|scroll)$/.test(rc.cs.overflow || '')) R.push(`#${row.id}>.inner{flex-wrap:nowrap !important;overflow-x:auto;scroll-snap-type:x mandatory;scrollbar-width:none;-webkit-overflow-scrolling:touch}#${row.id}>.inner::-webkit-scrollbar{display:none}${cols.map((x) => `#${x.col.id}`).join(',')}{flex:none !important;scroll-snap-align:start}`);
    // fixed width on the site (same width on desktop and mobile: pill, icon) → px; otherwise a share of the
    // remaining space, like a site grid: calc((100 % − gaps − fixed cells) × share) → right at every width
    const isFixed = (it) => { const o = rec(v === 'd' ? 'm' : 'd', it.k); return o && visible(o) && Math.abs(B(o).w - B(it).w) < 1; };
    for (const li of L) {
      const bx = li.items.map(lineBox), n0 = li.items.length;
      const gaps = bx.slice(1).map((b, i) => r2(b.x - bx[i].r));
      const lead = r2(bx[0].x - ct.x), trail = r2(ct.r - bx[n0 - 1].r);
      const full = Math.abs(lead) < 2 && Math.abs(trail) < 2, centred = !full && Math.abs(lead - trail) < 2;
      const G = gaps.reduce((a, g) => a + g, 0);
      const fixed = li.items.map(isFixed), fixedSum = bx.reduce((a, b, i) => a + (fixed[i] ? b.w : 0), 0), fluidSum = bx.reduce((a, b, i) => a + (fixed[i] ? 0 : b.w), 0);
      li.items.forEach((it, i) => {
        const x = kids.find((kk) => kk.r === it); const b = bx[i];
        const mt = r2(b.y - li.y);
        const lineGap = L.indexOf(li) > 0 ? r2(li.y - L[L.indexOf(li) - 1].b) : r2(li.y - ct.y);
        const w = fixed[i] || !full || !fluidSum ? `${r2(b.w)}px` : `calc((100% - ${r2(G + fixedSum + 0.5)}px) * ${Math.round(b.w / fluidSum * 10000) / 10000})`;
        // full line of fixed cells (space-between): the largest gap stretches (otherwise rounding breaks the line)
        const stretched = full && !fluidSum && gaps.length ? gaps.indexOf(Math.max(...gaps)) : -1;
        const ml = i === 0 ? (full ? '0px' : centred ? 'auto' : `${lead}px`) : (i - 1 === stretched ? 'auto' : `${gaps[i - 1]}px`);
        const mr = i === n0 - 1 ? (centred ? 'auto' : full ? '0px' : 'auto') : '0px';
        R.push(`#${x.col.id}{flex:0 0 auto !important;width:${w} !important;max-width:100% !important;margin-left:${ml} !important;margin-right:${mr} !important;margin-top:${r2(lineGap + mt)}px !important;min-height:${v === 'm' && L.length > 1 && n0 === 1 && !tallerThanContent(it, v) ? 0 : r2(b.h)}px}`);
      });
      // next line: the last cell of the line "pushes" what follows (auto right margin or full line)
    }
    // visual order = DOM order (the site's lines are in that order)
  }
}

// ——— Images, "captured" image (HTML illustration declared role=img), Custom Code ———
const illustrations = {};
function imageEl(r) {
  const url = (cfg.images || {})[r.attrs.src] || absUrl(r.attrs.src || '');
  const e = G.image(P, url, { alt: r.attrs.alt || '', height: B(r).h, width: B(r).w, fit: r.cs.objectFit || 'fill' });
  CSS.push(`#${e.id}{${visualCss(r.cs).join(';')}}`);
  // phone: proportions measured on the site (auto height → right at every phone width)
  const mr = rec('m', r.k);
  if (mr && visible(mr)) { const mb = B(mr); const nat = r.natural, fixedH = nat && /cover|contain/.test(mr.cs.objectFit || '') && Math.abs(mb.w / mb.h - nat[0] / nat[1]) > 0.02 * (nat[0] / nat[1]);
    if (mb.w > 0 && mb.h > 0 && (Math.abs(mb.w - B(r).w) > 2 || Math.abs(mb.h - B(r).h) > 2)) mob(fixedH ? `#${e.id} img{width:100% !important;height:${r2(mb.h)}px !important;object-fit:${mr.cs.objectFit}}` : `#${e.id} img{height:auto !important;aspect-ratio:${r2(mb.w)}/${r2(mb.h)};object-fit:${mr.cs.objectFit || 'cover'}}`); }
  return e;
}
function cssSelector(k) {
  if (k.startsWith('#')) { const [id, ...p] = k.split('.'); return [id, ...p.map((i) => `:nth-child(${+i + 1})`)].join(' > '); }
  return ['body', ...k.split('.').slice(1).map((i) => `:nth-child(${+i + 1})`)].join(' > ');
}
function capturedImage(r) {
  const key = 'native/capture-' + r.k.replace(/[^\w]/g, '_') + '.png';
  illustrations[key] = { selector: cssSelector(r.k), k: r.k };
  const url = (cfg.images || {})[key];
  if (!url) { notes.push(`Illustration ${r.attrs['aria-label'] || r.cls}: screenshot still to upload (images step).`); }
  const b = B(r), mr = rec('m', r.k);
  const e = G.image(P, url || 'https://stcdn.leadconnectorhq.com/funnel/img/video.png', { alt: r.attrs['aria-label'] || '', height: b.h, width: b.w, fit: 'fill' });
  CSS.push(`#${e.id} img{${['borderTopLeftRadius'].map(() => r.cs.borderTopLeftRadius ? `border-radius:${r.cs.borderTopLeftRadius} ${r.cs.borderTopRightRadius} ${r.cs.borderBottomRightRadius} ${r.cs.borderBottomLeftRadius}` : '').join('')};${r.cs.boxShadow ? 'box-shadow:' + r.cs.boxShadow : ''}}`);
  if (mr && visible(mr)) mob(`#${e.id}{width:${r2(B(mr).w)}px}#${e.id} img{height:${r2(B(mr).h)}px !important}`);
  return e;
}
function codeEl(r) {
  // the only case with no possible native block: embedded content from another service (iframe)
  const ifr = r.tag === 'iframe' ? r : rec('d', r.kids[0].el);
  // inside the open popup the data-src attribute was removed: read it back from the page (popup closed)
  const inPage = () => { if (!ifr.k.startsWith('#')) return null; const [id, ...p] = ifr.k.slice(1).split('.'); const base = Object.values(VD.tree).find((x) => x.attrs?.id === id); return base ? VD.tree[[base.k, ...p].join('.')] : null; };
  const src = ifr.attrs['data-src'] || ifr.attrs.src || inPage()?.attrs['data-src'] || inPage()?.attrs.src;
  const b = B(r);
  const e = P.make('custom-code', 'embed');
  e.extra.customCode = { value: `<iframe src="${src}" title="${(ifr.attrs.title || '').replace(/"/g, '')}" style="display:block;width:100%;height:${r2(B(ifr).h)}px;border:0" loading="lazy"></iframe>` };
  CSS.push(`#${e.id}{${visualCss(r.cs).join(';')}}`);
  notes.push(`Custom Code (no native block possible): embedded content ${src} — ${/widget\/form/.test(src) ? 'GHL form from ANOTHER account (missing from this sub-account: the native Form block cannot show it)' : 'external service'}.`);
  return e;
}

// ——— Sections ———
function section(r, name) {
  const s = P.make('section', name);
  for (const x of ['Top', 'Right', 'Bottom', 'Left']) s.styles['padding' + x] = G.px(0);
  s.styles.backgroundColor = { value: r.cs.backgroundColor || 'var(--transparent)' };
  s.extra.allowRowMaxWidth = { value: false };
  s.title = name;
  CSS.push(`#${s.id}>.inner{max-width:none !important;margin:0 !important;padding:0 !important;width:100%}`);
  // the section = the site box: visuals and decorations on the section, content in a column
  const row = mkRow(name); ALL.length = 0;
  const col = mkCol(null, name);
  CSS.push(`#${row.id}{width:100%}#${row.id}>.inner{display:block}#${col.id}{width:100% !important}`);
  for (const v of ['d', 'm']) {
    const rr = rec(v, r.k); if (!rr) continue;
    if (!visible(rr)) { (v === 'd' ? CSS : CSSM).push(hideRule(v, `#${s.id}`)); continue; }
    const p = pad(rr.cs), b = B(rr);
    (v === 'd' ? CSS : CSSM).push(`#${s.id}{${[...visualCss(rr.cs, { noBackground: true }), 'box-sizing:border-box', v === 'm' ? `min-height:${siteMin(rr)}px` : `min-height:${r2(b.h)}px`].join(';')}}#${col.id}{padding:${p.t}px ${p.r}px ${p.b}px ${p.l}px !important;box-sizing:border-box}`);
    // site block narrower than the screen (e.g. a 760 px centred <main>): centred column, same max width
    const Vw = v === 'd' ? VD.width : VM.width;
    if (b.w < Vw - 2) {
      const mw = /px$/.test(rr.cs.maxWidth || '') ? n(rr.cs.maxWidth) : r2(b.w);
      const centred = Math.abs(b.x - (Vw - b.r)) < 2;
      (v === 'd' ? CSS : CSSM).push(`#${col.id}{max-width:${mw}px !important;margin-left:${centred ? 'auto' : r2(b.x) + 'px'} !important;margin-right:${centred ? 'auto' : '0'} !important}`);
    }
  }
  if (VD.tree[r.k] && !visible(VD.tree[r.k]) && VM.tree[r.k] && visible(VM.tree[r.k])) s.extra.visibility = { value: { hideDesktop: true, hideTablet: true, hideMobile: false } }; // tablet keeps the desktop layout
  // desktop-only section (a variant replaces it on phones): native "hide on mobile" setting
  else if (VD.tree[r.k] && visible(VD.tree[r.k]) && VM.tree[r.k] && !visible(VM.tree[r.k])) s.extra.visibility = { value: { hideDesktop: false, hideTablet: false, hideMobile: true } };
  decorations(s.id, r);
  const mobileOnly = visible(rec('d', r.k)) ? null : 'm';
  if (mobileOnly) swapView('m');
  fillColumn(col, r);
  if (mobileOnly) swapView('d');
  row.child = [col.id]; s.child = [row.id];
  MAP[r.k] = s.id;
  P.sections.push({ id: s.id, metaData: s, elements: [...new Set([row, col, ...ALL])], sequence: P.sections.length, general: { colors: [], fontsForPreview: [], rootVars: {}, sectionStyles: '', customFonts: [] } });
  // fixed position (mobile bar)
  for (const v of ['d', 'm']) { const rr = rec(v, r.k); if (rr && visible(rr) && rr.cs.position === 'fixed') (v === 'd' ? CSS : CSSM).push(`#${s.id}{position:fixed !important;left:${rr.cs.left || 0};right:${rr.cs.right || 0};bottom:${rr.cs.bottom || 0};z-index:${rr.cs.zIndex || 50};min-height:0}`); }
  // header laid over the next block (position:absolute at the top of the page): stays over it, transparent
  for (const v of ['d', 'm']) { const rr = rec(v, r.k); if (rr && visible(rr) && rr.cs.position === 'absolute' && B(rr).y < 2) (v === 'd' ? CSS : CSSM).push(`#${s.id}{position:absolute !important;top:0;left:0;right:0;z-index:${n(rr.cs.zIndex) || 10};background:transparent !important;min-height:0}`); }
  return s;
}
// element visible on mobile only: the mobile capture is read as if it were the desktop one
let SWAP = null;
function swapView(v) {
  if (v === 'm' && !SWAP) { SWAP = VD.tree; VD.tree = new Proxy(SWAP, { get: (t, k) => (VM.tree[k] && !visible(t[k]) ? VM.tree[k] : t[k]) }); }
  if (v === 'd' && SWAP) { VD.tree = SWAP; SWAP = null; }
}

// ——— <dialog> windows → native GHL popups ———
const popupBase = G.BASE_PAGE.pageData.popups[0];
const popups = [];
function dialogPopup(id) {
  const k = '#' + id, r = rec('d', k), mr = rec('m', k);
  if (!r) return;
  const pop = JSON.parse(JSON.stringify(popupBase));
  pop.id = POPUP(id);
  pop.extra.showPopupOnMouseOut = { value: 'none', delay: 0 };
  pop.extra.popupDisabled = { value: false };
  const c = r.cs, p = pad(c), d = borders(c), b = B(r);
  Object.assign(pop.styles, {
    paddingTop: G.px(0), paddingBottom: G.px(0), paddingLeft: G.px(0), paddingRight: G.px(0),
    backgroundColor: { value: c.backgroundColor || 'var(--transparent)' }, borderWidth: { value: borderPx(d.t) + 'px' }, borderStyle: { value: d.t ? 'solid' : 'none' }, borderColor: { value: c.borderTopColor || 'var(--transparent)' },
    borderRadius: { value: c.borderTopLeftRadius || '0px' }, width: { value: String(Math.round(b.w)), unit: 'px' }, boxShadow: { value: c.boxShadow || 'none' },
  });
  const bd = cap.css.map((x) => x.text).join('\n').match(/::backdrop\s*\{[^}]*background(?:-color)?:\s*([^;}]+)/);
  if (bd) pop.extra.overlayColor = { value: bd[1].trim() };
  ALL.length = 0;
  const row = mkRow('dialog'), col = mkCol(null, 'dialog');
  // GHL has a single popup container (.popup-body), which gets the open popup's id as a class
  const PS = `.${pop.id}.popup-body`;
  CSS.push(`${PS}{${visualCss(c, { noBackground: !c.backgroundImage }).join(';')};width:${r2(b.w)}px !important;max-width:calc(100vw - 32px) !important}#${row.id}>.inner{display:block}#${col.id}{width:100% !important;padding:${p.t}px ${p.r}px ${p.b}px ${p.l}px !important;box-sizing:border-box}`);
  if (mr) { const pm = pad(mr.cs); mob(`${PS}{width:${r2(B(mr).w)}px !important}#${col.id}{padding:${pm.t}px ${pm.r}px ${pm.b}px ${pm.l}px !important}`); }
  fillColumn(col, r);
  row.child = [col.id]; pop.child = [row.id];
  MAP[k] = pop.id;
  // GHL's native close cross where the site's one is
  const x = r.kids.map((kk) => kk.el && rec('d', kk.el)).find((kk) => kk && kk.attrs['data-fermer'] !== undefined);
  if (x) { const xb = B(x); CSS.push(`${PS} .closeLPModal{top:${r2(xb.y - b.y)}px !important;right:${r2(b.r - xb.r)}px !important}`); }
  popups.push({ id: pop.id, elements: [...new Set([pop, row, col, ...ALL])], activeElementId: pop.id });
}

// ——— Page ———
const blocks = [];
for (const c of VD.tree.b.kids.filter((x) => x.el)) {
  const r = VD.tree[c.el];
  if (!r) continue;
  // <main>: its children are sections if they are full width; otherwise <main> itself is the section
  const children = r.tag === 'main' ? r.kids.filter((x) => x.el && VD.tree[x.el]).map((x) => VD.tree[x.el]).filter(visible) : [];
  if (r.tag === 'main' && children.length && children.every((e) => e.box[2] >= VD.width - 2)) blocks.push(...children);
  else if (r.tag !== 'dialog') blocks.push(r);
}
let i = 0;
for (const r of blocks) {
  const vd = visible(r), vm = visible(VM.tree[r.k]);
  if (!vd && !vm) continue;
  // section name: first class of the block other than the generic `bloc` class, else its tag
  section(r, (r.cls.split(' ').find((x) => x !== 'bloc') || r.tag) + '-' + (++i));
}
for (const id of Object.keys(VD.dialogs)) dialogPopup(id);

// site fonts: @font-face copied, files in the Media library (like the code mode)
const siteCss = cap.css.map((c) => c.text.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, (all, q, u) => { if (/^(data:|#)/.test(u)) return all; const abs = new URL(u, c.href || cap.url).href; const key = 'code/' + path.basename(new URL(abs).pathname); return `url(${(cfg.images || {})[key] || abs})`; })).join('\n');
const fontFaces = siteCss.match(/@font-face\s*\{[^}]*\}/g) || [];
const fontsInMedia = fontFaces.length && fontFaces.every((f) => /files\.leadconnectorhq\.com|filesafe|storage\.googleapis/.test(f));
if (!fontsInMedia && fontFaces.length) notes.push('Site fonts not in the Media library yet (run the "upload" step, then "upload --merge" and "convert" again): falling back to Google Fonts.');

// element visible on desktop and hidden on phones on the site (e.g. a nav bar button):
// hidden in GHL too, whatever path created it (row cell, column, block)
for (const [k, id] of Object.entries(MAP)) { const d = VD.tree[k], m = VM.tree[k]; if (d && m && visible(d) && !visible(m)) CSSM.push(hideRule('m', `#${id}`)); }
const body = G.pageBody(P, { fonts: { headline: headingFamily, content: bodyFamily }, colors: [], textColor: VD.tree.b.cs.color, background: VD.background });
const g = body.pageData.general.general;
if (fontsInMedia) { g.fontsToLoad = []; g.fontsToLoadForPreview = []; body.pageData.fontsForPreview = []; }
const DW = cfg.designWidth;
g.pageStyles = [
  '/* Site fonts */', ...(fontsInMedia ? fontFaces : []),
  '/* GHL scaling neutralised */',
  `body{background:${VD.background};${(() => { const q = pad(VD.tree.b.cs); return `padding:${q.t}px ${q.r}px ${q.b}px ${q.l}px`; })()}}`,
  '.c-section .inner,.c-row .inner{box-sizing:border-box}',
  '/* Placement and visuals (desktop) */', ...P.css, ...CSS,
  `/* Mobile */`, `@media (max-width:${BP}px){`, '.c-section .c-row{padding-left:0 !important;padding-right:0 !important}', `body{${(() => { const q = pad(VM.tree.b.cs); return `padding:${q.t}px ${q.r}px ${q.b}px ${q.l}px`; })()}}`, ...CSSM, '}',
  // design drawn at a fixed width (config "designWidth"): between phone and that width, the whole page is
  // scaled in 32 px steps (composition kept as is, nothing overflows)
  ...(DW ? ['/* Scaling between phone and design width */', ...(() => { const o = []; for (let w = BP + 1; w < DW; w += 32) o.push(`@media (min-width:${w}px){body{zoom:${(w / DW).toFixed(4)}}}`); o.push(`@media (min-width:${DW}px){body{zoom:1}}`);
    // wider than the design: full-width backgrounds, content centred on the design width
    o.push(`@media (min-width:${DW + 1}px){${P.sections.map((x) => `#${x.id}>.inner`).join(',')}{max-width:${DW}px !important;margin-left:auto !important;margin-right:auto !important}}`); return o; })()] : []),
].join('\n');
body.pageData.popupsList = popups;
body.pageData.popups = popups[0] ? popups[0].elements : body.pageData.popups;
// the site's structured data (SEO) in the header
const ld = cap.scripts.find((s) => s.type === 'application/ld+json');
if (ld) body.pageData.trackingCode.headerCode = `<script type="application/ld+json">${ld.text}</script>`;
for (const s of cap.scripts.filter((s) => s.src)) notes.push(`External script not copied: ${s.src}`);
// GHL does not open a native popup from another one: a button INSIDE a popup that opens another popup
// closes the current one, then clicks a native page button that opens the right one (small helper JS)
const pageButtons = {};
for (const sct of P.sections) for (const e of sct.elements) if (e.meta === 'button' && e.extra.action?.value === 'openPopup' && !pageButtons[e.extra.popupId.value]) pageButtons[e.extra.popupId.value] = e.id;
const relays = {};
for (const pop of popups) for (const e of pop.elements) if (e.meta === 'button' && e.extra.action?.value === 'openPopup' && e.extra.popupId.value !== pop.id && pageButtons[e.extra.popupId.value]) relays[e.id] = pageButtons[e.extra.popupId.value];
if (Object.keys(relays).length) {
  body.pageData.trackingCode.footerCode = (body.pageData.trackingCode.footerCode || '') + `<script>(function(){var R=${JSON.stringify(relays)};document.addEventListener('click',function(ev){for(var id in R){var w=document.getElementById(id);if(w&&w.contains(ev.target)){ev.preventDefault();ev.stopPropagation();document.querySelectorAll('.closeLPModal').forEach(function(c){c.click()});setTimeout(function(){var b=document.getElementById(R[id]+'_btn');if(b)b.click()},450);return}}},true)})();</script>`;
  notes.push(`${Object.keys(relays).length} button(s) inside popups that open another popup: small helper script (GHL does not chain popups).`);
}
// site anchor "#x" → GHL id of the element carrying id="x" on the site (otherwise scrolling finds nothing)
const bySiteId = {};
for (const r of Object.values(VD.tree)) if (r.attrs?.id && MAP[r.k]) bySiteId[r.attrs.id] = MAP[r.k];
for (const sct of body.pageData.sections) for (const e of sct.elements) { const t = e.extra?.scrollToElement?.value; if (t && bySiteId[t]) e.extra.scrollToElement.value = bySiteId[t]; else if (t) notes.push(`Anchor "#${t}": no site element has this id (button without target).`); }
const inlineScripts = cap.scripts.filter((s) => !s.src && s.type !== 'application/ld+json' && s.text.trim());
if (inlineScripts.length) notes.push(`${inlineScripts.length} site script(s) not copied: their job (popups) is done by the native popups.`);

fs.writeFileSync(path.join(W, 'body.json'), JSON.stringify(body));
fs.writeFileSync(path.join(W, 'map.json'), JSON.stringify(MAP));
fs.writeFileSync(path.join(W, 'native', 'captures.json'), JSON.stringify(illustrations, null, 1));
// block summary
const counts = {};
const all = [...P.sections.flatMap((s) => [s.metaData, ...s.elements]), ...popups.flatMap((p) => p.elements)];
for (const e of all) counts[e.meta || e.type] = (counts[e.meta || e.type] || 0) + 1;
const report = [
  `# Native page ${new Date().toISOString().slice(0, 16)}`,
  `- GHL blocks: ${Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(', ')}`,
  `- Native popups: ${popups.length}`,
  `- Custom Code: ${counts['custom-code'] || 0}`,
  `- Custom CSS: ${g.pageStyles.length} chars`,
  ...notes.map((x) => '- ' + x),
].join('\n');
fs.writeFileSync(path.join(W, 'report.md'), report);
console.log(report);
