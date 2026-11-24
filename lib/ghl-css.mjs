// Our copy of the CSS GHL's preview server writes for each block of a page, from the editor's page data
// (sections → elements, their styles / wrapper / extra settings). Checked block by block against real previews
// by test/ghl-css-check.mjs. Used to render a page locally (lib/ghl-preview.mjs) without pushing it.

import { parseRules, idsIn } from './css-rules.mjs';

const PRE = '.hl_page-preview--content ';
const MOBILE = '@media screen and (min-width:0px) and (max-width:767px)';
const DESKTOP = '@media screen and (min-width:768px) and (max-width:10000px)';
const TABLET = '@media screen and (min-width:768px) and (max-width:1024px)';

/** Every block of the page, sections included (their settings are in metaData), popups' blocks too */
export function elementsOf(data) {
  const out = [];
  for (const s of data.sections || []) { out.push({ ...s.metaData, id: s.id, meta: 'section', _section: s }); out.push(...(s.elements || [])); }
  // popups: popupsList[].elements = the popup box (hl_main_popup-…, its CSS is in the page's stored prefix), then its blocks
  for (const p of data.popupsList || []) for (const e of p.elements || []) if (!/^hl_main_popup/.test(e.id)) out.push({ ...e, _popup: true });
  return out;
}

/** The served page CSS without our Custom CSS (what GHL generates + the page's colours) */
export function servedElementCss(html, data) {
  const custom = data.general?.general?.pageStyles || '';
  let all = '';
  for (const m of html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)) if (/hl_page-preview--content/.test(m[1])) all += m[1];
  return custom ? all.split(custom).join('\n') : all;
}

// ——— values ———
const v = (o) => (o && typeof o === 'object' ? o.value : o);
const len = (o, def = '0') => {
  if (!o || o.value === undefined || o.value === null || o.value === '') return def;
  const x = o.value;
  if (typeof x === 'number' || /^-?[\d.]+$/.test(String(x))) return x + (o.unit ?? 'px');
  return String(x);
};
const box = (s, k) => [`${k}Top`, `${k}Right`, `${k}Bottom`, `${k}Left`].map((x) => len(s[x])).join(' ');
const decl = (list) => list.filter(([, x]) => x !== undefined && x !== null && x !== '').map(([p, x]) => `${p}:${x}`).join(';');
const rule = (sel, list, media) => { const d = decl(list); if (!d) return ''; return media ? `${media}{${sel}{${d}}}` : `${sel}{${d}}`; };

// common "box" settings of a block: shadow, padding, background, blur, border
const boxDecls = (s) => [
  ['box-shadow', v(s.boxShadow)],
  ['padding', s.paddingTop || s.paddingRight || s.paddingBottom || s.paddingLeft ? box(s, 'padding') : undefined],
  ['margin', s.marginTop || s.marginRight || s.marginBottom || s.marginLeft ? box(s, 'margin') : undefined],
  ['background-color', v(s.backgroundColor)],
  ['backdrop-filter', v(s.backdropFilter)],
  ['border-color', v(s.borderColor)],
  ['border-width', v(s.borderWidth)],
  ['border-style', v(s.borderStyle)],
  ['border-radius', v(s.borderRadius)],
];
const mobilePadding = (e) => {
  const m = e.mobileStyles || {};
  const k = ['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft'].filter((x) => m[x]);
  if (!k.length) return '';
  return rule(PRE + '.' + e.id, k.map((x) => [x.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase()), len(m[x]) + (/Left|Right/.test(x) ? '!important' : '')]), MOBILE);
};

