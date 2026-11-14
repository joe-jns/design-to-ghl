// Builds the "landing" Figma fixture: files shaped exactly like the Figma REST v1 responses
//   landing/nodes.json        GET /v1/files/:key/nodes?ids=1:2&geometry=paths
//   landing/image-fills.json  GET /v1/files/:key/images
//   landing/file.json         GET /v1/files/:key?depth=2
//   landing/renders/*.svg     GET /v1/images/:key?format=svg (one file per node; the phone icon is left out on
//                             purpose so the geometry fallback is exercised)
// A small auto-layout solver computes absoluteBoundingBox for every node, as Figma would.
// Usage: node test/fixtures/figma/build-fixture.mjs   (then python make-images.py landing/images)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'landing');
fs.mkdirSync(path.join(DIR, 'renders'), { recursive: true });

// ——— helpers ———
const rgb = (hex, a = 1) => { const n = parseInt(hex.slice(1), 16); return { r: ((n >> 16) & 255) / 255, g: ((n >> 8) & 255) / 255, b: (n & 255) / 255, a }; };
const solid = (hex, opacity) => ({ blendMode: 'NORMAL', type: 'SOLID', ...(opacity !== undefined ? { opacity } : {}), color: rgb(hex) });
const imageFill = (ref, scaleMode = 'FILL') => ({ blendMode: 'NORMAL', type: 'IMAGE', scaleMode, imageRef: ref, imageTransform: [[1, 0, 0], [0, 1, 0]], scalingFactor: 0.5, rotation: 0, filters: { exposure: 0, contrast: 0, saturation: 0, temperature: 0, tint: 0, highlights: 0, shadows: 0 } });
const REF = { hero: 'a1f3c9e27b5d4c1e8f0a9b7c6d5e4f3a2b1c0d9e', card1: 'b2e4d8f16a3c5e7b9d1f2a4c6e8b0d3f5a7c9e1b', card2: 'c3d5e7f9a1b3c5d7e9f1a3b5c7d9e1f3a5b7c9d1', card3: 'd4c6e8a0b2d4f6a8c0e2b4d6f8a0c2e4b6d8f0a2', team: 'e5b7d9f1c3e5a7b9d1f3c5e7a9b1d3f5c7e9a1b3' };

let seq = 10;
const nid = (prefix = '1') => `${prefix}:${seq++}`;
const base = (type, name, o = {}) => ({ id: o.id || nid(), name, type, ...(o.visible === false ? { visible: false } : {}), scrollBehavior: 'SCROLLS', blendMode: 'PASS_THROUGH' });
const font = (family, weight, size, lh, o = {}) => ({
  fontFamily: family, fontPostScriptName: `${family.replace(/\s/g, '')}-${{ 400: 'Regular', 500: 'Medium', 600: 'SemiBold', 700: 'Bold' }[weight]}`,
  fontWeight: weight, fontSize: size, textAlignHorizontal: o.align || 'LEFT', textAlignVertical: 'TOP', letterSpacing: o.ls || 0,
  lineHeightPx: lh, lineHeightPercent: Math.round((lh / (size * 1.2)) * 1000) / 10, lineHeightPercentFontSize: Math.round((lh / size) * 1000) / 10, lineHeightUnit: 'PIXELS',
  textAutoResize: o.resize || 'HEIGHT', ...(o.textCase ? { textCase: o.textCase } : {}), ...(o.italic ? { italic: true } : {}),
});

