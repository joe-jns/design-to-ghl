// "code" mode: GHL page where each section holds the site's real HTML (native GHL Custom HTML block), with the
// site's CSS isolated under .dtg-site (prefixed, so it does not touch GHL elements) in the page's Custom CSS
// field; the site's inline scripts go to the Tracking Code (footer).
// A faithful fallback; simple sections can later be rebuilt as native blocks by hand.
// Usage: node build-code.mjs <config.json>   (after capture-code.js)
// Output: <work>/body.json, <work>/map.json, <work>/report.md, <work>/code-files.json
import fs from 'node:fs';
import path from 'node:path';
import * as G from './lib/ghl.mjs';
import { loadConfig, localPathOf, localSource } from './lib/config.mjs';

const { cfg, W } = loadConfig(process.argv[2]);
const capFile = path.join(W, 'code-capture', 'page.json');
if (!fs.existsSync(capFile)) { console.error('error: ' + capFile + ' not found — run the "capture" step first'); process.exit(1); }
const cap = JSON.parse(fs.readFileSync(capFile, 'utf8'));
const SCOPE = cfg.scope || '.dtg-site';
const notes = [];

// ——— Site files called by the CSS (fonts, images): URLs made absolute, files downloaded into
// <work>/assets/code/ to be sent to the site's Media folder (step "upload"). GHL Media serves files with
// "access-control-allow-origin: *": the site's fonts load from there on the funnel, whereas the original site
// usually refuses other domains. ———
const files = {}; // key (code/<name>) → original URL
let cssText = cap.css.map((c) => c.text.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, (all, q, u) => {
  if (/^(data:|#)/.test(u)) return all;
  const abs = new URL(u, c.href || cap.url).href;
  const key = 'code/' + path.basename(new URL(abs).pathname);
  files[key] = abs;
  return `url(${key})`;
})).join('\n');
const codeDir = path.join(W, 'assets', 'code');
fs.mkdirSync(codeDir, { recursive: true });
const localFiles = {};
for (const [key, abs] of Object.entries(files)) {
  // local source (file:// or served by serve.mjs): the file itself
  const lp = localPathOf(abs, cfg, W);
  if (lp) { if (fs.existsSync(lp)) localFiles[key] = lp; else notes.push(`Local file not found: ${lp}`); continue; }
  const dest = path.join(codeDir, key.slice(5));
  if (!fs.existsSync(dest)) {
    try {
      { const r = await fetch(abs, { signal: AbortSignal.timeout(20000) }); if (!r.ok) throw new Error('HTTP ' + r.status); fs.writeFileSync(dest, Buffer.from(await r.arrayBuffer())); }
    } catch (e) { notes.push(`File not downloaded: ${abs} (${e.message})`); continue; }
  }
  localFiles[key] = dest;
}
fs.writeFileSync(path.join(W, 'code-files.json'), JSON.stringify(localFiles, null, 1));
const inMedia = (key) => (cfg.images || {})[key];
const fontFiles = Object.keys(files).filter((k) => /\.(woff2?|ttf|otf)$/i.test(k));
const siteFonts = fontFiles.length > 0 && fontFiles.every(inMedia); // the site's own fonts are hosted in Media
cssText = cssText.replace(/url\((code\/[^)]+)\)/g, (all, key) => `url(${inMedia(key) || files[key]})`);
const missing = Object.keys(files).filter((k) => !inMedia(k));
if (missing.length) notes.push(`${missing.length} site file(s) not in Media yet: step "upload", run upload.js, "upload --merge", then run this step again.`);