// text blocks (paragraph, heading, sub-heading, bulletList): the text box .c<id>, the block #<id>, sizes per device
const HEADS = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'];
function textCss(e) {
  const s = e.styles || {}, w = e.wrapper || {}, x = e.extra || {}, id = e.id;
  const fw = s.fontWeight || {};
  const icon = x.icon?.value || {};
  const sizes = (media, size, weight) => media + '{' + [...HEADS.map((h) => `.${id} ${h}`), `.${id} ul li`, `.${id}.text-output`].join(',') + `{font-size:${size}!important;font-weight:${weight}}}`;
  const out = [
    rule(PRE + '.c' + id, [...boxDecls(s), ['font-family', v(x.typography)], ['color', v(s.color)], ['icon-color', v(s.iconColor)], ['font-weight', v(fw)], ['opacity', v(s.opacity)], ['text-shadow', v(s.textShadow)], ['line-height', len(s.lineHeight, undefined)], ['text-transform', v(s.textTransform)], ['letter-spacing', len(s.letterSpacing, undefined)], ['text-align', v(s.textAlign)]]),
    rule(PRE + '#' + id, [['margin', box(w, 'margin')], ['width', len(w.width, undefined)], ['height', len(w.height, undefined)]]),
    `.${id}{font-weight:${fw.desktop}}`,
    `.${id} a,.${id} a *{color:${v(s.linkTextColor)};text-decoration:none}`,
    `.${id} a u,.${id} a:hover{text-decoration:underline}.${id} a s{text-decoration:line-through}`,
    sizes(MOBILE, len(x.mobileFontSize), fw.mobile ?? fw.desktop),
    sizes(DESKTOP, len(x.desktopFontSize), fw.desktop),
  ];
  if ((e.meta || e.type) === 'bulletList') {
    const ch = icon.unicode ? String.fromCodePoint(parseInt(icon.unicode, 16)) : '';
    out.push(
      `.${id}.text-output ul{list-style-type:none;margin:0;padding:0 0 0 1.5em}.${id}.text-output ol{padding-left:1.5em}`,
      `.${id}.text-output li{list-style-type:"${ch}"}`,
      `.${id}.text-output ol li,.${id}.text-output ul li{padding-inline-start:.5em}`,
      `.${id}.text-output li::marker{font-family:"${icon.fontFamily || ''}";font-weight:900;color:${v(s.iconColor)};margin-right:.3em;margin-left:-1.5em;text-align:right}`,
      `.${id}.text-output li:not(:last-child){margin-bottom:${len(x.itemSpacing)}}`,
      `${MOBILE}{.${id}.text-output li:not(:last-child){margin-bottom:${len(x.itemSpacing)}}}`,
    );
  } else {
    // GHL writes this rule with a broken string (content:'\' when there is no icon): copied as is
    out.push([...HEADS, 'p'].map((h) => `.${id}.text-output ${h}:first-child:before`).join(',') + `{color:${v(s.iconColor)};content:'\\${icon.unicode || ''}';\n    font-family: '${icon.fontFamily || ''}';font-weight:700;margin-right:5px}`);
  }
  return out.join('\n');
}

// hover effect chosen in the editor (class.hoverAnimation): its settings as CSS variables. Only "hvr-fade" has been
// seen on real pages so far; other effects get the common variables (check them with test/ghl-css-check.mjs)
function hoverVars(e) {
  const c = e.class || {}, a = v(c.hoverAnimation);
  if (!a || a === 'none') return '';
  const vars = [['--hover-duration', v(c.hoverDuration) + 's'], ['--hover-delay', v(c.hoverDelay) + 's'], ['--hover-easing', v(c.hoverEasing)]];
  if (a === 'hvr-fade') vars.push(['--hover-fill-color', v(c.hoverFillColor)]);
  return `.${e.id},.c${e.id}{${decl(vars)}}`;
}

function buttonCss(e) {
  const s = e.styles || {}, w = e.wrapper || {}, x = e.extra || {}, m = e.mobileStyles || {}, id = e.id;
  const fw = s.fontWeight || {}, fs = s.fontWeightSub || {};
  const sizes = (media, size, weight, sub, subWeight) => `${media}{.${id} .button-icon-end,.${id} .button-icon-start,.${id} .main-heading-button{font-size:${size};font-weight:${weight}}.${id} .button-icon-start{margin-right:5px}.${id} .button-icon-end{margin-left:5px}.${id} .sub-heading-button{font-size:${sub};color:${v(s.secondaryColor)};font-weight:${subWeight}}}`;
  const out = [
    rule(PRE + '.' + id, [['margin', box(w, 'margin')], ['text-align', v(w.textAlign)], ['width', len(w.width, undefined)], ['height', len(w.height, undefined)]]),
    rule(PRE + '.c' + id, [['font-family', v(x.typography)], ...boxDecls(s), ['text-shadow', v(s.textShadow)], ['text-transform', v(s.textTransform)], ['letter-spacing', len(s.letterSpacing, undefined)], ['color', v(s.color)], ['secondary-color', v(s.secondaryColor)], ['font-weight', v(fw)], ['width', s.width ? `${s.width.value}${s.width.unit ?? ''}` : undefined], ['icon-color', v(s.iconColor)]]),
    sizes(DESKTOP, len(x.desktopFontSize), fw.desktop, len(x.subTextDesktopFontSize), fs.desktop),
    sizes(TABLET, len(x.desktopFontSize), fw.desktop, len(x.subTextDesktopFontSize), fs.desktop),
    sizes(MOBILE, len(x.mobileFontSize), fw.mobile ?? fw.desktop, len(x.subTextMobileFontSize), fs.mobile),
  ];
  if (m.paddingTop || m.paddingRight || m.paddingBottom || m.paddingLeft) out.push(rule(PRE + '.c' + id, [['padding', box(m, 'padding')]], MOBILE));
  out.push(hoverVars(e));
  return out.join('\n');
}