// node specs for the solver: { node, w, h, sx: FIXED|HUG|FILL, sy, kids, rx, ry (free frames) }
function frame(type, name, o, kids = []) {
  const n = {
    ...base(type, name, o), children: [],
    ...(type === 'INSTANCE' ? { componentId: o.componentId, componentProperties: {}, overrides: [] } : {}),
    background: [], fills: o.fills || [], strokes: o.strokes || [], strokeWeight: o.strokeWeight ?? 1, strokeAlign: o.strokeAlign || 'INSIDE',
    ...(o.individualStrokeWeights ? { individualStrokeWeights: o.individualStrokeWeights } : {}),
    backgroundColor: { r: 0, g: 0, b: 0, a: 0 }, clipsContent: !!o.clip, cornerRadius: o.radius, ...(o.radii ? { rectangleCornerRadii: o.radii } : {}), cornerSmoothing: 0,
    effects: o.effects || [], interactions: [], exportSettings: [],
  };
  if (o.radius === undefined) delete n.cornerRadius;
  if (o.layout) {
    Object.assign(n, {
      layoutMode: o.layout, itemSpacing: o.gap || 0, counterAxisSpacing: o.rowGap, layoutWrap: o.wrap ? 'WRAP' : 'NO_WRAP',
      paddingTop: o.pad?.[0] || 0, paddingRight: o.pad?.[1] || 0, paddingBottom: o.pad?.[2] || 0, paddingLeft: o.pad?.[3] || 0,
      primaryAxisAlignItems: o.main || 'MIN', counterAxisAlignItems: o.cross || 'MIN',
      primaryAxisSizingMode: (o.layout === 'HORIZONTAL' ? o.sx : o.sy) === 'HUG' ? 'AUTO' : 'FIXED',
      counterAxisSizingMode: (o.layout === 'HORIZONTAL' ? o.sy : o.sx) === 'HUG' ? 'AUTO' : 'FIXED',
    });
    if (o.rowGap === undefined) delete n.counterAxisSpacing;
  }
  return { node: n, w: o.w || 0, h: o.h || 0, sx: o.sx || 'FIXED', sy: o.sy || 'FIXED', kids, rx: o.rx, ry: o.ry };
}
function text(name, chars, style, o = {}) {
  const n = {
    ...base('TEXT', name, o), fills: [o.fill || solid('#1B2B20')], strokes: [], strokeWeight: 1, strokeAlign: 'OUTSIDE', effects: [], characters: chars, style,
    layoutVersion: 4, characterStyleOverrides: o.overrides || [], styleOverrideTable: o.table || {}, lineTypes: chars.split('\n').map(() => 'NONE'), lineIndentations: chars.split('\n').map(() => 0), interactions: [],
  };
  return { node: n, w: o.w, h: o.h, sx: o.sx || (style.textAutoResize === 'WIDTH_AND_HEIGHT' ? 'HUG' : 'FIXED'), sy: 'HUG', kids: [], rx: o.rx, ry: o.ry, leaf: true };
}
function shape(type, name, o) {
  const n = { ...base(type, name, o), fills: o.fills || [], strokes: o.strokes || [], strokeWeight: o.strokeWeight ?? 1, strokeAlign: o.strokeAlign || (type === 'LINE' ? 'CENTER' : 'INSIDE'), effects: o.effects || [], interactions: [] };
  if (o.radius !== undefined) n.cornerRadius = o.radius;
  if (type === 'ELLIPSE') n.arcData = { startingAngle: 0, endingAngle: 6.2831854820251465, innerRadius: 0 };
  if (o.fillGeometry) n.fillGeometry = o.fillGeometry;
  if (o.strokeGeometry) n.strokeGeometry = o.strokeGeometry;
  if (type !== 'LINE' && !o.fillGeometry) n.fillGeometry = [];
  return { node: n, w: o.w, h: o.h, sx: o.sx || 'FIXED', sy: o.sy || 'FIXED', kids: [], rx: o.rx, ry: o.ry, leaf: true };
}

