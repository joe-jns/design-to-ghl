// Local GHL preview of the current conversion (body.json), without pushing anything to GHL.
// GHL's own preview app draws the page in the browser from our blocks; the CSS GHL's server would write for
// them comes from lib/ghl-css.mjs (checked block by block against real previews: test/ghl-css-check.mjs).
// Needs one real push of the page, then "compare" on it: that saves the preview GHL served
// (snapshot/preview.html), the shell the local page is built in, and last-push.json (the page as GHL stored it).
// Output: <work>/local/preview.html; then "compare --local" measures it like the real preview.
// Usage: node local.mjs <config.json>
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig, fail } from './lib/config.mjs';
import { pageCssReport, elementsOf } from './lib/ghl-css.mjs';
import { buildPreview, readPayload } from './lib/ghl-preview.mjs';

const { W } = loadConfig(process.argv[2]);
const read = (f, what) => { const p = path.join(W, f); if (!fs.existsSync(p)) fail(`${p} not found — ${what}`); return fs.readFileSync(p, 'utf8'); };
const body = JSON.parse(read('body.json', 'run "convert" first'));
const last = JSON.parse(read('last-push.json', 'push the page once ("push"), then "compare": the local preview is built on the real one'));
const shell = read(path.join('snapshot', 'preview.html'), 'run "compare" once after a real push: it saves the preview GHL served');

// the shell must be the page of the last push (otherwise its stored colours / fonts may be another version)
const shellIds = new Set(JSON.stringify(readPayload(shell).arr).match(/"(?:section|row|col)-[^"]+"/g) || []);
const lastIds = new Set(elementsOf(last).filter((e) => /^(section|row|col)$/.test(e.meta || e.type)).map((e) => `"${e.id}"`));
const same = [...lastIds].every((i) => shellIds.has(i));
const warnings = [];
if (!same) warnings.push('the saved preview is not the page of the last push: run "compare" on the real page (after "push") to refresh it');

const data = { ...body.pageData };
delete data.pageStyles; // GHL rewrites it at the editor's Save: the stored part (colours, popups) comes from the last push
// what changes the look (labels shown in the editor's language and the order of the font list do not)
const look = (x) => JSON.stringify(x ?? null, (k, val) => (['text', 'label', 'id'].includes(k) ? undefined : Array.isArray(val) && val.every((t) => typeof t === 'string') ? [...val].sort() : val));
for (const k of ['settings', 'fontsForPreview']) if (look(data[k]) !== look(last[k])) warnings.push(`page "${k}" changed since the last push (fonts / colours): the local page uses the old ones — push to check them`);

const { css, unverified } = pageCssReport(data, { snapshot: { data: last, html: shell } });
const html = buildPreview(shell, { sections: data.sections, css, popupsList: data.popupsList });
fs.mkdirSync(path.join(W, 'local'), { recursive: true });
fs.writeFileSync(path.join(W, 'local', 'preview.html'), html);
fs.writeFileSync(path.join(W, 'local', 'report.json'), JSON.stringify({ at: new Date().toISOString(), unverified, warnings }, null, 1));
console.log(`${path.join(W, 'local', 'preview.html')} ready: ${data.sections.length} sections, ${elementsOf(data).length} blocks`);
for (const w of warnings) console.log('warning: ' + w);
if (unverified.length) console.log(`not exact (${unverified.length}): blocks with no CSS generator whose settings changed — only a real push shows them:\n  ` + unverified.join('\n  '));
