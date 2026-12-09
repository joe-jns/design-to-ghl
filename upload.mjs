// Builds <work>/upload.js: sends to GHL Media the page's files that are not in the config yet, INTO A FOLDER
// NAMED AFTER THE SITE (created if missing), through the internal API of the Media page:
//   POST /medias/files/ {name, contentType, parentId, size, mode} → signed URL; PUT the bytes;
//   POST /medias/files/verify → file + public URL.
// The bytes are read from the local server (copied into <work>/upload-queue/). Result: <work>/images.json.
// Files sent:
//   - "code" mode: the site's files called by its CSS (fonts, images), listed by build-code.mjs (code-files.json);
//   - "native" mode: the same CSS files (downloaded here from native/page.json), the photographed illustrations
//     (native/captures.json → <work>/native/capture-*.png), and the images of a LOCAL source (file:// or the
//     site generated from Figma, served on 127.0.0.1:5198) — GHL cannot load those from where they are.
// Usage: node upload.mjs <config.json>          → <work>/upload.js (browser script)
//        node upload.mjs <config.json> --merge  → copies the URLs of images.json into the config ("images")
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { loadConfig, requireKeys, mediaFolderName, sourceUrl, localPathOf, SERVER, isCodeMode, imageKey } from './lib/config.mjs';
import { sessionCode } from './lib/guard.mjs';

const { cfg, cfgPath, W } = loadConfig(process.argv[2]);
if (process.argv.includes('--merge')) {
  const f = path.join(W, 'images.json');
  if (!fs.existsSync(f)) { console.log('nothing to merge: no images.json (no file was uploaded)'); process.exit(0); }
  const got = JSON.parse(fs.readFileSync(f, 'utf8'));
  cfg.images = { ...(cfg.images || {}), ...(got.urls || {}) };
  fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
  // remember the bytes that were sent: a later illustration with the same name but new content is sent again
  const hf = path.join(W, 'uploaded-hashes.json'), pf = path.join(W, 'upload-pending-hashes.json');
  if (fs.existsSync(pf)) {
    const done = fs.existsSync(hf) ? JSON.parse(fs.readFileSync(hf, 'utf8')) : {}, pend = JSON.parse(fs.readFileSync(pf, 'utf8'));
    for (const k of Object.keys(got.urls || {})) if (pend[k]) done[k] = pend[k];
    fs.writeFileSync(hf, JSON.stringify(done, null, 1));
  }
  console.log('config updated:', Object.keys(got.urls || {}).length, 'file(s), Media folder', got.folderName);
  process.exit(0);
}
requireKeys(cfg, ['locationId', 'site'], 'upload');
if (isCodeMode(cfg) && !fs.existsSync(path.join(W, 'code-files.json'))) console.log('note: no code-files.json yet — run "convert" (build-code.mjs) first to list the site files');

const J = (...f) => JSON.parse(fs.readFileSync(path.join(W, ...f), 'utf8'));
const local = {}; // key (as used in cfg.images) → local file
const notes = [];
const codeFiles = path.join(W, 'code-files.json');
if (fs.existsSync(codeFiles)) Object.assign(local, J('code-files.json'));

/** Local file behind a URL of a local source (served by serve.mjs, or file://), else null. */
const localPath = (abs) => localPathOf(abs, cfg, W);

