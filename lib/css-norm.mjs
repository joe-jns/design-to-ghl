// Normalised CSS declarations, to compare two stylesheets by meaning rather than by text: colours as #rrggbb,
// 0px → 0, .5 → 0.5, shorthands (padding, margin, border-*, inset) split into their four sides.

const hex2 = (n) => Math.max(0, Math.min(255, Math.round(+n))).toString(16).padStart(2, '0');
export function normValue(v) {
  let s = String(v).trim().replace(/\s+/g, ' ');
  s = s.replace(/rgba?\(\s*([^)]+)\)/gi, (a, x) => {
    const p = x.split(/[\s,/]+/).filter(Boolean);
    if (p.length >= 3 && p.slice(0, 3).every((t) => /^[\d.]+$/.test(t))) {
      if (p.length === 4 && +p[3] !== 1) return `rgba(${p.slice(0, 3).map((t) => +t).join(',')},${+p[3]})`;
      return '#' + p.slice(0, 3).map(hex2).join('');
    }
    return a.replace(/\s+/g, '');
  });
  s = s.replace(/#([0-9a-f])([0-9a-f])([0-9a-f])(?![0-9a-f])/gi, '#$1$1$2$2$3$3').replace(/#[0-9a-f]{6}\b/gi, (m) => m.toLowerCase());
  s = s.replace(/(^|[\s(,])-?0(px|em|rem|%)(?=$|[\s),])/g, '$10').replace(/(^|[\s(,:-])\.(\d)/g, '$10.$2');
  s = s.replace(/\b(\d+\.\d*?)0+(?=$|[^\d])/g, '$1').replace(/\b(\d+)\.(?=$|[^\d])/g, '$1');
  // minified forms: "a / .12" → "a/0.12", "0.18 -0.01" → "0.18-0.01"
  s = s.replace(/\)\s*(?=[\w.#-])/g, ') ').replace(/\s*\/\s*/g, '/').replace(/\s+-(?=[\d.])/g, '-').replace(/([/(])\.(\d)/g, '$10.$2');
  s = s.replace(/\s*,\s*/g, ',').replace(/\(\s+/g, '(').replace(/\s+\)/g, ')');
  return s.toLowerCase() === 'none' ? 'none' : s;
}

const SIDES = ['top', 'right', 'bottom', 'left'];
const four = (v) => { const p = v.split(' '); return [p[0], p[1] ?? p[0], p[2] ?? p[0], p[3] ?? p[1] ?? p[0]]; };
/** [prop, value] → list of [prop, value] with shorthands expanded */
export function expand(prop, value) {
  const v = normValue(value);
  if (/^(padding|margin)$/.test(prop) && !/[(]/.test(v)) return four(v).map((x, i) => [`${prop}-${SIDES[i]}`, x]);
  if (prop === 'inset') return four(v).map((x, i) => [SIDES[i], x]);
  if (/^border-(width|style|color)$/.test(prop) && !/[(]/.test(v)) return four(v).map((x, i) => [`border-${SIDES[i]}-${prop.slice(7)}`, x]);
  if (prop === 'border-radius' && !v.includes('/')) return four(v).map((x, i) => [`border-${['top-left', 'top-right', 'bottom-right', 'bottom-left'][i]}-radius`, x]);
  return [[prop, v]];
}

/** effective() map → Map("media || selector(ID) | prop" → "value[ !]") */
export function normEntries(eff, id) {
  const out = new Map();
  for (const [key, decls] of eff) {
    const k = id ? key.split(id).join('ID') : key;
    for (const [p, [v, imp]] of decls) for (const [pp, vv] of expand(p, v)) out.set(k + ' | ' + pp, vv + (imp ? ' !' : ''));
  }
  return out;
}
