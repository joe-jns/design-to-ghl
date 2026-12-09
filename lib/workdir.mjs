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
  // the dir is named after the file only: two configs with the same file name in two folders would share it
  const own = path.join(dir, ".config-path"), me = path.resolve(cfgPath);
  try {
    const prev = fs.existsSync(own) ? fs.readFileSync(own, "utf8").trim() : "";
    if (prev && prev !== me && fs.existsSync(prev)) console.warn(`warning: work/${name}/ is also used by ${prev} (same file name): rename one of the two configs, or their files mix`);
    else if (prev !== me) fs.writeFileSync(own, me);
  } catch {}
  return dir;
}
