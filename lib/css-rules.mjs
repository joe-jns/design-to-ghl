// CSS text → flat list of rules { media, sel, decls: [[prop, value, important]] }, one entry per selector
// (a rule with "a,b{…}" gives two entries). Used to compare GHL's generated CSS with ours, rule by rule.

/** Splits on commas that are not inside parentheses / brackets / strings. */
export function splitTop(s, ch = ',') {
  const out = []; let depth = 0, q = null, cur = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { cur += c; if (c === '\\') { cur += s[++i] ?? ''; continue; } if (c === q) q = null; continue; }
    if (c === '"' || c === "'") { q = c; cur += c; continue; }
    if (c === '(' || c === '[') depth++;
    if (c === ')' || c === ']') depth--;
    if (c === ch && depth === 0) { out.push(cur); cur = ''; continue; }
    cur += c;
  }
  if (cur.trim() || out.length) out.push(cur);
  return out;
}

const normValue = (v) => v.trim().replace(/\s+/g, ' ').replace(/\s*,\s*/g, ',');
export function parseDecls(body) {
  const out = [];
  for (const d of splitTop(body, ';')) {
    const i = d.indexOf(':'); if (i < 0) continue;
    const prop = d.slice(0, i).trim().toLowerCase(); if (!prop) continue;
    let v = d.slice(i + 1).trim(); let imp = false;
    const m = /\s*!\s*important\s*$/i.exec(v); if (m) { imp = true; v = v.slice(0, m.index); }
    out.push([prop, normValue(v), imp]);
  }
  return out;
}

/** media: the chain of @media / @supports conditions, joined by " && " ('' at top level) */
export function parseRules(css, media = '') {
  const out = [];
  css = String(css).replace(/\/\*[\s\S]*?\*\//g, '');
  let i = 0;
  while (i < css.length) {
    let o = -1, q = null;
    // inside a string: a backslash escapes the next character, except a line break; an unescaped line break
    // ends the string (a "bad string" for browsers — GHL writes content:'\' that way)
    const str = (c, j) => { if (c === '\\' && css[j + 1] !== '\n') return 2; if (c === q || c === '\n') q = null; return 1; };
    for (let j = i; j < css.length; j++) { const c = css[j]; if (q) { j += str(c, j) - 1; continue; } if (c === '"' || c === "'") q = c; else if (c === '{') { o = j; break; } else if (c === '}') { i = j + 1; } }
    if (o < 0) break;
    const head = css.slice(i, o).trim();
    let depth = 1, j = o + 1; q = null;
    for (; j < css.length && depth; j++) { const c = css[j]; if (q) { j += str(c, j) - 1; continue; } if (c === '"' || c === "'") q = c; else if (c === '{') depth++; else if (c === '}') depth--; }
    const inner = css.slice(o + 1, j - 1);
    if (/^@(media|supports)/i.test(head)) out.push(...parseRules(inner, (media ? media + ' && ' : '') + head.replace(/\s+/g, ' ').replace(/\s*:\s*/g, ':').replace(/\(\s*/g, '(').replace(/\s*\)/g, ')').toLowerCase()));
    else if (/^@/.test(head)) out.push({ media, sel: head, at: true, raw: inner });
    else for (const sel of splitTop(head)) out.push({ media, sel: sel.trim().replace(/\s+/g, ' ').replace(/\s*>\s*/g, '>'), decls: parseDecls(inner) });
    i = j;
  }
  return out;
}

/** The element ids a selector names (#id, .id, .cid for GHL's inner text class) */
export function idsIn(sel, known) {
  const out = new Set();
  for (const m of sel.matchAll(/[#.]([A-Za-z][\w-]*)/g)) {
    const t = m[1];
    if (known.has(t)) out.add(t);
    else if (t[0] === 'c' && known.has(t.slice(1))) out.add(t.slice(1)); // .cparagraph-… : the text box of paragraph-…
  }
  return [...out];
}

/** Effective declarations per (media, selector): later wins, !important wins over normal. */
export function effective(rules) {
  const map = new Map();
  for (const r of rules) {
    if (!r.decls) continue;
    const key = r.media + ' || ' + r.sel;
    const cur = map.get(key) || new Map();
    for (const [p, v, imp] of r.decls) { const old = cur.get(p); if (old && old[1] && !imp) continue; cur.set(p, [v, imp]); }
    map.set(key, cur);
  }
  return map;
}
