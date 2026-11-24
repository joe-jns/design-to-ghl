// Checks lib/ghl-css.mjs (our copy of the CSS GHL's preview server writes for each block) against real previews.
// Fixtures: folders holding data.json (the editor's page data: GET builder/page/data) and preview.html (the
// preview page as served). They hold customer pages: kept out of the repository (work/_render-fixtures/).
// Usage: node test/ghl-css-check.mjs [fixtures dir] [--meta paragraph] [--show N]
import fs from 'node:fs';
import path from 'node:path';
import { parseRules, effective, idsIn } from '../lib/css-rules.mjs';
import { pageCss, elementsOf, servedElementCss } from '../lib/ghl-css.mjs';
import { normEntries } from '../lib/css-norm.mjs';

const args = process.argv.slice(2);
const flagged = new Set(args.flatMap((a, i) => (/^--(meta|show|lines)$/.test(a) ? [i + 1] : [])));
const dir = path.resolve(args.find((a, i) => !a.startsWith('--') && !flagged.has(i)) || 'work/_render-fixtures');
const only = args.includes('--meta') ? args[args.indexOf('--meta') + 1] : null;
const LINES = args.includes('--lines') ? Number(args[args.indexOf('--lines') + 1]) : 40;
const show = args.includes('--show') ? Number(args[args.indexOf('--show') + 1]) : 3;

const stats = {}; let shown = 0, total = 0, bad = 0;
for (const id of fs.readdirSync(dir).filter((x) => fs.existsSync(path.join(dir, x, 'data.json')))) {
  const data = JSON.parse(fs.readFileSync(path.join(dir, id, 'data.json'), 'utf8'));
  const html = fs.readFileSync(path.join(dir, id, 'preview.html'), 'utf8');
  const els = elementsOf(data);
  const known = new Set(els.map((e) => e.id));
  const per = (css) => { const o = {}; for (const r of parseRules(css)) for (const i of idsIn(r.sel, known)) (o[i] = o[i] || []).push(r); return o; };
  const served = per(servedElementCss(html, data));
  const ours = per(pageCss(data, { elementsOnly: true, snapshot: process.env.SNAP ? { data, html } : null }));
  for (const e of els) {
    const m = e.meta || e.type;
    if (only && m !== only) continue;
    const A = normEntries(effective(served[e.id] || []), e.id), B = normEntries(effective(ours[e.id] || []), e.id);
    const miss = [...A].filter(([k, v]) => B.get(k) !== v), extra = [...B].filter(([k]) => !A.has(k));
    const s = (stats[m] = stats[m] || { n: 0, ok: 0 });
    s.n++; total++;
    if (!miss.length && !extra.length) { s.ok++; continue; }
    bad++;
    if (shown < show) {
      shown++;
      console.log(`\n✗ ${id} ${m} ${e.id}`);
      for (const [k, v] of miss.slice(0, LINES)) console.log('   GHL  ', k, '=', v, B.has(k) ? '   ours = ' + B.get(k) : '');
      for (const [k, v] of extra.slice(0, LINES)) console.log('   OURS ', k, '=', v);
    }
  }
}
console.log('\n' + Object.entries(stats).map(([m, s]) => `${m} ${s.ok}/${s.n}`).join(' · '));
console.log(`${total - bad}/${total} blocks identical`);
process.exit(bad ? 1 : 0);
