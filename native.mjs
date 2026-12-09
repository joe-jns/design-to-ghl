// "native" mode: existing site → GHL page made of NATIVE blocks as much as possible (sections, nested rows, columns,
// headings, paragraphs, buttons, bullet lists, SVG, images, native popups), placed to the pixel from the site
// capture (native/page.json, desktop + mobile). Custom CSS only carries what the native settings cannot do
// (gradients, shadows, borders, exact positions). Custom Code: only when no native block can do it
// (e.g. a form from another GHL account), flagged in the report.
// Usage: node native.mjs <config.json>   → <work>/body.json, map.json (site key → GHL id), report.md
import { effectsCode } from './lib/effects.mjs';
import fs from 'node:fs';
import path from 'node:path';
import * as G from './lib/ghl.mjs';
import { workdir } from './lib/workdir.mjs';
import { imageKey } from './lib/config.mjs';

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
    views: { desktop: view(views.desktop), mobile: view(views.mobile), tablet: views.tablet ? view(views.tablet) : null,
      ...Object.fromEntries(Object.keys(views).filter((k) => /^w\d+$/.test(k)).map((k) => [k, view(views[k])])) },
    css: (c.css || []).map((x) => ({ href: x.href, text: x.text ?? x.texte })),
    scripts: (c.scripts || []).map((s) => ({ src: s.src, type: s.type, text: s.text ?? s.texte })),
    wide: c.wide || null, // where each top-level block's content sits at 1920 (capture-native)
  };
}
const cap = readCapture(JSON.parse(fs.readFileSync(path.join(W, 'native', 'page.json'), 'utf8')));
const VD = cap.views.desktop, VM = cap.views.mobile, VT = cap.views.tablet; // VT: 1024 px, real sites only
// the site's breakpoints between the tablet and the desktop captures, measured too (w1280, w1400…)
const VB = Object.keys(cap.views).filter((k) => /^w\d+$/.test(k)).map((k) => cap.views[k]).sort((a, b) => a.width - b.width);
// display:contents (<picture>, wrapper spans/divs) draws no box: its children belong to its parent, as in the layout
for (const V of [VD, VM, VT, ...VB]) {
  if (!V) continue;
  const T = V.tree;
  // (a piece of text — span, link, em… — stays: it is part of a text, and may be laid out differently on phones)
  const layoutBox = (k) => k.cs.display === 'contents' && !/^(span|a|b|strong|em|i|small|mark|label|s|u|sup|sub|code)$/.test(k.tag);
  const lift = (kids) => kids.flatMap((c) => {
    const k = c.el && T[c.el];
    return k && layoutBox(k) ? lift(k.kids) : [c];
  });
  for (const r of Object.values(T)) {
    if (layoutBox(r) || !r.kids.some((c) => c.el && T[c.el] && layoutBox(T[c.el]))) continue;
    r.kids = lift(r.kids);
    for (const c of r.kids) if (c.el && T[c.el]) T[c.el].p = r.k;
  }
}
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
  if (v === 't') return VT ? VT.tree[k] : undefined;
  if (v[0] === 'w') return cap.views[v]?.tree[k];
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
const isText = (r) => !/^(ul|ol|table|svg|img|video|iframe|button|select|input|textarea|dialog)$/.test(r.tag) && textOf(r).trim() && inlineOnly(r) && iconOf(r) !== 'many';
// data-commande / data-faq / data-fermer: attributes of the source site's own markup (popup triggers / close cross)
const isClick = (r) => (r.tag === 'a' || r.tag === 'button') && (r.attrs['data-commande'] !== undefined || r.attrs['data-faq'] || r.attrs.href || r.tag === 'button');
const isButton = (r) => isClick(r) && !/^inline$/.test(r.cs.display) && inlineOnly(r) && textOf(r).trim();
const isList = (r) => /^(ul|ol)$/.test(r.tag) && r.kids.filter((c) => c.el).length > 0 && r.kids.filter((c) => c.el).every((c) => { const li = rec('d', c.el); return li && li.tag === 'li' && isText(li); });
const iconBox = (r) => r.tag !== 'svg' && !textOf(r).trim() && svgKids(r).length === 1 && r.kids.filter((c) => c.el).length === 1;
// a shadow made only of transparent layers (Tailwind's shadow-none over a ring reset) draws nothing
const realShadow = (sh) => !!sh && sh !== 'none' && !String(sh).split(/,(?![^(]*\))/).every((l) => /rgba\([^)]*,\s*0\)/.test(l));
const hasVis = (r) => { const c = r.cs; return !!(c.backgroundColor || c.backgroundImage || n(c.borderTopWidth) || n(c.borderBottomWidth) || n(c.borderLeftWidth) || n(c.borderRightWidth) || realShadow(c.boxShadow) || c.backdropFilter || r.before || r.after || (c.overflow && c.overflow !== 'visible')); };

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
  // gradient text (background clipped to the letters): the clip, otherwise the gradient fills the whole box
  if (c.backgroundImage && (c.backgroundClip === 'text' || c.webkitBackgroundClip === 'text')) o.push('-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent;color:transparent;padding-right:0.12em;margin-right:-0.12em');
  // (the gradient is only painted inside the box: the last letter's overhang, tight letter-spacing, needs room)
  // width measured on a screen with a non-integer scale (e.g. 1.81 px for 2 px): snapped back to the declared integer
  for (const s of ['Top', 'Right', 'Bottom', 'Left']) if (n(c[`border${s}Width`])) o.push(`border-${s.toLowerCase()}:${borderPx(c[`border${s}Width`])}px ${c[`border${s}Style`] || 'solid'} ${c[`border${s}Color`]}`);
  const rad = ['TopLeft', 'TopRight', 'BottomRight', 'BottomLeft'].map((s) => c[`border${s}Radius`] || '0px');
  if (rad.some((x) => n(x))) o.push(`border-radius:${rad.join(' ')}`);
  if (realShadow(c.boxShadow)) o.push(`box-shadow:${c.boxShadow}`);
  // an outline drawn around the box (a frame outside the border: outline:1.5px solid bronze)
  { const ol = c.outline || ''; const m = /^(.*\))\s+(solid|dashed|dotted|double)\s+([\d.]+)px$/.exec(ol) || ((x) => x && [x[0], x[3], x[2], x[1]])(/^([\d.]+)px\s+(solid|dashed|dotted|double)\s+(.*\))$/.exec(ol)); /* Chrome gives "1px solid rgb()" or "rgb() solid 1px" */ if (m && n(m[3]) > 0) o.push(`outline:${borderPx(m[3] + 'px')}px ${m[2]} ${m[1]};outline-offset:${c.outlineOffset || '0px'}`); }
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
/** Responsive length from the site's measures: { d: value for computers and tablets (GHL ≥ 768 px), m: value
 *  for phones }. Never a measured position — only sizes and spacings the site itself has.
 *  - real site captured at 1024 px too (t): large screens follow the site between 1024 and 1440 (same value →
 *    fixed, like the site; different → a straight line, clamp + vw); phones keep the site's phone value.
 *  - no 1024 capture (a Figma frame, one drawn width): a straight line from the phone value to the computer
 *    value, for both ranges. Exact at the measured widths, never beyond them. */
function line(x1, v1, x2, v2) {
  v1 = r2(v1); v2 = r2(v2);
  if (Math.abs(v1 - v2) < 0.5) return v2 + 'px';
  const slope = (v2 - v1) / (x2 - x1), at0 = v1 - slope * x1;
  return 'clamp(' + Math.min(v1, v2) + 'px, ' + r2(at0) + 'px + ' + Math.round(slope * 10000) / 100 + 'vw, ' + Math.max(v1, v2) + 'px)';
}
function fluid(d, m = d, t, bps) {
  if (t === undefined || !VT) { const one = line(VM.width, m, VD.width, d); return { d: one, m: one }; }
  if (t !== null && bps && bps.length) {
    // measured at the site's breakpoints too: a value proportional to the width stays a line; a value that
    // changes in steps changes at the same widths as on the site (a CSS variable set per breakpoint)
    const pts = [[VT.width, r2(t)], ...bps.filter(([, v]) => v !== null && v !== undefined).map(([w, v]) => [w, r2(v)]), [VD.width, r2(d)]];
    const onLine = pts.every(([w, v]) => Math.abs(v - (pts[0][1] + (pts[pts.length - 1][1] - pts[0][1]) * (w - pts[0][0]) / (pts[pts.length - 1][0] - pts[0][0]))) < 0.75);
    if (!onLine) return { d: stepVar(pts), m: r2(m) + 'px' };
  }
  return { d: t === null ? r2(d) + 'px' : line(VT.width, t, VD.width, d), m: r2(m) + 'px' };
}
// stepped value: --dtgN holds the value of each range, set at the site's own breakpoints
const STEPS = [];
function stepVar(pts) {
  const key = JSON.stringify(pts), old = STEPS.find((x) => x.key === key);
  if (old) return `var(${old.name})`;
  const name = '--dtg' + STEPS.length; STEPS.push({ key, name, pts });
  return `var(${name})`;
}
const stepCss = () => {
  if (!STEPS.length) return [];
  const o = [`:root{${STEPS.map((x) => `${x.name}:${x.pts[0][1]}px`).join(';')}}`];
  const widths = [...new Set(STEPS.flatMap((x) => x.pts.slice(1).map(([w]) => w)))].sort((a, b) => a - b);
  for (const w of widths) {
    const set = STEPS.map((x) => { const p = x.pts.find(([pw]) => pw === w); return p ? `${x.name}:${p[1]}px` : null; }).filter(Boolean);
    if (set.length) o.push(`@media (min-width:${w}px){:root{${set.join(';')}}}`);
  }
  return o;
};
const ZERO = { d: '0px', m: '0px' };
/** the same measure taken on the site element in each view (falls back to the visible view) */
function fluidOf(k, get) {
  const one = (v) => { const x = rec(v, k); return x && visible(x) ? get(x, v) : null; };
  const dv = one('d'), mv = one('m'), tv = VT ? one('t') : undefined;
  if (dv === null && mv === null) return null;
  return fluid(dv ?? mv, mv ?? dv, tv, VB.map((V) => [V.width, one('w' + V.width)]));
}
/** one property with a responsive value: computer/tablet rule, plus a phone rule when it differs */
function pairCss(sel, prop, pair, imp = '') {
  if (!pair) return;
  CSS.push(sel + '{' + prop + ':' + pair.d + imp + '}');
  if (pair.m !== pair.d) CSSM.push(sel + '{' + prop + ':' + pair.m + imp + '}');
}
/** flex alignment keyword of the site → the same in GHL (grid "normal" = stretch) */
const alignOf = (v) => (/^(normal|stretch)$/.test(v || 'normal') ? 'stretch' : /center/.test(v) ? 'center' : /end|right/.test(v) ? 'flex-end' : /baseline/.test(v) ? 'baseline' : 'flex-start');
const justifyOf = (v) => (/space-(between|around|evenly)/.test(v || '') ? v : /center/.test(v || '') ? 'center' : /end|right/.test(v || '') ? 'flex-end' : 'flex-start');

// pseudo-elements and decorations (absolute children without content) → ::before / ::after of the GHL element
function pseudoCss(sel, ps, ownerBox) {
  const o = [`content:${ps.content}`];
  for (const p of ['position', 'top', 'right', 'bottom', 'left', 'width', 'height', 'display', 'zIndex', 'color', 'fontSize', 'fontWeight', 'fontFamily', 'lineHeight', 'letterSpacing', 'textTransform', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'marginTop', 'marginRight', 'marginBottom', 'marginLeft', 'inset', 'pointerEvents', 'animationName'])
    if (ps[p] !== undefined && !(p === 'display' && ps[p] === 'inline')) o.push(`${p.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase())}:${ps[p]}`);
  o.push(...visualCss(ps));
  return `${sel}{${o.join(';')}}`;
}
function decorCss(sel, d, ownerBox, v = 'd') {
  const b = B(d);
  const o = ['content:""', 'position:absolute', `left:${r2((b.x - ownerBox.x) / ownerBox.w * 100)}%`, `top:${r2((b.y - ownerBox.y) / ownerBox.h * 100)}%`, `width:${r2(b.w)}px`, `height:${r2(b.h)}px`, 'pointer-events:none', `z-index:${d.cs.zIndex && d.cs.zIndex !== 'auto' ? d.cs.zIndex : 0}`];
  // a layer that covers its box (photo or overlay with inset:0): it covers it at every width, not at a measured size
  // a layer stretched across its box on one axis (inset-x-0, inset-y-0) stays stretched on that axis
  if (Math.abs(b.x - ownerBox.x) < 2 && Math.abs(b.w - ownerBox.w) < 2) { o[2] = 'left:0'; o[4] = 'width:100%'; }
  if (Math.abs(b.y - ownerBox.y) < 2 && Math.abs(b.h - ownerBox.h) < 2) { o[3] = 'top:0'; o[5] = 'height:100%'; }
  o.push(...visualCss(d.cs));
  // a photo laid out as a background (absolute <img>, object-fit): the box's background image
  const img = decoImg(d, v);
  if (img) {
    const url = (cfg.images || {})[img.attrs.src] || absUrl(img.attrs.src);
    const fit = img.cs.objectFit || 'fill';
    o.push(`background-image:url("${url}")`, `background-size:${fit === 'cover' || fit === 'contain' ? fit : '100% 100%'}`, `background-position:${img.cs.objectPosition || '50% 50%'}`, 'background-repeat:no-repeat');
    if (img !== d && n(img.cs.opacity) && n(img.cs.opacity) < 1) o.push(`opacity:${img.cs.opacity}`);
  }
  return `${sel}{${o.join(';')}}`;
}
// the photo of a decoration: the <img> itself, or the only <img> of a wrapper that draws nothing else
function decoImg(d, v = 'd') {
  if (d.tag === 'img') return d.attrs.src ? d : null;
  const els = d.kids.filter((c) => c.el).map((c) => rec(v, c.el)).filter((c) => c && visible(c));
  return els.length === 1 && els[0].tag === 'img' && els[0].attrs.src && !d.kids.some((c) => c.text && c.text.trim()) ? els[0] : null;
}

// ——— Text: native HTML (inline tags kept, styles that differ from the parent in style="") ———
const INLINE_PROPS = ['marginLeft', 'marginRight', 'marginTop', 'marginBottom', 'color', 'backgroundImage', 'backgroundColor', 'webkitBackgroundClip', 'backgroundClip', 'webkitTextFillColor', 'fontSize', 'fontWeight', 'fontStyle', 'fontFamily', 'letterSpacing', 'textTransform', 'textDecorationLine', 'display', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'borderTopLeftRadius', 'opacity', 'whiteSpace', 'lineHeight', 'verticalAlign', 'textShadow'];
const kebab = (p) => p.replace(/^webkit/, '-webkit').replace(/[A-Z]/g, (m) => '-' + m.toLowerCase());
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
function absUrl(u) { if (/^\s*\{\{[^}]+\}\}\s*$/.test(String(u))) return String(u).trim(); // a GHL merge field (custom value) is kept as is
  try { return new URL(u, cap.url).href; } catch { return u; } }
