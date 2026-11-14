// Figma paints, strokes, corners and effects → CSS (and SVG paint servers for shapes drawn locally).
// All functions are pure: they take Figma REST node data and return CSS property objects (camelCase keys).

const r3 = (v) => Math.round(v * 1000) / 1000;
const hex2 = (v) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0');

/** Figma color {r,g,b,a} in 0..1 (times an extra opacity) → CSS color. */
export function cssColor(c, opacity = 1) {
  if (!c) return 'transparent';
  const a = (c.a ?? 1) * opacity;
  if (a >= 0.999) return `#${hex2(c.r)}${hex2(c.g)}${hex2(c.b)}`;
  return `rgba(${Math.round(c.r * 255)}, ${Math.round(c.g * 255)}, ${Math.round(c.b * 255)}, ${r3(a)})`;
}

export const visiblePaints = (paints) => (paints || []).filter((p) => p && p.visible !== false);

/** Gradient handles (normalized to the node box) → CSS linear-gradient, exact for any angle and box ratio. */
export function linearGradientCss(paint, w, h) {
  const [p0, p1] = paint.gradientHandlePositions || [{ x: 0.5, y: 0 }, { x: 0.5, y: 1 }];
  const dx = (p1.x - p0.x) * w, dy = (p1.y - p0.y) * h;
  const rad = Math.atan2(dx, -dy); // CSS: 0deg points up, 90deg points right
  const deg = ((rad * 180) / Math.PI + 360) % 360;
  const ux = Math.sin(rad), uy = -Math.cos(rad);
  const L = Math.abs(w * ux) + Math.abs(h * uy) || 1; // CSS gradient line length
  const t = (p) => ((p.x * w - w / 2) * ux + (p.y * h - h / 2) * uy + L / 2) / L;
  const t0 = t(p0), t1 = t(p1);
  const op = paint.opacity ?? 1;
  const stops = (paint.gradientStops || []).map((s) => `${cssColor(s.color, op)} ${r3((t0 + s.position * (t1 - t0)) * 100)}%`);
  return `linear-gradient(${r3(deg)}deg, ${stops.join(', ')})`;
}

export function radialGradientCss(paint, w, h) {
  const [p0, p1, p2] = paint.gradientHandlePositions || [{ x: 0.5, y: 0.5 }, { x: 1, y: 0.5 }, { x: 0.5, y: 1 }];
  const rx = Math.hypot((p1.x - p0.x) * w, (p1.y - p0.y) * h) || w / 2;
  const ry = Math.hypot((p2.x - p0.x) * w, (p2.y - p0.y) * h) || h / 2;
  const op = paint.opacity ?? 1;
  const stops = (paint.gradientStops || []).map((s) => `${cssColor(s.color, op)} ${r3(s.position * 100)}%`);
  return `radial-gradient(${r3(rx)}px ${r3(ry)}px at ${r3(p0.x * 100)}% ${r3(p0.y * 100)}%, ${stops.join(', ')})`;
}

export function angularGradientCss(paint, w, h) {
  const [p0, p1] = paint.gradientHandlePositions || [{ x: 0.5, y: 0.5 }, { x: 1, y: 0.5 }];
  const deg = ((Math.atan2((p1.x - p0.x) * w, -(p1.y - p0.y) * h) * 180) / Math.PI + 360) % 360;
  const op = paint.opacity ?? 1;
  const stops = (paint.gradientStops || []).map((s) => `${cssColor(s.color, op)} ${r3(s.position * 100)}%`);
  return `conic-gradient(from ${r3(deg)}deg at ${r3(p0.x * 100)}% ${r3(p0.y * 100)}%, ${stops.join(', ')})`;
}

export function gradientCss(paint, w, h) {
  if (paint.type === 'GRADIENT_LINEAR') return linearGradientCss(paint, w, h);
  if (paint.type === 'GRADIENT_RADIAL' || paint.type === 'GRADIENT_DIAMOND') return radialGradientCss(paint, w, h);
  if (paint.type === 'GRADIENT_ANGULAR') return angularGradientCss(paint, w, h);
  return null;
}