// ——— solver (measure bottom-up, place top-down) ———
function measure(s) {
  s.kids.forEach(measure);
  const n = s.node;
  if (!n.layoutMode) return;
  const row = n.layoutMode === 'HORIZONTAL';
  const flow = s.kids;
  const mainSizes = flow.map((k) => (row ? (k.sx === 'FILL' ? 0 : k.w) : (k.sy === 'FILL' ? 0 : k.h)));
  const crossSizes = flow.map((k) => (row ? k.h : k.w));
  const main = mainSizes.reduce((a, v) => a + v, 0) + (n.itemSpacing || 0) * Math.max(0, flow.length - 1) + (row ? n.paddingLeft + n.paddingRight : n.paddingTop + n.paddingBottom);
  const cross = Math.max(0, ...crossSizes) + (row ? n.paddingTop + n.paddingBottom : n.paddingLeft + n.paddingRight);
  if (row) { if (s.sx === 'HUG') s.w = main; if (s.sy === 'HUG') s.h = cross; } else { if (s.sy === 'HUG') s.h = main; if (s.sx === 'HUG') s.w = cross; }
}
function place(s, x, y, parent) {
  const n = s.node;
  n.absoluteBoundingBox = { x, y, width: s.w, height: s.h };
  n.absoluteRenderBounds = { x, y, width: s.w, height: s.h };
  n.constraints = { vertical: 'TOP', horizontal: 'LEFT' };
  n.relativeTransform = [[1, 0, parent ? x - parent.absoluteBoundingBox.x : 0], [0, 1, parent ? y - parent.absoluteBoundingBox.y : 0]];
  n.size = { x: s.w, y: s.h };
  if (parent?.layoutMode) {
    n.layoutAlign = (parent.layoutMode === 'HORIZONTAL' ? s.sy : s.sx) === 'FILL' ? 'STRETCH' : 'INHERIT';
    n.layoutGrow = (parent.layoutMode === 'HORIZONTAL' ? s.sx : s.sy) === 'FILL' ? 1 : 0;
    n.layoutSizingHorizontal = s.sx; n.layoutSizingVertical = s.sy;
  }
  n.children = s.kids.map((k) => k.node);
  if (!s.kids.length && !s.leaf) n.children = [];
  if (s.leaf) delete n.children;
  if (!n.layoutMode) { s.kids.forEach((k) => place(k, x + k.rx, y + k.ry, n)); return; }
  const row = n.layoutMode === 'HORIZONTAL';
  const [pt, pr, pb, pl] = [n.paddingTop, n.paddingRight, n.paddingBottom, n.paddingLeft];
  const innerMain = row ? s.w - pl - pr : s.h - pt - pb, innerCross = row ? s.h - pt - pb : s.w - pl - pr;
  const fills = s.kids.filter((k) => (row ? k.sx : k.sy) === 'FILL');
  const fixed = s.kids.filter((k) => !fills.includes(k)).reduce((a, k) => a + (row ? k.w : k.h), 0);
  const gaps = (n.itemSpacing || 0) * Math.max(0, s.kids.length - 1);
  const each = fills.length ? (innerMain - fixed - gaps) / fills.length : 0;
  for (const k of s.kids) {
    if ((row ? k.sx : k.sy) === 'FILL') { if (row) k.w = each; else k.h = each; }
    if ((row ? k.sy : k.sx) === 'FILL') { if (row) k.h = innerCross; else k.w = innerCross; }
    measure(k); // children of a FILL child depend on its new size
  }
  const used = s.kids.reduce((a, k) => a + (row ? k.w : k.h), 0);
  let pos = 0, step = n.itemSpacing || 0;
  if (n.primaryAxisAlignItems === 'CENTER') pos = (innerMain - used - gaps) / 2;
  if (n.primaryAxisAlignItems === 'MAX') pos = innerMain - used - gaps;
  if (n.primaryAxisAlignItems === 'SPACE_BETWEEN' && s.kids.length > 1) step = (innerMain - used) / (s.kids.length - 1);
  for (const k of s.kids) {
    const ks = row ? k.h : k.w;
    const c = n.counterAxisAlignItems === 'CENTER' ? (innerCross - ks) / 2 : n.counterAxisAlignItems === 'MAX' ? innerCross - ks : 0;
    if (row) place(k, x + pl + pos, y + pt + c, n); else place(k, x + pl + c, y + pt + pos, n);
    pos += (row ? k.w : k.h) + step;
  }
}

// ——— components ———
const COMPONENTS = {
  '3:10': { key: '9f1c2b3a4d5e6f708192a3b4c5d6e7f8091a2b3c', name: 'Variant=Primary, Size=Large', description: '', componentSetId: '3:9', documentationLinks: [] },
  '3:14': { key: '0a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d', name: 'Variant=Outline, Size=Large', description: '', componentSetId: '3:9', documentationLinks: [] },
  '3:20': { key: '1b2c3d4e5f6071829304a5b6c7d8e9f001a2b3c4', name: 'Btn/Small', description: 'Compact header button', documentationLinks: [] },
};
const COMPONENT_SETS = { '3:9': { key: '2c3d4e5f60718293a4b5c6d7e8f9001a2b3c4d5e', name: 'Button', description: '' } };