// ——— Fonts: the site's own (files in Media); otherwise Google Fonts (renamed: "Inter Variable" → "Inter") ———
const RENAME = siteFonts ? {} : { 'Inter Variable': 'Inter', 'Inter var': 'Inter', ...(cfg.fontRenames || {}) };
for (const [a, b] of Object.entries(RENAME)) cssText = cssText.split(a).join(b);
const families = [...new Set([...cssText.matchAll(/font-family:\s*([^;}]+)/g)].flatMap((m) => m[1].split(',').map((s) => s.trim().replace(/^["']|["']$/g, ''))))]
  .filter((f) => f && !/^(inherit|initial|sans-serif|serif|monospace|system-ui|-apple-system|BlinkMacSystemFont|ui-sans-serif|Segoe UI|Roboto|Helvetica|Arial|Georgia|Times New Roman|Times|Apple Color Emoji|Segoe UI Emoji|var\(.*)$/i.test(f));

// ——— CSS: split into top-level rules, then prefix the selectors ———
function blocks(css) {
  const out = []; let i = 0;
  while (i < css.length) {
    while (i < css.length && /\s/.test(css[i])) i++;
    if (i >= css.length) break;
    let j = i, depth = 0, q = null;
    for (; j < css.length; j++) {
      const ch = css[j];
      if (q) { if (ch === q && css[j - 1] !== '\\') q = null; continue; }
      if (ch === '"' || ch === "'") { q = ch; continue; }
      if (ch === ';' && depth === 0) { j++; break; }
      if (ch === '{') depth++;
      else if (ch === '}') { depth--; if (depth === 0) { j++; break; } }
    }
    out.push(css.slice(i, j).trim()); i = j;
  }
  return out.filter(Boolean);
}
function splitSel(s) { const r = []; let d = 0, cur = ''; for (const ch of s) { if (ch === '(' || ch === '[') d++; else if (ch === ')' || ch === ']') d--; if (ch === ',' && d === 0) { r.push(cur); cur = ''; } else cur += ch; } r.push(cur); return r.map((x) => x.trim()).filter(Boolean); }
function prefix(sel) {
  return splitSel(sel).map((s) => {
    if (/^(from|to|\d+%)$/.test(s)) return s;
    const m = /^(:root|html|body)((?=[\s.#:[>+~])|$)(.*)$/.exec(s);
    if (m) { const rest = m[3].replace(/^\s*body((?=[\s.#:[>+~])|$)/, ''); return SCOPE + rest; }
    return SCOPE + ' ' + s;
  }).join(',');
}
// Rules set on html / body themselves: the GHL page has a single html and body, whereas every block has its own
// .dtg-site wrapper. Box properties (margins, padding, overflow, background) therefore go to the real body / html
// (otherwise a "body{padding-bottom:72px}" repeats under every block); inherited properties (font, color,
// line height) also stay on the wrappers, because the GHL containers in between redefine some of them.
// The site's variables (defined on .dtg-site) are replaced by their value in the global rules.
const VARS = {};
for (const m of cssText.matchAll(/(?:^|[}\s,]):root\s*\{([^}]*)\}/g)) for (const d of m[1].split(';')) { const i = d.indexOf(':'); if (i > 0 && d.trim().startsWith('--')) VARS[d.slice(0, i).trim()] = d.slice(i + 1).trim(); }
const resolveVars = (v, n = 0) => (n > 5 ? v : v.replace(/var\((--[\w-]+)(?:,\s*([^()]*))?\)/g, (all, name, def) => (VARS[name] !== undefined ? resolveVars(VARS[name], n + 1) : def ?? all)));
const INHERITED = /^(color|font|font-[\w-]+|line-height|letter-spacing|word-spacing|text-[\w-]+|-webkit-text-size-adjust|-webkit-font-smoothing|-moz-osx-font-smoothing|direction|white-space|quotes|cursor|visibility|list-style[\w-]*|hyphens|tab-size)$/;
const ROOT = /^(html|body)((?:[:.[][^\s>+~]*)?)$/;
function rootRule(sel, decl) {
  const sels = splitSel(sel);
  if (!sels.length || !sels.every((s) => ROOT.test(s))) return null;
  const props = decl.split(';').map((d) => d.trim()).filter(Boolean);
  const inherited = props.filter((d) => INHERITED.test(d.slice(0, d.indexOf(':')).trim()));
  const globals = props.filter((d) => !d.startsWith('--')).map(resolveVars);
  const out = [];
  if (globals.length) out.push(`${sels.join(',')}{${globals.join(';')}}`);
  const simple = sels.filter((s) => /^(html|body)$/.test(s));
  if (inherited.length && simple.length) out.push(`${SCOPE}{${inherited.join(';')}}`);
  const vars = props.filter((d) => d.startsWith('--'));
  if (vars.length) out.push(`${SCOPE}{${vars.join(';')}}`);
  return out.join('\n');
}
function scope(css) {
  return blocks(css).map((b) => {
    if (b.startsWith('@font-face')) return siteFonts ? b : '';
    if (b.startsWith('@import') || b.startsWith('@charset')) return '';
    if (/^@(-webkit-)?keyframes/.test(b) || b.startsWith('@property') || b.startsWith('@layer') && !b.includes('{')) return b;
    if (/^@(media|supports|container|layer)/.test(b)) { const k = b.indexOf('{'); return b.slice(0, k + 1) + scope(b.slice(k + 1, b.lastIndexOf('}'))) + '}'; }
    const k = b.indexOf('{');
    if (k < 0) return b;
    const r = rootRule(b.slice(0, k).trim(), b.slice(k + 1, b.lastIndexOf('}')));
    if (r !== null) return r;
    return prefix(b.slice(0, k).trim()) + b.slice(k);
  }).filter(Boolean).join('\n');
}
const cssScoped = scope(cssText);

// ——— Page: one GHL section per site block ———
const P = new G.Page();
const nativeBlocks = new Set(cfg.nativeBlocks || []);
let k = 0;
for (const b of cap.blocks) {
  k++;
  const name = (b.id || String(b.className).split(' ')[0] || b.tag) + '-' + k;
  const e = P.make('custom-code', name);
  e.extra.customCode = { value: `<div class="${SCOPE.slice(1)}">${b.html}</div>` };
  P.rule(`#${e.id}{padding:0 !important;margin:0 !important;width:100%}`);
  const c = G.col(P, 100, [e], { name, pad: [0, 0, 0, 0], mobilePad: [0, 0, 0, 0] });
  const r = G.row(P, [c], { name });
  const s = G.section(P, name, [r], { pad: [0, 0, 0, 0], mobilePad: [0, 0, 0, 0] });
  P.rule(`#${s.id}>.inner,#${r.id}{max-width:none !important;width:100% !important;padding:0 !important;margin:0 !important}#${c.id}{padding:0 !important}`);
  if (nativeBlocks.has(b.id || b.className)) notes.push(`Block ${name} requested as native: not supported yet, left as code.`);
}
P.css.push('/* ——— Site CSS (isolated under ' + SCOPE + ') ——— */', cssScoped);
P.css.push(`${SCOPE}{font-family:${siteFonts ? cap.font : cap.font.replace(/Inter Variable/g, 'Inter')};color:${cap.color}}`);

const head = families.find((f) => /bebas|display|serif/i.test(f)) || families[0] || 'Inter';
const content = families.find((f) => f !== head) || head;
const body = G.pageBody(P, { fonts: { headline: head, content }, colors: [], textColor: cap.color, background: cap.background });
body.pageData.settings.settings.background.backgroundColor = { value: cap.background };
// Site fonts hosted in Media: GHL has nothing to load from Google; otherwise it loads every family
const toLoad = siteFonts ? [] : families;
body.pageData.general.general.fontsToLoad = toLoad;
body.pageData.general.general.fontsToLoadForPreview = toLoad;
body.pageData.fontsForPreview = toLoad.map((f) => `'${f}'`);
// The site's inline scripts (behaviours: dialogs, FAQ…); external scripts are listed in the report
const inline = cap.scripts.filter((s) => !s.src && s.text.trim() && s.type !== 'application/ld+json');
const external = cap.scripts.filter((s) => s.src);
body.pageData.trackingCode.footerCode = inline.map((s) => `<script${s.type === 'module' ? ' type="module"' : ''}>${s.text}</script>`).join('\n');
for (const s of external) notes.push(`External script not carried over: ${s.src} (add it to the Tracking Code if wanted).`);
const ld = cap.scripts.find((s) => s.type === 'application/ld+json');
// GHL only loads the fonts of its native blocks: the site's fonts are loaded from Google Fonts (header).
// Weights = those of the CSS; if Google refuses (weight missing from the family), family only.
const weights = [...new Set([...cssText.matchAll(/font-weight:\s*(\d{3})/g)].map((m) => +m[1]))].sort((a, b) => a - b);
const headTags = [];
for (const fam of siteFonts ? [] : families) {
  const name = fam.replace(/ /g, '+');
  let url = `https://fonts.googleapis.com/css2?family=${name}:wght@${weights.join(';')}&display=swap`;
  try { if (!(await fetch(url)).ok) url = `https://fonts.googleapis.com/css2?family=${name}&display=swap`; } catch {}
  headTags.push(`<link rel="stylesheet" href="${url}">`);
}
if (headTags.length) headTags.unshift('<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>');
if (ld) { headTags.push(`<script type="application/ld+json">${ld.text}</script>`); notes.push('Structured data (JSON-LD) carried over in the Tracking Code (header).'); }
body.pageData.trackingCode.headerCode = headTags.join('\n');
notes.push(siteFonts ? 'Fonts: the site\'s own files, hosted in the site\'s Media folder (@font-face in the Custom CSS).' : 'Fonts loaded from Google Fonts (Tracking Code, header): ' + families.join(', ') + ' (close rendering, not identical to the site).');
// Internal links of the site: to the original site (the other pages are not in the funnel)
const links = new Set();
for (const b of cap.blocks) for (const m of b.html.matchAll(/href="(\/[^"#]*)"/g)) links.add(m[1]);
if (localSource(cfg) && cap.blocks.some((b) => /\s(src|srcset)="(?!https?:|data:)/.test(b.html))) notes.push('Local source: images referenced by the HTML blocks are relative paths — host them (GHL Media) and replace the paths, or use the native mode.');
if (links.size) notes.push(`Internal links of the site (pages outside the funnel): ${[...links].join(', ')} — left relative, to be redirected.`);

fs.writeFileSync(path.join(W, 'body.json'), JSON.stringify(body));
fs.writeFileSync(path.join(W, 'map.json'), '{}');
const report = [
  `# "code" page ${new Date().toISOString().slice(0, 16)}`,
  `- Blocks: ${cap.blocks.length} (one Custom HTML block per site section)`,
  `- Fonts: ${families.join(', ')}`,
  `- Site CSS: ${cssText.length} chars → ${cssScoped.length} chars isolated under ${SCOPE}; total Custom CSS ${P.css.join('\n').length} chars`,
  `- Inline scripts carried over: ${inline.length}`,
  ...notes.map((n) => '- ' + n),
].join('\n');
fs.writeFileSync(path.join(W, 'report.md'), report);
console.log(report);
