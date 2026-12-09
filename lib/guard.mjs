// Guard against overwriting manual edits made in GHL, plus the GHL session/editor snippets shared by the
// generated browser scripts (push.js, cycle.js, retouch-*.js, upload.js).
// Pages are meant to be edited by hand afterwards in the GHL editor: a push must never silently overwrite those
// edits. How it works:
//   - after each push, the page as GHL saved it is kept: <work>/last-push.json;
//   - before a push, the current page is read back (GET /funnels/builder/page/data?pageId=…) and compared with
//     that reference: if it differs, someone edited it by hand → the push stops (unless --overwrite) and the
//     current page is written to <work>/ghl-current.json to see what changed (node retouch.mjs <cfg> diff);
//   - a backup of the current page is always written before writing (backups/before-<date>.json).
// The read endpoint returns sections, settings, general (Custom CSS), pageStyles, trackingCode, fontsForPreview,
// popups, popupsList — the same shape as the autosave's pageData.
import { SERVER, appUrl, pageType } from './config.mjs';

export const PAGE_KEYS = ['sections', 'settings', 'general', 'pageStyles', 'trackingCode', 'fontsForPreview', 'popups', 'popupsList'];

// Functions available in the browser script once inserted: readPage, signature, save, readLocal
export const guardCode = `
  const SRV = ${JSON.stringify(SERVER)};
  const KEYS = ${JSON.stringify(PAGE_KEYS)};
  const readPage = async (api, H, pageId) => {
    const r = await page.request.get(api + '/builder/page/data?pageId=' + pageId, { headers: H, timeout: 60000 });
    if (r.status() !== 200) return null;
    const d = await r.json(); const o = {}; for (const k of KEYS) if (d[k] !== undefined) o[k] = d[k]; return o;
  };
  // what tells whether the page was edited by hand: blocks, Custom CSS, tracking code, popups
  const signature = (d) => JSON.stringify([d.sections, d.general && d.general.general && d.general.general.pageStyles, d.trackingCode, d.popupsList]);
  const save = (f, data) => page.request.post(SRV + f, { data: typeof data === 'string' ? data : JSON.stringify(data) });
  const readLocal = async (f) => { const r = await page.request.get(SRV + f + '?t=' + Date.now()); return r.status() === 200 ? r.json() : null; };
`;

/**
 * Opens a GHL app page and reads a fresh session token from one of the app's own requests (header token-id;
 * the token is never stored). Defines APP, LOC, token, H (API headers).
 * @param {string} appPath path under /v2/location/<locationId>/ (e.g. "funnels-websites/funnels", "media-storage")
 */
export function sessionCode(cfg, appPath, json = true) {
  return `
  const APP = ${JSON.stringify(appUrl(cfg))};
  const LOC = ${JSON.stringify(cfg.locationId)};
  page.on('dialog', d => d.accept().catch(() => {}));
  const reqP = page.waitForRequest(r => !!r.headers()['token-id'], { timeout: 60000 });
  await page.goto(APP + '/v2/location/' + LOC + '/' + ${JSON.stringify(appPath)}).catch(() => {});
  const tokenReq = await reqP.catch(() => null);
  if (!tokenReq) return { error: 'no GHL session: this browser is not logged into ' + APP + ' — log in there (standalone: the "run" window), then run this step again' };
  const token = tokenReq.headers()['token-id'];
  // what a refused API call most likely means
  const hint = (status) => status === 401 ? ' — session expired: reload the GHL app, log in again'
    : status === 403 || status === 404 ? ' — check "locationId" (sub-account id in the app URL /v2/location/<id>/), "funnelId" and "pageId" in the config'
    : status === 400 ? ' — GHL refused the data (see detail)' : '';
  const H = { 'token-id': token, channel: 'APP', source: 'WEB_USER', version: '2021-07-28',${json ? " 'content-type': 'application/json'," : ''} accept: 'application/json' };`;
}

export const funnelsPath = (cfg) => 'funnels-websites/' + (pageType(cfg) === 'funnel' ? 'funnels' : 'websites');

/**
 * Autosave of \`body\` with retries (the first autosave right after creating a page sometimes answers 400),
 * then open the page in the GHL editor and click Save: the editor computes the final CSS — without this step
 * the preview ignores the settings. Defines autosave, err, editorSave. Needs APP, LOC, H, api, pageId, body.
 * \`onFail\` is the expression returned when something fails (receives autosave/err in scope).
 */
export function autosaveAndEditorSaveCode(cfg, onFail) {
  return `
  let autosave = 0, err = '';
  for (let k = 0; k < 5 && autosave !== 201; k++) {
    if (k) await page.waitForTimeout(3000);
    const r = await page.request.post(api + '/builder/autosave/' + pageId, { headers: { ...H, 'x-source-app': 'page-builder' }, data: body, timeout: 120000 });
    autosave = r.status();
    if (autosave !== 201) err = (await r.text()).slice(0, 300);
  }
  if (autosave !== 201) { err = 'autosave refused (HTTP ' + autosave + ')' + hint(autosave) + ': ' + err; return ${onFail}; }
  await page.goto(APP + '/location/' + LOC + '/page-builder/' + pageId + '?source=' + ${JSON.stringify(pageType(cfg))});
  let f, ready = false, blockedBy = '';
  for (let i = 0; i < 60 && !ready && !blockedBy; i++) {
    await page.waitForTimeout(1000);
    // the app sends a suspended account (failed payment…) to /inactive?type=… instead of the editor; the API
    // still answers, so the autosave above worked — but without the editor Save the preview has no computed CSS
    if (/\\/inactive\\b/.test(page.url())) { blockedBy = new URL(page.url()).searchParams.get('type') || 'inactive'; break; }
    f = page.frames().find(x => x.url().includes('page-builder.leadconnectorhq.com'));
    if (f) ready = await f.evaluate(() => { try { return document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('builderStore').allSections.length > 0; } catch { return false; } }).catch(() => false);
  }
  if (blockedBy) { err = 'GHL account suspended (app redirected to /inactive?type=' + blockedBy + (blockedBy === 'failed-payment' ? ': the agency card could not be charged' : '') + '). The page data was saved but the editor Save could not run, so the preview has NO computed styles. Reactivate the account, then push again.'; return ${onFail}; }
  if (!ready) { err = 'editor did not load in 60 s (' + page.url().slice(0, 120) + '): the page data was saved but the editor Save could not run, so the preview has NO computed styles — push again'; return ${onFail}; }
  await page.waitForTimeout(3000);
  const respP = page.waitForResponse(r => r.url().includes('/builder/autosave/' + pageId), { timeout: 30000 }).catch(() => null);
  await f.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('builderStore').updateUnsavedChanges(true));
  // the Save button id differs between funnels and websites
  // (a white-label app shell can sit over the builder iframe and intercept the pointer: click in the frame itself)
  await f.locator('[id$="-builder__btn--save"]').first().click({ timeout: 8000 }).catch(() => f.locator('[id$="-builder__btn--save"]').first().evaluate((b) => b.click()));
  const resp = await respP;
  const editorSave = resp ? resp.status() : 'none';`;
}