const SIZE = { FILL: 'cover', FIT: 'contain', STRETCH: '100% 100%' };

/**
 * Stacked fills → background CSS. Figma lists fills bottom → top; CSS lists background layers top → bottom.
 * imageSrc(imageRef) returns the local (or already uploaded) URL of an IMAGE paint.
 */
export function fillsCss(fills, w, h, imageSrc, notes) {
  const paints = visiblePaints(fills).slice().reverse();
  if (!paints.length) return {};
  const layers = [];
  let backgroundColor;
  paints.forEach((p, i) => {
    const last = i === paints.length - 1;
    if (p.type === 'SOLID') {
      const c = cssColor(p.color, p.opacity ?? 1);
      if (last) backgroundColor = c;
      else layers.push({ img: `linear-gradient(${c}, ${c})`, size: 'auto', pos: '0 0', rep: 'no-repeat' });
    } else if (p.type?.startsWith('GRADIENT_')) {
      layers.push({ img: gradientCss(p, w, h), size: 'auto', pos: '0 0', rep: 'no-repeat' });
    } else if (p.type === 'IMAGE') {
      const src = p.imageRef ? imageSrc(p.imageRef) : null;
      if (!src) { notes?.push(`Image fill without a downloadable image (imageRef ${p.imageRef || 'missing'}) skipped.`); return; }
      if ((p.opacity ?? 1) < 0.999) notes?.push(`Image fill opacity ${p.opacity} not reproduced (CSS backgrounds have no per-layer opacity).`);
      const tile = p.scaleMode === 'TILE';
      layers.push({ img: `url("${src}")`, size: tile ? `${r3((p.scalingFactor || 1) * 100)}% auto` : SIZE[p.scaleMode] || 'cover', pos: 'center', rep: tile ? 'repeat' : 'no-repeat' });
    }
  });
  const css = {};
  if (backgroundColor) css.backgroundColor = backgroundColor;
  if (layers.length) {
    css.backgroundImage = layers.map((l) => l.img).join(', ');
    css.backgroundSize = layers.map((l) => l.size).join(', ');
    css.backgroundPosition = layers.map((l) => l.pos).join(', ');
    css.backgroundRepeat = layers.map((l) => l.rep).join(', ');
  }
  return css;
}

/** Topmost visible IMAGE paint (used to turn a rectangle into an <img>). */
export const topImagePaint = (fills) => { const v = visiblePaints(fills); const top = v[v.length - 1]; return top && top.type === 'IMAGE' ? top : null; };

/** Text color: topmost solid fill; a gradient fill becomes clipped background text. */
export function textPaintCss(fills, w, h) {
  const v = visiblePaints(fills);
  const top = v[v.length - 1];
  if (!top) return {};
  if (top.type === 'SOLID') return { color: cssColor(top.color, top.opacity ?? 1) };
  if (top.type?.startsWith('GRADIENT_')) return { backgroundImage: gradientCss(top, w, h), webkitBackgroundClip: 'text', backgroundClip: 'text', webkitTextFillColor: 'transparent', color: cssColor(top.gradientStops?.[0]?.color) };
  return {};
}

/** Strokes → border inside the box (box-sizing: border-box); a uniform OUTSIDE stroke → outline (no layout shift). */
export function strokeCss(n) {
  const s = visiblePaints(n.strokes).filter((p) => p.type === 'SOLID').pop();
  if (!s) return {};
  const color = cssColor(s.color, s.opacity ?? 1);
  const style = (n.strokeDashes || n.dashPattern || []).length ? 'dashed' : 'solid';
  const iw = n.individualStrokeWeights;
  if (n.strokeAlign === 'OUTSIDE' && !iw && n.strokeWeight) return { outline: `${n.strokeWeight}px ${style} ${color}` };
  const css = { boxSizing: 'border-box' };
  if (iw) {
    for (const [side, k] of [['Top', 'top'], ['Right', 'right'], ['Bottom', 'bottom'], ['Left', 'left']]) if (iw[k]) css['border' + side] = `${iw[k]}px ${style} ${color}`;
  } else if (n.strokeWeight) css.border = `${n.strokeWeight}px ${style} ${color}`;
  return css;
}

