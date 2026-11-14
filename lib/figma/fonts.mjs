// Fonts: Google Fonts files (latin + latin-ext subsets only) downloaded into site/fonts/ and declared as local
// @font-face rules. Each file is also listed for the upload step (code/<file> → local path), which sends it to
// the GHL Media library so the native page loads the same files.
import fs from 'node:fs';
import path from 'node:path';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';
const slug = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

async function css2(query) {
  const res = await fetch('https://fonts.googleapis.com/css2?' + query + '&display=swap', { headers: { 'user-agent': UA } }).catch(() => null);
  return res && res.ok ? res.text() : null;
}

/**
 * want: Map family → Set of "ital,weight" strings ("0,400", "1,700").
 * Returns { faces: [css], files: { 'code/<name>': absPath }, missing: [family] }.
 */
export async function loadGoogleFonts(want, outDir, log = () => {}) {
  fs.mkdirSync(path.join(outDir, 'fonts'), { recursive: true });
  const faces = [], files = {}, missing = [];
  for (const [family, set] of want) {
    const fam = encodeURIComponent(family).replace(/%20/g, '+');
    const axes = [...set].map((s) => s.split(',').map(Number)).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const upright = [...new Set(axes.filter((a) => !a[0]).map((a) => a[1]))];
    // full request first; a family without italics (or without a weight) makes Google answer 400 → simpler requests
    const tries = [
      `family=${fam}:ital,wght@${axes.map((a) => a.join(',')).join(';')}`,
      upright.length ? `family=${fam}:wght@${upright.join(';')}` : null,
      `family=${fam}`,
    ].filter(Boolean);
    let css = null;
    for (const q of tries) { css = await css2(q); if (css) break; }
    if (!css) { missing.push(family); log(`Font "${family}" not found on Google Fonts: the page will fall back to a system font.`); continue; }
    for (const m of css.matchAll(/\/\* ([\w-]+) \*\/\s*(@font-face\s*\{[^}]*\})/g)) {
      if (!/^latin(-ext)?$/.test(m[1])) continue;
      let face = m[2];
      const url = face.match(/url\((https:[^)]+)\)/)?.[1];
      if (!url) continue;
      const name = `${slug(family)}-${face.match(/font-style:\s*(\w+)/)?.[1] || 'normal'}-${face.match(/font-weight:\s*(\d+)/)?.[1] || '400'}-${m[1]}.woff2`;
      const dst = path.join(outDir, 'fonts', name);
      if (!fs.existsSync(dst)) {
        const r = await fetch(url).catch(() => null);
        if (!r || !r.ok) { log(`Could not download a font file for "${family}".`); continue; }
        fs.writeFileSync(dst, Buffer.from(await r.arrayBuffer()));
      }
      files['code/' + name] = dst;
      faces.push(face.replace(url, 'fonts/' + name));
    }
  }
  return { faces, files, missing };
}