function svgCss(e) {
  const s = e.styles || {}, w = e.wrapper || {}, p = e.extra?.svgProperties?.value || {};
  return [
    rule(PRE + '.' + e.id, [['width', len(w.width, undefined)], ['height', len(w.height, undefined)], ['text-align', v(s.textAlign)], ['margin', box(s, 'margin')]]),
    `#${e.id} svg:not(.hl-builder-outline-icons){height:${p.height}px;width:${p.width}px}`,
  ].join('\n');
}
function imageCss(e) {
  const s = e.styles || {}, w = e.wrapper || {};
  return [
    rule(PRE + '.' + e.id, [['margin', box(w, 'margin')], ['width', len(w.width, undefined)], ['height', len(w.height, undefined)]]),
    rule(PRE + '.' + e.id + ' .image-container img', [['box-shadow', v(s.boxShadow)], ['width', len(s.width, undefined)], ['height', len(s.height, undefined)], ['border-color', v(s.borderColor)], ['border-width', v(s.borderWidth)], ['border-style', v(s.borderStyle)], ['border-radius', v(s.borderRadius)]]),
    rule(PRE + '.c' + e.id, [['padding', box(s, 'padding')], ['background-color', v(s.backgroundColor)], ['opacity', v(s.opacity)], ['text-align', v(s.textAlign)]]),
  ].join('\n');
}
function dividerCss(e) {
  const s = e.styles || {}, w = e.wrapper || {}, p = e.extra?.dividerProperties?.value || {};
  const margin = p.align === 'center' ? '0 auto' : p.align === 'right' ? '0 0 0 auto' : '0 auto 0 0';
  return [
    rule(PRE + '.' + e.id, [['margin', box(w, 'margin')], ['padding-top', len(w.paddingTop)], ['padding-bottom', len(w.paddingBottom)], ['width', len(w.width, undefined)], ['height', len(w.height, undefined)]]),
    rule(PRE + '.c' + e.id, [['padding-top', len(s.paddingTop)], ['padding-bottom', len(s.paddingBottom)]]),
    `.${e.id} .divider-element{width:${p.width};border-top:${p.height} ${p.borderStyle} ${p.color};margin:${margin}}`,
  ].join('\n');
}

function customCodeCss(e) {
  const w = e.wrapper || {};
  return rule(PRE + '.' + e.id, [['margin', box(w, 'margin')], ['width', len(w.width, undefined)], ['height', len(w.height, undefined)]]);
}

// ——— blocks ———
const GEN = {
  'custom-code': customCodeCss,
  svg: svgCss,
  image: imageCss,
  divider: dividerCss,
  button: buttonCss,
  paragraph: textCss,
  heading: textCss,
  'sub-heading': textCss,
  bulletList: textCss,
  section(e) {
    const s = e.styles || {};
    return [
      rule(PRE + '.' + e.id, boxDecls(s)),
      rule('#' + e.id + '>.inner', [['max-width', '1170px']]),
      mobilePadding(e),
    ].join('');
  },
  row(e) {
    const s = e.styles || {}, w = e.wrapper || {};
    return [
      rule(PRE + '.' + e.id, [['margin', box(w, 'margin')], ...boxDecls(s), ['width', len(e.extra?.rowWidth, undefined)]]),
      mobilePadding(e),
    ].join('');
  },
  col(e) {
    const s = e.styles || {}, w = e.wrapper || {}, x = e.extra || {};
    return [
      rule(PRE + '.' + e.id, [['margin', box(w, 'margin')], ...boxDecls(s), ['width', len(s.width, undefined)]]),
      rule('#' + e.id + '>.inner', [['flex-direction', v(x.columnLayout)], ['justify-content', v(x.justifyContentColumnLayout)], ['align-items', v(x.alignContentColumnLayout)], ['flex-wrap', v(x.columnLayout) === 'row' ? 'wrap' : 'nowrap']]),
      mobilePadding(e),
    ].join('');
  },
};

