// Figma node tree → HTML "site" for the native pipeline (which measures a real page at 1440 and 390 px).
// Goal: a real, fluid layout — never a page of absolute positions.
//   - auto layout → flexbox (direction, gap, padding, alignment, wrap; children FIXED / HUG / FILL);
//   - frames without auto layout → normal flow by recursive XY-cut: elements that overlap vertically form a
//     row, elements that overlap horizontally form a column, margins come from the measured positions;
//     an element that overlaps others in both directions (a decorative shape behind an image…) is positioned
//     absolutely inside its frame;
//   - sections = direct children of the selected frame, direct children of <body>, id = slug of the layer name;
//   - text → h1 (first text ≥ 64 px), h2 (≥ 40 px), p; style overrides → <strong>/<em>/<span> runs;
//   - "Button…/Btn…/CTA…" layers (or instances of such components) → <a href> holding only the label and at
//     most one icon, which the native converter turns into a native button;
//   - vectors and small vector-only frames → inline SVG (Figma's own SVG render; local geometry as fallback);
//     rectangles / ellipses / lines → small inline SVG (an empty div becomes an oversized GHL row);
//   - phone (Figma files are usually desktop only): general rules in an @media (max-width:767px) block.
import { cssColor, visiblePaints, fillsCss, topImagePaint, textPaintCss, strokeCss, radiusCss, effectsCss, svgPaint } from './paint.mjs';

export const CONTAINER = /^(FRAME|COMPONENT|COMPONENT_SET|INSTANCE|GROUP|SECTION)$/;
export const VECTOR = /^(VECTOR|BOOLEAN_OPERATION|STAR|REGULAR_POLYGON|POLYGON)$/;
const SHAPE = /^(RECTANGLE|ELLIPSE|LINE)$/;
const BTN = /^\s*(button|btn|cta)\b/i;
const BP = 767;

export const slug = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const r2 = (v) => Math.round(v * 100) / 100;
const px = (v) => `${r2(v)}px`;
const kebab = (k) => k.replace(/^webkit/, '-webkit').replace(/[A-Z]/g, (m) => '-' + m.toLowerCase());
const styleStr = (css) => Object.entries(css).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => `${kebab(k)}:${v}`).join(';');
const imp = (decls) => decls.split(';').map((d) => d.trim()).filter(Boolean).map((d) => (d.endsWith('!important') ? d : d + '!important')).join(';');

export const visibleKids = (n) => (n.children || []).filter((k) => k.visible !== false);
export const box = (n) => {
  const b = n.absoluteBoundingBox || {};
  return { x: b.x ?? 0, y: b.y ?? 0, w: b.width ?? n.size?.x ?? 0, h: b.height ?? n.size?.y ?? 0 };
};
const walk = (n, f) => { f(n); visibleKids(n).forEach((k) => walk(k, f)); };
const descendants = (n) => { const out = []; visibleKids(n).forEach((k) => walk(k, (d) => out.push(d))); return out; };
const isAuto = (n) => n.layoutMode === 'HORIZONTAL' || n.layoutMode === 'VERTICAL';
const isText = (n) => n.type === 'TEXT';

/** Small frame/group made only of vector shapes (an icon, a logo mark). */
export function isIconLike(n) {
  if (!CONTAINER.test(n.type)) return false;
  const b = box(n);
  if (Math.max(b.w, b.h) > 96) return false;
  const ds = descendants(n);
  return ds.length > 0 && ds.every((d) => VECTOR.test(d.type) || (SHAPE.test(d.type) && !topImagePaint(d.fills)) || (CONTAINER.test(d.type) && !visiblePaints(d.fills).some((p) => p.type === 'IMAGE')));
}

/** Pre-pass: which nodes need a Figma SVG render, which image fills are used. */
export function collectAssets(roots, ctx) {
  const svgIds = [], imageRefs = new Set();
  const visit = (n) => {
    for (const p of visiblePaints(n.fills)) if (p.type === 'IMAGE' && p.imageRef) imageRefs.add(p.imageRef);
    if (VECTOR.test(n.type) || isIconLike(n)) { svgIds.push(n.id); return; }
    visibleKids(n).forEach(visit);
  };
  roots.forEach(visit);
  void ctx;
  return { svgIds, imageRefs };
}

