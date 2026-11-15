// GHL page bricks (sites / funnels builder): each function starts from the default element recorded in the
// vendored catalog (lib/catalog/) and only applies the settings it needs.
// No page data here: the content comes from the converter.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CAT = path.join(HERE, 'catalog');
export const BASE_PAGE = JSON.parse(fs.readFileSync(path.join(HERE, 'blank-page.json'), 'utf8'));

const clone = (o) => JSON.parse(JSON.stringify(o));
const def = (file, i = 0) => JSON.parse(fs.readFileSync(path.join(CAT, file), 'utf8')).elements[i];
const DEF = {
  heading: def('el-Headline.json'), 'sub-heading': def('el-Sub-Headline.json'), paragraph: def('el-Paragraph.json'),
  button: def('el-Button.json'), svg: def('el-SVG.json'), divider: def('el-Divider.json'), image: def('el-Image.json'),
  'nav-menu-v2': def('el-Navigation_Menu.json'), 'custom-code': def('el-Code.json'), bulletList: def('el-Bullet_list.json'), form: def('el-Form.json'), video: def('el-Video.json'), faq: def('el-FAQ.json'),
  row: def('el-1_Column.json', 0), col: def('el-1_Column.json', 1),
  section: BASE_PAGE.pageData.sections[0].metaData,
};

export const px = (v) => ({ unit: 'px', value: Math.round(v * 100) / 100 });
const pad4 = (o, [t, r, b, l], prefix = 'padding') => {
  o[prefix + 'Top'] = px(t); o[prefix + 'Right'] = px(r); o[prefix + 'Bottom'] = px(b); o[prefix + 'Left'] = px(l);
};

/** A page being built: ids, supplementary CSS, source key → GHL id map. */
export class Page {
  constructor() { this.n = 0; this.css = []; this.map = {}; this.sections = []; this.notes = []; }

  // Ids: letters and digits only (a space breaks the CSS that GHL computes).
  uid(type, name = '') {
    const slug = (String(name).normalize('NFD').replace(/[^A-Za-z]/g, '') + 'xxxxxx').slice(0, 6);
    return `${type}-${slug}${String(++this.n).padStart(4, '0')}`;
  }

  make(type, name, srcId) {
    const e = clone(DEF[type]);
    e.id = this.uid(type, name);
    e.child = [];
    if (e.extra && e.extra.nodeId) e.extra.nodeId = 'c' + e.id;
    e.tabletStyles = {}; e.tabletWrapper = {}; e.mobileStyles = {}; e.mobileWrapper = {};
    if (srcId) this.map[srcId] = e.id;
    return e;
  }

  rule(s) { this.css.push(s); }
}

export const svgDataUrl = (svg) => `url("data:image/svg+xml;utf8,${encodeURIComponent(svg)}")`;

// ——— Text: f = { family:'h'|'c', weight, size, lh, ls, mobile } (measured on the design) ———
export function text(P, meta, tag, html, f, color, o = {}) {
  const e = P.make(meta, o.name || tag, o.src);
  e.tag = tag;
  e.extra.text = { value: `<${tag}>${f.italic ? `<em>${html}</em>` : html}</${tag}>` };
  e.extra.typography = { value: f.family === 'h' ? 'var(--headlinefont)' : 'var(--contentfont)' };
  e.extra.desktopFontSize = px(f.size);
  e.extra.mobileFontSize = px(f.mobile ?? f.size);
  Object.assign(e.styles, {
    color: { value: color }, boldTextColor: { value: color }, italicTextColor: { value: color },
    underlineTextColor: { value: color }, linkTextColor: { value: o.linkColor || color },
    fontWeight: { value: String(f.weight), desktop: String(f.weight) },
    letterSpacing: { value: String(f.ls), unit: 'px' },
    lineHeight: { value: Math.round((f.lh / f.size) * 1000) / 1000, unit: 'em' },
    textAlign: { value: o.align || 'left' }, textTransform: { value: 'none' },
    paddingTop: px(0), paddingRight: px(0), paddingBottom: px(0), paddingLeft: px(0),
    backgroundColor: { value: 'var(--transparent)' },
  });
  e.wrapper.marginTop = px(o.mt || 0);
  e.wrapper.marginBottom = px(0);
  if (o.maxW) P.rule(`#${e.id}{max-width:${o.maxW}px}`);
  if (o.nowrap) P.rule(html.replace(/<[^>]+>/g, '').length <= 8 ? `#${e.id} ${tag}{white-space:nowrap}` : `@media (min-width:768px){#${e.id} ${tag}{white-space:nowrap}}`);
  if (o.linkColor !== undefined) P.rule(`#${e.id} a{color:inherit !important;text-decoration:none}`);
  return e;
}