export function radiusCss(n) {
  if (n.type === 'ELLIPSE') return { borderRadius: '50%' };
  const rr = n.rectangleCornerRadii;
  if (rr && rr.some((v) => v)) return { borderRadius: rr.map((v) => `${r3(v)}px`).join(' ') };
  if (n.cornerRadius) return { borderRadius: `${r3(n.cornerRadius)}px` };
  return {};
}

/** Effects → box-shadow / filter / backdrop-filter. forText: shadows become text-shadow. */
export function effectsCss(effects, { forText = false, forShape = false } = {}) {
  const css = {};
  const v = (effects || []).filter((e) => e.visible !== false);
  const shadows = v.filter((e) => e.type === 'DROP_SHADOW' || e.type === 'INNER_SHADOW');
  if (shadows.length) {
    if (forText) css.textShadow = shadows.filter((e) => e.type === 'DROP_SHADOW').map((e) => `${r3(e.offset?.x || 0)}px ${r3(e.offset?.y || 0)}px ${r3(e.radius || 0)}px ${cssColor(e.color)}`).join(', ') || undefined;
    else if (forShape) css.filter = shadows.filter((e) => e.type === 'DROP_SHADOW').map((e) => `drop-shadow(${r3(e.offset?.x || 0)}px ${r3(e.offset?.y || 0)}px ${r3((e.radius || 0) / 2)}px ${cssColor(e.color)})`).join(' ') || undefined;
    else css.boxShadow = shadows.map((e) => `${e.type === 'INNER_SHADOW' ? 'inset ' : ''}${r3(e.offset?.x || 0)}px ${r3(e.offset?.y || 0)}px ${r3(e.radius || 0)}px ${r3(e.spread || 0)}px ${cssColor(e.color)}`).join(', ');
  }
  const blur = v.find((e) => e.type === 'LAYER_BLUR');
  if (blur) css.filter = [css.filter, `blur(${r3(blur.radius / 2)}px)`].filter(Boolean).join(' ');
  const bg = v.find((e) => e.type === 'BACKGROUND_BLUR');
  if (bg) css.backdropFilter = `blur(${r3(bg.radius / 2)}px)`;
  return css;
}

/** SVG paint server for a locally drawn shape (gradients in objectBoundingBox units: exact for linear). */
export function svgPaint(paint, id) {
  if (!paint) return { fill: 'none', defs: '' };
  const op = paint.opacity ?? 1;
  const stops = () => (paint.gradientStops || []).map((s) => `<stop offset="${r3(s.position)}" stop-color="${cssColor({ ...s.color, a: 1 })}" stop-opacity="${r3((s.color.a ?? 1) * op)}"/>`).join('');
  if (paint.type === 'SOLID') return { fill: cssColor({ ...paint.color, a: 1 }), opacity: r3((paint.color.a ?? 1) * op), defs: '' };
  const [p0, p1, p2] = paint.gradientHandlePositions || [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }, { x: 0, y: 1 }];
  if (paint.type === 'GRADIENT_LINEAR') return { fill: `url(#${id})`, defs: `<linearGradient id="${id}" x1="${r3(p0.x)}" y1="${r3(p0.y)}" x2="${r3(p1.x)}" y2="${r3(p1.y)}">${stops()}</linearGradient>` };
  if (paint.type?.startsWith('GRADIENT_')) {
    const r = Math.max(Math.hypot(p1.x - p0.x, p1.y - p0.y), Math.hypot((p2?.x ?? p0.x) - p0.x, (p2?.y ?? p0.y) - p0.y));
    return { fill: `url(#${id})`, defs: `<radialGradient id="${id}" cx="${r3(p0.x)}" cy="${r3(p0.y)}" r="${r3(r)}">${stops()}</radialGradient>` };
  }
  return { fill: 'none', defs: '' };
}
