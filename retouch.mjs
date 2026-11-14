// Targeted edit of a GHL page that is already live, WITHOUT overwriting what was done by hand in the GHL editor.
// We start from the page as saved in GHL (not from the source site), change only what is asked, and send it all
// back. The project's local server must be running (node design-to-ghl.mjs <cfg> serve; `run` starts it).
//
//   node retouch.mjs <cfg> read       → browser script <work>/retouch-read.js
//                                       writes ghl-current.json (current page) and versions.json (GHL history),
//                                       and a copy ghl-edit.json to modify
//   (modify ghl-edit.json — helpers: lib/retouch.mjs)
//   node retouch.mjs <cfg> edit-diff  → what differs between ghl-current.json and ghl-edit.json (check before sending)
//   node retouch.mjs <cfg> send       → browser script <work>/retouch-send.js
//                                       reads the page again: if it changed since "read" (someone is editing it),
//                                       nothing is sent; otherwise backup, send ghl-edit.json, editor Save
//                                       (CSS recompiled), new reference last-push.json
//   node retouch.mjs <cfg> diff       → manual edits made in GHL since the last push
//                                       (last-push.json compared with ghl-current.json)
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig, requireKeys } from './lib/config.mjs';
import { guardCode, sessionCode, funnelsPath, autosaveAndEditorSaveCode } from './lib/guard.mjs';
import { diff } from './lib/retouch.mjs';

const step = process.argv[3];
const { cfg, W } = loadConfig(process.argv[2]);
const J = (f) => JSON.parse(fs.readFileSync(path.join(W, f), 'utf8'));
const need = (f, hint) => { if (!fs.existsSync(path.join(W, f))) { console.error(`error: ${f} not found in ${W} — ${hint}`); process.exit(1); } };

if (step === 'edit-diff') {
  need('ghl-current.json', 'run "retouch read" first'); need('ghl-edit.json', 'run "retouch read" first');
  console.log(diff(J('ghl-current.json'), J('ghl-edit.json')).join('\n') || 'no difference');
  process.exit(0);
}
if (step === 'diff') {
  if (!fs.existsSync(path.join(W, 'last-push.json'))) { console.log('no last-push.json: no push was made with the guard yet'); process.exit(1); }
  need('ghl-current.json', 'it is written by a blocked push, or by "retouch read"');
  console.log(diff(J('last-push.json'), J('ghl-current.json')).join('\n') || 'no manual edit since the last push');
  process.exit(0);
}
if (step !== 'read' && step !== 'send') { console.log('steps: read | edit-diff | send | diff'); process.exit(1); }

requireKeys(cfg, ['locationId'], 'retouch');
if (!cfg.pageId) { console.error('error: no "pageId" in the config: the page is not in GHL yet'); process.exit(1); }
const open = `${sessionCode(cfg, funnelsPath(cfg))}
  const pageId = ${JSON.stringify(cfg.pageId)};
  const api = 'https://backend.leadconnectorhq.com/funnels';${guardCode}`;

if (step === 'read') {
  fs.writeFileSync(path.join(W, 'retouch-read.js'), `async (page) => {${open}
  const current = await readPage(api, H, pageId);
  if (!current) return { error: 'page could not be read' };
  await save('ghl-current.json', current);
  await save('ghl-edit.json', current);
  const meta = await (await page.request.get(api + '/page/' + pageId, { headers: H })).json();
  await save('versions.json', { version: meta.version, updatedAt: meta.updatedAt, history: meta.versionHistory });
  const ref = await readLocal('last-push.json');
  return { sections: current.sections.length, version: meta.version, updatedAt: meta.updatedAt, editedByHand: ref ? signature(ref) !== signature(current) : 'no reference' };
}`);
  console.log(path.join(W, 'retouch-read.js') + ' ready');
} else {
  const base = fs.existsSync(path.join(W, 'body.json')) ? J('body.json') : {};
  const env = { pageVersion: base.pageVersion ?? 2, pageType: base.pageType ?? 'draft', manualSave: true, integrations: base.integrations ?? { videoBackground: false, blogMeta: { selectedBlogCategories: [], categoryNavigationList: [] }, heading: 1, popup: false } };
  fs.writeFileSync(path.join(W, 'retouch-send.js'), `async (page) => {${open}
  const read = await readLocal('ghl-current.json'), edited = await readLocal('ghl-edit.json');
  if (!read || !edited) return { error: 'run first: node retouch.mjs <cfg> read' };
  const current = await readPage(api, H, pageId);
  if (signature(current) !== signature(read)) { await save('ghl-current.json', current); return { blocked: 'the page changed in GHL since it was read: nothing sent — run "read" again, then redo the edit' }; }
  await save('backups/before-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json', current);
  const env = ${JSON.stringify(env)};
  env.integrations.popup = (edited.popupsList || []).length > 0;
  const body = { ...env, funnelId: ${JSON.stringify(cfg.funnelId)}, pageData: edited };${autosaveAndEditorSaveCode(cfg, '{ autosave, err }')}
  await page.waitForTimeout(2500);
  const after = await readPage(api, H, pageId);
  if (after) { await save('last-push.json', after); await save('ghl-current.json', after); }
  return { autosave, editorSave };
}`);
  console.log(path.join(W, 'retouch-send.js') + ' ready');
}