// Native image: width = the column's (or fixed), fixed height cropped like the design (cover).
export function image(P, url, o = {}) {
  const e = P.make('image', o.name || 'image', o.src);
  e.extra.imageProperties = { value: { url, altText: o.alt || '', compression: true } };
  e.styles.paddingLeft = px(0); e.styles.paddingRight = px(0); e.styles.paddingTop = px(0); e.styles.paddingBottom = px(0);
  e.styles.textAlign = { value: 'left' };
  if (o.radius) e.styles.borderRadius = { value: o.radius + 'px' };
  e.wrapper.marginTop = px(o.mt || 0);
  const w = o.width ? `${o.width}px` : '100%';
  P.rule(`#${e.id}{width:${w};max-width:100%}#${e.id} img{display:block;width:100% !important;height:${o.height}px !important;object-fit:${o.fit || 'cover'};object-position:center}`);
  if (o.mobileHeight) P.rule(`@media (max-width:767px){#${e.id} img{height:${o.mobileHeight}px !important}}`);
  return e;
}

export function divider(P, color, o = {}) {
  const e = P.make('divider', 'divider', o.src);
  e.extra.dividerProperties = { value: { width: '100%', height: (o.h || 1) + 'px', borderStyle: 'solid', align: 'left', color } };
  e.styles.paddingTop = px(0); e.styles.paddingBottom = px(0);
  e.wrapper.paddingTop = px(0); e.wrapper.paddingBottom = px(0);
  e.wrapper.marginTop = px(o.mt || 0);
  return e;
}

// b = { label, f (measured font), color, bg, border:{width,color}, radius, pad:[t,r,b,l], hover:{fill}, action }
export function button(P, b, o = {}) {
  const e = P.make('button', o.name || 'button', o.src);
  e.extra.text = { value: b.label };
  e.extra.typography = { value: b.f.family === 'h' ? 'var(--headlinefont)' : 'var(--contentfont)' };
  e.extra.desktopFontSize = px(b.f.size);
  e.extra.mobileFontSize = px(b.f.mobile ?? b.f.size);
  const a = b.action || { type: 'none' };
  e.extra.action = { value: a.type };
  if (a.type === 'click-to-call') e.extra.phoneNumber = { value: a.tel };
  if (a.type === 'click-to-mail') e.extra.emailAddress = { value: a.mail };
  if (a.type === 'scroll-to-element') e.extra.scrollToElement = { value: a.target };
  if (a.type === 'url') e.extra.visitWebsite = { value: { url: a.url, newTab: false } };
  e.extra.popupId = { value: '' };
  Object.assign(e.styles, {
    backgroundColor: { value: b.bg || 'var(--transparent)' }, color: { value: b.color }, secondaryColor: { value: b.color }, iconColor: { value: b.color },
    paddingTop: px(b.pad[0]), paddingRight: px(b.pad[1]), paddingBottom: px(b.pad[2]), paddingLeft: px(b.pad[3]),
    fontWeight: { value: String(b.f.weight), desktop: String(b.f.weight) },
    borderColor: { value: b.border ? b.border.color : 'var(--transparent)' },
    borderWidth: { value: b.border ? b.border.width + 'px' : '0px' },
    borderStyle: { value: b.border ? 'solid' : 'none' },
    borderRadius: { value: (b.radius || 0) + 'px' },
    letterSpacing: { value: String(b.f.ls), unit: 'px' },
  });
  e.wrapper.marginTop = px(o.mt || 0);
  e.wrapper.textAlign = { value: 'left' };
  if (b.hover) {
    e.class.hoverAnimation = { value: 'hvr-fade' };
    e.class.hoverFillColor = { value: b.hover.fill };
    e.class.hoverBorderColor = { value: b.border ? b.hover.fill : 'transparent' };
    e.class.hoverDuration = { value: 0.25 };
    e.class.hoverEasing = { value: 'ease-out' };
    // GHL forces white text on hover (.hvr-fade:hover): unreadable on a light button → keep its colour
    P.rule(`#${e.id} a:hover,#${e.id} button:hover,#${e.id} .hvr-fade:hover{color:${b.color} !important}`);
  }
  // GHL draws the border outside the padding, design tools inside it: remove the border width from the padding.
  if (b.border) {
    const w = b.border.width;
    pad4(e.styles, b.pad.map((v) => Math.max(0, v - w)));
  }
  P.rule(`#${e.id} .main-heading-button{line-height:${Math.round((b.f.lh / b.f.size) * 1000) / 1000};white-space:nowrap}#${e.id} .button-icon-start,#${e.id} .button-icon-end{display:none}`);
  return e;
}

