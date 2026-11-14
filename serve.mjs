// Local server 127.0.0.1:5198 on a working directory: GET reads a file, POST writes it.
// Browser scripts read body.json from it (instead of embedding it in their code) and write their measures and
// screenshots to it. GET /__workdir answers the directory being served (used by `run` to detect a server that
// serves another project).
// Usage: node serve.mjs <working directory>      (or: node design-to-ghl.mjs <cfg> serve)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PORT = 5198;
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.json': 'application/json', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.avif': 'image/avif', '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.otf': 'font/otf',
};

/**
 * Starts the server; resolves with the http.Server once listening (rejects if the port is taken).
 * mounts: { "<prefix>/": <directory> } served read-only (e.g. a local source site under "__source/").
 */
export function startServer(dirArg, port = PORT, quiet = false, mounts = {}) {
  const dir = path.resolve(dirArg);
  fs.mkdirSync(dir, { recursive: true });
  const server = http.createServer((req, res) => {
    const rel = decodeURIComponent((req.url || '/').split('?')[0]).replace(/^\/+/, '');
    if (rel === '__workdir') { res.setHeader('content-type', 'text/plain; charset=utf-8'); return res.end(dir); }
    const mount = Object.keys(mounts).find((m) => rel.startsWith(m));
    const base = mount ? path.resolve(mounts[mount]) : dir;
    let f = path.resolve(base, mount ? rel.slice(mount.length) : rel);
    if (f !== base && !f.startsWith(base + path.sep)) { res.statusCode = 403; return res.end('forbidden'); }
    if (req.method === 'POST') {
      if (mount) { res.statusCode = 403; return res.end('read-only'); }
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, Buffer.concat(chunks)); res.end('ok'); });
      return;
    }
    if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
    if (!fs.existsSync(f)) { res.statusCode = 404; return res.end('not found'); }
    res.setHeader('content-type', TYPES[path.extname(f).toLowerCase()] || 'application/octet-stream');
    res.setHeader('access-control-allow-origin', '*');
    fs.createReadStream(f).pipe(res);
  });
  return new Promise((resolve, reject) => {
    server.once('error', (e) => reject(e.code === 'EADDRINUSE' ? Object.assign(new Error(`port ${port} is already in use (another serve.mjs, or another program) — stop it and run again`), { code: e.code }) : e));
    server.listen(port, '127.0.0.1', () => { if (!quiet) { console.log(`serving ${dir} on http://127.0.0.1:${port}/`); for (const [m, d] of Object.entries(mounts)) console.log(`  and ${path.resolve(d)} on http://127.0.0.1:${port}/${m}`); } resolve(server); });
  });
}

/** Directory served on the port, '' if something else answers, null if nothing listens. */
export async function servedDir(port = PORT) {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/__workdir`, { signal: AbortSignal.timeout(2000) });
    return r.ok ? await r.text() : '';
  } catch { return null; }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!process.argv[2]) { console.log('usage: node serve.mjs <working directory>'); process.exit(1); }
  startServer(process.argv[2]).catch((e) => { console.error('error: ' + e.message); process.exit(1); });
}