if (!isCodeMode(cfg) && fs.existsSync(path.join(W, 'native', 'page.json'))) {
  const cap = J('native', 'page.json');
  const base = cap.url || sourceUrl(cfg);
  // 1. files called by the site's CSS (fonts…): same keys as native.mjs ("code/<file name>")
  const dir = path.join(W, 'assets', 'code');
  fs.mkdirSync(dir, { recursive: true });
  for (const c of cap.css || []) {
    for (const m of String(c.text ?? c.texte ?? '').matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g)) {
      const u = m[2];
      if (/^(data:|#)/.test(u)) continue;
      let abs; try { abs = new URL(u, c.href || base).href; } catch { continue; }
      const key = 'code/' + path.basename(new URL(abs).pathname);
      if (local[key] || (cfg.images || {})[key]) continue;
      const dest = path.join(dir, key.slice(5));
      const lp = localPath(abs);
      if (lp) { if (fs.existsSync(lp)) local[key] = lp; else notes.push(`local file not found: ${lp}`); continue; }
      try {
        if (!fs.existsSync(dest)) { const r = await fetch(abs, { signal: AbortSignal.timeout(20000) }); if (!r.ok) throw new Error('HTTP ' + r.status); fs.writeFileSync(dest, Buffer.from(await r.arrayBuffer())); }
        local[key] = dest;
      } catch (e) { notes.push(`file not downloaded: ${abs} (${e.message})`); }
    }
  }
  // 2. images of a local source: <img src> (key = the src attribute, as native.mjs looks it up) and CSS
  //    backgrounds (key = the absolute URL of the computed style)
  const views = cap.views || cap.vues;
  for (const view of Object.values(views || {})) {
    const trees = [view.tree || view.arbre, ...Object.values(view.dialogs || view.fenetres || {})];
    for (const tree of trees) for (const r of Object.values(tree || {})) {
      const src = r.attrs?.src;
      // image embedded in the HTML (data: URI): decoded to a file and sent to Media like any other
      if (src && r.tag === 'img' && /^data:image\/([a-z0-9+.-]+);base64,/.test(src)) {
        const key = imageKey(src);
        if (!local[key] && !(cfg.images || {})[key]) {
          const mime = src.slice(11, src.indexOf(';'));
          const ext = ({ jpeg: 'jpg', 'svg+xml': 'svg' })[mime] || mime;
          const imgDir = path.join(W, 'assets', 'img'); fs.mkdirSync(imgDir, { recursive: true });
          // name: its alt text, else the text next to it (a label beside an icon), else its hash
          const near = !r.attrs?.alt && r.p && tree[r.p] ? tree[r.p].kids.filter((x) => x.text !== undefined).map((x) => x.text).join(' ') : '';
          const slug = String(r.attrs?.alt || near || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
          const dest = path.join(imgDir, (slug || key.slice(9)) + '.' + ext); // named after its alt text in Media
          if (!fs.existsSync(dest)) fs.writeFileSync(dest, Buffer.from(src.slice(src.indexOf(',') + 1), 'base64'));
          local[key] = dest;
        }
        continue;
      }
      if (src && r.tag === 'img' && !local[src] && !(cfg.images || {})[src] && !/^data:/.test(src)) {
        let abs; try { abs = new URL(src, base).href; } catch { abs = null; }
        const lp = abs && localPath(abs);
        if (lp) local[src] = lp;
        else if (abs) {
          // live site: the photo is downloaded and sent to Media, so the GHL page never depends on the old site
          const imgDir = path.join(W, 'assets', 'img');
          fs.mkdirSync(imgDir, { recursive: true });
          const dest = path.join(imgDir, path.basename(new URL(abs).pathname));
          try {
            if (!fs.existsSync(dest)) { const res = await fetch(abs, { signal: AbortSignal.timeout(20000) }); if (!res.ok) throw new Error('HTTP ' + res.status); fs.writeFileSync(dest, Buffer.from(await res.arrayBuffer())); }
            local[src] = dest;
          } catch (e) { notes.push(`image not downloaded: ${abs} (${e.message})`); }
        }
      }
      for (const m of String(r.cs?.backgroundImage || '').matchAll(/url\("?([^")]+)"?\)/g)) { const lp = localPath(m[1]); if (lp) local[m[1]] = lp; }
    }
  }
  // 3. illustrations photographed by capture-illustrations.js
  if (fs.existsSync(path.join(W, 'native', 'captures.json'))) for (const key of Object.keys(J('native', 'captures.json'))) local[key] = path.join(W, key);
}

// illustrations are photographed again on every run: one whose bytes changed since it was sent goes up again
const sha = (f) => crypto.createHash('sha1').update(fs.readFileSync(f)).digest('hex');
const hashFile = path.join(W, 'uploaded-hashes.json');
const sent = fs.existsSync(hashFile) ? JSON.parse(fs.readFileSync(hashFile, 'utf8')) : {};
const captured = new Set(fs.existsSync(path.join(W, 'native', 'captures.json')) ? Object.keys(J('native', 'captures.json')) : []);
const changed = (s) => captured.has(s) && fs.existsSync(local[s]) && sent[s] !== sha(local[s]);
const todo = Object.keys(local).filter((s) => !(cfg.images || {})[s] || changed(s));
const pending = {};
for (const s of todo) if (captured.has(s) && fs.existsSync(local[s])) pending[s] = sha(local[s]);
fs.writeFileSync(path.join(W, 'upload-pending-hashes.json'), JSON.stringify(pending, null, 1));
const TYPES = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', svg: 'image/svg+xml', avif: 'image/avif', woff2: 'font/woff2', woff: 'font/woff', ttf: 'font/ttf', otf: 'font/otf' };
const queue = path.join(W, 'upload-queue');
fs.mkdirSync(queue, { recursive: true });
const files = [], byPath = new Map(); // one upload per local file, even when several keys point to it
for (const s of todo) {
  const from = path.resolve(local[s]);
  if (!fs.existsSync(from)) { console.log('file not found:', from); continue; }
  if (byPath.has(from)) { byPath.get(from).srcs.push(s); continue; }
  const name = path.basename(from);
  fs.copyFileSync(from, path.join(queue, name));
  const f = { srcs: [s], name, type: TYPES[name.split('.').pop().toLowerCase()] || 'application/octet-stream' };
  byPath.set(from, f); files.push(f);
}
for (const n of notes) console.log('note: ' + n);
const folderName = mediaFolderName(cfg);

const code = `async (page) => {
  const files = ${JSON.stringify(files)};
  const folderName = ${JSON.stringify(folderName)};
  if (!files.length) return { message: 'no file to upload' };${sessionCode(cfg, 'media-storage', false)}
  const api = 'https://services.leadconnectorhq.com/medias';
  // 1. site folder: found by its name, otherwise created
  const lr = await page.request.get(api + '/files/?altId=' + LOC + '&altType=location&parentId=&type=folder&sortBy=updatedAt&sortOrder=desc&mode=public&query=' + encodeURIComponent(folderName), { headers: H });
  if (!lr.ok()) return { error: 'Media library refused (HTTP ' + lr.status() + ')' + hint(lr.status()), detail: (await lr.text()).slice(0, 300) };
  const lj = await lr.json().catch(() => ({}));
  let folder = (lj.files || []).find(f => f.type === 'folder' && f.name === folderName && !f.deleted);
  let created = false;
  if (!folder) {
    const cr = await page.request.post(api + '/folder', { headers: { ...H, 'content-type': 'application/json' }, data: { altId: LOC, altType: 'location', name: folderName } });
    if (cr.status() >= 300) return { error: 'Media folder creation refused (HTTP ' + cr.status() + ')' + hint(cr.status()), detail: (await cr.text()).slice(0, 300) };
    folder = await cr.json(); created = true;
  }
  // 2. upload each file into the folder
  const urls = {}, errors = [];
  for (const f of files) {
    try {
      const bytes = await (await page.request.get(${JSON.stringify(SERVER)} + 'upload-queue/' + encodeURIComponent(f.name))).body();
      const c = await page.request.post(api + '/files/', { headers: { ...H, 'content-type': 'application/json' }, data: { name: f.name, contentType: f.type, parentId: folder._id, altType: 'location', altId: LOC, size: bytes.length, mode: 'public' } });
      const cj = await c.json();
      const put = await page.request.put(cj.url, { headers: { 'content-type': f.type }, data: bytes });
      if (put.status() >= 300) throw new Error('upload ' + put.status());
      const v = await page.request.post(api + '/files/verify', { headers: { ...H, 'content-type': 'application/json' }, data: { altId: LOC, altType: 'location', id: cj.aknId, mode: 'public' } });
      const vj = await v.json();
      if (!vj.url) throw new Error('verify returned no URL');
      for (const src of f.srcs) urls[src] = vj.url;
    } catch (e) { errors.push(f.name + ': ' + String(e).slice(0, 120)); }
  }
  await page.request.post(${JSON.stringify(SERVER)} + 'images.json', { data: JSON.stringify({ folderId: folder._id, folderName, urls }, null, 1) });
  return { folder: folderName, folderId: folder._id, folderCreated: created, uploaded: files.length - errors.length, of: files.length, errors };
}`;
const out = path.join(W, 'upload.js');
fs.writeFileSync(out, code);
console.log(`${out} ready: ${files.length} file(s) to upload to the Media folder "${folderName}"`);