// Native menu: name (+ optional logo image), links to anchors, burger menu on mobile.
export function navMenu(P, n, o = {}) {
  const e = P.make('nav-menu-v2', 'menu', o.src);
  e.extra.menuItems = { value: n.items.map((it, i) => ({ id: String(i + 1), title: it.title, goTo: 'url', url: it.url, goToId: '', openInNewTab: false, childs: [], megaMenu: false })) };
  e.extra.includeHeadlineInMenu = { value: !!n.brand };
  e.extra.text = { value: n.brand ? `<p>${n.brand.text}</p>` : '' };
  e.extra.includeLogoInMenu = { value: !!n.logoUrl };
  if (n.logoUrl) e.extra.imageProperties = { value: { ...(e.extra.imageProperties?.value || {}), url: n.logoUrl, width: n.logoSize, height: n.logoSize, altText: '' } };
  e.extra.showCartIcon = { value: false };
  e.extra.showSearchbar = { value: false };
  e.extra.typography = { value: n.f.family === 'h' ? 'var(--headlinefont)' : 'var(--contentfont)' };
  e.extra.desktopFontSize = px(n.f.size);
  e.extra.mobileFontSize = px(n.f.mobile ?? n.f.size);
  e.extra.icon = { value: { ...e.extra.icon.value, color: n.burgerColor } };
  Object.assign(e.styles, {
    paddingTop: px(0), paddingBottom: px(0), paddingLeft: px(0), paddingRight: px(0),
    itemPaddingLeft: px(0), itemPaddingRight: px(0), itemPaddingTop: px(0), itemPaddingBottom: px(0),
    navMenuItemSpacingX: px(n.gap), lineHeight: { value: Math.round((n.f.lh / n.f.size) * 1000) / 1000, unit: 'em' },
    fontWeight: { value: String(n.f.weight) }, letterSpacing: { value: String(n.f.ls), unit: 'px' },
    color: { value: n.color }, hoverTextColor: { value: n.hoverColor || n.color },
    backgroundColor: { value: 'var(--transparent)' }, hoverBackgroundColor: { value: 'var(--transparent)' },
    mobileBackgroundColor: { value: n.mobileBg }, popupBackgroundColor: { value: n.mobileBg }, mobilePopupBackgroundColor: { value: n.mobileBg },
    iconColor: { value: n.burgerColor }, navMenuAlign: { value: 'right' },
    itemBorderStyle: { value: 'none' }, itemBorderWidth: { value: '0px' },
  });
  e.wrapper.marginTop = px(o.mt || 0);
  return e;
}

// ——— Effects ———
/** Native GHL entrance animation (triggered when entering the viewport): animate.css type, duration/delay in seconds. */
export function entrance(el, { type = 'fadeInUp', duration = 0.8, delay = 0, easing = 'ease-out', mobile = true } = {}) {
  el.class = el.class || {};
  el.class.entranceAnimation = { value: `animate__animated animate__${type}` };
  el.class.animationDuration = { value: duration };
  el.class.animationDelay = { value: Math.round(delay * 100) / 100 };
  el.class.animationEasing = { value: easing };
  el.class.animationScale = el.class.animationScale || { value: 1 };
  el.class.disableAnimationsOnMobile = { value: !mobile };
  return el;
}

/** Mixes a colour (#rrggbb or rgba) with black (t > 0) or white (t < 0). */
export function shade(color, t) {
  let r, g, b, a = 1;
  const hex = /^#([0-9a-f]{6})/i.exec(color);
  const rgba = /rgba?\(([^)]+)\)/.exec(color);
  if (hex) { const n = parseInt(hex[1], 16); r = n >> 16; g = (n >> 8) & 255; b = n & 255; }
  else if (rgba) { [r, g, b, a = 1] = rgba[1].split(',').map(Number); }
  else return color;
  const m = (c) => Math.round(t > 0 ? c * (1 - t) : c + (255 - c) * -t);
  return a < 1 ? `rgba(${m(r)}, ${m(g)}, ${m(b)}, ${a})` : '#' + [m(r), m(g), m(b)].map((v) => v.toString(16).padStart(2, '0')).join('');
}