const ARROW = 'M10.2929 3.29289C10.6834 2.90237 11.3166 2.90237 11.7071 3.29289L16.7071 8.29289C17.0976 8.68342 17.0976 9.31658 16.7071 9.70711L11.7071 14.7071C11.3166 15.0976 10.6834 15.0976 10.2929 14.7071C9.90237 14.3166 9.90237 13.6834 10.2929 13.2929L13.5858 10H2C1.44772 10 1 9.55228 1 9C1 8.44772 1.44772 8 2 8H13.5858L10.2929 4.70711C9.90237 4.31658 9.90237 3.68342 10.2929 3.29289Z';
const LEAF = 'M16 6C10 6 7 10.5 7 15.5C7 20 10 24 16 26C22 24 25 20 25 15.5C25 10.5 22 6 16 6ZM16 9V23';
const MAIL = 'M2 4H18C18.5523 4 19 4.44772 19 5V15C19 15.5523 18.5523 16 18 16H2C1.44772 16 1 15.5523 1 15V5C1 4.44772 1.44772 4 2 4ZM3 6.4V14H17V6.4L10 11L3 6.4ZM4.2 6L10 9.8L15.8 6H4.2Z';
const PHONE = 'M5.5 2H8L9.5 6L7.5 7.5C8.4 9.4 10.6 11.6 12.5 12.5L14 10.5L18 12V14.5C18 16.4 16.4 18 14.5 18C7.6 18 2 12.4 2 5.5C2 3.6 3.6 2 5.5 2Z';
const vec = (name, w, h, d, color, o = {}) => shape('VECTOR', name, { w, h, fills: [solid(color)], fillGeometry: [{ path: d, windingRule: 'NONZERO', overrideID: null }], ...o });

// ——— the page ———
const DARK = '#12261A', LIME = '#E4F06A', CREAM = '#F6F4EE', INK = '#1B2B20';

const header = frame('FRAME', 'Header', { layout: 'HORIZONTAL', w: 1440, h: 88, sx: 'FIXED', sy: 'FIXED', pad: [0, 120, 0, 120], main: 'SPACE_BETWEEN', cross: 'CENTER', fills: [solid('#FFFFFF')], strokes: [solid('#000000', 0.08)], individualStrokeWeights: { top: 0, right: 0, bottom: 1, left: 0 } }, [
  frame('FRAME', 'Logo', { layout: 'HORIZONTAL', sx: 'HUG', sy: 'HUG', gap: 10, cross: 'CENTER' }, [
    frame('FRAME', 'Logo mark', { w: 32, h: 32, sx: 'FIXED', sy: 'FIXED' }, [
      shape('ELLIPSE', 'Circle', { w: 32, h: 32, rx: 0, ry: 0, fills: [solid('#2F6B3F')] }),
      vec('Leaf', 18, 20, LEAF, '#FFFFFF', { rx: 7, ry: 6 }),
    ]),
    text('Brand', 'Verdant', font('Fraunces', 700, 22, 28, { resize: 'WIDTH_AND_HEIGHT' }), { w: 92, h: 28 }),
  ]),
  frame('FRAME', 'Menu', { layout: 'HORIZONTAL', sx: 'HUG', sy: 'HUG', gap: 40, cross: 'CENTER' }, [
    text('Link', 'Services', font('Inter', 500, 16, 24, { resize: 'WIDTH_AND_HEIGHT' }), { w: 64, h: 24 }),
    text('Link', 'Projects', font('Inter', 500, 16, 24, { resize: 'WIDTH_AND_HEIGHT' }), { w: 62, h: 24 }),
    text('Link', 'About', font('Inter', 500, 16, 24, { resize: 'WIDTH_AND_HEIGHT' }), { w: 46, h: 24 }),
  ]),
  frame('INSTANCE', 'Btn Call', { componentId: '3:20', layout: 'HORIZONTAL', sx: 'HUG', sy: 'HUG', pad: [12, 22, 12, 22], main: 'CENTER', cross: 'CENTER', fills: [solid('#2F6B3F')], radius: 8 }, [
    text('Label', 'Call us', font('Inter', 600, 15, 22, { resize: 'WIDTH_AND_HEIGHT' }), { w: 52, h: 22, fill: solid('#FFFFFF') }),
  ]),
]);

