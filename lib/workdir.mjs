// Per-project working directory: work/<config file name without .json>/ next to the repo root
// (render, measurements, page body, generated Playwright scripts). Two projects never share files.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export function workdir(cfgPath) {
  const name = path.basename(cfgPath).replace(/\.json$/i, '');
  const dir = path.join(ROOT, 'work', name);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