// ——— Structure ———
export function col(P, widthPct, children, o = {}) {
  const c = P.make('col', o.name || 'col', o.src);
  c.styles.width = { value: Math.round(widthPct * 100) / 100, unit: '%' };
  pad4(c.styles, o.pad || [0, 0, 0, 0]);
  c.styles.backgroundColor = { value: o.bg || 'var(--transparent)' };
  c.extra.columnLayout = { value: o.layout || 'column' };
  c.extra.justifyContentColumnLayout = { value: o.justify || 'flex-start' };
  c.extra.alignContentColumnLayout = { value: o.align || 'inherit' };
  c.extra.forceColumnLayoutForMobile = { value: true };
  if (o.bgImage) c.extra.bgImage = { value: { mediaType: 'image', url: o.bgImage, opacity: '1', options: o.bgOption || 'bgCover', svgCode: '', videoUrl: '', videoThumbnail: '', videoLoop: true } };
  if (o.mobilePad) pad4(c.mobileStyles, o.mobilePad);
  c.child = children.map((e) => e.id);
  c._els = children;
  return c;
}

export function row(P, cols, o = {}) {
  const r = P.make('row', o.name || 'row', o.src);
  pad4(r.styles, o.pad || [0, 0, 0, 0]);
  r.styles.backgroundColor = { value: 'var(--transparent)' };
  r.extra.rowWidth = { value: 100, unit: '%' };
  r.class.alignRow = { value: 'row-align-center' };
  r.wrapper.marginTop = px(o.mt || 0);
  r.wrapper.marginBottom = px(0);
  r.child = cols.map((c) => c.id);
  r._cols = cols;
  return r;
}

export function section(P, name, rows, o = {}) {
  const s = P.make('section', name, o.src);
  s.styles.backgroundColor = { value: o.bg || 'var(--transparent)' };
  pad4(s.styles, o.pad || [0, 0, 0, 0]);
  if (o.mobilePad) pad4(s.mobileStyles, o.mobilePad);
  if (o.bgImage) s.extra.bgImage = { value: { mediaType: 'image', url: o.bgImage, opacity: '1', options: o.bgOption || 'bgCover', svgCode: '', videoUrl: '', videoThumbnail: '', videoLoop: true } };
  s.extra.allowRowMaxWidth = { value: false };
  s.child = rows.map((r) => r.id);
  s.title = name;
  const elements = [];
  for (const r of rows) {
    elements.push(r);
    for (const c of r._cols) { elements.push(c); for (const e of c._els) elements.push(e); delete c._els; }
    delete r._cols;
  }
  P.sections.push({ id: s.id, metaData: s, elements, sequence: P.sections.length, general: { colors: [], fontsForPreview: [], rootVars: {}, sectionStyles: '', customFonts: [] } });
  return s;
}

/** Full autosave body. fonts = { headline, content }; colors = [{label,value}] */
export function pageBody(P, { fonts, colors, textColor, background }) {
  const body = clone(BASE_PAGE);
  delete body.funnelId;
  body.pageData.sections = P.sections;
  for (const s of P.sections) s.general.fontsForPreview = [`'${fonts.headline}'`, `'${fonts.content}'`];
  const st = body.pageData.settings.settings;
  const v = (f) => '--' + f.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  st.typography.fonts.headlineFont.value = { text: fonts.headline, value: `var(${v(fonts.headline)})` };
  st.typography.fonts.contentFont.value = { text: fonts.content, value: `var(${v(fonts.content)})` };
  st.typography.colors.textColor.value = { label: 'Text', value: textColor };
  st.background.backgroundColor = { value: background || 'var(--white)' };
  const g = body.pageData.general.general;
  g.fontsToLoad = [...new Set([fonts.headline, fonts.content])];
  g.fontsToLoadForPreview = g.fontsToLoad;
  g.colors.push(...colors);
  body.pageData.fontsForPreview = g.fontsToLoad.map((f) => `'${f}'`);
  body.pageData.pageStyles = body.pageData.pageStyles
    .replace("--inter: 'Inter';", `--inter: 'Inter';\n${v(fonts.headline)}: '${fonts.headline}';\n${v(fonts.content)}: '${fonts.content}';`)
    .replace("--headlinefont: 'Inter';", `--headlinefont: '${fonts.headline}';`)
    .replace("--contentfont: 'Inter';", `--contentfont: '${fonts.content}';`)
    .replace('--text-color: #000000;', `--text-color: ${textColor};`);
  g.pageStyles = P.css.join('\n'); // the editor's "Custom CSS" field
  body.pageData.trackingCode = { headerCode: '', footerCode: '' };
  body.pageVersion = 2;
  return body;
}