const heroBtnId = '1:300';
const hero = frame('FRAME', 'Hero', {
  layout: 'VERTICAL', w: 1440, h: 760, sx: 'FIXED', sy: 'FIXED', pad: [120, 120, 120, 120], gap: 28, main: 'CENTER', cross: 'MIN',
  fills: [imageFill(REF.hero), { blendMode: 'NORMAL', type: 'GRADIENT_LINEAR', gradientHandlePositions: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }, { x: 0, y: 1 }], gradientStops: [{ color: rgb('#0B1A10', 0.88), position: 0 }, { color: rgb('#0B1A10', 0.55), position: 0.5 }, { color: rgb('#0B1A10', 0), position: 1 }] }],
}, [
  text('Eyebrow', 'Spring 2026 · Garden design', font('Inter', 600, 14, 20, { resize: 'WIDTH_AND_HEIGHT', ls: 2.8, textCase: 'UPPER' }), { w: 290, h: 20, fill: solid(LIME) }),
  text('Headline', 'Grow a garden\nyou love to live in', font('Fraunces', 700, 72, 80), {
    w: 760, h: 160, fill: solid('#FFFFFF'),
    overrides: [...Array(18).fill(0), 1, 1, 1, 1],
    table: { 1: { fontWeight: 400, italic: true, fills: [solid(LIME)] } },
  }),
  text('Intro', 'We design, plant and care for gardens across Brussels and Wallonia — from a first sketch to the first harvest, with one team you can call by name.', font('Inter', 400, 20, 32), { w: 560, h: 96, fill: solid('#FFFFFF', 0.85) }),
  frame('INSTANCE', 'Button', { id: heroBtnId, componentId: '3:10', layout: 'HORIZONTAL', sx: 'HUG', sy: 'HUG', pad: [18, 32, 18, 32], gap: 10, main: 'CENTER', cross: 'CENTER', fills: [solid(LIME)], radius: 999, effects: [{ type: 'DROP_SHADOW', visible: true, color: rgb('#000000', 0.18), blendMode: 'NORMAL', offset: { x: 0, y: 8 }, radius: 24, spread: 0, showShadowBehindNode: false }] }, [
    text('Label', 'Book a free visit', font('Inter', 600, 17, 24, { resize: 'WIDTH_AND_HEIGHT' }), { id: `I${heroBtnId};3:11`, w: 140, h: 24, fill: solid(INK) }),
    vec('Arrow', 18, 18, ARROW, INK, { id: `I${heroBtnId};3:12` }),
  ]),
]);

const card = (title, body, ref) => frame('FRAME', 'Card', { layout: 'VERTICAL', sx: 'FILL', sy: 'HUG', fills: [solid('#FFFFFF')], strokes: [solid('#000000', 0.08)], radius: 16, clip: true, effects: [{ type: 'DROP_SHADOW', visible: true, color: rgb('#1B2B20', 0.06), blendMode: 'NORMAL', offset: { x: 0, y: 8 }, radius: 24, spread: 0, showShadowBehindNode: false }] }, [
  shape('RECTANGLE', 'Photo', { sx: 'FILL', w: 0, h: 240, fills: [imageFill(ref)] }),
  frame('FRAME', 'Body', { layout: 'VERTICAL', sx: 'FILL', sy: 'HUG', pad: [28, 28, 32, 28], gap: 12 }, [
    text('Title', title, font('Inter', 600, 24, 32), { sx: 'FILL', w: 0, h: 32, fill: solid(INK) }),
    text('Text', body, font('Inter', 400, 16, 26), { sx: 'FILL', w: 0, h: 78, fill: solid('#4A5A4F') }),
  ]),
]);
const services = frame('FRAME', 'Services', { layout: 'VERTICAL', w: 1440, sx: 'FIXED', sy: 'HUG', pad: [120, 120, 120, 120], gap: 56, cross: 'CENTER', fills: [solid(CREAM)] }, [
  frame('FRAME', 'Heading', { layout: 'VERTICAL', sx: 'HUG', sy: 'HUG', gap: 16, cross: 'CENTER' }, [
    text('Eyebrow', 'What we do', font('Inter', 600, 14, 20, { resize: 'WIDTH_AND_HEIGHT', ls: 2.8, textCase: 'UPPER', align: 'CENTER' }), { w: 110, h: 20, fill: solid('#2F6B3F') }),
    text('Title', 'Gardens designed around\nthe way you live', font('Fraunces', 600, 48, 56, { align: 'CENTER' }), { w: 720, h: 112, fill: solid(INK) }),
  ]),
  frame('FRAME', 'Cards', { layout: 'HORIZONTAL', sx: 'FILL', sy: 'HUG', gap: 32 }, [
    card('Garden design', 'A plan drawn for your soil, your light and your habits, with planting lists you can follow season by season.', REF.card1),
    card('Planting & build', 'Terraces, paths, ponds and borders built by our own crew, with plants grown in local nurseries.', REF.card2),
    card('Year-round care', 'Pruning, mowing and seasonal checks, so the garden keeps getting better long after we leave.', REF.card3),
  ]),
]);

