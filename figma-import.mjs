// Figma frame → local HTML website, which the native pipeline then reads like any real site (DOM + computed
// styles at 1440 and 390 px) and turns into native GHL blocks.
//
// Usage:  node figma-import.mjs <config.json> [--fixture <dir>]
//   config: { "source": "figma", "figma": { "file": "<fileKey>", "node": "<nodeId>" }, "buttons": {…}, "images": {…} }
//           "file" may also be a full figma.com URL (the key and ?node-id= are read from it);
//           "figma.mobileNode" (optional) names a mobile frame; otherwise a sibling frame whose name contains
//           "mobile" (or ≤ 480 px wide) is used when found; "figma.autoMobile": false disables that lookup.
//   token:  env FIGMA_TOKEN, or FIGMA_TOKEN=… in a .env file at the repo root (never in the config).
//   --fixture <dir>  read the API responses from files instead of the API (see lib/figma/api.mjs).
//
// Output (work/<config name>/):
//   site/index.html        the page (sections = children of the frame, phone rules in @media (max-width:767px))
//   site/assets/*          image fills, downloaded
//   site/fonts/*.woff2     Google Fonts files (latin + latin-ext)
//   code-files.json        "code/<font>" and "assets/<image>" → local path, for the upload step (GHL Media)
//   figma/nodes.json       raw API response (debugging)
//   figma-import.json      summary: sections, images, fonts, notes
// After uploading (upload, then upload --merge), run this again: images already in the config's "images" map
// are referenced by their GHL Media URL directly (backgrounds included).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { liveClient, fixtureClient, FigmaError } from './lib/figma/api.mjs';
import { renderPage, collectAssets, prepareSvg, box, slug } from './lib/figma/render.mjs';
import { loadGoogleFonts } from './lib/figma/fonts.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const fixIdx = args.indexOf('--fixture');
const fixtureDir = fixIdx >= 0 ? path.resolve(args[fixIdx + 1] || '') : null;
const cfgArg = args.find((a, i) => !a.startsWith('--') && (fixIdx < 0 || i !== fixIdx + 1));
if (!cfgArg) {
  console.log(fs.readFileSync(new URL(import.meta.url), 'utf8').split('\n').slice(0, 22).map((l) => l.replace(/^\/\/ ?/, '')).join('\n'));
  process.exit(1);
}

function readToken() {
  if (process.env.FIGMA_TOKEN) return process.env.FIGMA_TOKEN.trim();
  const envFile = path.join(ROOT, '.env');
  if (fs.existsSync(envFile)) {
    const m = fs.readFileSync(envFile, 'utf8').match(/^\s*FIGMA_TOKEN\s*=\s*["']?([^"'\r\n]+)["']?\s*$/m);
    if (m) return m[1].trim();
  }
  return null;
}

/** "abc123" or "https://www.figma.com/design/abc123/Name?node-id=1-2" → { fileKey, nodeId } */
function parseTarget(fig) {
  let fileKey = fig.file, nodeId = fig.node;
  const m = String(fileKey || '').match(/figma\.com\/(?:file|design|proto)\/([A-Za-z0-9]+)/);
  if (m) {
    fileKey = m[1];
    const q = String(fig.file).match(/[?&]node-id=([^&]+)/);
    if (!nodeId && q) nodeId = decodeURIComponent(q[1]);
  }
  if (nodeId) nodeId = String(nodeId).replace(/^(\d+)-(\d+)$/, '$1:$2');
  return { fileKey, nodeId };
}

const extOf = (buf) => {
  if (buf[0] === 0x89 && buf[1] === 0x50) return 'png';
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'jpg';
  if (buf.slice(0, 4).toString() === 'GIF8') return 'gif';
  if (buf.slice(0, 4).toString() === 'RIFF' && buf.slice(8, 12).toString() === 'WEBP') return 'webp';
  if (/^\s*<(\?xml|svg)/.test(buf.slice(0, 100).toString())) return 'svg';
  return 'png';
};

