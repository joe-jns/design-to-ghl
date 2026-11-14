// Figma REST v1 client (live) and a fixture client with the same interface (offline tests).
//   getNodes(ids)          GET /v1/files/:key/nodes?ids=…&geometry=paths
//   getFileTop()           GET /v1/files/:key?depth=2   (pages + their top-level frames, to find a mobile frame)
//   getImageFills()        GET /v1/files/:key/images    (image fills: imageRef → URL)
//   renderSvgs(ids)        GET /v1/images/:key?ids=…&format=svg  (≤ 10 ids per call) → { id: url | null }
//   download(url)          bytes of a rendered image / image fill (S3 URLs: no token)
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const API = 'https://api.figma.com/v1';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class FigmaError extends Error {}

function explain(status, what, body) {
  if (status === 401) return `Figma rejected the token (401) while fetching ${what}. Check FIGMA_TOKEN (personal access token from Figma > Settings > Security).`;
  if (status === 403) return `Figma refused access (403) to ${what}. The token's account cannot open this file, or the token lacks the "file_content:read" scope.`;
  if (status === 404) return `Figma returned 404 for ${what}. Check the file key and node id in the config ("figma": { "file", "node" }).`;
  if (status === 429) return `Figma rate limit (429) on ${what}: too many requests, retries exhausted. Wait a minute and run again.`;
  return `Figma API error ${status} on ${what}: ${String(body || '').slice(0, 300)}`;
}

export function liveClient({ fileKey, token, log = () => {} }) {
  if (!token) throw new FigmaError('No Figma token. Set the FIGMA_TOKEN environment variable (or add FIGMA_TOKEN=… to a .env file at the repo root).');
  async function get(pathname, what) {
    for (let attempt = 0; ; attempt++) {
      let res;
      try { res = await fetch(API + pathname, { headers: { 'X-Figma-Token': token } }); }
      catch (e) { if (attempt < 3) { await sleep(1000 * 2 ** attempt); continue; } throw new FigmaError(`Network error reaching the Figma API (${what}): ${e.message}`); }
      if (res.ok) return res.json();
      const body = await res.text().catch(() => '');
      if ((res.status === 429 || res.status >= 500) && attempt < 6) {
        const ra = Number(res.headers.get('retry-after'));
        const wait = Number.isFinite(ra) && ra > 0 ? Math.min(ra, 120) * 1000 : Math.min(60000, 2000 * 2 ** attempt);
        log(`Figma ${res.status} on ${what}, retrying in ${Math.round(wait / 1000)} s…`);
        await sleep(wait);
        continue;
      }
      throw new FigmaError(explain(res.status, what, body));
    }
  }
  const key = encodeURIComponent(fileKey);
  return {
    async getNodes(ids) { return get(`/files/${key}/nodes?ids=${ids.map(encodeURIComponent).join(',')}&geometry=paths`, 'the selected node'); },
    async getFileTop() { return get(`/files/${key}?depth=2`, 'the file structure'); },
    async getImageFills() { return get(`/files/${key}/images`, 'the image fills'); },
    async renderSvgs(ids) {
      const out = {};
      for (let i = 0; i < ids.length; i += 10) {
        const batch = ids.slice(i, i + 10);
        const r = await get(`/images/${key}?ids=${batch.map(encodeURIComponent).join(',')}&format=svg&svg_include_id=false&svg_simplify_stroke=true`, 'SVG renders');
        if (r.err) log(`Figma render warning: ${r.err}`);
        Object.assign(out, r.images || {});
      }
      return out;
    },
    async download(url) {
      for (let attempt = 0; ; attempt++) {
        const res = await fetch(url).catch((e) => ({ ok: false, status: 0, statusText: e.message }));
        if (res.ok) return Buffer.from(await res.arrayBuffer());
        if (attempt < 3) { await sleep(1000 * 2 ** attempt); continue; }
        throw new FigmaError(`Could not download ${url.slice(0, 80)}… (${res.status} ${res.statusText || ''})`);
      }
    },
  };
}

/**
 * Fixture client: a directory holding the API responses as files.
 *   nodes.json          body of /v1/files/:key/nodes
 *   image-fills.json    body of /v1/files/:key/images (URLs may be paths relative to the fixture directory)
 *   file.json           (optional) body of /v1/files/:key?depth=2
 *   renders/<id>.svg    (optional) what /v1/images?format=svg would return for node <id> (":" written as "-");
 *                       a missing render returns null, like Figma does for nodes it cannot render.
 */
export function fixtureClient(dir) {
  const read = (f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
  const abs = (u) => (/^(https?|file):/.test(u) ? u : pathToFileURL(path.resolve(dir, u)).href);
  return {
    async getNodes() { return read('nodes.json'); },
    async getFileTop() { return fs.existsSync(path.join(dir, 'file.json')) ? read('file.json') : null; },
    async getImageFills() { const r = read('image-fills.json'); for (const k of Object.keys(r.meta?.images || {})) r.meta.images[k] = abs(r.meta.images[k]); return r; },
    async renderSvgs(ids) {
      const out = {};
      for (const id of ids) { const f = path.join(dir, 'renders', id.replace(/[:;]/g, '-') + '.svg'); out[id] = fs.existsSync(f) ? pathToFileURL(f).href : null; }
      return out;
    },
    async download(url) {
      if (url.startsWith('file:')) return fs.readFileSync(fileURLToPath(url));
      throw new FigmaError('Fixture mode cannot download ' + url);
    },
  };
}