const about = frame('FRAME', 'About', { w: 1440, h: 640, sx: 'FIXED', sy: 'FIXED', fills: [solid('#FFFFFF')], clip: true }, [
  shape('ELLIPSE', 'Blob', { w: 220, h: 220, rx: 1180, ry: 40, fills: [{ blendMode: 'NORMAL', type: 'GRADIENT_RADIAL', gradientHandlePositions: [{ x: 0.5, y: 0.5 }, { x: 1, y: 0.5 }, { x: 0.5, y: 1 }], gradientStops: [{ color: rgb('#E4F06A', 0.9), position: 0 }, { color: rgb('#E4F06A', 0), position: 1 }] }] }),
  text('Title', 'Thirty years of\nliving gardens', font('Fraunces', 600, 44, 52), { rx: 120, ry: 150, w: 520, h: 104, fill: solid(INK) }),
  text('Text', 'Our award-winning team has planted more than 900 gardens. We still visit the first one every spring — it is the best proof that a garden only gets better with care.', font('Inter', 400, 17, 28), {
    rx: 120, ry: 282, w: 500, h: 112, fill: solid('#4A5A4F'),
    overrides: [...Array(4).fill(0), ...Array(13).fill(2)], table: { 2: { fontWeight: 700 } },
  }),
  Object.assign(frame('INSTANCE', 'Learn more', { componentId: '3:14', layout: 'HORIZONTAL', sx: 'HUG', sy: 'HUG', pad: [16, 28, 16, 28], main: 'CENTER', cross: 'CENTER', strokes: [solid(INK)], strokeWeight: 1.5, radius: 999 }, [
    text('Label', 'Our story', font('Inter', 600, 16, 24, { resize: 'WIDTH_AND_HEIGHT' }), { w: 76, h: 24, fill: solid(INK) }),
  ]), { rx: 120, ry: 430 }),
  shape('RECTANGLE', 'Team photo', { rx: 740, ry: 80, w: 580, h: 480, radius: 24, fills: [imageFill(REF.team)] }),
]);

const contact = (label, iconName, d, withRender) => frame('FRAME', label, { layout: 'HORIZONTAL', sx: 'HUG', sy: 'HUG', gap: 10, cross: 'CENTER' }, [
  Object.assign(frame('FRAME', iconName, { w: 20, h: 20, sx: 'FIXED', sy: 'FIXED' }, [vec('Vector', 20, 20, d, LIME, { rx: 0, ry: 0 })]), { withRender }),
  text('Text', label === 'Mail' ? 'hello@verdant.example' : '+32 2 555 01 23', font('Inter', 400, 16, 24, { resize: 'WIDTH_AND_HEIGHT' }), { w: label === 'Mail' ? 172 : 120, h: 24, fill: solid('#FFFFFF') }),
]);
const mailRow = contact('Mail', 'Icon / Mail', MAIL, true);
const phoneRow = contact('Phone', 'Icon / Phone', PHONE, false);
const footer = frame('FRAME', 'Footer', { layout: 'VERTICAL', w: 1440, sx: 'FIXED', sy: 'HUG', pad: [64, 120, 40, 120], gap: 32, fills: [solid(DARK)] }, [
  frame('FRAME', 'Footer top', { layout: 'HORIZONTAL', sx: 'FILL', sy: 'HUG', main: 'SPACE_BETWEEN', cross: 'CENTER' }, [
    text('Brand', 'Verdant', font('Fraunces', 700, 28, 36, { resize: 'WIDTH_AND_HEIGHT' }), { w: 116, h: 36, fill: solid('#FFFFFF') }),
    frame('FRAME', 'Contact', { layout: 'HORIZONTAL', sx: 'HUG', sy: 'HUG', gap: 32, cross: 'CENTER' }, [mailRow, phoneRow]),
  ]),
  shape('LINE', 'Divider', { sx: 'FILL', w: 0, h: 0, strokes: [solid('#FFFFFF', 0.15)], strokeWeight: 1 }),
  text('Legal', '© 2026 Verdant Gardens. All rights reserved.', font('Inter', 400, 14, 20, { resize: 'WIDTH_AND_HEIGHT' }), { w: 300, h: 20, fill: solid('#FFFFFF', 0.6) }),
]);