async function main() {
  const cfgPath = path.resolve(cfgArg);
  const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  if (cfg.source && cfg.source !== 'figma') throw new FigmaError(`This config has "source": "${cfg.source}"; figma-import needs "source": "figma".`);
  const { fileKey, nodeId } = parseTarget(cfg.figma || {});
  if (!fileKey || !nodeId) throw new FigmaError('The config needs "figma": { "file": "<fileKey or figma.com URL>", "node": "<nodeId, e.g. 12:345>" }.');

  const name = path.basename(cfgPath).replace(/\.json$/i, '');
  const W = path.join(ROOT, 'work', name);
  const OUT = path.join(W, 'site');
  fs.mkdirSync(path.join(OUT, 'assets'), { recursive: true });
  fs.mkdirSync(path.join(W, 'figma'), { recursive: true });
  const log = (m) => console.log(m);
  const api = fixtureDir ? fixtureClient(fixtureDir) : liveClient({ fileKey, token: readToken(), log });
  const notes = [];

  // 1. the selected frame (+ optional mobile frame)
  let mobileId = cfg.figma.mobileNode ? String(cfg.figma.mobileNode).replace(/^(\d+)-(\d+)$/, '$1:$2') : null;
  if (!mobileId && cfg.figma.autoMobile !== false) {
    const file = await api.getFileTop().catch((e) => { log('Mobile frame lookup skipped: ' + e.message); return null; });
    for (const page of file?.document?.children || []) {
      const kids = page.children || [];
      if (!kids.some((k) => k.id === nodeId)) continue;
      const m = kids.find((k) => k.id !== nodeId && k.visible !== false && /^(FRAME|COMPONENT|SECTION)$/.test(k.type) && (/mobile/i.test(k.name) || (k.absoluteBoundingBox?.width || 999) <= 480));
      if (m) { mobileId = m.id; log(`Mobile frame found: "${m.name}" (${m.id}).`); }
    }
  }
  const ids = [nodeId, ...(mobileId ? [mobileId] : [])];
  const res = await api.getNodes(ids);
  fs.writeFileSync(path.join(W, 'figma', 'nodes.json'), JSON.stringify(res, null, 1));
  const entry = res.nodes?.[nodeId];
  if (!entry?.document) throw new FigmaError(`Node ${nodeId} not found in file ${fileKey}. Copy the frame link in Figma (right click > Copy link) and use its node-id.`);
  const top = entry.document;
  const mEntry = mobileId ? res.nodes?.[mobileId] : null;
  const mobileTop = mEntry?.document || null;
  if (mobileId && !mobileTop) notes.push(`Mobile frame ${mobileId} not returned by the API: automatic phone rules used instead.`);
  const components = { ...(entry.components || {}), ...(mEntry?.components || {}) };
  const componentSets = { ...(entry.componentSets || {}), ...(mEntry?.componentSets || {}) };
  log(`Frame "${top.name}" ${Math.round(box(top).w)}×${Math.round(box(top).h)}${mobileTop ? ` + mobile "${mobileTop.name}"` : ''}`);

  // 2. assets: image fills and SVG renders
  const roots = [top, ...(mobileTop ? [mobileTop] : [])];
  const { svgIds, imageRefs } = collectAssets(roots);
  for (const r of roots) for (const p of r.fills || []) if (p.type === 'IMAGE' && p.imageRef) imageRefs.add(p.imageRef);
  const codeFiles = {};
  const localImages = {};
  if (imageRefs.size) {
    const fillsRes = await api.getImageFills();
    const urls = fillsRes.meta?.images || {};
    for (const ref of imageRefs) {
      if (!urls[ref]) { notes.push(`Image fill ${ref} has no URL in /files/:key/images.`); continue; }
      const buf = await api.download(urls[ref]);
      const file = `img-${ref.slice(0, 12)}.${extOf(buf)}`;
      fs.writeFileSync(path.join(OUT, 'assets', file), buf);
      localImages[ref] = 'assets/' + file;
      codeFiles['assets/' + file] = path.join(OUT, 'assets', file);
    }
  }
  const imageSrc = (ref) => { const local = localImages[ref]; return local ? (cfg.images || {})[local] || local : null; };
  const svgs = new Map();
  if (svgIds.length) {
    const rendered = await api.renderSvgs(svgIds);
    for (const id of svgIds) {
      if (!rendered[id]) continue;
      try { svgs.set(id, prepareSvg((await api.download(rendered[id])).toString('utf8'), 's' + slug(id))); }
      catch (e) { notes.push(`SVG render of ${id} failed (${e.message}): drawn from geometry instead.`); }
    }
  }
  log(`${imageRefs.size} image fill(s), ${svgIds.length} vector(s) (${svgs.size} rendered by Figma)`);

  // 3. page
  const page = renderPage({ top, mobileTop, components, componentSets, imageSrc, svgs, cfg, notes });

  // 4. fonts
  const fontRes = await loadGoogleFonts(page.fonts, OUT, (m) => notes.push(m));
  Object.assign(codeFiles, fontRes.files);

  const bg = Object.entries(page.background).map(([k, v]) => `${k.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase())}:${v}`).join(';');
  const html = `<!doctype html>
<html lang="${cfg.lang || 'en'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${String(cfg.page || top.name).replace(/</g, '&lt;')}</title>
<!-- Generated by design-to-ghl figma-import from Figma frame "${String(top.name).replace(/--/g, '-')}" (${nodeId}). -->
<style>
${fontRes.faces.join('\n')}
</style>
<style>
html,body{margin:0;padding:0}
body{${bg || 'background:#fff'};-webkit-font-smoothing:antialiased}
*{box-sizing:border-box}
a{text-decoration:none;color:inherit}
h1,h2,p{margin:0}
img{display:block}
@media (min-width:768px){
${page.desktopCss.join('\n')}
}
/* Phone: general rules (rows that don't fit stack, fixed widths → 100 %, type scaled, section side padding 20 px) */
@media (max-width:767px){
${page.mobileCss.join('\n')}
}
</style></head><body>
${page.body}
</body></html>
`;
  fs.writeFileSync(path.join(OUT, 'index.html'), html);
  fs.writeFileSync(path.join(W, 'code-files.json'), JSON.stringify(codeFiles, null, 1));
  fs.writeFileSync(path.join(W, 'figma-import.json'), JSON.stringify({ file: fileKey, node: nodeId, mobileNode: mobileTop ? mobileId : null, sections: page.sectionIds, images: localImages, fonts: Object.fromEntries([...page.fonts].map(([f, s]) => [f, [...s]])), missingFonts: fontRes.missing, notes }, null, 1));
  for (const n of [...new Set(notes)]) log('note: ' + n);
  log(`site ${path.join(OUT, 'index.html')} (${html.length} bytes; ${page.sectionIds.length} sections; ${page.mobileCss.length} phone rules; ${Object.keys(codeFiles).length} files for upload in ${path.join(W, 'code-files.json')})`);
}

main().catch((e) => {
  console.error(e instanceof FigmaError ? 'Error: ' + e.message : e);
  process.exit(1);
});