const localSource = /^(file:|https?:\/\/(127\.0\.0\.1|localhost)[:/])/.test(cap.url || '');
const deadLink = (u) => (cfg.linksWithoutAction || []).some((x) => String(u || '').toLowerCase().includes(String(x).toLowerCase()));
const linkUrl = (u) => (/^(#|mailto:|tel:)/.test(u) || (localSource && !/^https?:/.test(u)) ? u : absUrl(u));
// sel = CSS selector of this level (for mobile fixes of inline tags)
function htmlOf(r, parentCs, v = 'd', sel = null) {
  let s = '';
  const rank = {};
  for (const c of r.kids) {
    if (c.text !== undefined) { s += esc(c.text); continue; }
    const k = rec(v, c.el); if (!k) continue;
    // icon between two words ("Made with ♥ by"): drawn inline, at its size (an icon at the start or the end is
    // drawn by textIcon)
    if (k.tag === 'svg') { if (iconOf(r) === 'middle' && visible(k)) s += `<span style="display:inline-block;flex:none;width:${r2(B(k).w)}px;height:${r2(B(k).h)}px;vertical-align:middle;background:${dataUrl(svgCode(k)).replace(/"/g, "'")} center/contain no-repeat"></span>`; continue; }
    // text for screen readers only (sr-only: 1 px, clipped): not shown on the site, not shown here
    if (/absolute/.test(k.cs.position || '') && B(k).w <= 1 && B(k).h <= 1) continue;
    if (k.tag === 'br') { s += '<br>'; continue; }
    // a piece of text shown at one width only (lg:hidden / hidden lg:inline: a shorter phrase on phones)
    const kmv = rec('m', k.k), offD = k.cs.display === 'none', offM = kmv ? kmv.cs.display === 'none' : offD;
    if (offD && offM) continue;
    const st = [];
    // tags with a default style (em italic, b bold, s struck, small smaller…): the real style is always written
    const UA = /^(em|i|b|strong|s|u|del|a|small|mark|code|sub|sup|cite|q)$/.test(k.tag);
    for (const p of INLINE_PROPS) {
      const a = k.cs[p], b = parentCs[p];
      if (p === 'display') { if (offD && !sel) { st.push('display:none'); continue; } const a2 = offD ? kmv?.cs.display : a; if (a2 && a2 !== 'inline' && a2 !== 'none') st.push(`display:${a2}`); continue; }
      if (/^margin/.test(p)) { if (a && n(a)) st.push(`${kebab(p)}:${a}`); continue; }
      if (a === undefined) { if (UA && p === 'textDecorationLine') st.push('text-decoration:none'); continue; }
      if (/^(fontStyle|fontWeight)$/.test(p) && String(a) === String(b)) continue;
      if (a !== b || (UA && /^(fontSize|color|textDecorationLine)$/.test(p))) {
        // size relative to the parent text (follows the native mobile size); letter spacing likewise
        if (p === 'fontSize') { st.push(`font-size:${r2(n(a) / n(parentCs.fontSize) * 1000) / 1000}em`); continue; }
        if (p === 'lineHeight') { if (a !== 'normal') st.push(`line-height:${r2(n(a) / n(k.cs.fontSize) * 1000) / 1000}`); continue; }
        st.push(`${p === 'textDecorationLine' ? 'text-decoration' : kebab(p)}:${a}`);
      }
    }
    if (k.cs.borderTopLeftRadius) st.push(`border-radius:${k.cs.borderTopLeftRadius}`);
    const notItalic = /^(em|i)$/.test(k.tag) && !/italic|oblique/.test(k.cs.fontStyle || ''), notBold = /^(b|strong)$/.test(k.tag) && n(k.cs.fontWeight) < 600;
    const tag = k.tag === 'a' ? 'a' : notItalic || notBold ? 'span' : /^(b|strong|em|i|s|u|sup|sub|small|code|mark|del)$/.test(k.tag) ? k.tag : 'span';
    const hrefFixed = k.tag === 'a' ? linkFix(k.attrs.href) : '';
    const href = k.tag === 'a' && hrefFixed && !deadLink(hrefFixed) ? ` href="${linkUrl(hrefFixed)}"${/^https?:/.test(hrefFixed) && hrefFixed !== k.attrs.href ? ' target="_blank"' : ''}` : '';
    if (k.tag === 'a' && deadLink(hrefFixed)) notes.push(`Link without target (placeholder in the source): "${textOf(k).replace(/\s+/g, ' ').trim()}" → ${k.attrs.href}`);
    rank[tag] = (rank[tag] || 0) + 1;
    const here = sel ? `${sel}>${tag}:nth-of-type(${rank[tag]})` : null;
    if (here && offD) CSS.push(hideRule('d', here));
    // a piece laid out differently on phones (contents on computers, a flex line on phones): its phone layout
    if (here && !offD && !offM && kmv && kmv.cs.display !== k.cs.display) { const x = kmv.cs; mob(`${here}{display:${x.display} !important${/flex|grid/.test(x.display) ? `;flex-direction:${x.flexDirection || 'row'};align-items:${x.alignItems || 'normal'};justify-content:${x.justifyContent || 'normal'};column-gap:${x.columnGap || '0px'};row-gap:${x.rowGap || '0px'}` : ''}}`); }
    if (here && offM) mob(`${here}{display:none !important}`);
    // different relative size on mobile (e.g. "297 €": 56/16 on desktop, 44/15 on mobile): targeted mobile rule
    const km = rec('m', k.k), rm = rec('m', r.k);
    if (here && km && rm && visible(km) && n(rm.cs.fontSize)) { const rd = n(k.cs.fontSize) / n(r.cs.fontSize), rmo = n(km.cs.fontSize) / n(rm.cs.fontSize); if (Math.abs(rd - rmo) > 0.01) mob(`${here}{font-size:${r2(rmo * 1000) / 1000}em !important}`); }
    // words written by CSS (::before { content: attr(data-mot) }, a phrase shown on phones only): part of the text
    const pseudoText = (ps) => { const c = ps && ps.content; if (!c || !/^".*"$/s.test(c) || c === '""') return ''; return esc(c.slice(1, -1).replace(/\\(["\\])/g, '$1')); };
    const pk = offD && kmv ? kmv : k;
    s += `<${tag}${href}${st.length ? ` style="${st.join(';').replace(/"/g, "'")}"` : ''}>${pseudoText(pk.before)}${htmlOf(k, k.cs, v, here)}${pseudoText(pk.after)}</${tag}>`;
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
/** line height as a ratio of the font size (follows a fluid font size) */
const lhRatio = (c) => Math.round(lh(c) / n(c.fontSize) * 10000) / 10000;
/** font size of a site element, fluid from phone to computer */
const fluidFont = (r) => fluidOf(r.k, (x) => n(x.cs.fontSize)) || fluid(n(r.cs.fontSize), n(r.cs.fontSize), VT ? null : undefined);
/** colour of the first link inside a site element (null if none) */
function linkColor(r, v = 'd') { for (const c of r.kids) { if (!c.el) continue; const k = rec(v, c.el); if (!k) continue; if (k.tag === 'a') return k.cs.color; const sub = linkColor(k, v); if (sub) return sub; } return null; }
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
    color: { value: c.color }, boldTextColor: { value: c.color }, italicTextColor: { value: c.color }, underlineTextColor: { value: c.color }, linkTextColor: { value: linkColor(r) || c.color },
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
  const base = [`font-style:${c.fontStyle || 'normal'}`, `line-height:${lhRatio(c)} !important`];
  pairCss(`#${e.id} :is(h1,h2,h3,h4,h5,h6,p)`, 'font-size', fluidFont(r), ' !important');
  if (c.whiteSpace && c.whiteSpace !== 'normal') base.push(`white-space:${c.whiteSpace}`);
  if (c.textWrap && c.textWrap !== 'wrap') base.push(`text-wrap:${c.textWrap}`);
  if (c.textDecorationLine) base.push(`text-decoration:${c.textDecorationLine}`);
  if (c.textShadow) base.push(`text-shadow:${c.textShadow}`);
  if (c.webkitTextFillColor && c.webkitTextFillColor !== c.color) base.push(`-webkit-text-fill-color:${c.webkitTextFillColor}`);
  // text laid out in flex / grid on the site (tile, "label … value" line): same layout on the <p>
  const layoutCss = (x) => { if (!/flex|grid/.test(x.display || '')) return []; const o = [`display:${x.display.replace('inline-', '')}`]; for (const q of ['flexDirection', 'flexWrap', 'justifyContent', 'alignItems', 'rowGap', 'columnGap', 'gridTemplateColumns']) if (x[q]) o.push(`${kebab(q)}:${x[q]}`); return o; };
  base.push(...layoutCss(c));
  // (no forced single line: a text wraps where the site's text wraps, at every width)
  // text taller than its box (giant word in a 250 px band, cut by its section): the box keeps the site's
  // height and the text overflows it, as on the site
  const tallKid = (x) => x && x.kids.some((q) => q.el && rec(x === r ? 'd' : 'm', q.el) && lh(rec(x === r ? 'd' : 'm', q.el).cs) > B(x).h + 2);
  if (tallKid(r)) { pairCss(T, 'height', fluidOf(r.k, (x) => B(x).h), ' !important'); CSS.push(`${T}{overflow:visible}#${e.id},#${e.id}>:is(.text-output,.c${e.id}){overflow:visible !important}`); }
  CSS.push(`${T}{${base.join(';')}}`);
  if (mr && visible(mr)) { const m = [...layoutCss(mr.cs)]; m.push(`white-space:${mr.cs.whiteSpace || 'normal'}`); mob(`${T}{${m.join(';')}}`); }
  if (mr) { const m = []; if (lhRatio(mr.cs) !== lhRatio(c)) m.push(`line-height:${lhRatio(mr.cs)} !important`); if (ls(mr.cs) !== ls(c)) m.push(`letter-spacing:${ls(mr.cs)}px !important`); if (mr.cs.textAlign !== c.textAlign) m.push(`text-align:${mr.cs.textAlign} !important`); if (m.length) mob(`${T}{${m.join(';')}}`); }
  // the text's box (badge, pill…): padding, background, border on .text-output
  const vis = visualCss(c);
  const p = pad(c);
  if (vis.length || p.t || p.r || p.b || p.l) {
    // content centred in its box (round pill, tag): like on the site
    const centred = (x) => /flex|grid/.test(x.display || '') ? ['display:flex', `align-items:${/center/.test(x.alignItems || '') ? 'center' : 'flex-start'}`, `justify-content:${/center/.test(x.justifyContent || '') || /center/.test(x.textAlign || '') ? 'center' : 'flex-start'}`] : [];
    CSS.push(`#${e.id}>:is(.text-output,.c${e.id}){${[...vis, 'box-sizing:border-box', ...centred(c)].join(';')}}`);
    // on phones the box may change (a table cell stacked under its row head: other corners, other borders)
    if (mr && visible(mr)) {
      const mv = visualCss(mr.cs), rad = ['TopLeft', 'TopRight', 'BottomRight', 'BottomLeft'].map((s) => mr.cs[`border${s}Radius`] || '0px').join(' ');
      if (mv.join(';') !== vis.join(';')) mob(`#${e.id}>:is(.text-output,.c${e.id}){${[...mv.filter((x) => !/^border-radius/.test(x)), 'border-radius:' + rad].join(';')}}`);
    }
    // a table cell with its own box (white td): as tall as its row, like on the site
    const up = r.p && rec('d', r.p);
    if (up && /table-row/.test(up.cs.display || '')) CSS.push(`[id^="col-"]:has(> .inner > #${e.id}){align-self:stretch !important}[id^="col-"]:has(> .inner > #${e.id})>.inner{height:100%}#${e.id}{flex:1 1 auto !important;align-self:stretch !important;display:flex !important;flex-direction:column}#${e.id}>:is(.text-output,.c${e.id}){flex:1 1 auto}`);
    pairCss(`#${e.id}>:is(.text-output,.c${e.id})`, 'padding', fluidPad(r.k));
    // a height the site declares (h-14 pill, no vertical padding): same height
    const dhOf = (x) => (x && visible(x) && /^[\d.]+px$/.test(x.dh || '') ? n(x.dh) : 0);
    if (dhOf(r)) CSS.push(`#${e.id}>:is(.text-output,.c${e.id}){min-height:${dhOf(r)}px}`);
    if (mr && dhOf(mr) && dhOf(mr) !== dhOf(r)) mob(`#${e.id}>:is(.text-output,.c${e.id}){min-height:${dhOf(mr)}px}`);
    // a label in its own box (pill, badge, tag) on one line on the site: one line here too, whatever a
    // slightly different text rendering does to its width
    if (singleLine(r)) CSS.push(`@media (min-width:${BP + 1}px){${T}{white-space:nowrap !important}}`);
    if (mr && visible(mr) && singleLine(mr)) mob(`${T}{white-space:nowrap !important}`);
  }
  for (const ps of ['before', 'after']) if (r[ps]) CSS.push(pseudoCss(`#${e.id}>:is(.text-output,.c${e.id})::${ps}`, r[ps]));
  if (r.before || r.after) CSS.push(`#${e.id}>:is(.text-output,.c${e.id}){position:relative}`);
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
/** <details><summary>question</summary>answer</details> × n → the native GHL FAQ block (questions that open
 *  on click, closed like on the site), its look taken from the site's own boxes */
function faqEl(group) {
  const e = P.make('faq', 'faq');
  const kidsOf = (r) => r.kids.filter((x) => x.el).map((x) => rec('d', x.el)).filter(Boolean);
  const plainText = (r) => esc(textOf(r).replace(/\s+/g, ' ').trim());
  const sumOf = (d) => kidsOf(d).find((x) => x.tag === 'summary');
  e.extra.faqList.value = group.map((d, i) => {
    const s = sumOf(d), ans = kidsOf(d).filter((x) => x.tag !== 'summary');
    return { id: i + 1, heading: '<h4>' + (s ? plainText(s) : '') + '</h4>', text: ans.map((a) => '<p>' + plainText(a) + '</p>').join(''), showImage: false, image: '', active: false, compression: true };
  });
  const d0 = group[0], s0 = sumOf(d0) || d0, a0 = kidsOf(d0).find((x) => x.tag !== 'summary') || d0;
  const md = rec('m', d0.k), ms = md && rec('m', s0.k), ma = md && rec('m', a0.k);
  const bg = d0.cs.backgroundColor || 'var(--transparent)', bc = d0.cs.borderTopColor || 'var(--transparent)';
  Object.assign(e.styles, {
    faqClosedTitleTextColor: { value: s0.cs.color }, faqOpenTitleTextColor: { value: s0.cs.color },
    faqClosedTitleBackgroundColor: { value: bg }, faqOpenTitleBackgroundColor: { value: bg }, faqOpenBackgroundColor: { value: bg },
    faqContentTextColor: { value: a0.cs.color }, faqDividerColor: { value: bc },
    faqHeadingFontFamily: { value: fontVar(s0.cs) }, faqContentFontFamily: { value: fontVar(a0.cs) },
    fontWeight: { value: String(s0.cs.fontWeight), desktop: String(s0.cs.fontWeight) }, fontWeightSub: { desktop: String(a0.cs.fontWeight) },
  });
  e.extra.featureHeadlineDesktopFontSize = G.px(n(s0.cs.fontSize)); e.extra.featureHeadlineMobileFontSize = G.px(ms ? n(ms.cs.fontSize) : n(s0.cs.fontSize));
  e.extra.desktopFontSize = G.px(n(a0.cs.fontSize)); e.extra.mobileFontSize = G.px(ma ? n(ma.cs.fontSize) : n(a0.cs.fontSize));
  // the browser's disclosure triangle at the start of each question: Font Awesome carets, on the left
  const o = e.extra.faqCustomOptions.value;
  o.openIcon = { color: s0.cs.color, fontFamily: 'Font Awesome 5 Free', name: 'caret-right', unicode: 'f0da' };
  o.closeIcon = { color: s0.cs.color, fontFamily: 'Font Awesome 5 Free', name: 'caret-down', unicode: 'f0d7' };
  o.iconPosition = 'left'; o.expandAll = !(d0.attrs && d0.attrs.name); /* <details name="…">: one open at a time */ o.lineHeight = String(lhRatio(a0.cs)); o.firstItemOpen = !!(d0.attrs && d0.attrs.open !== undefined); // <details open> on the site
  // each question in its own box, like the site's <details>: border, radius, padding, space between them
  const p = pad(d0.cs), g1 = group[1];
  // space between two questions: measured on the site (margins + the parent's flex/grid gap), else the margins
  const gap = g1 && d0.box && g1.box ? Math.max(0, g1.box[1] - (d0.box[1] + d0.box[3])) : Math.max(n(d0.cs.marginBottom), n(g1?.cs.marginTop || 0));
  const box = 'border:' + borderPx(n(d0.cs.borderTopWidth)) + 'px ' + (d0.cs.borderTopStyle || 'solid') + ' ' + bc + ';border-radius:' + (d0.cs.borderTopLeftRadius || '0px') + ';background:' + bg + ';overflow:hidden';
  CSS.push('#' + e.id + ' .hl-faq-child{' + box + ';margin:0 0 ' + r2(gap) + 'px}#' + e.id + ' .hl-faq-child:last-child{margin-bottom:0}'
    + '#' + e.id + ' .hl-faq-child-heading{padding:' + p.t + 'px ' + p.r + 'px ' + p.b + 'px ' + p.l + 'px;background:' + bg + '}'
    + '#' + e.id + ' .hl-faq-child-heading h4,#' + e.id + ' .hl-faq-child-heading-text{line-height:' + (s0.cs.lineHeight === 'normal' ? 'normal' : r2(n(s0.cs.lineHeight)) + 'px') + ';margin:0' + (s0.cs.letterSpacing && s0.cs.letterSpacing !== 'normal' ? ';letter-spacing:' + s0.cs.letterSpacing : '') + '}'
    + '#' + e.id + ' .hl-faq-child-heading.active{padding-bottom:0}' // open: the answer follows the question directly, like <details open>
    + (s0.cs.display && s0.cs.display !== 'list-item' ? '#' + e.id + ' .hl-faq-child-heading-icon{display:none}' : '') // no disclosure triangle on the site
    + '#' + e.id + ' .hl-faq-child-panel{padding:0 ' + p.r + 'px ' + p.b + 'px ' + p.l + 'px}'
    + '#' + e.id + ' .hl-faq-child-panel p{margin:' + r2(n(a0.cs.marginTop)) + 'px 0 0}');
  return e;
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
    color: { value: li0.cs.color }, boldTextColor: { value: li0.cs.color }, italicTextColor: { value: li0.cs.color }, linkTextColor: { value: linkColor(li0) || li0.cs.color }, iconColor: { value: li0.cs.color },
    fontWeight: { value: String(li0.cs.fontWeight) }, lineHeight: { value: r2(lh(li0.cs) / n(li0.cs.fontSize) * 1000) / 1000, unit: 'em' },
    letterSpacing: { value: String(ls(li0.cs)), unit: 'px' }, textAlign: { value: (li0.cs.textAlign || 'left').replace('start', 'left') }, textTransform: { value: li0.cs.textTransform || 'none' },
    paddingTop: G.px(0), paddingBottom: G.px(0), paddingLeft: G.px(0), paddingRight: G.px(0), backgroundColor: { value: 'var(--transparent)' },
  });
  e.wrapper.marginTop = G.px(0); e.wrapper.marginBottom = G.px(0);
  fontFamilyCss(e.id, li0.cs);
  const U = `#${e.id} :is(ul,ol)`, L = `#${e.id} :is(ul,ol)>li`;
  // an item shown at one width only on the site (a "Services" link for phones): same here
  lis.forEach((li, i) => { for (const v of ['d', 'm']) { const lr = rec(v, li.k); if (lr && !visible(lr)) (v === 'd' ? CSS : CSSM).push(hideRule(v, `${L}:nth-child(${i + 1})`)); } });
  // list layout (grid, flex) copied as is, desktop then mobile
  const lay = (rr) => { const x = rr.cs, o = [`display:${x.display}`, 'margin:0', 'padding:0', 'list-style:none']; for (const p of ['flexDirection', 'flexWrap', 'justifyContent', 'alignItems', 'rowGap', 'columnGap', 'gridTemplateColumns', 'gridAutoFlow']) if (x[p]) o.push(`${kebab(p)}:${p === 'gridTemplateColumns' ? fluidTracks(rr) : /Gap$/.test(p) && x[p] !== 'normal' ? (fluidOf(r.k, (y) => n(y.cs[p])) || ZERO)[rr === r ? 'd' : 'm'] : x[p]}`); return o.join(';'); };
  CSS.push(`#${e.id}>:is(.text-output,.c${e.id}){padding:0 !important}${U}{${lay(r)}}`);
  if (mr) mob(`${U}{${lay(mr)}}`);
  const liCss = (li, v = 'd') => { const x = li.cs, o = [`display:${x.display === 'list-item' ? 'block' : x.display}`, 'margin:0', `font-size:${fluidFont(li)[v]} !important`, `line-height:${lhRatio(x)}`, 'position:relative']; for (const p of ['flexDirection', 'alignItems', 'justifyContent', 'columnGap', 'rowGap']) if (x[p]) o.push(`${kebab(p)}:${x[p]}`); const p = pad(x); o.push(`padding:${p.t}px ${p.r}px ${p.b}px ${p.l}px`); o.push(...visualCss(x)); return o.join(';'); };
  CSS.push(`${L}{${liCss(li0)}}${L}::before{display:none !important}`);
  // an item whose borders differ from the first one's (the last line without its separator: li:last-child
  // {border:0}): its own borders
  const bord = (x) => ['Top', 'Right', 'Bottom', 'Left'].map((s) => (n(x.cs[`border${s}Width`]) ? `border-${s.toLowerCase()}:${borderPx(x.cs[`border${s}Width`])}px ${x.cs[`border${s}Style`] || 'solid'} ${x.cs[`border${s}Color`]}` : `border-${s.toLowerCase()}:0`));
  lis.forEach((li, i) => { if (i && bord(li).join(';') !== bord(li0).join(';')) CSS.push(`${L}:nth-child(${i + 1}){${bord(li).map((d) => d + ' !important').join(';')}}`); });
  lis.forEach((li, i) => { if (li.before && li.before.content && li.before.content !== 'none') { const sel = `${L}:nth-child(${i + 1})::before`; const ps = { ...li.before }; if (ps.position === 'absolute') { if (ps.left && ps.left !== 'auto') delete ps.right; if (ps.top && ps.top !== 'auto') delete ps.bottom; }
    // GHL's own list marker style (margin-left:-24px…) is reset: the marker sits where the site puts it
    CSS.push(pseudoCss(sel, ps), `${sel}{display:${ps.display && ps.display !== 'inline' ? ps.display : 'inline-block'} !important;margin:${['marginTop', 'marginRight', 'marginBottom', 'marginLeft'].map((m) => ps[m] || '0').join(' ')} !important;padding:0 !important}`); } });
  // a menu (items side by side, each on one line on the site): each item stays on one line, in GHL's editor too
  if (/flex/.test(c.display || "") && !/column/.test(c.flexDirection || "") && lis.every((li) => singleLine(li))) CSS.push(`${L},${L} *{white-space:nowrap !important}`);
  // block list: gap measured between two lines (margins of the site's <li>)
  for (const [v, rr] of [['d', r], ['m', mr]]) {
    if (!rr || /grid|flex/.test(rr.cs.display)) continue;
    const ls2 = rr.kids.filter((x) => x.el).map((x) => rec(v, x.el)).filter(visible);
    if (ls2.length > 1) { const sp = (vv) => { const x = rec(vv, r.k); if (!x) return null; const l = x.kids.filter((y) => y.el).map((y) => rec(vv, y.el)).filter(visible); return l.length > 1 ? r2(B(l[1]).y - B(l[0]).b) : null; }; const a = sp('d'), b2 = sp('m'), t2 = VT ? sp('t') : undefined; (v === 'd' ? CSS : CSSM).push(`${L}+li{margin-top:${fluid(a ?? b2, b2 ?? a, t2)[v]} !important}`); }
  }
  // the site's numbers (::marker): numbered list, indent = text position
  if (numbered) {
    const indent = r2(B(li0).x - B(r).x);
    CSS.push(`${U}{list-style:${li0.cs.listStyleType || 'decimal'} outside !important;padding-left:${indent}px !important}${L}{display:list-item !important;list-style:inherit !important}${L}::marker{font-family:${li0.marker.fontFamily || li0.cs.fontFamily};font-size:${li0.marker.fontSize || li0.cs.fontSize};color:${li0.marker.color || li0.cs.color};font-weight:${li0.marker.fontWeight || li0.cs.fontWeight}}`);
    if (mr) { const mli = rec('m', li0.k); if (mli) mob(`${U}{padding-left:${r2(B(mli).x - B(mr).x)}px !important}`); }
  }
  if (mli0) mob(`${L}{${liCss(mli0, 'm')}}`);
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
    const cx = Math.abs((b.x - bb.x) - (bb.r - b.r)) < 2, cy = Math.abs((b.y - bb.y) - (bb.b - b.b)) < 2;
    CSS.push(`#${e.id}{${[...visualCss(box.cs), 'box-sizing:border-box', `display:flex;align-items:${cy ? 'center' : 'flex-start'};justify-content:${cx ? 'center' : 'flex-start'}`].join(';')}}`);
    pairCss('#' + e.id, 'padding', fluidPad(box.k)); pairCss('#' + e.id, 'width', fluidOf(box.k, (x) => B(x).w)); pairCss('#' + e.id, 'height', fluidOf(box.k, (x) => B(x).h));
  }
  return e;
}

const POPUP = (id) => 'hl_main_popup-' + id.replace(/[^A-Za-z0-9]/g, '').slice(0, 20).padEnd(10, 'x');
const linkFix = (u) => { for (const [from, to] of Object.entries(cfg.links || {})) if (String(u || '').includes(from)) return to; return u; };
function buttonOverride(r) {
  const label = textOf(r).replace(/\s+/g, ' ').trim();
  const o = (cfg.buttons || {})[label]; if (!o) return null;
  const t = o.type || (o.url ? 'url' : 'none');
  if (t === 'next-step') return { action: 'go-to-next-funnel-step' };
  if (t === 'url') return { action: 'url', url: o.url, newTab: !!o.newTab };
  if (t === 'scroll-to-element') return { action: 'scroll-to-element', target: o.target };
  if (t === 'click-to-call') return { action: 'click-to-call', tel: o.tel };
  if (t === 'click-to-mail') return { action: 'click-to-mail', mail: o.mail };
  return { action: 'none' };
}
function action(r) {
  const ov = buttonOverride(r); if (ov) return ov;
  // data-commande opens the site's <dialog id="commande">; data-faq="<id>" opens <dialog id="<id>">
  if (r.attrs['data-commande'] !== undefined) return { action: 'openPopup', popupId: POPUP('commande') };
  if (r.attrs['data-faq']) return { action: 'openPopup', popupId: POPUP(r.attrs['data-faq']) };
  // config "links": {"#commencer": "next-step"} → the funnel's next step (the order page)
  if (r.attrs.href && linkFix(r.attrs.href) === 'next-step') return { action: 'go-to-next-funnel-step' };
  if (r.attrs.href) { const u = linkFix(r.attrs.href); if (u === '#' || deadLink(u)) return { action: 'none' }; if (u.startsWith('#')) return { action: 'scroll-to-element', target: u.slice(1) }; if (u.startsWith('tel:')) return { action: 'click-to-call', tel: u.slice(4) }; if (u.startsWith('mailto:')) return { action: 'click-to-mail', mail: u.slice(7) }; return { action: 'url', url: absUrl(u) }; }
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
  if (a.action === 'go-to-next-funnel-step') e.extra.saleAction = { value: 'go-to-next-funnel-step' };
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
  CSS.push(`${Bt}{${[...visualCss(c, { noBackground: !c.backgroundImage }), 'box-sizing:border-box', 'width:100%', 'max-width:100%', `text-align:${c.textAlign || 'center'}`, 'display:block'].join(';')}}#${e.id} .main-heading-group{display:block}#${e.id} .main-heading-button{line-height:${lhRatio(c)};white-space:${singleLine(r) ? 'nowrap' : (c.whiteSpace || 'normal')};font-style:${c.fontStyle || 'normal'}}#${e.id} .button-icon-start,#${e.id} .button-icon-end{display:none}`);
  if (mr && visible(mr)) mob(`#${e.id} .main-heading-button{white-space:${singleLine(mr) ? 'nowrap' : (mr.cs.whiteSpace || 'normal')}}${Bt}{width:100%}#${e.id} .main-heading-button{line-height:${lhRatio(mr.cs)}}`);
  pairCss(`#${e.id} .main-heading-button`, 'font-size', fluidFont(r), ' !important');
  // icon (or thumbnail) at the start / end of the button: the site's SVG as ::before / ::after of the native label
  const ic = iconOf(r);
  if (ic && typeof ic === 'object') {
    const sb = B(ic.svg), tb = textBoxes(r)[0];
    const gap = tb ? Math.max(0, ic.side === 'end' ? sb.x - (tb[0] + tb[2]) : tb[0] - (sb.x + sb.w)) : 8;
    const ps = ic.side === 'end' ? 'after' : 'before';
    CSS.push(`#${e.id} .main-heading-button{display:inline-flex;align-items:center;column-gap:${r2(gap)}px;vertical-align:middle}#${e.id} .main-heading-button::${ps}{content:'';flex:none;width:${r2(sb.w)}px;height:${r2(sb.h)}px;background:${dataUrl(svgCode(ic.svg))} center/contain no-repeat}`);
  }
  // a height the site declares (h-[52px], no vertical padding): the same height, label in the middle
  const dh = (x) => (x && /^[\d.]+px$/.test(x.dh || '') ? n(x.dh) : 0);
  const centred = (x) => /flex|grid/.test(x.cs.display || '') && /center/.test((x.cs.justifyContent || '') + (x.cs.placeItems || '') + (x.cs.alignItems || ''));
  if (dh(r)) CSS.push(`${Bt}{min-height:${dh(r)}px;display:flex !important;align-items:center;justify-content:${centred(r) ? 'center' : 'flex-start'}}`);
  if (mr && visible(mr) && dh(mr) !== dh(r)) mob(`${Bt}{min-height:${dh(mr)}px;display:flex !important;align-items:center}`);
  if (centred(r) && /center/.test(r.cs.justifyContent || '')) CSS.push(`${Bt}{text-align:center}`);
  return e;
}

// composite clickable element (card): the card as native blocks + a transparent native button covering it
function overlayButton(r, colId) {
  const e = P.make('button', 'overlay');
  e.extra.text = { value: textOf(r).replace(/\s+/g, ' ').trim().slice(0, 120) };
  const a = action(r);
  e.extra.action = { value: a.action }; if (a.action === 'go-to-next-funnel-step') e.extra.saleAction = { value: 'go-to-next-funnel-step' }; e.extra.popupId = { value: a.popupId || '' };
  if (a.action === 'url') e.extra.visitWebsite = { value: { url: a.url, newTab: r.attrs.target === '_blank' } };
  if (a.action === 'scroll-to-element') e.extra.scrollToElement = { value: a.target };
  if (a.action === 'click-to-call') e.extra.phoneNumber = { value: a.tel };
  if (a.action === 'click-to-mail') e.extra.emailAddress = { value: a.mail };
  // transparent in its own settings too (the GHL editor does not apply all the Custom CSS: its label would show over the card)
  Object.assign(e.styles, { color: { value: 'var(--transparent)' }, secondaryColor: { value: 'var(--transparent)' }, iconColor: { value: 'var(--transparent)' }, textShadow: { value: 'none' }, boxShadow: { value: 'none' }, backgroundColor: { value: 'var(--transparent)' }, borderWidth: { value: '0px' }, borderStyle: { value: 'none' }, paddingTop: G.px(0), paddingBottom: G.px(0), paddingLeft: G.px(0), paddingRight: G.px(0) });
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
    const measured = b.y - (prev ? prev.b : cont.y);
    // the space the site declares (margins, collapsed in normal flow; + the gap in a flex/grid column), not the
    // measured distance — used when it explains the measure; otherwise (flattened wrappers) the measure, rounded
    const pa = r.p && rec(v, r.p), flexish = !!pa && /flex|grid/.test(pa.cs.display || '');
    const pmb = prev ? n(prev.rec.cs.marginBottom) : 0, cmt = n(r.cs.marginTop);
    const sameParent = prev && prev.rec.p === r.p;
    const declared = flexish ? pmb + cmt + (sameParent ? n(pa.cs.rowGap) : 0) : Math.max(pmb, cmt);
    const mt = Math.abs(declared - measured) <= 3 ? r2(declared) : Math.abs(measured) < 1 ? 0 : Math.round(measured);
    const left = r2(b.x - cont.x), w = r2(b.w);
    out.push({ ...it, mt, left, w, full: Math.abs(w - cont.w) < 1.5 && Math.abs(left) < 1 });
    prev = { ...b, rec: r };
  }
  // the last block's bottom margin (a small note with margin-bottom:13px before the section's padding): kept when
  // it explains the space left under it in its box, like the margins between blocks
  if (prev && out.length && cont.b !== undefined) {
    const left = cont.b - prev.b, mb = n(prev.rec.cs.marginBottom);
    if (mb > 0.5 && Math.abs(left - mb) <= 3) out[out.length - 1].mb = r2(mb);
  }
  return out;
}
function verticalRules(colId, items, cont, v, other, tab) {
  const L = placeVertically(items, cont, v, colId);
  // the same items in the other view (spacing between them = a fluid value from phone to computer)
  const O = {}; if (other) for (const it of placeVertically(items, other.cont, other.v, colId)) O[it.id] = it;
  const T = {}; if (tab) for (const it of placeVertically(items, tab.cont, 't', colId)) T[it.id] = it;
  const R = [];
  for (const it of L) {
    const sel = '#' + it.id;
    const o2 = O[it.id];
    const D = v === 'd' ? it.mt : o2?.mt, M = v === 'm' ? it.mt : o2?.mt;
    const mt = fluid(D ?? M, M ?? D, VT ? (T[it.id] ? T[it.id].mt : null) : undefined)[v];
    const o = ['margin-top:' + mt + ' !important'];
    if (it.mb || o2?.mb) o.push('margin-bottom:' + fluid(v === 'd' ? it.mb || 0 : o2?.mb || 0, v === 'm' ? it.mb || 0 : o2?.mb || 0)[v] + ' !important');
    if (!it.full) {
      // placement by intent, never a measured offset: centred → auto margins; flush right → auto left margin;
      // otherwise flush left. Width: the site's max-width, its content size, or a share of the column (%).
      const gapR = r2(cont.w - it.left - it.w);
      const centred = Math.abs(it.left - gapR) < 2, right = !centred && Math.abs(gapR) < 1.5;
      const rr = rec(v, it.k), x = rr.cs, mw = /px$/.test(x.maxWidth || '') ? n(x.maxWidth) : 0;
      const pct = r2(it.w / cont.w * 100) + '%';
      const pa = rr.p && rec(v, rr.p), flexItem = !!pa && /flex/.test(pa.cs.display || '') && !/column/.test(pa.cs.flexDirection || '');
      // a width the site declares in px (lg:w-[560px]): that width, never wider than the column
      const dw = /^[\d.]+px$/.test(rr.dw || '') ? n(rr.dw) : 0;
      if (dw && Math.abs(dw - it.w) < 2) o.push('width:' + r2(dw) + 'px !important', 'max-width:100% !important');
      else if (mw && Math.abs(mw - it.w) < 2) o.push('width:100% !important', 'max-width:' + r2(mw) + 'px !important');
      else if (flexItem && it.kind === 'row') o.push('width:100% !important', 'max-width:' + r2(it.w) + 'px !important'); // a box as wide as its content
      else if (it.kind === 'text') {
        o.push(singleLine(rr) ? 'width:' + r2(it.w + 1) + 'px !important' : 'width:100% !important', 'max-width:100% !important');
        if (singleLine(rr)) R.push((v === 'd' ? `@media (min-width:${BP + 1}px){` : '') + `${sel} :is(h1,h2,h3,h4,h5,h6,p){white-space:nowrap !important}` + (v === 'd' ? '}' : ''));
      }
      else if (it.kind === 'list' || it.kind === 'button') o.push('width:' + r2(it.w + 1) + 'px !important', 'max-width:100% !important');
      else if (it.kind === 'svg') o.push('width:' + it.w + 'px !important', 'max-width:100% !important'); // icon: its own size
      else o.push('width:' + pct + ' !important', 'max-width:100% !important');
      const offset = !centred && !right && it.left > 1.5 ? r2(it.left / cont.w * 100) + '%' : '0';
      o.push('margin-left:' + (centred || right ? 'auto' : offset) + ' !important', 'margin-right:' + (centred ? 'auto' : '0') + ' !important');
    }
    else {
      // the site's max-width stays (the box may grow at other widths), placed where the site's margins put it
      const fr = rec(v, it.k), fx = fr.cs, fmw = /px$/.test(fx.maxWidth || '') ? n(fx.maxWidth) : 0, au = fr.mAuto || '';
      o.push('margin-left:' + (au.includes('l') ? 'auto' : '0') + ' !important', 'margin-right:' + (au.includes('r') ? 'auto' : '0') + ' !important', 'width:100% !important');
      if (fmw) o.push('max-width:' + r2(fmw) + 'px !important');
    }
    if (it.kind === 'text' && !it.full) o.push('align-self:flex-start');
    R.push(sel + '{' + o.join(';') + '}');
  }
  // elements hidden in this view
  for (const it of items) { const r = rec(v, it.k); if (!visible(r)) R.push(hideRule(v, '#' + it.id)); }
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
  if (lineCount > 1) {
    // an inline text over several lines: its box runs from the first line's glyphs to the last line's; the line
    // boxes add half the leading above and below (a 2-line <strong> at 28 px lines: 46 px box, 56 px of lines)
    const glyph = n(r.cs.fontSize) * 1.15, lines = Math.max(1, Math.round((b.h - glyph) / l) + 1);
    const half = (l - (b.h - (lines - 1) * l)) / 2;
    if (lines > 1 && half > 0 && half < l / 2) { const y = b.y - half; return { ...b, y, h: lines * l, b: y + lines * l }; }
    return b;
  }
  if (l <= b.h) return b;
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
    // children shown on computers, plus those shown on phones only (mobile buttons, a phone-only line), in the
    // site's order; a phone-only child is built from the phone layout and hidden on computers
    const dk = flowKids(box, 'd');
    const mb = rec('m', box.k);
    const mOnly = mb && visible(mb) ? flowKids(mb, 'm').filter((c) => !dk.some((d) => d.k === c.k) && !shownOn('d', c.k)) : [];
    const all = [...dk.map((c) => ({ c })), ...mOnly.map((c) => ({ c, mobile: true }))].sort((a, b) => keyCmp(a.c.k, b.c.k));
    for (let i = 0; i < all.length; i++) {
      const { c, mobile } = all[i];
      // questions that fold (<details>/<summary>) one after the other: one native GHL FAQ block
      if (!mobile && c.tag === 'details') {
        const group = [c]; while (all[i + 1] && !all[i + 1].mobile && all[i + 1].c.tag === 'details') group.push(all[++i].c);
        const e = faqEl(group); for (const d of group) MAP[d.k] = e.id;
        push(e, c.k, 'faq', (v) => { const bs = group.map((d) => rec(v, d.k)).filter(visible).map(B); const x = Math.min(...bs.map((b) => b.x)), y = Math.min(...bs.map((b) => b.y)), rr = Math.max(...bs.map((b) => b.r)), bb = Math.max(...bs.map((b) => b.b)); return { x, y, w: rr - x, h: bb - y, r: rr, b: bb }; });
        continue;
      }
      if (!mobile) { element(c); continue; }
      const swapped = !SWAP; if (swapped) swapView('m');
      element(rec('d', c.k));
      if (swapped) swapView('d');
    }
  };
  const element = (c) => {
    if (/^(input|select|textarea)$/.test(c.tag) && !inForm(c)) { const e = controlEl(c); MAP[c.k] = e.id; push(e, c.k, 'code'); return; }
    if (c.tag === 'svg') { const e = svgEl(c); MAP[c.k] = e.id; push(e, c.k, 'svg'); return; }
    if (c.attrs.role === 'img' && c.kids.some((x) => x.el)) { const e = capturedImage(c); if (e) { MAP[c.k] = e.id; push(e, c.k, 'image'); } return; }
    if (c.tag === 'img') { const e = imageEl(c); MAP[c.k] = e.id; push(e, c.k, 'image'); return; }
    if (c.attrs['data-ghl-form']) { const e = formEl(c); MAP[c.k] = e.id; push(e, c.k, 'form'); return; }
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
  // a section laid out as a row (a photo next to a text, side by side): one GHL row with a column per child,
  // not its children stacked — the column keeps the section's background and padding
  if (opts.section && horizontal(r, 'd')) {
    const row = nestedRow(r, { bare: true });
    push(row, r.k, 'row', (v) => contentBox(rec(v, r.k)));
  } else visit(r);
  col.child = items.map((i) => i.id);
  // absolute elements with content (tags, badges): placed absolutely in the column, from the nearer edge
  // (top or bottom: a tail under a bubble stays glued to the bubble's bottom when GHL's height differs)
  for (const a of absKids(r, 'd')) {
    if (!textOf(a).trim() && !svgKids(a).length) continue; // decoration: handled by decorations()
    if (a.attrs['data-fermer'] !== undefined) continue;
    // an illustration laid over others (layers of a split picture): a captured image, placed like the rest
    const shot = a.attrs.role === 'img' && a.kids.some((x) => x.el);
    const e = shot ? capturedImage(a, { abs: true }) : isButton(a) ? buttonEl(a) : isText(a) ? textEl(a) : iconBox(a) ? svgEl(svgKids(a)[0], a) : null;
    if (!e) { notes.push(`Absolute element not converted: ${a.tag}.${a.cls}`); continue; }
    MAP[a.k] = e.id; col.child.push(e.id); ALL.push(e);
    for (const v of ['d', 'm']) { const ar = rec(v, a.k), rr = rec(v, r.k); if (!visible(ar) || !rr) continue; const ab = B(ar), rb = B(rr); const cx = Math.abs(ab.x + ab.w / 2 - (rb.x + rb.w / 2)) < 2; const oneLine = !shot && singleLine(ar); (v === 'd' ? CSS : CSSM).push(`${oneLine ? `#${e.id} :is(h1,h2,h3,h4,h5,h6,p){white-space:nowrap !important}` : ''}#${e.id}{position:absolute !important;${cx ? 'left:50%;transform:translateX(-50%)' : `left:${r2((ab.x - rb.x) / rb.w * 100)}%`};${ab.y + ab.h / 2 > rb.y + rb.h / 2 ? `bottom:${r2(rb.y + rb.h - (ab.y + ab.h))}px;top:auto` : `top:${r2(ab.y - rb.y)}px`};width:${oneLine ? 'max-content' : r2(ab.w + (shot ? 0 : 1)) + 'px'};max-width:none !important;margin:0 !important;z-index:${ar.cs.zIndex && ar.cs.zIndex !== 'auto' ? ar.cs.zIndex : 2}}${shot ? `#${e.id} img{width:100% !important;height:auto !important;aspect-ratio:${r2(ab.w)}/${r2(ab.h)}}` : ''}`); }
    CSS.push(`#${col.id}{position:relative}`);
  }
  // clickable card: content + covering button
  if (isClick(r) && !isButton(r)) { const z = overlayButton(r, col.id); col.child.push(z.id); ALL.push(z); }
  for (const it of items) ALL.push(it.el);
  // desktop / mobile placement
  for (const v of ['d', 'm']) {
    const rr = rec(v, r.k); if (!rr || !visible(rr)) continue;
    const ct = contentBox(rr);
    // content held at the bottom / in the middle of the box on the site (flex alignment): same in the column
    const va = vAlign(rr);
    const ov = v === 'd' ? 'm' : 'd', orr = rec(ov, r.k);
    const trr = VT && v === 'd' ? rec('t', r.k) : null;
    const R = verticalRules(col.id, items, ct, v, orr && visible(orr) && horizontal(orr, ov) === horizontal(rr, v) ? { v: ov, cont: contentBox(orr) } : null, trr && visible(trr) && horizontal(trr, 't') === horizontal(rr, v) ? { cont: contentBox(trr) } : null);
    // the box changes direction in this view (column on desktop, row on mobile): so does the GHL column
    if (horizontal(rr, v) && !horizontal(r, 'd')) {
      const x = rr.cs;
      R.push(`#${col.id}>.inner{flex-direction:row !important;flex-wrap:${x.flexWrap || 'nowrap'} !important;align-items:${x.alignItems || 'flex-start'} !important;justify-content:${x.justifyContent || 'flex-start'} !important;column-gap:${x.columnGap || '0px'};row-gap:${x.rowGap || '0px'}}`);
      for (const it of items) { const ir = rec(v, it.k); R.push(`#${it.id}{margin:0 !important;width:${ir && visible(ir) ? r2(B(ir).w + 1) + 'px' : 'auto'} !important;max-width:100% !important;flex:0 1 auto}`); }
    }
    if (va) {
      R.push('#' + col.id + '{display:flex !important;flex-direction:column !important}#' + col.id + '>.inner{flex:1 1 auto !important;display:flex !important;flex-direction:column !important;justify-content:' + va + ' !important}');
      const first = items.find((it) => visible(rec(v, it.k))); if (first) R.push('#' + first.id + '{margin-top:0 !important}');
    }
    // content spread over the box (flex column, justify-content: space-between — menu at the top, title at the
    // bottom): spread the same way, the site's gap as the smallest space
    const shown = items.filter((it) => visible(rec(v, it.k)));
    // rules found on the computer layout only hold there: the phone layout has its own heights
    const only = (css) => (v === 'd' ? `@media (min-width:${BP + 1}px){${css}}` : css);
    if (/flex/.test(rr.cs.display || '') && /column/.test(rr.cs.flexDirection || '') && /space-between/.test(rr.cs.justifyContent || '') && shown.length > 1) {
      R.push(only('#' + col.id + '{display:flex !important;flex-direction:column !important}#' + col.id + '>.inner{flex:1 1 auto !important;display:flex !important;flex-direction:column !important;justify-content:space-between !important;row-gap:' + (rr.cs.rowGap && rr.cs.rowGap !== 'normal' ? rr.cs.rowGap : '0px') + ' !important}'));
      for (const it of shown) R.push(only('#' + it.id + '{margin-top:0 !important}'));
    }
    // an item that fills the height of this box on the site (h-full): it fills it here too
    const ch = ct.b - ct.y;
    // (only when this box has a height of its own — a minimum or a share of the screen — to fill)
    if (shown.length === 1 && ch > 0 && (siteMin(rr) || rr.vh)) {
      const it = shown[0], ir = rec(v, it.k);
      if (Math.abs(B(ir).h - ch) < 2 && B(ir).h > 100) {
        R.push(only('#' + col.id + '>.inner{display:flex !important;flex-direction:column !important}#' + it.id + '{flex:1 1 auto !important}'));
        if (it.kind === 'row') R.push(only('#' + it.id + '{display:flex !important;flex-direction:column !important}#' + it.id + '>.inner{flex:1 1 auto !important;display:flex !important}'));
      }
    }
    (v === 'd' ? CSS : CSSM).push(...R);
  }
  return items;
}

/** vertical position of a box's content set by flex alignment on the site (center / flex-end), or null */
function vAlign(rr) {
  const x = rr.cs; if (!/flex/.test(x.display || '')) return null;
  const a = /column/.test(x.flexDirection || '') ? justifyOf(x.justifyContent) : alignOf(x.alignItems);
  return a === 'center' || a === 'flex-end' ? a : null;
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
  // empty space above or below the content (content pushed to the bottom by flex-end counts too)
  const bottom = Math.max(...kids.map((k) => B(k).b + n(k.cs.marginBottom)));
  const top = Math.min(...kids.map((k) => B(k).y - n(k.cs.marginTop)));
  const inner = B(rr).h - borders(rr.cs).t - borders(rr.cs).b - pad(rr.cs).t - pad(rr.cs).b;
  return inner - (bottom - top) > 2;
}
/** the site box is shorter than its content (a 330 px card holding 354 px, a column as tall as the photo next to
 *  it): the content overflows it on the site — GHL would grow the box, so the height is kept */
function shorterThanContent(rr, v) {
  const kids = flowKids(rr, v); if (!kids.length) return false;
  const bottom = Math.max(...kids.map((k) => B(k).b + n(k.cs.marginBottom))), top = Math.min(...kids.map((k) => B(k).y - n(k.cs.marginTop)));
  const inner = B(rr).h - borders(rr.cs).t - borders(rr.cs).b - pad(rr.cs).t - pad(rr.cs).b;
  return bottom - top - inner > 2;
}
/** min-height declared by the site in px (0 if none) */
const siteMin = (rr) => (/px$/.test(rr.cs.minHeight || '') ? r2(n(rr.cs.minHeight)) : 0);
/** padding of a site box, fluid side by side (phone value → computer value) */
function fluidPad(k) {
  const d = rec('d', k), m = rec('m', k);
  const pd = d && visible(d) ? pad(d.cs) : null, pm = m && visible(m) ? pad(m.cs) : null;
  const P2 = pd || pm, Q = pm || pd, tr = VT ? rec('t', k) : null, pt = tr && visible(tr) ? pad(tr.cs) : null;
  const sides = ['t', 'r', 'b', 'l'].map((x) => fluid(P2[x], Q[x], VT ? (pt ? pt[x] : null) : undefined));
  return { d: sides.map((y) => y.d).join(' '), m: sides.map((y) => y.m).join(' ') };
}
/** stretched by its parent (grid / flex with align-items stretch): the row's own stretch gives it its height */
// a box with no content in the flow, only a photo laid out as its background (gallery tile, card photo)
const photoOnly = (rr, v) => !flowKids(rr, v).length && absKids(rr, v).some((a) => decoImg(a, v));
// stretched to the height of a sibling on the same line that has content (a lone cell, or cells that are all
// photos, take their height from nothing: their own height is the site's)
const stretched = (rr, v) => {
  const pa = rr.p && rec(v, rr.p);
  if (!pa || !/flex|grid/.test(pa.cs.display || '') || alignOf(pa.cs.alignItems) !== 'stretch' || /column/.test(pa.cs.flexDirection || '')) return false;
  const b = B(rr);
  return flowKids(pa, v).some((s) => s !== rr && B(s).y < b.b - 1 && B(s).b > b.y + 1 && !photoOnly(s, v));
};
/** minimum height: the one the site declares, or — for a box taller than its content that nothing stretches
 *  (fixed height) — its height, fluid from phone to computer. Otherwise none: the content gives the height. */
function fluidMin(k) {
  const get = (rr, v) => (siteMin(rr) || (tallerThanContent(rr, v) && !stretched(rr, v) && (flowKids(rr, v).length || photoOnly(rr, v) || emptyBox(rr) || layered(rr, v)) ? r2(B(rr).h) : 0));
  return fluidOf(k, get) || ZERO;
}
// a scene of layers (only absolutely placed content: a split illustration): nothing in the flow gives it a height
const layered = (rr, v) => !flowKids(rr, v).length && absKids(rr, v).length > 0;
// a box that holds nothing (a 1 px rule, a coloured block): its height is the site's
const emptyBox = (rr) => !rr.kids.some((c) => c.el || (c.text && c.text.trim()));
/** visuals, padding, height of a site box applied to a GHL column (desktop + mobile) */
function boxStyle(id, r) {
  const padding = fluidPad(r.k), minH = fluidMin(r.k);
  // GHL puts a 100 px drop placeholder in an empty column: not part of the page
  if (emptyBox(r)) CSS.push(`#${id} .empty-slot{display:none !important}`);
  for (const v of ['d', 'm']) {
    const rr = rec(v, r.k); if (!rr || !visible(rr)) { if (v === 'm' && rr) CSSM.push('#' + id + '{display:none !important}'); continue; }
    // a box as tall as the screen on the site (100vh hero): the same share of the screen, never below its own minimum
    const mh = rr.vh ? `max(${minH[v]}, ${rr.vh}svh)` : minH[v];
    const o = [...visualCss(rr.cs), 'box-sizing:border-box', 'padding:' + padding[v] + ' !important', 'min-height:' + mh];
    // the content overflows the box (as on the site): its blocks keep their size instead of shrinking to fit
    const over = shorterThanContent(rr, v);
    if (over) o.push('height:' + r2(B(rr).h) + 'px !important', 'overflow:visible');
    if (over) (v === 'd' ? CSS : CSSM).push('#' + id + '>.inner>*{flex-shrink:0 !important}');
    // a minimum height: the content area fills it, so the site's alignment (content at the bottom of a
    // 580 px band) applies to the whole height
    const fillCss = `#${id}{display:flex !important;flex-direction:column !important}#${id}>.inner{flex:1 1 auto !important}`;
    const fill = mh !== '0px' && mh !== '0' ? (v === 'd' ? `@media (min-width:${BP + 1}px){${fillCss}}` : fillCss) : '';
    (v === 'd' ? CSS : CSSM).push('#' + id + '{' + o.join(';') + '}#' + id + '>.inner{min-height:0}' + fill);
  }
}
function decorations(id, r) {
  const slots = ['::before', '::after'];
  // layers of either view (a gradient shown on phones only is a layer too), in the site's order
  const isDeco = (a, v) => !textOf(a, v).trim() && !svgKids(a).length;
  const rm = rec('m', r.k);
  const order = (k) => r.kids.findIndex((c) => c.el === k);
  const keys = [...new Set([...absKids(r, 'd').filter((a) => isDeco(a, 'd')), ...(rm ? absKids(rm, 'm').filter((a) => isDeco(a, 'm')) : [])].map((a) => a.k))].sort((a, b) => order(a) - order(b));
  const deco = keys.map((k) => rec('d', k) || rec('m', k));
  const shownIn = (k) => ['d', 'm'].filter((v) => visible(rec(v, k)));
  const ps = [];
  if (r.before) ps.push(['before', r.before]);
  if (r.after) ps.push(['after', r.after]);
  const freeSlots = slots.filter((s) => !ps.some(([p]) => '::' + p === s));
  for (const [p, st] of ps) CSS.push(pseudoCss(`#${id}::${p}`, st));
  // two layers never visible at the same width (desktop-only gradient, phone-only gradient) share a slot
  const groups = [];
  for (const d of deco) {
    const vs = shownIn(d.k);
    const g = groups.find((x) => !x.some((m) => shownIn(m.k).some((v) => vs.includes(v))));
    if (g) g.push(d);
    else if (groups.length < freeSlots.length) groups.push([d]);
    else notes.push(`Extra decoration dropped (no free pseudo-element): ${d.tag}.${d.cls} in ${r.tag}.${r.cls}`);
  }
  groups.forEach((g, i) => {
    const sel = `#${id}${freeSlots[i]}`;
    for (const v of ['d', 'm']) {
      const rr = rec(v, r.k); if (!rr) continue;
      const m = g.find((x) => visible(rec(v, x.k)));
      if (!m) { if (v === 'm') mob(`${sel}{display:none}`); else CSS.push(hideRule('d', sel)); continue; }
      // another layer of the slot in the other view: its look is reset first
      const reset = g.length > 1 && v === 'm' ? 'background:none;border:0;box-shadow:none;border-radius:0;opacity:1;filter:none;' : '';
      (v === 'd' ? CSS : CSSM).push(decorCss(sel, rec(v, m.k), B(rr), v).replace('{', '{' + reset));
    }
  });
  // a layer under the content (z-index < 0) is only drawn above the box's own background inside a stacking
  // context: the site isolates the box (isolation:isolate), so does the copy
  const under = deco.some((d) => n(d.cs.zIndex) < 0) || ps.some(([, st]) => n(st.zIndex) < 0);
  if (deco.length || ps.length) CSS.push(`#${id}{position:relative;${under ? 'isolation:isolate;' : ''}${r.cs.overflow === 'hidden' || r.cs.overflowX === 'hidden' ? 'overflow:hidden;' : ''}}#${id}>.inner{position:relative;z-index:1}`);
}

/** Nested row for box `c`: one column per child if it is horizontal, otherwise a single column. */
function nestedRow(c, { bare = false } = {}) {
  const row = mkRow(c.cls.split(' ')[0] || c.tag);
  ALL.push(row);
  if (!horizontal(c)) {
    const col = columnFor(c);
    row.child = [col.id];
    placeRow(row, c, [{ col, k: c.k }], true);
    return row;
  }
  // horizontal box: the box's visuals on the row, one column per child (bare: the box already has them —
  // a section laid out as a row, whose column holds its background and padding)
  if (bare) CSS.push(`#${row.id}{padding:0 !important;margin:0 !important;background:none !important;border:0 !important;box-shadow:none !important;width:100% !important}`);
  else { boxStyle(row.id, c); decorations(row.id, c); }
  const kids = flowKids(c, 'd');
  const cell = (k) => {
    if (isButton(k) || isText(k) || k.tag === 'svg' || isList(k) || iconBox(k) || k.tag === 'img') {
      const col = mkCol(null, 'cell');
      const e = k.tag === 'svg' ? svgEl(k) : iconBox(k) ? svgEl(svgKids(k)[0], k) : isButton(k) ? buttonEl(k) : isList(k) ? listEl(k) : k.tag === 'img' ? imageEl(k) : textEl(k);
      MAP[iconBox(k) ? svgKids(k)[0].k : k.k] = e.id; col.child = [e.id]; ALL.push(col, e);
      CSS.push(`#${col.id}{padding:0 !important}#${e.id}{margin:0 !important}`);
      if (isButton(k)) CSS.push(`#${e.id}_btn{width:100% !important}`);
      if (k.tag === 'svg' || iconBox(k)) CSS.push(`#${col.id}>.inner{align-items:flex-start}`);
      return { col, k: k.k };
    }
    // a cell that is itself a row of boxes (Services | Navigation | Contact): a nested row in the cell, so its
    // children stay side by side instead of being stacked
    if (horizontal(k) && !hasVis(k) && !absKids(k, 'd').length) {
      const col = mkCol(null, 'cell');
      const inner = nestedRow(k);
      MAP[k.k] = inner.id; col.child = [inner.id]; ALL.push(col);
      CSS.push(`#${col.id}{padding:0 !important}#${col.id}>.inner{display:block !important}#${inner.id}{width:100% !important;margin:0 !important;max-width:none !important}`);
      return { col, k: k.k };
    }
    return { col: columnFor(k), k: k.k };
  };
  // cells shown on computers, plus those shown on phones only (round phone / menu buttons), in the site's order;
  // a phone-only cell is built from the phone layout and hidden on computers
  const mc = rec('m', c.k);
  const mOnly = mc && visible(mc) && !SWAP ? flowKids(mc, 'm').filter((x) => !kids.some((d) => d.k === x.k) && !shownOn('d', x.k)) : [];
  const cols = [...kids.map((k) => ({ k })), ...mOnly.map((k) => ({ k, mobile: true }))].sort((a, b) => keyCmp(a.k.k, b.k.k)).map(({ k, mobile }) => {
    if (!mobile) return cell(k);
    swapView('m'); const x = cell(rec('d', k.k)); swapView('d');
    CSS.push(hideRule('d', '#' + x.col.id));
    return x;
  });
  row.child = cols.map((x) => x.col.id);
  placeRow(row, c, cols, false);
  // a link made of several pieces side by side (pill + arrow): one transparent button over the whole row, with
  // the link's action (a column laid over the others, out of the flow)
  if (isClick(c) && !isButton(c)) {
    const zc = mkCol(null, 'link');
    const z = overlayButton(c, zc.id);
    zc.child = [z.id]; row.child.push(zc.id); ALL.push(zc, z);
    CSS.push(`#${row.id}{position:relative}#${zc.id}{position:absolute !important;inset:0;width:auto !important;max-width:none !important;margin:0 !important;padding:0 !important;z-index:5}`);
  }
  return row;
}
/** Row CSS, by intent: the site's direction, justification, alignment and gaps (fluid from phone to computer);
 *  cells sized like the site's tracks (shares of the width) or by their content — never a measured offset. */
function rowGaps(c, cols) {
  // gap of a view: the site's declared gap, otherwise the space measured between two cells of a line / two lines
  const one = (v) => {
    const rc = rec(v, c.k); if (!rc || !visible(rc)) return null;
    const kids = cols.map((x) => rec(v, x.k)).filter(visible);
    const L = visualLines(kids, v);
    const line = L.find((l) => l.items.length > 1);
    const col = line ? r2(B(line.items[1]).x - B(line.items[0]).r) : 0;
    const row = L.length > 1 ? r2(L[1].y - L[0].b) : 0;
    const cg = rc.cs.columnGap && rc.cs.columnGap !== 'normal' ? n(rc.cs.columnGap) : null, rg = rc.cs.rowGap && rc.cs.rowGap !== 'normal' ? n(rc.cs.rowGap) : null;
    return { col: cg ?? col, row: rg ?? row, lines: L, rc };
  };
  return { d: one('d'), m: one('m'), t: VT ? one('t') : undefined };
}
function placeRow(row, c, cols, single) {
  const G2 = single ? null : rowGaps(c, cols);
  const both = (key) => { const a = G2.d?.[key], b = G2.m?.[key]; return fluid(a ?? b ?? 0, b ?? a ?? 0, G2.t === undefined ? undefined : G2.t ? G2.t[key] : null); };
  for (const v of ['d', 'm']) {
    const rc = rec(v, c.k); if (!rc || !visible(rc)) { if (v === 'm' && rc) mob('#' + row.id + '{display:none !important}'); continue; }
    const R = v === 'd' ? CSS : CSSM;
    if (single) {
      // single-column row = the box itself (its width and position in its parent: via the vertical rules)
      R.push('#' + row.id + '{width:100%}#' + row.id + '>.inner{display:block}#' + cols[0].col.id + '{width:100% !important}');
      continue;
    }
    const x = rc.cs, ct = contentBox(rc), Wc = ct.r - ct.x;
    const kids = cols.map((it) => ({ ...it, r: rec(v, it.k) })).filter((it) => visible(it.r));
    // a cell hidden at this width (a paragraph shown on computers only): out of the row, not an empty gap
    for (const it of cols) if (!visible(rec(v, it.k))) R.push(hideRule(v, '#' + it.col.id));
    const L = G2[v].lines;
    const stacked = L.length > 1 && L.every((li) => li.items.length === 1);
    const grid = /grid/.test(x.display || '');
    // grid with a cell over several tracks (a large card next to two stacked ones): the site's grid as is,
    // its columns in fr shares, its rows, each cell on its own tracks
    const span = (q) => /span\s*([2-9]|\d\d)/.test(q || '');
    if (grid && kids.some((it) => span(it.r.cs.gridRow) || span(it.r.cs.gridColumn))) {
      const tracks = (t) => String(t || 'none').split(' ').filter(Boolean);
      const rows = tracks(x.gridTemplateRows);
      // rows that share a height set on the grid (lg:h-[680px] → 330px 330px): fr shares of that height
      const rowsCss = /^[\d.]+px$/.test(rows[0] || '') && rows.every((t) => t === rows[0]) ? `repeat(${rows.length},minmax(0,1fr))` : rows.join(' ');
      const gridH = rows.length > 1 && /^[\d.]+px$/.test(rows[0] || '') ? `;height:${r2(B(rc).h - pad(x).t - pad(x).b)}px` : '';
      // desktop rules kept to desktop widths: the phone layout (another grid, or a stack) does not inherit them
      const wrap = (css) => (v === 'd' ? `@media (min-width:${BP + 1}px){${css}}` : css);
      R.push(wrap(`#${row.id}>.inner{display:grid !important;grid-template-columns:${fluidTracks(rc)} !important;grid-template-rows:${rowsCss} !important;column-gap:${both('col')[v]} !important;row-gap:${both('row')[v]} !important;width:100%;padding:0${gridH}}`));
      for (const it of kids) R.push(wrap(`#${it.col.id}{grid-row:${it.r.cs.gridRow || 'auto'} !important;grid-column:${it.r.cs.gridColumn || 'auto'} !important;width:auto !important;max-width:none !important;min-width:0;margin:0 !important;min-height:0 !important;height:auto !important}`));
      continue;
    }
    // free composition: cells pulled over their neighbour by a negative left margin (a collage, cards laid on a
    // photo). The site's row as is: one line, each cell at its declared size and margins (the design's own
    // offsets, not measured positions); kept to the width where the site does it
    if (!grid && !/column/.test(x.flexDirection || '') && kids.some((it) => n(it.r.cs.marginLeft) < 0)) {
      const wrap = (css) => (v === 'd' ? `@media (min-width:${BP + 1}px){${css}}` : css);
      R.push(wrap(`#${row.id}>.inner{display:flex !important;flex-direction:row !important;flex-wrap:nowrap !important;justify-content:${justifyOf(x.justifyContent)} !important;align-items:${alignOf(x.alignItems || 'flex-start')} !important;column-gap:${x.columnGap && x.columnGap !== 'normal' ? x.columnGap : '0px'} !important;row-gap:0 !important;width:100%;padding:0}`));
      for (const it of kids) {
        const cs = it.r.cs, w = /^[\d.]+px$/.test(it.r.dw || '') ? it.r.dw : r2(B(it.r).w) + 'px';
        R.push(wrap(`#${it.col.id}{flex:0 0 auto !important;width:${w} !important;max-width:none !important;min-width:0;margin:${cs.marginTop || '0px'} ${cs.marginRight || '0px'} ${cs.marginBottom || '0px'} ${cs.marginLeft || '0px'} !important;position:relative;z-index:${cs.zIndex && cs.zIndex !== 'auto' ? cs.zIndex : 'auto'}}`));
      }
      continue;
    }
    const spaced = /space-between/.test(x.justifyContent || '') && !grid;
    // the gap in the "space-between" direction is free; otherwise the site's gap, fluid
    const colGap = spaced && (!x.columnGap || x.columnGap === 'normal') ? '0px' : both('col')[v], rowGap = both('row')[v];
    R.push('#' + row.id + '>.inner{display:flex !important;flex-direction:' + (stacked ? 'column' : 'row') + ' !important;flex-wrap:' + (stacked || (!grid && !/^wrap/.test(x.flexWrap || '') && L.length === 1) ? 'nowrap' : 'wrap') + ' !important;'
      + 'justify-content:' + (stacked ? 'flex-start' : justifyOf(x.justifyContent)) + ' !important;align-items:' + (stacked ? alignOf(grid ? 'stretch' : x.alignItems) : alignOf(x.alignItems)) + ' !important;'
      + 'column-gap:' + colGap + ' !important;row-gap:' + rowGap + ' !important;width:100%;padding:0}');
    // row that scrolls horizontally on the site (carousel): a single scrolling line, snapping on each cell
    if (/auto|scroll/.test(x.overflowX || '') || /\s(auto|scroll)$/.test(x.overflow || '')) R.push('#' + row.id + '>.inner{flex-wrap:nowrap !important;overflow-x:auto;scroll-snap-type:x mandatory;scrollbar-width:none;-webkit-overflow-scrolling:touch}#' + row.id + '>.inner::-webkit-scrollbar{display:none}' + cols.map((it) => '#' + it.col.id).join(',') + '{flex:none !important;scroll-snap-align:start}');
    for (const li of L) {
      const items = li.items, nI = items.length;
      const bx = items.map(lineBox);
      const lead = r2(bx[0].x - ct.x), trail = r2(ct.r - bx[nI - 1].r);
      const full = Math.abs(lead) < 2 && Math.abs(trail) < 2;
      // cells that share the width like the site's tracks: grid, or flex children that grow
      const shares = !stacked && full && (grid || items.some((it) => n(it.cs.flexGrow) > 0)) && nI > 1;
      const sum = bx.reduce((a, b) => a + b.w, 0);
      items.forEach((it, i) => {
        const k = kids.find((kk) => kk.r === it); if (!k) return;
        const o = ['flex:' + (shares ? '0 0 auto' : '0 1 auto') + ' !important', 'max-width:100% !important', 'margin:0 !important'];
        if (shares) o.push('min-width:0'); // grid track; a content-sized cell never shrinks below its longest word (like the site)
        if (shares) o.push('width:calc((100% - ' + (nI - 1) + ' * ' + colGap + ' - 0.5px) * ' + Math.round(bx[i].w / sum * 10000) / 10000 + ') !important');
        else if (stacked) {
          o.push(Math.abs(bx[i].w - Wc) < 2 ? 'width:100% !important' : 'width:' + r2(bx[i].w + 1) + 'px !important');
          // a narrower cell in a stacked row is placed by intent: centred (margin:auto on the site, or equal
          // space on both sides), flush right, or flush left
          if (Math.abs(bx[i].w - Wc) >= 2) {
            const gl = bx[i].x - ct.x, gr = ct.r - bx[i].r, au = it.mAuto || '';
            if ((au.includes('l') && au.includes('r')) || Math.abs(gl - gr) < 2) o.push('margin-left:auto !important', 'margin-right:auto !important');
            else if (au.includes('l') || Math.abs(gr) < 1.5) o.push('margin-left:auto !important');
          }
        }
        else if (nI === 1 && Math.abs(bx[i].w - Wc) < 2) o.push('width:100% !important'); // alone on a full line (wrapped grid cell)
        else {
          o.push('width:' + r2(bx[i].w + 1) + 'px !important'); // its content width; flex-shrink narrows it
          // a one-line label at its measured width: one line here too (a slightly wider font rendering would wrap it)
          if (isText(it) && singleLine(it)) R.push((v === 'd' ? `@media (min-width:${BP + 1}px){` : '') + `#${k.col.id} :is(h1,h2,h3,h4,h5,h6,p){white-space:nowrap !important}` + (v === 'd' ? '}' : ''));
        }
        // the site's own max-width on the cell's element (a heading limited to 560 px…)
        const mw = /px$/.test(it.cs.maxWidth || '') ? n(it.cs.maxWidth) : 0;
        if (mw) o.push('max-width:' + r2(mw) + 'px !important');
        // the cell's own sizing on the site, when it says so (it holds at every width, not only at the measured one):
        // a declared width (px, changing at the site's breakpoints, or a % of the row), a cell that grows into the
        // free space (flex-1), a cell that never shrinks (shrink-0)
        if (!stacked && nI > 1) {
          if (/%$/.test(it.dw || '') && !grid) o.push('width:' + it.dw + ' !important', 'flex:0 0 auto !important');
          else if (/^[\d.]+px$/.test(it.dw || '')) { const wv = fluidOf(it.k, (x) => (/^[\d.]+px$/.test(x.dw || '') ? n(x.dw) : B(x).w)); if (wv) o.push('width:' + wv[v] + ' !important'); }
          else if (n(it.cs.flexGrow) > 0 && !shares) o.push('flex:' + n(it.cs.flexGrow) + ' 1 0% !important', 'width:auto !important', 'min-width:0');
          if (it.cs.flexShrink === '0') o.push('flex-shrink:0 !important');
          else if (/min-w-0/.test(it.cls) || n(it.cs.minWidth) === 0 && it.cs.minWidth === '0px') o.push('min-width:0');
        }
        R.push('#' + k.col.id + '{' + o.join(';') + '}');
      });
    }
  }
}

// ——— Images, "captured" image (HTML illustration declared role=img), Custom Code ———
const illustrations = {};
function imageEl(r) {
  const url = (cfg.images || {})[imageKey(r.attrs.src)] || (/^data:/.test(r.attrs.src || '') ? (notes.push('Image embedded in the HTML not uploaded yet: run "upload", "upload --merge", then "convert" again.'), '') : absUrl(r.attrs.src || ''));
  const e = G.image(P, url, { alt: r.attrs.alt || '', height: B(r).h, fit: r.cs.objectFit || 'fill' });
  CSS.push('#' + e.id + '{' + visualCss(r.cs).join(';') + '}');
  // height by intent: a height set on the site (cover/contain with a ratio that is not the photo's) → that
  // height, fluid from phone to computer; otherwise the photo keeps its proportions at every width
  const fixed = (x) => { const b2 = B(x), nat = r.natural; return !!nat && /cover|contain/.test(x.cs.objectFit || '') && Math.abs(b2.w / b2.h - nat[0] / nat[1]) > 0.02 * (nat[0] / nat[1]); };
  const mr = rec('m', r.k), d = B(r), mv = mr && visible(mr) ? mr : null;
  const fit = r.cs.objectFit || 'cover';
  if (fixed(r) || (mv && fixed(mv))) { CSS.push('#' + e.id + ' img{width:100% !important;object-fit:' + fit + '}'); pairCss('#' + e.id + ' img', 'height', fluidOf(r.k, (x) => B(x).h), ' !important'); }
  else CSS.push('#' + e.id + ' img{width:100% !important;height:auto !important;aspect-ratio:' + r2(d.w) + '/' + r2(d.h) + ';object-fit:' + fit + '}');
  return e;
}
function cssSelector(k) {
  if (k.startsWith('#')) { const [id, ...p] = k.split('.'); return [id, ...p.map((i) => `:nth-child(${+i + 1})`)].join(' > '); }
  return ['body', ...k.split('.').slice(1).map((i) => `:nth-child(${+i + 1})`)].join(' > ');
}
function capturedImage(r, opt = {}) {
  const key = 'native/capture-' + r.k.replace(/[^\w]/g, '_') + '.png';
  illustrations[key] = { selector: cssSelector(r.k), k: r.k };
  const url = (cfg.images || {})[key];
  if (!url) { notes.push(`Illustration ${r.attrs['aria-label'] || r.cls}: screenshot still to upload (images step).`); }
  const b = B(r), mr = rec('m', r.k);
  const e = G.image(P, url || 'https://stcdn.leadconnectorhq.com/funnel/img/video.png', { alt: r.attrs['aria-label'] || '', height: b.h, width: b.w, fit: 'fill' });
  CSS.push(`#${e.id} img{${['borderTopLeftRadius'].map(() => r.cs.borderTopLeftRadius ? `border-radius:${r.cs.borderTopLeftRadius} ${r.cs.borderTopRightRadius} ${r.cs.borderBottomRightRadius} ${r.cs.borderBottomLeftRadius}` : '').join('')};${r.cs.boxShadow ? 'box-shadow:' + r.cs.boxShadow : ''}}`);
  // phone: the illustration keeps its proportions (a fixed height with a fluid width stretches it)
  if (mr && visible(mr) && !opt.abs) mob(`#${e.id}{width:100% !important;max-width:${r2(B(mr).w)}px !important;margin-left:auto !important;margin-right:auto !important}#${e.id} img{width:100% !important;height:auto !important;aspect-ratio:${r2(B(mr).w)}/${r2(B(mr).h)}}`);
  return e;
}
const inForm = (r) => { for (let x = r; x; x = x.p && rec('d', x.p)) if (x.tag === 'form') return true; return false; };
/** The site's CSS as a list of { media, sel, body } (top-level and inside @media) */
function siteRules() {
  const out = [];
  const parse = (txt, media) => {
    let i = 0;
    while (i < txt.length) {
      const o = txt.indexOf('{', i); if (o < 0) break;
      const head = txt.slice(i, o).replace(/\/\*[\s\S]*?\*\//g, '').trim();
      let depth = 1, j = o + 1; while (j < txt.length && depth) { if (txt[j] === '{') depth++; else if (txt[j] === '}') depth--; j++; }
      const inner = txt.slice(o + 1, j - 1);
      if (/^@media/.test(head)) parse(inner, head); else if (!/^@/.test(head)) out.push({ media, sel: head, body: inner.trim() });
      i = j;
    }
  };
  for (const c of cap.css) parse(String(c.text || '').replace(/\/\*[\s\S]*?\*\//g, ''), null);
  return out;
}
const RULES = siteRules();
const wrapMedia = (r, css) => (r.media ? r.media + '{' + css + '}' : css);
function controlEl(r) {
  const e = P.make('custom-code', 'control');
  const a = r.attrs || {};
  const attrs = Object.entries(a).filter(([k]) => k !== 'style').map(([k, v]) => (v === '' ? k : k + '="' + String(v).replace(/"/g, '&quot;') + '"')).join(' ');
  const cls = (r.cls || '').trim();
  const html = r.tag === 'input' ? '<input ' + attrs + (cls ? ' class="' + cls + '"' : '') + '>' : '<' + r.tag + ' ' + attrs + (cls ? ' class="' + cls + '"' : '') + '>' + (r.html || '') + '</' + r.tag + '>';
  // the site's rules for this control: its tag (input[type=range]…), its id, its classes — only the selectors that name it
  const names = [r.tag, ...(a.id ? ['#' + a.id] : []), ...cls.split(/\s+/).filter(Boolean).map((c) => '.' + c)];
  const own = RULES.filter((x) => x.sel.split(',').some((s) => names.some((nm) => new RegExp('(^|[\\s>+~])' + nm.replace(/[.#[\]]/g, '\\$&') + '(?![\\w-])').test(s.trim())))).filter((x) => !/(^|[\s>+~])(body|html|\*)/.test(x.sel));
  const css = own.map((x) => wrapMedia(x, x.sel + '{' + x.body + '}')).join('\n');
  const vars = [...new Set([...css.matchAll(/var\((--[\w-]+)/g)].map((m) => m[1]))];
  const rootDecl = RULES.filter((x) => /^:root$|^html$/.test(x.sel.trim()) && !x.media).map((x) => x.body).join(';');
  const decl = vars.map((v) => { const m = new RegExp(v.replace(/[-]/g, '\\-') + '\\s*:\\s*([^;]+)').exec(rootDecl); return m ? v + ':' + m[1].trim() : ''; }).filter(Boolean).join(';');
  // the site's margins around the control are the block's own spacing (placed like any block): none inside;
  // alone in its block, an inline control would sit on a text line (taller than itself): a block
  e.extra.customCode = { value: '<style>' + (decl ? '#' + e.id + '{' + decl + '}' : '') + css + '#' + e.id + ' :is(input,select,textarea){margin:0 !important' + (/^inline/.test(r.cs.display || 'inline') ? ';display:block' : '') + '}</style>' + html };
  CSS.push('#' + e.id + '{' + visualCss(r.cs).join(';') + '}');
  notes.push('Custom Code (no native block can hold a form control): ' + r.tag + (a.type ? '[' + a.type + ']' : '') + (a.id ? ' #' + a.id : '') + '.');
  return e;
}
// <div data-ghl-form="<form id>"> on the site (give it the form's height): GHL's native Form block showing that form
// of THIS sub-account. Preferred over an iframe of the form: iOS Safari lays a framed form out wider than the
// window (the form is cut on iPhone). Its look: config "formCss" (GHL styles its forms by id with !important).
const nativeForms = [];
function formEl(r) {
  const id = String(r.attrs['data-ghl-form']).trim();
  const e = P.make('form', 'form');
  e.extra.formId = { value: id };
  e.extra.customClass = { value: ['dtg-form'] };
  e.styles.paddingLeft = G.px(0); e.styles.paddingRight = G.px(0);
  nativeForms.push({ el: e.id, form: id });
  if (!nativeForms.slice(0, -1).some((x) => x.form === id)) notes.push(`Native form ${id} (data-ghl-form): it must be a form of this sub-account (form ids differ between sub-accounts; "clone" maps them).`);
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
/** left / right edges of the content of a desktop box (its leaf elements: texts, images, icons, links) */
function leafExtent(k) {
  let l = Infinity, rr = -Infinity;
  const walk = (key) => {
    const x = VD.tree[key]; if (!x || !visible(x) || x.cs.position === 'fixed') return;
    const kids = x.kids.filter((c) => c.el);
    if (!kids.length || /^(img|svg|a|button)$/.test(x.tag)) { const b = B(x); if (b.w && b.h) { l = Math.min(l, b.x); rr = Math.max(rr, b.r); } return; }
    for (const c of kids) walk(c.el);
  };
  walk(k);
  return [l, rr];
}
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
    const b = B(rr);
    (v === 'd' ? CSS : CSSM).push(`#${s.id}{${[...visualCss(rr.cs, { noBackground: true }), 'box-sizing:border-box'].join(';')}}#${col.id}{padding:${fluidPad(r.k)[v]} !important;box-sizing:border-box;min-height:${rr.vh ? `max(${fluidMin(r.k)[v]}, ${rr.vh}svh)` : fluidMin(r.k)[v]}}${rr.vh || fluidMin(r.k)[v] !== '0px' ? `${v === 'd' ? `@media (min-width:${BP + 1}px){` : ''}#${col.id}{display:flex !important;flex-direction:column !important}#${col.id}>.inner{flex:1 1 auto !important}${v === 'd' ? '}' : ''}` : ''}`);
    // site block narrower than the screen (e.g. a 760 px centred <main>): centred column, same max width
    const Vw = v === 'd' ? VD.width : VM.width;
    if (b.w < Vw - 2) {
      const mw = /px$/.test(rr.cs.maxWidth || '') ? n(rr.cs.maxWidth) : r2(b.w);
      const centred = Math.abs(b.x - (Vw - b.r)) < 2;
      (v === 'd' ? CSS : CSSM).push(`#${col.id}{max-width:${mw}px !important;margin-left:${centred ? 'auto' : r2(b.x / Vw * 100) + '%'} !important;margin-right:${centred ? 'auto' : '0'} !important}`);
    }
  }
  // screens wider than the capture (1920): content kept at its width and centred on the site (a centred
  // container) → the column's side padding grows with the screen, the section background stays full width
  const wd = cap.wide?.ext?.[r.k], dd = visible(VD.tree[r.k]) ? leafExtent(r.k) : null;
  if (wd && dd && isFinite(wd[0]) && isFinite(dd[0])) {
    const extra = (cap.wide.width - VD.width) / 2;
    const sameW = Math.abs((wd[1] - wd[0]) - (dd[1] - dd[0])) <= 4, centred = Math.abs(wd[0] - (dd[0] + extra)) <= 4;
    if (sameW && centred && extra > 0) {
      const p = pad(VD.tree[r.k].cs);
      CSS.push(`@media (min-width:${VD.width + 1}px){#${col.id}{padding-left:calc(50% - ${VD.width / 2}px + ${p.l}px) !important;padding-right:calc(50% - ${VD.width / 2}px + ${p.r}px) !important}}`);
    }
  }
  if (VD.tree[r.k] && !visible(VD.tree[r.k]) && VM.tree[r.k] && visible(VM.tree[r.k])) s.extra.visibility = { value: { hideDesktop: true, hideTablet: true, hideMobile: false } }; // tablet keeps the desktop layout
  // desktop-only section (a variant replaces it on phones): native "hide on mobile" setting
  else if (VD.tree[r.k] && visible(VD.tree[r.k]) && VM.tree[r.k] && !visible(VM.tree[r.k])) s.extra.visibility = { value: { hideDesktop: false, hideTablet: false, hideMobile: true } };
  decorations(s.id, r);
  const mobileOnly = visible(rec('d', r.k)) ? null : 'm';
  if (mobileOnly) swapView('m');
  fillColumn(col, r, { section: true });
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
// site key order (b.0.3.10 after b.0.3.9)
function keyCmp(a, b) { const x = a.split('.'), y = b.split('.'); for (let i = 0; i < Math.min(x.length, y.length); i++) { if (x[i] === y[i]) continue; const p = Number(x[i]), q = Number(y[i]); return !isNaN(p) && !isNaN(q) ? p - q : (x[i] < y[i] ? -1 : 1); } return x.length - y.length; }
// something of this element (itself or a descendant) is shown in view v
function shownOn(v, k) { const r = rec(v, k); if (!r) return false; if (visible(r)) return true; return r.kids.some((c) => c.el && shownOn(v, c.el)); }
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

// ——— Loose text in a flex / grid box (an image + its label "Agitation"): an anonymous box on the site, a real
//     text record here (in every view), so it becomes a native text block instead of being dropped ———
for (const V of [VD, VM, VT, ...VB]) {
  if (!V) continue;
  const T = V.tree;
  const TEXT_PROPS = ['color', 'fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'lineHeight', 'letterSpacing', 'textTransform', 'textAlign', 'whiteSpace', 'textDecorationLine'];
  for (const r of Object.values(T)) {
    if (!/flex|grid/.test(r.cs.display || '') || !r.kids.some((c) => c.el) || !r.kids.some((c) => c.text !== undefined && c.text.trim())) continue;
    if (inlineOnly(r) && isText(r)) continue; // a text laid out in flex: already one text block
    r.kids = r.kids.map((c, i) => {
      if (c.text === undefined || !c.text.trim()) return c;
      const k = r.k + '~t' + i;
      const cs = { display: 'block' }; for (const p of TEXT_PROPS) if (r.cs[p] !== undefined) cs[p] = r.cs[p];
      T[k] = { k, p: r.k, tag: 'span', cls: 'text', box: c.box, cs, attrs: {}, kids: [{ text: c.text.trim(), box: c.box }], txt: [], html: esc(c.text.trim()) };
      return { el: k };
    });
  }
}

// ——— Free compositions on phones (a collage of tiles, cards laid on a photo): a design made for computers only
//     falls apart when its cells are stacked one per line. The block that holds it keeps its computer layout on
//     phones (its mobile measures become its desktop ones), scaled down to the width of the screen ———
const SCALED = []; // { k, w: desktop width, side: space left around it on a 390 px phone }
{
  const sectionKeys = new Set(VD.tree.b.kids.filter((c) => c.el).map((c) => c.el));
  const within = (k, top) => { for (let x = k; x; x = VD.tree[x]?.p) if (x === top) return true; return false; };
  for (const r of Object.values(VD.tree)) {
    if (!/flex/.test(r.cs.display || '') || /column/.test(r.cs.flexDirection || '')) continue;
    if (!r.kids.some((c) => c.el && VD.tree[c.el] && n(VD.tree[c.el].cs.marginLeft) < 0)) continue;
    // the highest ancestor as wide as the composition (the collage with its other rows of tiles), below the section
    let top = r;
    for (let x = VD.tree[r.p]; x && !sectionKeys.has(x.k) && x.k !== 'b' && Math.abs(B(x).w - B(r).w) < 2; x = VD.tree[x.p]) top = x;
    const mt = VM.tree[top.k];
    if (!mt || !visible(mt) || SCALED.some((s) => within(top.k, s.k))) continue;
    const parentM = VM.tree[mt.p];
    const room = parentM ? contentBox(parentM).r - contentBox(parentM).x : VM.width - 40;
    if (B(top).w <= room) continue; // it fits the phone as it is
    const dx = mt.box[0] - top.box[0], dy = mt.box[1] - top.box[1];
    // the phone measures around it follow: what came after the stacked version moves by the difference of
    // height (the zoom gives the real height at display), its ancestors grow by it
    const oldBottom = mt.box[1] + mt.box[3], delta = top.box[3] - mt.box[3];
    const ancestors = new Set(); for (let x = mt.p; x; x = VM.tree[x]?.p) ancestors.add(x);
    for (const [k, m] of Object.entries(VM.tree)) {
      if (within(k, top.k) || !m.box) continue;
      if (ancestors.has(k)) m.box = [m.box[0], m.box[1], m.box[2], m.box[3] + delta];
      else if (m.box[1] >= oldBottom - 1) m.box = [m.box[0], m.box[1] + delta, m.box[2], m.box[3]];
      for (const c of m.kids || []) if (c.box && c.box[1] >= oldBottom - 1 && !ancestors.has(k)) c.box = [c.box[0], c.box[1] + delta, c.box[2], c.box[3]];
    }
    for (const [k, d] of Object.entries(VD.tree)) {
      if (!within(k, top.k)) continue;
      const copy = JSON.parse(JSON.stringify(d));
      copy.box = [d.box[0] + dx, d.box[1] + dy, d.box[2], d.box[3]];
      if (k === top.k) copy.p = mt.p;
      VM.tree[k] = copy;
    }
    SCALED.push({ k: top.k, w: r2(B(top).w), side: VM.width - room });
  }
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
// phones: a button wider than the room its box leaves (a label kept on one line by a design made for computers)
// takes the room and its label may wrap — never wider than the screen
for (const [k, id] of Object.entries(MAP)) {
  if (!/^button-/.test(id)) continue;
  const m = VM.tree[k], pm = m && VM.tree[m.p];
  if (!m || !visible(m) || !pm) continue;
  let room = contentBox(pm).r;
  for (let x = pm; x && x.k !== 'b'; x = VM.tree[x.p]) room = Math.min(room, contentBox(x).r);
  if (B(m).r > room + 1) mob(`#${id}{width:100% !important;max-width:100% !important}#${id}_btn{width:100% !important}#${id} .main-heading-button{white-space:normal !important}`);
}
// the scaled compositions: computer width, centred, zoomed to the room the screen leaves (per 10 px of width)
for (const s of SCALED) {
  const id = MAP[s.k]; if (!id) continue;
  mob(`#${id}{width:${s.w}px !important;max-width:none !important;min-width:0 !important;margin-left:auto !important;margin-right:auto !important;flex:0 0 auto !important}`);
  for (let w = 320; w < 768; w += 10) {
    const z = Math.min(1, Math.floor((w - s.side) / s.w * 1000) / 1000);
    mob(`@media (min-width:${w}px) and (max-width:${w + 9.98}px){#${id}{zoom:${z}}}`);
  }
  notes.push(`Phone: the composition ${id} keeps its computer layout, scaled to the screen width (it fell apart when stacked).`);
}

// site fonts: @font-face copied, files in the Media library (like the code mode)
const siteCss = cap.css.map((c) => c.text.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, (all, q, u) => { if (/^(data:|#)/.test(u)) return all; const abs = new URL(u, c.href || cap.url).href; const key = 'code/' + path.basename(new URL(abs).pathname); return `url(${(cfg.images || {})[key] || abs})`; })).join('\n');
const fontFaces = siteCss.match(/@font-face\s*\{[^}]*\}/g) || [];
const fontsInMedia = fontFaces.length && fontFaces.every((f) => /files\.leadconnectorhq\.com|filesafe|storage\.googleapis/.test(f));
if (!fontsInMedia && fontFaces.length) notes.push('Site fonts not in the Media library yet (run the "upload" step, then "upload --merge" and "convert" again): falling back to Google Fonts.');

// element visible on desktop and hidden on phones on the site (e.g. a nav bar button):
// hidden in GHL too, whatever path created it (row cell, column, block)
for (const [k, id] of Object.entries(MAP)) { const d = VD.tree[k], m = VM.tree[k]; if (d && m && visible(d) && !visible(m)) CSSM.push(hideRule('m', `#${id}`)); }
// config "hug": names (data-pencil-name / id / first class) of boxes that must hug their content (a speech bubble
// around a word) instead of keeping the px width measured on the site — fonts render a little differently elsewhere
if (Array.isArray(cfg.hug) && cfg.hug.length) for (const [k, id] of Object.entries(MAP)) {
  for (const [v, T] of [['d', VD.tree], ['m', VM.tree]]) {
    const r = T[k]; if (!r || !visible(r)) continue;
    const names = [r.attrs && r.attrs['data-pencil-name'], r.attrs && r.attrs.id, (r.cls || '').split(' ')[0]].filter(Boolean);
    if (!names.some((x) => cfg.hug.includes(x))) continue;
    const bw = B(r).w, q = pad(r.cs), iw = bw - q.l - q.r - 2 * n(r.cs.borderLeftWidth); // floor of 90 %: the GHL editor measures max-content as ~0
    (v === 'd' ? CSS : CSSM).push(`#${id}{width:max-content !important;min-width:${r2(bw * 0.9)}px !important;max-width:none !important;flex:0 0 auto !important}#${id} > .inner,#${id} > .inner > *{width:max-content !important;min-width:${r2(iw * 0.9)}px !important;max-width:none !important}#${id} :is(h1,h2,h3,h4,h5,h6,p){white-space:nowrap !important;min-width:${r2(iw * 0.9)}px}`);
  }
}
const body = G.pageBody(P, { fonts: { headline: headingFamily, content: bodyFamily }, colors: [], textColor: VD.tree.b.cs.color, background: VD.background });
const g = body.pageData.general.general;
if (fontsInMedia) { g.fontsToLoad = []; g.fontsToLoadForPreview = []; body.pageData.fontsForPreview = []; }
const DW = cfg.designWidth;
g.pageStyles = [
  '/* Site fonts */', ...(fontsInMedia ? fontFaces : []),
  '/* GHL scaling neutralised */',
  `body{background:${VD.background};${(() => { const q = pad(VD.tree.b.cs); return `padding:${q.t}px ${q.r}px ${q.b}px ${q.l}px`; })()}}`,
  '.c-section .inner,.c-row .inner{box-sizing:border-box}',
  '/* Values that change at the breakpoints of the site */', ...stepCss(),
  '/* Placement and visuals (desktop) */', ...P.css, ...CSS,
  `/* Mobile */`, `@media (max-width:${BP}px){`, '.c-section .c-row{padding-left:0 !important;padding-right:0 !important}', `body{${(() => { const q = pad(VM.tree.b.cs); return `padding:${q.t}px ${q.r}px ${q.b}px ${q.l}px`; })()}}`, ...CSSM, '}',
  // design drawn at a fixed width (config "designWidth"): between phone and that width, the whole page is
  // scaled in 32 px steps (composition kept as is, nothing overflows)
  ...(DW ? ['/* Scaling between phone and design width */', ...(() => { const o = []; for (let w = BP + 1; w < DW; w += 32) { const z = (w / DW).toFixed(4); o.push(`@media (min-width:${w}px){body{zoom:${z};width:100% !important;min-width:0 !important}html{overflow-x:hidden}}`); } o.push(`@media (min-width:${DW}px){body{zoom:1;width:auto !important}}`);
    // (an explicit width:100% on the zoomed body: Chrome lays it out at screen / zoom, so once zoomed it fills the
    // screen exactly — without it the page is laid out at the screen width and shrinks, leaving a strip on the right)
    // wider than the design: full-width backgrounds, content centred on the design width
    o.push(`@media (min-width:${DW + 1}px){${P.sections.map((x) => `#${x.id}>.inner`).join(',')}{max-width:${DW}px !important;margin-left:auto !important;margin-right:auto !important}}`); return o; })()] : []),
  // phone design drawn at one width (config "mobileDesignWidth", e.g. 390): on every phone the page is that
  // design scaled to the screen (4 px steps), so what is centred at 390 stays centred at 360, 430…
  ...(cfg.mobileDesignWidth ? ['/* Scaling of the phone design: the page is the phone mockup, zoomed to the screen width (1 px steps; later min-width rules win) */', ...(() => { const MW = cfg.mobileDesignWidth, o = [`@media (max-width:${BP}.98px){body{width:${MW}px !important;min-width:0 !important}html{overflow-x:hidden}}`]; for (let w = 300; w <= BP; w++) o.push(`@media (min-width:${w}px) and (max-width:${BP}.98px){body{zoom:${+(w / MW).toFixed(4)}}}`); return o; })()] : []),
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
for (const sct of body.pageData.sections) for (const e of sct.elements) if (e.extra?.text?.value) e.extra.text.value = e.extra.text.value.replace(/href="#([^"]+)"/g, (all, id) => (bySiteId[id] ? `href="#${bySiteId[id]}"` : all));
for (const sct of body.pageData.sections) for (const e of sct.elements) { const t = e.extra?.scrollToElement?.value; if (t && bySiteId[t]) e.extra.scrollToElement.value = bySiteId[t]; else if (t) notes.push(`Anchor "#${t}": no site element has this id (button without target).`); }
const inlineScripts = cap.scripts.filter((s) => !s.src && s.type !== 'application/ld+json' && s.text.trim());
// a site script that drives elements of the page (a bar that shows on scroll, a slider message): carried over
// when every element it reaches exists in GHL — the site's ids / classes are rewritten to the GHL ids, the rules
// of the classes it toggles (.show) are ported to the Custom CSS. Scripts that drive popups are not needed.
const ported = [], dropped = [];
const isCtl = (r) => r && /^(input|select|textarea)$/.test(r.tag);
const TEXTMETA = /^(heading|paragraph|sub-heading)-/;
const target = (g) => (TEXTMETA.test(g) ? "(document.querySelector('#" + g + " :is(h1,h2,h3,h4,h5,h6,p)')||document.getElementById('" + g + "'))" : "document.getElementById('" + g + "')");
for (const s of inlineScripts) {
  if (/showModal|<dialog|\.close\(\)/.test(s.text)) continue; // the native popups do this
  let js = s.text, ok = true;
  const cssOut = [];
  const siteSelOf = {}; // site selector → GHL id
  js = js.replace(/document\.getElementById\(\s*(['"])([^'"]+)\1\s*\)/g, (all, q, id) => {
    const r = Object.values(VD.tree).find((x) => x.attrs?.id === id);
    if (isCtl(r)) return all; // the control keeps its id inside its Custom Code
    const g = r && MAP[r.k]; if (!g) { ok = false; return all; }
    siteSelOf['#' + id] = g; if (r.cls) for (const c of r.cls.split(/\s+/).filter(Boolean)) siteSelOf['.' + c] = siteSelOf['.' + c] || g;
    return target(g);
  });
  js = js.replace(/document\.querySelector\(\s*(['"])([.#][\w-]+)\1\s*\)/g, (all, q, sel) => {
    const r = Object.values(VD.tree).find((x) => (sel[0] === '#' ? x.attrs?.id === sel.slice(1) : (' ' + x.cls + ' ').includes(' ' + sel.slice(1) + ' ')));
    if (isCtl(r)) return all;
    const g = r && MAP[r.k]; if (!g) { ok = false; return all; }
    siteSelOf[sel] = g; return target(g);
  });
  if (!ok) { dropped.push(s.text.slice(0, 60)); continue; }
  // classes the script toggles on those elements: their rules, rewritten to the GHL ids
  const toggled = [...js.matchAll(/classList\.(?:toggle|add|remove)\(\s*(['"])([\w-]+)\1/g)].map((m) => m[2]);
  for (const [site, g] of Object.entries(siteSelOf)) {
    const switched = RULES.some((x) => x.sel.split(',').some((one) => toggled.some((c) => one.trim() === site + '.' + c)));
    if (!switched) continue;
    const esc2 = site.replace(/[.#]/g, '\\$&');
    for (const x of RULES) for (const one of x.sel.split(',').map((t) => t.trim())) {
      const m = new RegExp('^' + esc2 + '((?:\\.[\\w-]+)*)$').exec(one); if (!m) continue;
      const states = m[1].split('.').filter(Boolean);
      if (states.some((c) => !toggled.includes(c))) continue;
      // the element's own rules (not its children's), plus its toggled states
      cssOut.push(wrapMedia(x, '#' + g + states.map((c) => '.' + c).join('') + '{' + x.body.replace(/;?\s*$/, '').split(';').map((d) => d.trim()).filter(Boolean).map((d) => d.replace(/\s*!important\s*$/, '') + ' !important').join(';') + '}'));
    }
  }
  ported.push({ js, css: cssOut });
}
if (ported.length) {
  const last = P.sections[P.sections.length - 1];
  const rowE = last.elements.find((x) => x.id === last.metaData.child[0]);
  const colE = rowE && last.elements.find((x) => x.id === rowE.child[0]);
  const e = P.make('custom-code', 'scripts');
  e.extra.customCode = { value: ported.map((p) => '<script>' + p.js + '</script>').join('\n') };
  if (colE) { colE.child.push(e.id); last.elements.push(e); }
  g.pageStyles += '\n/* Rules of the states the site scripts switch on (ported) */\n' + ported.flatMap((p) => p.css).join('\n');
  notes.push(ported.length + ' site script(s) carried over in one Custom Code block at the end of the page (they drive native blocks: ids rewritten).');
}
// page-specific additions, config "extras": { "css": "file.css", "js": "file.js" } (paths relative to the config).
// "@@siteId" in them = the GHL id of the element that has id="siteId" on the site (any view). The CSS goes to the
// Custom CSS, the script to one Custom Code block at the end of the page. For behaviour GHL blocks don't have
// (animations, sticky columns, measured heights) without touching the native blocks themselves.
if (cfg.extras) {
  const ids = {};
  for (const T of [VD.tree, VM.tree]) for (const r of Object.values(T)) if (r.attrs?.id && MAP[r.k] && !ids[r.attrs.id]) ids[r.attrs.id] = MAP[r.k];
  const missing = new Set();
  const sub = (t) => t.replace(/@@([\w-]+)/g, (all, id) => { if (ids[id]) return ids[id]; missing.add(id); return 'missing-' + id; });
  const rd = (f) => (f ? sub(fs.readFileSync(path.resolve(path.dirname(path.resolve(cfgPath)), f), 'utf8')) : '');
  const css = rd(cfg.extras.css), js = rd(cfg.extras.js);
  if (css) g.pageStyles += '\n/* Extras (config "extras") */\n' + css;
  if (js) {
    const last = P.sections[P.sections.length - 1];
    const rowE = last.elements.find((x) => x.id === last.metaData.child[0]);
    const colE = rowE && last.elements.find((x) => x.id === rowE.child[0]);
    const e = P.make('custom-code', 'extras');
    e.extra.customCode = { value: '<script>' + js + '</script>' };
    if (colE) { colE.child.push(e.id); last.elements.push(e); }
  }
  if (missing.size) notes.push('Extras: no GHL block for the site id(s) ' + [...missing].join(', ') + ' (element merged or not converted).');
}
// config "popups": { "mobile": "sheet", "close": "round", "radius": 16 } — how the native popups look:
//   mobile "sheet": on phones the popup rises from the bottom, full width (GHL centres it with translateX(-50%):
//   reset, or it lands half off-screen; the animation uses "translate", which does not fight that transform);
//   close "round": GHL's close cross drawn as a round button (its own icon is a grey image); radius: corners (px).
if (cfg.popups && popups.length) {
  const o = cfg.popups === true ? { mobile: 'sheet', close: 'round' } : cfg.popups;
  const add = [];
  if (o.radius !== undefined) add.push(`.popup-body.hl_main_popup.hl_main_popup{border-radius:${+o.radius}px !important}`);
  if (o.close === 'round') add.push('.popup-body .closeLPModal{width:32px !important;height:32px !important;border-radius:999px !important;background:color-mix(in srgb,currentColor 7%,transparent) !important;display:flex !important;align-items:center;justify-content:center;cursor:pointer}',
    '.popup-body .closeLPModal:hover{background:color-mix(in srgb,currentColor 12%,transparent) !important}',
    '.popup-body .closeLPModal img{display:none !important}',
    '.popup-body .closeLPModal::after{content:"×";font:300 24px/1 system-ui,sans-serif}');
  if (o.mobile === 'sheet') add.push(`@media (max-width:${BP}.98px){#overlay .popup-body.hl_main_popup{position:fixed !important;left:0 !important;right:0 !important;bottom:0 !important;top:auto !important;margin:0 !important;width:100% !important;max-width:100% !important;border-radius:${o.radius ?? 16}px ${o.radius ?? 16}px 0 0 !important;max-height:92vh;overflow-y:auto;transform:none !important;padding-bottom:env(safe-area-inset-bottom);animation:dtg-sheet-up .3s cubic-bezier(.2,.8,.2,1)}}`,
    '@keyframes dtg-sheet-up{from{translate:0 100%}to{translate:0 0}}', '@media (prefers-reduced-motion:reduce){#overlay .popup-body.hl_main_popup{animation:none}}');
  g.pageStyles += '\n/* Popups (config "popups") */\n' + add.join('\n');
}
// config "formCss": "file.css" — the look of the native forms (data-ghl-form). GHL styles a form with rules like
// ".form-<slug> #_builder-form .form-builder--item input[type=text][class=form-control]{… !important}": a plain
// selector loses even with !important. "@form" in the file becomes a prefix that outranks them
// (":is(#<block id> .dtg-form) #_builder-form"), e.g. "@form input.form-control{border-radius:10px !important}".
if (cfg.formCss) {
  const t = fs.readFileSync(path.resolve(path.dirname(path.resolve(cfgPath)), cfg.formCss), 'utf8');
  if (!nativeForms.length) notes.push('"formCss" is set but the page has no native form (data-ghl-form).');
  else g.pageStyles += '\n/* Native forms (config "formCss") */\n' + t.replace(/@form\b/g, ':is(' + nativeForms.map((x) => '#' + x.el + ' .dtg-form').join(',') + ') #_builder-form');
}
// scroll effects asked in the config (CSS + JS, not GHL's built-in animations): lib/effects.mjs
if (cfg.effects) {
  const fx = effectsCode(cfg.effects === true ? {} : cfg.effects);
  const last = P.sections[P.sections.length - 1];
  const rowE = last.elements.find((x) => x.id === last.metaData.child[0]);
  const colE = rowE && last.elements.find((x) => x.id === rowE.child[0]);
  const e = P.make('custom-code', 'effects');
  e.extra.customCode = { value: '<script>' + fx.js + '</script>' };
  if (colE) { colE.child.push(e.id); last.elements.push(e); CSS.push(`#${e.id}{margin:0 !important;height:0;overflow:hidden}`); }
  g.pageStyles += '\n' + fx.css;
  notes.push('Effects (config "effects"): CSS in the Custom CSS, their script in one Custom Code block at the end of the page (GHL has no native place for a script; its built-in animations are not used).');
}
if (dropped.length) notes.push(dropped.length + ' site script(s) not copied (they reach elements that have no GHL block): ' + dropped.map((t) => '"' + t.replace(/\s+/g, ' ') + '…"').join(', '));

// GHL editor: its mobile mode is a 390 px wide canvas (.previewer) in a wide window, so @media rules see the
// window — the desktop-only rules (hide the phone version…) applied and the phone rules did not: blank page.
// The canvas becomes a size container: the same rules are repeated as @container (only the editor has one),
// and the desktop-only @media rules skip the canvas. The container is NAMED: GHL's own blocks can be containers too,
// and an unnamed query would ask the nearest one (a 400 px column hid its own content).
{
  const block = (css, at) => { // [start, open brace, end] of each top-level block whose head is `at`
    const out = []; let i = 0;
    while ((i = css.indexOf(at, i)) !== -1) {
      const ob = css.indexOf('{', i); let d = 0, j = ob;
      for (; j < css.length; j++) { if (css[j] === '{') d++; else if (css[j] === '}' && --d === 0) break; }
      out.push([i, ob, j]); i = j + 1;
    }
    return out;
  };
  const notCanvas = (inner) => { // top-level rules: each selector gets :not(.previewer *)
    let o = '', i = 0;
    while (i < inner.length) {
      const ob = inner.indexOf('{', i); if (ob === -1) { o += inner.slice(i); break; }
      const head = inner.slice(i, ob); let d = 0, j = ob;
      for (; j < inner.length; j++) { if (inner[j] === '{') d++; else if (inner[j] === '}' && --d === 0) break; }
      const sel = /^\s*@/.test(head) ? head : head.split(',').map((s) => { const m = s.match(/^(.*?)(::?(?:before|after|placeholder|-webkit-scrollbar)[^\s]*)?\s*$/s); return m[1].trim() && !/^\s*(body|html|:root)\b/.test(m[1]) ? m[1].trimEnd() + ':not(.previewer *)' + (m[2] || '') : s; }).join(',');
      o += sel + inner.slice(ob, j + 1); i = j + 1;
    }
    return o;
  };
  let css = g.pageStyles; const add = [];
  for (const at of [`@media (min-width:${BP + 1}px)`]) {
    const bs = block(css, at); let o = '', last = 0;
    for (const [s, ob, e] of bs) { const inner = css.slice(ob + 1, e); o += css.slice(last, s) + at + '{' + notCanvas(inner) + '}'; last = e + 1; add.push(`@container dtg-canvas (min-width:${BP + 1}px){${inner}}`); }
    css = o + css.slice(last);
  }
  for (const at of [`@media (max-width:${BP}px)`, `@media (max-width:${BP}.98px)`]) for (const [, ob, e] of block(css, at)) {
    const inner = css.slice(ob + 1, e).replace(/(^|[}\s])body\{[^}]*\}/g, '$1').replace(/html\{[^}]*\}/g, '');
    if (inner.trim()) add.push(`@container dtg-canvas (max-width:${BP}.98px){${inner}}`);
  }
  g.pageStyles = css + '\n/* GHL editor (its canvas is the container; nothing here applies on the site) */\n.previewer{container:dtg-canvas / inline-size}\n' + add.join('\n');
}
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