const sections = [header, hero, services, about, footer];
sections.forEach(measure);
let y = 0;
for (const s of sections) { s.rx = 0; s.ry = y; y += s.h; }
const top = frame('FRAME', 'Landing — Desktop', { id: '1:2', w: 1440, h: y, sx: 'FIXED', sy: 'FIXED', fills: [solid('#FFFFFF')], clip: true }, sections);
place(top, 0, 0, null);
top.node.constraints = { vertical: 'TOP', horizontal: 'LEFT' };

// ——— write the responses ———
const nodes = {
  name: 'Verdant — Website', lastModified: '2026-11-10T09:12:44Z', thumbnailUrl: 'https://s3-alpha.figma.com/thumbnails/fixture', version: '2154876301', role: 'owner', editorType: 'figma', linkAccess: 'view',
  nodes: { '1:2': { document: top.node, components: COMPONENTS, componentSets: COMPONENT_SETS, schemaVersion: 0, styles: {} } },
};
fs.writeFileSync(path.join(DIR, 'nodes.json'), JSON.stringify(nodes, null, 1));
fs.writeFileSync(path.join(DIR, 'image-fills.json'), JSON.stringify({ error: false, status: 200, meta: { images: { [REF.hero]: 'images/hero.png', [REF.card1]: 'images/card-1.png', [REF.card2]: 'images/card-2.png', [REF.card3]: 'images/card-3.png', [REF.team]: 'images/team.png' } } }, null, 1));
fs.writeFileSync(path.join(DIR, 'file.json'), JSON.stringify({
  name: nodes.name, lastModified: nodes.lastModified, version: nodes.version, role: 'owner', editorType: 'figma', schemaVersion: 0,
  document: { id: '0:0', name: 'Document', type: 'DOCUMENT', scrollBehavior: 'SCROLLS', children: [{ id: '0:1', name: 'Website', type: 'CANVAS', scrollBehavior: 'SCROLLS', backgroundColor: rgb('#F5F5F5'), prototypeStartNodeID: null, flowStartingPoints: [], prototypeDevice: { type: 'NONE', rotation: 'NONE' }, children: [{ id: '1:2', name: top.node.name, type: 'FRAME', scrollBehavior: 'SCROLLS', absoluteBoundingBox: top.node.absoluteBoundingBox }, { id: '9:1', name: 'Moodboard', type: 'SECTION', scrollBehavior: 'SCROLLS', absoluteBoundingBox: { x: 1600, y: 0, width: 2400, height: 1600 } }] }] },
  components: COMPONENTS, componentSets: COMPONENT_SETS, styles: {},
}, null, 1));

// SVG renders, as Figma exports them (ids like paint0_linear…, fill="none" root, width/height = node size)
const find = (n, f) => (f(n) ? n : (n.children || []).map((k) => find(k, f)).find(Boolean));
const svgOf = (n, inner) => `<svg width="${n.size.x}" height="${n.size.y}" viewBox="0 0 ${n.size.x} ${n.size.y}" fill="none" xmlns="http://www.w3.org/2000/svg">\n${inner}\n</svg>\n`;
const arrow = find(top.node, (n) => n.name === 'Arrow');
fs.writeFileSync(path.join(DIR, 'renders', arrow.id.replace(/[:;]/g, '-') + '.svg'), svgOf(arrow, `<path fill-rule="evenodd" clip-rule="evenodd" d="${ARROW}" fill="#1B2B20"/>`));
const mark = find(top.node, (n) => n.name === 'Logo mark');
fs.writeFileSync(path.join(DIR, 'renders', mark.id.replace(/[:;]/g, '-') + '.svg'), svgOf(mark, `<circle cx="16" cy="16" r="16" fill="url(#paint0_linear_12_7)"/>\n<path d="${LEAF}" stroke="white" stroke-width="2" stroke-linecap="round"/>\n<defs>\n<linearGradient id="paint0_linear_12_7" x1="0" y1="0" x2="32" y2="32" gradientUnits="userSpaceOnUse">\n<stop stop-color="#3C8A50"/>\n<stop offset="1" stop-color="#245232"/>\n</linearGradient>\n</defs>`));
const mail = find(top.node, (n) => n.name === 'Icon / Mail');
fs.writeFileSync(path.join(DIR, 'renders', mail.id.replace(/[:;]/g, '-') + '.svg'), svgOf(mail, `<path fill-rule="evenodd" clip-rule="evenodd" d="${MAIL}" fill="#E4F06A"/>`));
console.log('fixture written to', DIR, '— page height', y);
