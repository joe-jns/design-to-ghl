// Builds <work>/push.js (run with `node design-to-ghl.mjs <cfg> run`, or browser_run_code_unsafe(filename)):
// fresh session token → funnel/website and page created if missing → autosave of <work>/body.json (read from
// 127.0.0.1:5198) → the GHL editor recomputes the CSS (Save button).
// Guard (lib/guard.mjs): if the page was edited by hand in GHL since the last push, nothing is sent and the
// current page is written to ghl-current.json (see: node retouch.mjs <cfg> diff).
// Usage: node push.mjs <config.json> [--new-page "Name"] [--overwrite]
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig, requireKeys, pageType } from './lib/config.mjs';
import { guardCode, sessionCode, funnelsPath, autosaveAndEditorSaveCode } from './lib/guard.mjs';

const { cfg, W } = loadConfig(process.argv[2]);
requireKeys(cfg, ['locationId', 'site', 'page'], 'push');
const overwrite = process.argv.includes('--overwrite');
const iNew = process.argv.indexOf('--new-page');
const newPage = iNew > 0 ? process.argv[iNew + 1] : null;
if (iNew > 0 && !newPage) { console.error('error: --new-page needs a page name'); process.exit(1); }
const funnelId = cfg.funnelId || '';
const pageId = newPage ? '' : (cfg.pageId || '');
const code = `async (page) => {${sessionCode(cfg, funnelsPath(cfg))}${guardCode}
  const api = 'https://backend.leadconnectorhq.com/funnels';
  let funnelId = ${JSON.stringify(funnelId)}, pageId = ${JSON.stringify(pageId)};
  if (!funnelId) {
    const r = await page.request.post(api + '/funnel/create', { headers: H, data: { locationId: LOC, name: ${JSON.stringify(cfg.site)}, type: ${JSON.stringify(pageType(cfg))} } });
    if (!r.ok()) return { error: ${JSON.stringify(pageType(cfg))} + ' creation refused (HTTP ' + r.status() + ')' + hint(r.status()), detail: (await r.text()).slice(0, 300) };
    funnelId = (await r.json()).id;
  }
  if (!pageId) {
    const r = await page.request.post(api + '/funnel/create-step', { headers: H, data: { step: { id: crypto.randomUUID(), name: ${JSON.stringify(newPage || cfg.page)}, url: '', pages: [], type: 'optin_funnel_page', split: false, control_traffic: 100 }, funnelId } });
    if (!r.ok()) return { funnelId, error: 'page creation refused (HTTP ' + r.status() + ')' + hint(r.status()), detail: (await r.text()).slice(0, 300) };
    pageId = (await r.json()).page._id;
  }
  // guard: existing page → read back, compared with the last push, backed up before writing
  if (${JSON.stringify(!!pageId)}) {
    const current = await readPage(api, H, pageId);
    if (current) {
      await save('backups/before-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json', current);
      const ref = await readLocal('last-push.json');
      if (ref && signature(ref) !== signature(current) && !${JSON.stringify(overwrite)}) {
        await save('ghl-current.json', current);
        return { funnelId, pageId, autosave: 0, blocked: 'page edited in GHL since the last push: nothing sent (node retouch.mjs <cfg> diff to see the changes, push --overwrite to override)' };
      }
    }
  }
  const body = await (await page.request.get(SRV + 'body.json?t=' + Date.now())).json();
  body.funnelId = funnelId;
  for (const s of body.pageData.sections) { s.pageId = pageId; s.funnelId = funnelId; s.locationId = LOC; }${autosaveAndEditorSaveCode(cfg, '{ funnelId, pageId, autosave, err }')}
  // reference for the guard: the page as GHL saved it after this push
  await page.waitForTimeout(2500);
  const after = await readPage(api, H, pageId);
  if (after) await save('last-push.json', after);
  return { funnelId, pageId, autosave, editorSave, reference: !!after };
}`;
const out = path.join(W, 'push.js');
fs.writeFileSync(out, code);
console.log(out + ' ready', newPage ? `(new page "${newPage}")` : `(page ${pageId || 'to be created'})`);
