// "native" mode: chains the push (push.js) and the measure (compare-native.js) in a single browser script:
// <work>/cycle.js. Usage: node cycle-native.mjs <config.json> (after push.mjs and compare-native.mjs),
// then run cycle.js (node design-to-ghl.mjs <cfg> run, or browser_run_code_unsafe(filename)).
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from './lib/config.mjs';
const { W } = loadConfig(process.argv[2]);
const read = (f) => {
  const p = path.join(W, f);
  if (!fs.existsSync(p)) { console.error('error: ' + p + ' not found (build it first: push / compare)'); process.exit(1); }
  return fs.readFileSync(p, 'utf8');
};
fs.writeFileSync(path.join(W, 'cycle.js'), `async (page) => {\n  const push = await (${read('push.js')})(page);\n  if (push.autosave !== 201 || push.err) return { push };\n  const measure = await (${read('compare-native.js')})(page);\n  return { push: { funnelId: push.funnelId, pageId: push.pageId, autosave: push.autosave, editorSave: push.editorSave }, measure };\n}`);
console.log(path.join(W, 'cycle.js') + ' ready');