/** Prefix ids inside an SVG so several inlined SVGs never share a gradient/clip id. */
export function prepareSvg(markup, prefix) {
  let s = markup.replace(/<\?xml[^>]*\?>/g, '').replace(/<!DOCTYPE[^>]*>/gi, '').trim();
  const ids = [...s.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
  for (const id of ids) {
    const nid = `${prefix}-${id}`;
    const e = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    s = s.replace(new RegExp(`id="${e}"`, 'g'), `id="${nid}"`).replace(new RegExp(`url\\(#${e}\\)`, 'g'), `url(#${nid})`).replace(new RegExp(`href="#${e}"`, 'g'), `href="#${nid}"`);
  }
  return s;
}

/**
 * Render the page.
 * opts: { top, mobileTop?, components, componentSets, imageSrc(ref), svgs: Map id→markup, cfg, notes: [] }
 * Returns { body, css, mobileCss, desktopCss, background, fonts: Map family→Set("ital,weight") }.
 */
export function renderPage(opts) {
  const { top, mobileTop, components = {}, componentSets = {}, imageSrc, svgs, cfg = {}, notes = [] } = opts;
  const mobile = [], desktopOnly = [];
  const fonts = new Map();
  const noStack = new Set(), hideMobile = new Set();
  let gid = 0, mobileRules = true;
  const M = (id, decls) => { if (mobileRules && decls) mobile.push(`[data-node-id="${id}"]{${imp(decls)}}`); };
  const sz = (s) => (s >= 80 ? s * 0.5 : s >= 48 ? s * 0.64 : s >= 24 ? s * 0.85 : s);

  // ——— components / buttons ———
  const compNames = (n) => {
    if (n.type !== 'INSTANCE' && n.type !== 'COMPONENT') return [n.name];
    const c = components[n.componentId] || {};
    return [n.name, c.name, componentSets[c.componentSetId]?.name].filter(Boolean);
  };
  const textsIn = (n) => descendants(n).filter((d) => isText(d) && d.characters?.trim());
  const isButton = (n) => CONTAINER.test(n.type) && compNames(n).some((s) => BTN.test(s)) && textsIn(n).length === 1 && box(n).h <= 120;

  // ——— sections, anchors ———
  const used = new Set();
  const sectionId = new Map();
  const uniqueSlug = (s) => { let base = slug(s) || 'section', k = base, i = 2; while (used.has(k)) k = `${base}-${i++}`; used.add(k); return k; };
  const sectionsOf = (t) => {
    const kids = visibleKids(t).slice().sort((a, b) => box(a).y - box(b).y);
    const tw = box(t).w;
    return kids.some((k) => CONTAINER.test(k.type) && box(k).w >= 0.6 * tw) ? kids : [t];
  };
  const sections = sectionsOf(top);
  const mobileSections = mobileTop ? sectionsOf(mobileTop) : [];
  for (const s of sections) sectionId.set(s.id, uniqueSlug(s === top ? s.name : s.name));
  for (const s of mobileSections) sectionId.set(s.id, uniqueSlug((s === mobileTop ? s.name : s.name) + '-mobile'));
  const resolveTarget = (t) => {
    const all = [...sections, ...mobileSections];
    const hit = all.find((s) => s.id === t || s.name === t || sectionId.get(s.id) === slug(t));
    return '#' + (hit ? sectionId.get(hit.id) : slug(t));
  };
  const actions = cfg.buttons || {};
  const hrefFor = (label) => {
    const key = Object.keys(actions).find((k) => k.trim().toLowerCase() === label.trim().toLowerCase());
    const a = key ? actions[key] : null;
    if (!a) return '#';
    if (typeof a === 'string') return a.startsWith('#') ? resolveTarget(a.slice(1)) : a;
    if (a.type === 'url') return a.url || '#';
    if (a.type === 'scroll-to-element') return resolveTarget(a.target || '');
    if (a.type === 'click-to-call') return 'tel:' + (a.tel || a.phone || '');
    if (a.type === 'click-to-mail') return 'mailto:' + (a.mail || a.email || '');
    return '#';
  };

  // ——— headings: h1 = first text ≥ 64 px (fallback: largest text ≥ 32 px in the first two sections) ———
  const order = [];
  sections.forEach((s) => walk(s, (n) => { if (isText(n)) order.push(n); }));
  const inButton = new Set();
  sections.forEach((s) => walk(s, (n) => { if (isButton(n)) descendants(n).forEach((d) => inButton.add(d.id)); }));
  const headable = order.filter((t) => !inButton.has(t.id));
  let h1 = headable.find((t) => (t.style?.fontSize || 0) >= 64);
  if (!h1) {
    const early = new Set(); sections.slice(0, 2).forEach((s) => walk(s, (n) => early.add(n.id)));
    h1 = headable.filter((t) => early.has(t.id) && (t.style?.fontSize || 0) >= 32).sort((a, b) => b.style.fontSize - a.style.fontSize)[0];
  }
  const h1Ids = new Set(h1 ? [h1.id] : []);
  if (mobileTop) {
    const mo = []; mobileSections.forEach((s) => walk(s, (n) => { if (isText(n)) mo.push(n); }));
    const mh = mo.filter((t) => (t.style?.fontSize || 0) >= 40)[0] || mo.slice().sort((a, b) => (b.style?.fontSize || 0) - (a.style?.fontSize || 0))[0];
    if (mh) h1Ids.add(mh.id);
  }

  // ——— typography ———
  const useFont = (family, weight, italic) => { if (!family) return; if (!fonts.has(family)) fonts.set(family, new Set()); fonts.get(family).add(`${italic ? 1 : 0},${weight || 400}`); };
  const famCss = (f) => `"${f}", ${/serif|garamond|playfair|lora|merriweather|georgia|times|baskerville|caslon|didot|bodoni/i.test(f) && !/sans/i.test(f) ? 'serif' : 'sans-serif'}`;
  const CASE = { UPPER: { textTransform: 'uppercase' }, LOWER: { textTransform: 'lowercase' }, TITLE: { textTransform: 'capitalize' }, SMALL_CAPS: { fontVariant: 'small-caps' }, SMALL_CAPS_FORCED: { fontVariant: 'all-small-caps' } };
  const DECO = { UNDERLINE: 'underline', STRIKETHROUGH: 'line-through' };
  const lineHeight = (st) => (st.lineHeightUnit === 'INTRINSIC_%' || !st.lineHeightPx ? 'normal' : px(st.lineHeightPx));
  function fontCss(st, n) {
    useFont(st.fontFamily, st.fontWeight, st.italic);
    const b = box(n);
    return {
      fontFamily: st.fontFamily ? famCss(st.fontFamily) : undefined,
      fontSize: st.fontSize ? px(st.fontSize) : undefined,
      fontWeight: st.fontWeight ? String(st.fontWeight) : undefined,
      fontStyle: st.italic ? 'italic' : undefined,
      lineHeight: lineHeight(st),
      letterSpacing: st.letterSpacing ? px(st.letterSpacing) : undefined,
      ...(CASE[st.textCase] || {}),
      textDecoration: DECO[st.textDecoration],
      ...textPaintCss(n.fills, b.w, b.h),
    };
  }
  function runsHtml(n) {
    const chars = n.characters || '';
    const ov = n.characterStyleOverrides || [], table = n.styleOverrideTable || {}, base = n.style || {};
    const runs = [];
    for (let i = 0; i < chars.length; i++) {
      const id = ov[i] || 0;
      const last = runs[runs.length - 1];
      if (last && last.id === id) last.text += chars[i]; else runs.push({ id, text: chars[i] });
    }
    const b = box(n);
    return runs.map(({ id, text }) => {
      // a space before each forced break keeps the words apart when the break is dropped on a phone
      const body = esc(text).replace(/ *(\r?\n|\u2028)/g, ' <br>');
      const o = table[id];
      if (!id || !o) return body;
      const d = {};
      if (o.fontFamily && o.fontFamily !== base.fontFamily) d.fontFamily = famCss(o.fontFamily);
      if (o.fontWeight && o.fontWeight !== base.fontWeight) d.fontWeight = String(o.fontWeight);
      if (o.italic !== undefined && !!o.italic !== !!base.italic) d.fontStyle = o.italic ? 'italic' : 'normal';
      if (o.fontSize && o.fontSize !== base.fontSize) d.fontSize = px(o.fontSize);
      if (o.letterSpacing !== undefined && o.letterSpacing !== base.letterSpacing) d.letterSpacing = px(o.letterSpacing);
      if (o.textDecoration && o.textDecoration !== base.textDecoration) d.textDecoration = DECO[o.textDecoration] || 'none';
      if (o.textCase && o.textCase !== base.textCase) Object.assign(d, CASE[o.textCase] || { textTransform: 'none' });
      if (o.fills) Object.assign(d, textPaintCss(o.fills, b.w, b.h));
      useFont(o.fontFamily || base.fontFamily, o.fontWeight || base.fontWeight, o.italic ?? base.italic);
      const keys = Object.keys(d);
      if (!keys.length) return body;
      const tag = keys.length === 1 && keys[0] === 'fontWeight' && (o.fontWeight || 0) >= 600 ? 'strong' : keys.length === 1 && keys[0] === 'fontStyle' && o.italic ? 'em' : 'span';
      return `<${tag} style="${esc(styleStr(d))}">${body}</${tag}>`;
    }).join('');
  }

  // ——— sizing (FIXED / HUG / FILL) ———
  function hSizing(n, pctx) {
    if (n.layoutSizingHorizontal) return n.layoutSizingHorizontal;
    if (pctx?.kind === 'auto' && ((pctx.dir === 'HORIZONTAL' && n.layoutGrow === 1) || (pctx.dir === 'VERTICAL' && n.layoutAlign === 'STRETCH'))) return 'FILL';
    if (isText(n)) return n.style?.textAutoResize === 'WIDTH_AND_HEIGHT' ? 'HUG' : 'FIXED';
    if (isAuto(n) && (n.layoutMode === 'HORIZONTAL' ? n.primaryAxisSizingMode : n.counterAxisSizingMode) === 'AUTO') return 'HUG';
    return 'FIXED';
  }
  function vSizing(n, pctx) {
    if (n.layoutSizingVertical) return n.layoutSizingVertical;
    if (pctx?.kind === 'auto' && ((pctx.dir === 'VERTICAL' && n.layoutGrow === 1) || (pctx.dir === 'HORIZONTAL' && n.layoutAlign === 'STRETCH'))) return 'FILL';
    if (isText(n)) return 'HUG';
    if (isAuto(n) && (n.layoutMode === 'VERTICAL' ? n.primaryAxisSizingMode : n.counterAxisSizingMode) === 'AUTO') return 'HUG';
    return 'FIXED';
  }
  /** leaf: an <img>/<svg> keeps a fixed height; a container gets a min-height (its content may grow). */
  function sizeCss(n, pctx, { leaf = false } = {}) {
    const b = box(n), H = hSizing(n, pctx), V = vSizing(n, pctx), css = {};
    const hgt = (v) => (leaf ? { height: px(v) } : { minHeight: px(v) });
    if (isText(n)) {
      if (H === 'FILL') Object.assign(css, pctx?.kind === 'auto' && pctx.dir === 'HORIZONTAL' ? { flex: '1 1 0px', minWidth: '0' } : { alignSelf: 'stretch' });
      else if (H === 'FIXED') Object.assign(css, pctx?.kind === 'auto' && pctx.dir === 'HORIZONTAL' ? { width: px(b.w), flex: '0 1 auto', minWidth: '0' } : { width: '100%', maxWidth: px(b.w) });
      else css.flex = '0 0 auto';
      return css;
    }
    if (pctx?.kind === 'auto') {
      const shrink = b.w > 160 && !leaf ? 1 : 0;
      if (pctx.dir === 'HORIZONTAL') {
        if (H === 'FILL') Object.assign(css, { flex: '1 1 0px', minWidth: '0' });
        else if (H === 'FIXED') Object.assign(css, { width: px(b.w), flex: `0 ${shrink} auto` });
        else css.flex = '0 0 auto';
        if (V === 'FILL') css.alignSelf = 'stretch'; else if (V === 'FIXED') Object.assign(css, hgt(b.h));
      } else {
        if (V === 'FILL') Object.assign(css, { flex: '1 1 0px', minHeight: '0' });
        else { css.flex = '0 0 auto'; if (V === 'FIXED') Object.assign(css, hgt(b.h)); }
        if (H === 'FILL') Object.assign(css, { alignSelf: 'stretch' }, leaf ? { width: '100%' } : {});
        else if (H === 'FIXED') Object.assign(css, { width: px(b.w), maxWidth: '100%' });
      }
      return css;
    }
    if (pctx?.kind === 'section') css.width = '100%';
    else if (H === 'FILL') css.width = '100%';
    else if (H === 'FIXED') Object.assign(css, { width: px(b.w), maxWidth: '100%', flex: `0 ${b.w > 160 && !leaf ? 1 : 0} auto` });
    else css.flex = '0 0 auto';
    if (V === 'FIXED' || pctx?.kind === 'section') Object.assign(css, hgt(b.h));
    return css;
  }
  const visualCss = (n) => {
    const b = box(n);
    return {
      ...fillsCss(n.fills, b.w, b.h, imageSrc, notes), ...strokeCss(n), ...radiusCss(n), ...effectsCss(n.effects),
      opacity: n.opacity !== undefined && n.opacity < 0.999 ? String(r2(n.opacity)) : undefined,
      overflow: n.clipsContent ? 'hidden' : undefined,
    };
  };

  // ——— phone rules shared by every node ———
  function phoneSize(n, pctx, { leaf, stackedParent }) {
    const b = box(n), H = hSizing(n, pctx), small = b.w <= 160;
    if (!isText(n) && ((H === 'FIXED' && b.w > 330) || (stackedParent && !small))) M(n.id, 'width:100%;max-width:100%');
    if (stackedParent) M(n.id, 'flex:none' + (isText(n) ? ';width:100%;max-width:100%' : ''));
    if (isText(n) && H === 'FIXED' && b.w > 330) M(n.id, 'width:100%;max-width:100%');
    if (!leaf && !isText(n) && CONTAINER.test(n.type)) {
      const photo = visiblePaints(n.fills).some((p) => p.type === 'IMAGE');
      if (vSizing(n, pctx) === 'FIXED' && b.h > 300) M(n.id, photo ? `height:auto;min-height:${Math.round(Math.min(b.h, 560))}px` : 'height:auto;min-height:0');
      if (vSizing(n, pctx) === 'FILL') M(n.id, 'height:auto;flex:none' + (visiblePaints(n.fills).length ? ';min-height:220px' : ''));
    }
  }

  // ——— auto layout: will this row stack on a phone? ———
  function stacks(n) {
    if (n.layoutMode !== 'HORIZONTAL' || noStack.has(n.id) || n.layoutWrap === 'WRAP') return false;
    const b = box(n);
    if (n.clipsContent && b.h <= 150) return false; // marquee band: stays a clipped row
    const kids = visibleKids(n).filter((k) => k.layoutPositioning !== 'ABSOLUTE');
    if (kids.length === 2 && box(kids[0]).w <= 64) return false; // icon + label
    if (kids.length > 1 && kids.every((k) => isText(k) && box(k).w <= 220)) return false; // short words: wrap
    const tot = kids.reduce((a, k) => a + box(k).w, 0) + (n.itemSpacing || 0) * Math.max(0, kids.length - 1);
    return tot > 350;
  }

  // ——— renderers ———
  function render(n, pctx, extra = {}, attrs = '') {
    const stackedParent = pctx?.stacked || false;
    if (isButton(n)) return button(n, pctx, extra, attrs, stackedParent);
    if (VECTOR.test(n.type) || isIconLike(n)) return svgNode(n, pctx, extra, attrs);
    if (isText(n)) return text(n, pctx, extra, attrs, stackedParent);
    if (SHAPE.test(n.type)) return topImagePaint(n.fills) && n.type !== 'LINE' ? image(n, pctx, extra, attrs, stackedParent) : shape(n, pctx, extra, attrs, stackedParent);
    if (CONTAINER.test(n.type)) return frame(n, pctx, extra, attrs, stackedParent);
    notes.push(`Layer "${n.name}" (${n.type}) is not supported and was skipped.`);
    return '';
  }

  function text(n, pctx, extra, attrs, stackedParent) {
    const st = n.style || {}, b = box(n);
    const s = st.fontSize || 16;
    const tag = h1Ids.has(n.id) ? 'h1' : s >= 40 ? 'h2' : 'p';
    const auto = st.textAutoResize === 'WIDTH_AND_HEIGHT';
    const css = {
      margin: '0', ...fontCss(st, n),
      textAlign: { LEFT: undefined, CENTER: 'center', RIGHT: 'right', JUSTIFIED: 'justify' }[st.textAlignHorizontal],
      whiteSpace: auto ? 'nowrap' : undefined,
      textWrap: tag !== 'p' && !auto ? 'balance' : undefined, // no orphan word when a heading wraps
      ...effectsCss(n.effects, { forText: true }),
      opacity: n.opacity !== undefined && n.opacity < 0.999 ? String(r2(n.opacity)) : undefined,
      ...sizeCss(n, pctx), ...extra,
    };
    if (sz(s) !== s && mobileRules) M(n.id, `font-size:${Math.round(sz(s))}px` + (st.lineHeightPx && st.lineHeightUnit !== 'INTRINSIC_%' ? `;line-height:${Math.round((st.lineHeightPx * sz(s)) / s)}px` : '') + (st.letterSpacing ? `;letter-spacing:${r2((st.letterSpacing * sz(s)) / s)}px` : ''));
    if (auto && b.w > 150 && /\s/.test((n.characters || '').trim())) M(n.id, 'white-space:normal');
    // big headings: Figma line breaks are set for the desktop width; on a phone the text wraps by itself
    if (s >= 40 && /\n/.test(n.characters || '') && mobileRules) mobile.push(`[data-node-id="${n.id}"] br{display:none!important}`);
    phoneSize(n, pctx, { leaf: true, stackedParent });
    return `<${tag}${attrs} data-node-id="${n.id}" style="${esc(styleStr(css))}">${runsHtml(n)}</${tag}>`;
  }

  function image(n, pctx, extra, attrs, stackedParent) {
    const paint = topImagePaint(n.fills), b = box(n);
    const src = imageSrc(paint.imageRef);
    if (!src) return shape(n, pctx, extra, attrs, stackedParent);
    const fit = { FILL: 'cover', FIT: 'contain', STRETCH: 'fill', TILE: 'cover' }[paint.scaleMode] || 'cover';
    const css = { display: 'block', objectFit: fit, ...strokeCss(n), ...radiusCss(n), ...effectsCss(n.effects), opacity: n.opacity !== undefined && n.opacity < 0.999 ? String(r2(n.opacity)) : undefined, ...sizeCss(n, pctx, { leaf: true }), ...extra };
    phoneSize(n, pctx, { leaf: true, stackedParent });
    // never wider than its column, proportions kept
    M(n.id, `max-width:100%;height:auto;aspect-ratio:${r2(b.w)}/${r2(b.h)}`);
    return `<img${attrs} data-node-id="${n.id}" src="${esc(src)}" alt="${esc(n.name || '')}" style="${esc(styleStr(css))}">`;
  }

  function shape(n, pctx, extra, attrs, stackedParent) {
    const b = box(n);
    let w = Math.max(1, Math.round(b.w)), h = Math.max(1, Math.round(b.h));
    const fills = visiblePaints(n.fills).filter((p) => p.type !== 'IMAGE');
    const stroke = visiblePaints(n.strokes).filter((p) => p.type === 'SOLID').pop();
    const sw = n.strokeWeight || 1;
    const defs = [], els = [];
    if (n.type === 'LINE') {
      if (b.h < 1) h = Math.max(1, Math.round(sw)); if (b.w < 1) w = Math.max(1, Math.round(sw));
      const p = svgPaint(stroke || fills[fills.length - 1], `g${++gid}`);
      defs.push(p.defs);
      els.push(`<rect width="${w}" height="${h}" fill="${p.fill}"${p.opacity !== undefined && p.opacity < 1 ? ` fill-opacity="${p.opacity}"` : ''}/>`);
    } else {
      const geom = (inset, attrsStr) => {
        if (n.type === 'ELLIPSE') return `<ellipse cx="${w / 2}" cy="${h / 2}" rx="${Math.max(0, w / 2 - inset)}" ry="${Math.max(0, h / 2 - inset)}"${attrsStr}/>`;
        const rr = n.rectangleCornerRadii || [n.cornerRadius || 0, n.cornerRadius || 0, n.cornerRadius || 0, n.cornerRadius || 0];
        const [a, bb, c, d] = rr.map((r) => Math.max(0, Math.min(r - inset, Math.min(w, h) / 2)));
        const x0 = inset, y0 = inset, x1 = w - inset, y1 = h - inset;
        return `<path d="M${x0 + a} ${y0}H${x1 - bb}A${bb} ${bb} 0 0 1 ${x1} ${y0 + bb}V${y1 - c}A${c} ${c} 0 0 1 ${x1 - c} ${y1}H${x0 + d}A${d} ${d} 0 0 1 ${x0} ${y1 - d}V${y0 + a}A${a} ${a} 0 0 1 ${x0 + a} ${y0}Z"${attrsStr}/>`;
      };
      for (const f of fills) { const p = svgPaint(f, `g${++gid}`); defs.push(p.defs); els.push(geom(0, ` fill="${p.fill}"${p.opacity !== undefined && p.opacity < 1 ? ` fill-opacity="${p.opacity}"` : ''}`)); }
      if (stroke) {
        const inset = n.strokeAlign === 'INSIDE' ? sw / 2 : n.strokeAlign === 'OUTSIDE' ? -sw / 2 : 0;
        els.push(geom(inset, ` fill="none" stroke="${cssColor({ ...stroke.color, a: 1 })}" stroke-opacity="${r2((stroke.color.a ?? 1) * (stroke.opacity ?? 1))}" stroke-width="${sw}"`));
      }
    }
    const H = hSizing(n, pctx);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${H === 'FILL' ? '100%' : w}" height="${h}" preserveAspectRatio="none" style="display:block;overflow:visible">${defs.filter(Boolean).length ? `<defs>${defs.join('')}</defs>` : ''}${els.join('')}</svg>`;
    const css = { display: 'block', lineHeight: '0', ...effectsCss(n.effects, { forShape: true }), opacity: n.opacity !== undefined && n.opacity < 0.999 ? String(r2(n.opacity)) : undefined, ...sizeCss(n, pctx, { leaf: true }), ...extra };
    if (n.type === 'LINE') { delete css.height; delete css.minHeight; }
    phoneSize(n, pctx, { leaf: true, stackedParent });
    return `<div${attrs} data-node-id="${n.id}" style="${esc(styleStr(css))}">${svg}</div>`;
  }

  /** SVG of a vector / icon: Figma's render when available, else drawn from fillGeometry/strokeGeometry. */
  function svgMarkup(n) {
    const got = svgs.get(n.id);
    if (got) return got;
    const root = box(n);
    const defs = [];
    const inner = (k) => {
      if (k.visible === false) return '';
      const kb = box(k), dx = r2(kb.x - root.x), dy = r2(kb.y - root.y);
      let out = '';
      const fill = visiblePaints(k.fills).filter((p) => p.type !== 'IMAGE').pop();
      const stroke = visiblePaints(k.strokes).pop();
      if (k.fillGeometry?.length && fill) { const p = svgPaint(fill, `${slug(n.id)}g${++gid}`); defs.push(p.defs); out += k.fillGeometry.map((g) => `<path d="${g.path}" fill-rule="${(g.windingRule || 'NONZERO').toLowerCase().replace('evenodd', 'evenodd')}" fill="${p.fill}"${p.opacity !== undefined && p.opacity < 1 ? ` fill-opacity="${p.opacity}"` : ''}/>`).join(''); }
      if (k.strokeGeometry?.length && stroke) { const p = svgPaint(stroke, `${slug(n.id)}g${++gid}`); defs.push(p.defs); out += k.strokeGeometry.map((g) => `<path d="${g.path}" fill="${p.fill}"${p.opacity !== undefined && p.opacity < 1 ? ` fill-opacity="${p.opacity}"` : ''}/>`).join(''); }
      if (!out && SHAPE.test(k.type) && fill) { const p = svgPaint(fill, `${slug(n.id)}g${++gid}`); defs.push(p.defs); out = k.type === 'ELLIPSE' ? `<ellipse cx="${kb.w / 2}" cy="${kb.h / 2}" rx="${kb.w / 2}" ry="${kb.h / 2}" fill="${p.fill}"/>` : `<rect width="${kb.w}" height="${kb.h}" rx="${k.cornerRadius || 0}" fill="${p.fill}"/>`; }
      out += visibleKids(k).map(inner).join('');
      const op = k.opacity !== undefined && k.opacity < 1 ? ` opacity="${r2(k.opacity)}"` : '';
      return k === n ? out : `<g transform="translate(${dx} ${dy})"${op}>${out}</g>`;
    };
    const body = inner(n);
    if (!body) notes.push(`Vector "${n.name}" has no render and no geometry (fetch with geometry=paths): left empty.`);
    else notes.push(`Vector "${n.name}" drawn from its geometry (no Figma SVG render available).`);
    const w = Math.max(1, r2(root.w)), h = Math.max(1, r2(root.h));
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" fill="none">${defs.filter(Boolean).length ? `<defs>${defs.join('')}</defs>` : ''}${body}</svg>`;
  }
  function svgNode(n, pctx, extra, attrs) {
    const css = { display: 'block', lineHeight: '0', ...sizeCss(n, pctx, { leaf: true }), ...extra };
    delete css.minHeight;
    let svg = svgMarkup(n);
    if (hSizing(n, pctx) === 'FILL') svg = svg.replace(/(<svg[^>]*?)\swidth="[^"]*"/, '$1 width="100%"');
    return `<div${attrs} data-node-id="${n.id}" style="${esc(styleStr(css))}">${svg}</div>`;
  }

  // Button: <a> holding only its label (and at most one icon) — the native converter makes a native button.
  function button(n, pctx, extra, attrs, stackedParent) {
    const t = textsIn(n)[0];
    const label = (t.characters || '').replace(/\s*\n\s*/g, ' ').trim();
    const icons = descendants(n).filter((d) => VECTOR.test(d.type) || isIconLike(d)).filter((d, i, all) => !all.some((o) => o !== d && descendants(o).includes(d)));
    if (icons.length > 1) notes.push(`Button "${label}": ${icons.length} icons, only the first one is kept.`);
    const icon = icons[0];
    const st = t.style || {};
    const css = {
      display: hSizing(n, pctx) === 'HUG' ? 'inline-flex' : 'flex', alignItems: 'center',
      justifyContent: { MIN: 'flex-start', CENTER: 'center', MAX: 'flex-end', SPACE_BETWEEN: 'space-between' }[n.primaryAxisAlignItems] || 'center',
      gap: n.itemSpacing ? px(n.itemSpacing) : undefined,
      padding: [n.paddingTop, n.paddingRight, n.paddingBottom, n.paddingLeft].map((v) => px(v || 0)).join(' '),
      boxSizing: 'border-box', textDecoration: 'none', whiteSpace: 'nowrap', textAlign: 'center',
      ...visualCss(n), ...fontCss(st, t), ...sizeCss(n, pctx), ...extra,
    };
    if (css.textDecoration === undefined) css.textDecoration = 'none';
    delete css.overflow;
    const s = st.fontSize || 16;
    if (sz(s) !== s) M(n.id, `font-size:${Math.round(sz(s))}px`);
    phoneSize(n, pctx, { leaf: true, stackedParent });
    let iconHtml = '';
    if (icon) { const ib = box(icon); iconHtml = svgMarkup(icon).replace('<svg ', `<svg style="flex:none;display:block" `); void ib; }
    const before = icon && box(icon).x < box(t).x;
    return `<a${attrs} href="${esc(hrefFor(label))}" data-node-id="${n.id}" style="${esc(styleStr(css))}">${before ? iconHtml : ''}${esc(label)}${!before ? iconHtml : ''}</a>`;
  }

  function frame(n, pctx, extra, attrs, stackedParent) {
    const b = box(n);
    const css = { position: 'relative', boxSizing: 'border-box', ...visualCss(n), ...sizeCss(n, pctx), ...extra };
    let inner;
    if (isAuto(n)) {
      const row = n.layoutMode === 'HORIZONTAL';
      Object.assign(css, {
        display: 'flex', flexDirection: row ? 'row' : 'column',
        padding: [n.paddingTop, n.paddingRight, n.paddingBottom, n.paddingLeft].map((v) => px(v || 0)).join(' '),
        justifyContent: { MIN: 'flex-start', CENTER: 'center', MAX: 'flex-end', SPACE_BETWEEN: 'space-between' }[n.primaryAxisAlignItems] || 'flex-start',
        alignItems: { MIN: 'flex-start', CENTER: 'center', MAX: 'flex-end', BASELINE: 'baseline' }[n.counterAxisAlignItems] || 'flex-start',
      });
      if (n.itemSpacing && n.primaryAxisAlignItems !== 'SPACE_BETWEEN') css.gap = px(n.itemSpacing);
      if (n.layoutWrap === 'WRAP') Object.assign(css, { flexWrap: 'wrap', columnGap: px(n.itemSpacing || 0), rowGap: px(n.counterAxisSpacing ?? n.itemSpacing ?? 0), gap: undefined });
      const st = stacks(n);
      const kids = visibleKids(n);
      const ctx = { kind: 'auto', dir: n.layoutMode, node: n, stacked: st };
      inner = kids.filter((k) => k.layoutPositioning !== 'ABSOLUTE').map((k) => render(k, ctx)).join('')
        + kids.filter((k) => k.layoutPositioning === 'ABSOLUTE').map((k) => absolute(k, n)).join('');
      // phone
      if (st) M(n.id, `flex-direction:column;align-items:stretch;row-gap:${Math.min(24, n.itemSpacing || 16)}px;column-gap:0`);
      else if (row && !hideMobile.has(n.id)) {
        const ks = kids.filter((k) => k.layoutPositioning !== 'ABSOLUTE');
        if (!noStack.has(n.id)) M(n.id, 'flex-wrap:wrap' + (ks.length > 1 && ks.every(isText) ? ';column-gap:18px;row-gap:6px' : ''));
        if (ks.length === 2 && box(ks[0]).w <= 64) M(ks[1].id, 'flex:1 1 0;min-width:0;white-space:normal');
      }
      const pads = [n.paddingTop, n.paddingRight, n.paddingBottom, n.paddingLeft].map((v) => v || 0);
      if (pctx?.kind !== 'section' && pads.some((p) => p > 48)) M(n.id, 'padding:' + pads.map((p) => (p > 48 ? Math.round(p / 2) : p) + 'px').join(' '));
      if (pctx?.kind === 'section') M(n.id, `padding:${Math.min(pads[0], 72)}px 20px ${Math.min(pads[2], 72)}px 20px`);
    } else {
      const f = freeLayout(n, pctx);
      Object.assign(css, { display: 'flex', flexDirection: 'column', alignItems: 'stretch', padding: f.padding });
      inner = f.html;
      if (pctx?.kind === 'section') M(n.id, `padding:${Math.min(f.pad[0], 72)}px 20px ${Math.min(f.pad[2], 72)}px 20px`);
      else if (b.w > 380) M(n.id, 'padding:' + f.pad.map((p) => Math.min(p, 20) + 'px').join(' '));
    }
    if (hideMobile.has(n.id)) M(n.id, 'display:none');
    phoneSize(n, pctx, { leaf: false, stackedParent });
    return `<div${attrs} data-node-id="${n.id}" style="${esc(styleStr(css))}">${inner}</div>`;
  }

  /** Child taken out of the flow (layoutPositioning ABSOLUTE, or an overlapping decoration). */
  function absolute(k, parent, { phoneDecor = true } = {}) {
    const pb = box(parent), kb = box(k);
    const c = k.constraints || {};
    const pos = { position: 'absolute', top: px(kb.y - pb.y), margin: '0' };
    if (c.horizontal === 'RIGHT') pos.right = px(pb.x + pb.w - kb.x - kb.w);
    else if (c.horizontal === 'CENTER') pos.left = `calc(50% + ${px(kb.x + kb.w / 2 - (pb.x + pb.w / 2))} - ${px(kb.w / 2)})`;
    else if (c.horizontal === 'SCALE' || (pb.w > 380 && c.horizontal !== 'LEFT')) pos.left = `${r2(((kb.x - pb.x) / pb.w) * 100)}%`;
    else pos.left = px(kb.x - pb.x);
    if (c.vertical === 'BOTTOM') { delete pos.top; pos.bottom = px(pb.y + pb.h - kb.y - kb.h); }
    const html = render(k, { kind: 'free' }, pos);
    // phone: a decoration (shape, vector) is hidden; content goes back into the flow
    const decor = SHAPE.test(k.type) || VECTOR.test(k.type) || isIconLike(k);
    if (pb.w > 380 && phoneDecor) M(k.id, decor ? 'display:none' : 'position:relative;left:auto;right:auto;top:auto;bottom:auto');
    return html;
  }

  // ——— frames without auto layout: recursive XY-cut into rows and columns ———
  function freeLayout(fr, pctx) {
    const fb = box(fr);
    const small = fb.w <= 380; // badge, thumbnail: same placement on a phone
    const all = visibleKids(fr);
    const absList = all.filter((k) => k.layoutPositioning === 'ABSOLUTE');
    const item = (k) => { const b = box(k); const h = k.type === 'LINE' && b.h < 1 ? (k.strokeWeight || 1) : b.h; return { n: k, x0: b.x, y0: b.y, x1: b.x + b.w, y1: b.y + h }; };
    const flow = all.filter((k) => !absList.includes(k)).map(item);
    const union = (its) => ({ x0: Math.min(...its.map((i) => i.x0)), y0: Math.min(...its.map((i) => i.y0)), x1: Math.max(...its.map((i) => i.x1)), y1: Math.max(...its.map((i) => i.y1)) });
    const split = (its, a) => {
      const s0 = a === 'y' ? 'y0' : 'x0', s1 = a === 'y' ? 'y1' : 'x1';
      const sorted = [...its].sort((p, q) => p[s0] - q[s0]);
      const groups = [];
      for (const it of sorted) { const g = groups[groups.length - 1]; if (g && it[s0] < g.end - 2) { g.items.push(it); g.end = Math.max(g.end, it[s1]); } else groups.push({ items: [it], end: it[s1] }); }
      return groups.map((g) => g.items);
    };
    const group = (its) => {
      if (its.length === 1) return { kind: 'leaf', id: its[0].n.id, it: its[0], ...its[0] };
      const bands = split(its, 'y');
      if (bands.length > 1) { const kids = bands.map(group); return { kind: 'col', id: `${fr.id}~${++gid}`, kids, ...union(kids) }; }
      const cols = split(its, 'x');
      if (cols.length > 1) { const kids = cols.map(group); return { kind: 'row', id: `${fr.id}~${++gid}`, kids, ...union(kids) }; }
      // overlap in both directions: a decoration leaves the flow (absolute) — first a plain shape/vector (the one
      // furthest behind), else the largest non-text leaf, else the topmost layer
      const z = (i) => all.indexOf(i.n);
      const area = (i) => (i.x1 - i.x0) * (i.y1 - i.y0);
      const decor = its.filter((i) => (SHAPE.test(i.n.type) || VECTOR.test(i.n.type) || isIconLike(i.n)) && !topImagePaint(i.n.fills)).sort((p, q) => z(p) - z(q));
      const leaves = its.filter((i) => !isText(i.n) && !visibleKids(i.n).length).sort((p, q) => area(q) - area(p));
      const pick = decor[0] || leaves[0] || its.slice().sort((p, q) => z(q) - z(p))[0];
      absList.push(pick.n);
      notes.push(`"${pick.n.name}" overlaps other layers in "${fr.name}": positioned absolutely.`);
      return group(its.filter((i) => i !== pick));
    };
    if (!flow.length) {
      const html = absList.map((k) => absolute(k, fr, { phoneDecor: !small })).join('');
      return { html, padding: '0', pad: [0, 0, 0, 0] };
    }
    const tree = group(flow);
    const pad = [tree.y0 - fb.y, fb.x + fb.w - tree.x1, fb.y + fb.h - tree.y1, tree.x0 - fb.x].map((v) => Math.max(0, Math.round(v)));
    const emit = (g, extra = {}, isRoot = false) => {
      if (g.kind === 'leaf') return render(g.it.n, { kind: 'free', stacked: extra.__stacked }, Object.fromEntries(Object.entries(extra).filter(([k]) => !k.startsWith('__'))));
      const id = g.id;
      const css = { display: 'flex', boxSizing: 'border-box', position: 'relative', ...Object.fromEntries(Object.entries(extra).filter(([k]) => !k.startsWith('__'))) };
      let html = '';
      if (g.kind === 'col') {
        Object.assign(css, { flexDirection: 'column', alignItems: 'flex-start' });
        if (isRoot || extra.__stacked) css.width = '100%';
        let prev = g.y0;
        g.kids.forEach((k) => {
          const mt = Math.round(k.y0 - prev), ml = Math.round(k.x0 - g.x0), mr = Math.round(g.x1 - k.x1);
          const centered = g.kids.length > 0 && Math.abs(ml - mr) <= 2 && ml > 2;
          const kidCss = { marginTop: mt ? px(mt) : undefined, ...(centered ? { marginLeft: 'auto', marginRight: 'auto' } : { marginLeft: ml ? px(ml) : undefined }) };
          if (k.kind === 'leaf' && hSizing(k.it.n, { kind: 'free' }) === 'FILL') kidCss.alignSelf = 'stretch';
          html += emit(k, kidCss);
          if (!small) M(k.id, (centered ? '' : 'margin-left:0;') + (mt > 32 ? 'margin-top:32px' : ''));
          prev = k.y1;
        });
      } else {
        Object.assign(css, { flexDirection: 'row', alignItems: 'flex-start', width: '100%' });
        const full = isRoot;
        const gaps = g.kids.slice(1).map((k, i) => k.x0 - g.kids[i].x1);
        // two columns spanning the whole frame: space-between keeps them at the edges at any width
        if (full && g.kids.length > 1) Object.assign(css, { justifyContent: 'space-between', columnGap: px(Math.max(0, Math.min(...gaps))) });
        const tot = g.kids.reduce((a, k) => a + (k.x1 - k.x0), 0) + gaps.reduce((a, v) => a + Math.max(0, v), 0);
        const st = !small && tot > 350;
        let prev = g.x0;
        g.kids.forEach((k, i) => {
          const ml = Math.round(k.x0 - prev), mt = Math.round(k.y0 - g.y0);
          html += emit(k, { marginLeft: !full && ml && i ? px(ml) : undefined, marginTop: mt ? px(mt) : undefined, flex: k.kind === 'leaf' ? undefined : '0 1 auto', minWidth: k.kind === 'leaf' ? undefined : '0', __stacked: st });
          prev = k.x1;
        });
        if (st) mobile.push(`[data-node-id="${id}"]{${imp('flex-direction:column;align-items:stretch;row-gap:24px;column-gap:0')}}`, `[data-node-id="${id}"]>*{${imp('margin-left:0;margin-top:0;width:100%;max-width:100%')}}`);
        else if (!small) M(id, 'flex-wrap:wrap');
      }
      return `<div data-node-id="${id}" style="${esc(styleStr(css))}">${html}</div>`;
    };
    const flowHtml = emit(tree, {}, true);
    // stacking order: decorations listed before the flow content in Figma sit behind it
    const firstFlow = Math.min(...flow.filter((i) => !absList.includes(i.n)).map((i) => all.indexOf(i.n)).filter((i) => i >= 0));
    const behind = absList.filter((k) => all.indexOf(k) < firstFlow), front = absList.filter((k) => all.indexOf(k) >= firstFlow);
    const html = behind.map((k) => absolute(k, fr, { phoneDecor: !small })).join('') + flowHtml + front.map((k) => absolute(k, fr, { phoneDecor: !small })).join('');
    void pctx;
    return { html, padding: pad.map(px).join(' '), pad };
  }

  // ——— header / navigation: menu rows hidden on a phone, the bar itself never stacks ———
  const markHeader = (sec, i) => {
    const b = box(sec);
    if (!(/^(header|nav|navbar|navigation|top ?bar|menu)/i.test(sec.name || '') || (i === 0 && b.h <= 140))) return;
    noStack.add(sec.id);
    walk(sec, (k) => {
      if (k === sec || k.layoutMode !== 'HORIZONTAL') return;
      const ks = visibleKids(k);
      if (ks.length > 1 && ks.every(isText)) hideMobile.add(k.id); // the menu links
    });
  };
  sections.forEach(markHeader);

  // ——— page ———
  const topBox = box(top);
  const renderSections = (list, root, view) => {
    let prevBottom = null;
    return list.map((s, i) => {
      const sb = box(s);
      const gap = prevBottom === null ? 0 : Math.round(isAuto(root) ? root.itemSpacing || 0 : sb.y - prevBottom);
      prevBottom = sb.y + sb.h;
      const id = sectionId.get(s.id);
      const viewAttr = view ? ` data-view="${view}"` : '';
      const mt = gap > 0 ? px(gap) : undefined;
      if (s === root) return render(s, { kind: 'section' }, { width: '100%' }, ` id="${id}"${viewAttr}`);
      const full = sb.w >= box(root).w - 2 && CONTAINER.test(s.type) && !isButton(s) && !isIconLike(s);
      if (full) {
        const html = render(s, { kind: 'section' }, { width: '100%', marginTop: mt }, ` id="${id}"${viewAttr}`);
        if (gap > 40) M(s.id, 'margin-top:40px');
        return html;
      }
      // narrower than the page (a centred container, a lone text): full-width wrapper section
      const rb = box(root);
      const l = sb.x - rb.x, r = rb.x + rb.w - sb.x - sb.w;
      const wrapId = `${s.id}~section`;
      const centered = Math.abs(l - r) <= 4;
      const inner = render(s, { kind: 'free' }, centered ? { marginLeft: 'auto', marginRight: 'auto' } : { marginLeft: px(Math.max(0, l)) });
      M(wrapId, 'padding-left:20px;padding-right:20px' + (gap > 40 ? ';margin-top:40px' : ''));
      M(s.id, 'margin-left:auto;margin-right:auto');
      return `<div id="${id}"${viewAttr} data-node-id="${wrapId}" style="${esc(styleStr({ width: '100%', boxSizing: 'border-box', display: 'flex', flexDirection: 'column', alignItems: 'flex-start', marginTop: mt }))}">${inner}</div>`;
    }).join('\n');
  };
  let body = renderSections(sections, top, mobileTop ? 'desktop' : null);
  if (mobileTop) {
    // Optional: a mobile frame from the same file replaces the automatic phone rules. Both versions are in the
    // page; each one is hidden in the other view (the native converter maps that to GHL's hide-on-device).
    const autoRules = mobile.splice(0);
    void autoRules;
    mobileRules = false;
    body += '\n' + renderSections(mobileSections, mobileTop, 'mobile');
    mobileRules = true;
    mobile.push('[data-view="desktop"]{display:none!important}');
    desktopOnly.push('[data-view="mobile"]{display:none!important}');
  }
  const bgCss = fillsCss(top.fills, topBox.w, topBox.h, imageSrc, notes);
  void BP;
  return { body, mobileCss: mobile, desktopCss: desktopOnly, background: bgCss, fonts, sectionIds: [...sectionId.values()] };
}