/** CSS of one block, or '' when we do not know its type */
export function elementCss(e) {
  const g = GEN[e.meta || e.type];
  if (!g) return '';
  // blocks of a popup: GHL scopes their rules to .drop-zone-draggable instead of the page content
  return e._popup ? g(e).split(PRE).join('.drop-zone-draggable ') : g(e);
}

/** Animation rules GHL lists at the end of the page CSS for sections / rows / columns */
function tail(els) {
  const ids = els.filter((e) => /^(section|row|col)$/.test(e.meta || e.type) && e.class?.disableAnimationsOnMobile?.value !== false).map((e) => '#' + e.id);
  if (!ids.length) return '';
  return `@media (max-width:1024px){${ids.join(',')}{animation:none!important}}` + ids.map((i) => `.--mobile ${i}{animation:none!important}`).join('');
}

// what makes a block look the way it does (its text or code apart): two blocks with the same signature get the
// same CSS from GHL
const SKIP = new Set(['updated', 'text', 'customCode', 'faqList', 'title', 'nodeId', 'elementScreenshot', '_popup', '_section']);
export const signature = (e) => JSON.stringify(e, (k, x) => (SKIP.has(k) ? undefined : x));

/** Rebuilds CSS text from parsed rules (lib/css-rules.mjs) */
function rulesText(rules) {
  return rules.filter((r) => r.decls).map((r) => {
    const body = `${r.sel}{${r.decls.map(([p, x, imp]) => `${p}:${x}${imp ? '!important' : ''}`).join(';')}}`;
    return (r.media ? r.media.split(' && ') : []).reduceRight((acc, m) => `${m}{${acc}}`, body);
  }).join('\n');
}

/**
 * The page CSS as GHL's preview serves it: the stored prefix (page colours, popup boxes: from the last real
 * page, "snapshot"), every block's CSS, our Custom CSS, the end rules.
 * Blocks we have no generator for (faq, nav-menu-v2…) reuse the CSS GHL served for them in the snapshot; when
 * their settings changed since, the result is listed in `unverified` (only a real push shows the truth).
 * snapshot: { data, html } — the page data and the preview HTML of the last real push of this page.
 */
export function pageCssReport(data, { elementsOnly = false, snapshot = null } = {}) {
  const els = elementsOf(data);
  const unverified = [];
  let served = null, snapEls = null;
  const servedRules = (id) => {
    if (!snapshot) return [];
    if (!served) {
      snapEls = new Map(elementsOf(snapshot.data).map((e) => [e.id, e]));
      served = {};
      for (const r of parseRules(servedElementCss(snapshot.html, snapshot.data))) for (const i of idsIn(r.sel, new Set(snapEls.keys()))) (served[i] = served[i] || []).push(r);
    }
    return served[id] || [];
  };
  const blocks = els.map((e) => {
    if (GEN[e.meta || e.type]) return elementCss(e);
    const old = snapshot ? (servedRules(e.id), snapEls.get(e.id)) : null;
    if (!old || signature(old) !== signature(e)) unverified.push(`${e.meta || e.type} ${e.id}` + (old ? ' (settings changed since the last push)' : ' (new)'));
    // its own rules only (GHL merges identical rules of several blocks into one selector list)
    return rulesText(servedRules(e.id).map((r) => ({ ...r, sel: r.sel })).filter((r) => idsIn(r.sel, new Set([e.id])).length));
  }).join('\n');
  if (elementsOnly) return { css: blocks + '\n' + tail(els), unverified };
  const custom = data.general?.general?.pageStyles || '';
  const stored = data.pageStyles ?? snapshot?.data?.pageStyles ?? '';
  const snapCustom = snapshot?.data?.general?.general?.pageStyles || custom;
  const prefix = String(stored).split(data.pageStyles !== undefined ? custom : snapCustom).join('');
  return { css: prefix + '\n' + blocks + '\n' + custom + '\n' + tail(els), unverified };
}
export const pageCss = (data, opts) => pageCssReport(data, opts).css;
