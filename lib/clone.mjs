// Copy a converted page to ANOTHER sub-account ("clone" step) and keep both in sync afterwards.
// GHL ids are per sub-account: a form, a custom field, a custom value, a funnel or a page has another id in the
// copy. The clone step creates what the page needs in the target sub-account (custom fields used by its forms,
// custom values used by its texts, the forms themselves; matched by NAME when they already exist there), writes
// old id → new id into one id map per target sub-account (work/clone-<locationId>/idmap.json, shared by every
// page cloned there), and writes a new config "<name>-<suffix>.json" with "locationId": <target> and
// "idMap": <that file>. Each conversion of the new config replaces every old id in body.json (config "idMap"),
// and each push of it adds its funnel / page ids to the map (links between the pages follow).
// Not copied: calendars, workflows, products, media (images keep their URLs, which work from any sub-account).
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './workdir.mjs';

export const cloneDir = (to) => path.join(ROOT, 'work', 'clone-' + to);
export const mapFile = (to) => path.join(cloneDir(to), 'idmap.json');
const readMap = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return {}; } };

export function mergeMap(file, add) {
  const m = { ...readMap(file), ...add };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(m, null, 1));
  return m;
}

/** config "idMap": every old id in body.json → its twin (longest first: an id never eats part of a longer one). */
export function remapBody(W, file) {
  const R = readMap(file);
  const f = path.join(W, 'body.json');
  let s = fs.readFileSync(f, 'utf8'), n = 0;
  for (const [a, b] of Object.entries(R).sort((x, y) => y[0].length - x[0].length)) {
    if (!a || a === b) continue;
    const parts = s.split(a); n += parts.length - 1; s = parts.join(b);
  }
  fs.writeFileSync(f, s);
  return n;
}

/** What a converted page uses that lives in its sub-account: native forms and custom values. */
export function needsOf(W) {
  const s = fs.readFileSync(path.join(W, 'body.json'), 'utf8');
  const forms = [...new Set([...s.matchAll(/"formId":\{"value":"([A-Za-z0-9]{10,})"/g)].map((m) => m[1]))];
  const values = [...new Set([...s.matchAll(/\{\{\s*custom_values\.([\w]+)\s*\}\}/g)].map((m) => m[1]))];
  return { forms, values };
}

/** After a push of a cloned config: its funnel and page ids join the map (other pages link to them). */
export function recordPushed(cfg, funnelId, pageId) {
  if (!cfg.cloneOf || !cfg.idMap) return;
  const file = path.resolve(path.dirname(cfg.__file), cfg.idMap);
  const add = {};
  if (cfg.cloneOf.funnelId && funnelId) add[cfg.cloneOf.funnelId] = funnelId;
  if (cfg.cloneOf.pageId && pageId) add[cfg.cloneOf.pageId] = pageId;
  if (Object.keys(add).length) mergeMap(file, add);
}

/**
 * Browser script body (after sessionCode): creates in sub-account TO what the page needs, returns { map, log }.
 * Needs: page, H, LOC (source), the generated constants TO, NEEDS, KNOWN (the map so far).
 */
export function cloneCode(to, needs, known) {
  return `
  const S = 'https://services.leadconnectorhq.com';
  const TO = ${JSON.stringify(to)}, NEEDS = ${JSON.stringify(needs)}, KNOWN = ${JSON.stringify(known)};
  const send = async (m, u, data) => { const r = await page.request.fetch(u, { method: m, headers: H, data }); const t = await r.text(); let x = null; try { x = JSON.parse(t); } catch (e) {} return [r.status(), x || t.slice(0, 300)]; };
  const map = { [LOC]: TO }, log = [];
  const R = () => ({ ...KNOWN, ...map });
  const remap = (o) => { let s = JSON.stringify(o); for (const [a, b] of Object.entries(R()).sort((x, y) => y[0].length - x[0].length)) if (a && a !== b) s = s.split(a).join(b); return JSON.parse(s); };
  const list = async (loc, what) => ((await send('GET', S + '/locations/' + loc + '/' + what))[1] || {})[what] || [];
  const srcF = await list(LOC, 'customFields'), dstF = await list(TO, 'customFields');
  const srcV = await list(LOC, 'customValues'), dstV = await list(TO, 'customValues');
  // forms of the page (source copies)
  const forms = [];
  for (const id of NEEDS.forms) {
    const [st, r] = await send('GET', S + '/forms/' + id + '?includeCurrency=true');
    if (st !== 200 || !r.form) { log.push('form ' + id + ': not readable in the source sub-account (HTTP ' + st + ') — skipped'); continue; }
    forms.push(r.form);
  }
  const formText = JSON.stringify(forms.map((f) => f.formData));
  // custom fields used by those forms (their id appears in the form data)
  for (const f of srcF.filter((f) => formText.includes(f.id))) {
    let ex = dstF.find((d) => d.name === f.name);
    if (!ex) {
      const body = { name: f.name, dataType: f.dataType, placeholder: f.placeholder || '', position: f.position, model: f.model || 'contact' };
      const opts = f.picklistOptions || f.options;
      if (f.dataType === 'FILE_UPLOAD') body.acceptedFormat = f.acceptedFormat || opts; else if (opts && opts.length) body.options = opts;
      const [st, r] = await send('POST', S + '/locations/' + TO + '/customFields', body);
      ex = r && r.customField; log.push('custom field "' + f.name + '": ' + (ex ? 'created' : 'NOT created (HTTP ' + st + ' ' + JSON.stringify(r).slice(0, 160) + ')'));
    }
    if (ex) map[f.id] = ex.id;
  }
  // custom values used by the page or its forms
  const keyOf = (v) => (/custom_values\\.([\\w]+)/.exec(v.fieldKey || '') || [])[1];
  const wanted = new Set(NEEDS.values);
  for (const v of srcV) if (formText.includes('custom_values.' + keyOf(v))) wanted.add(keyOf(v));
  for (const v of srcV.filter((v) => wanted.has(keyOf(v)))) {
    let ex = dstV.find((d) => d.name === v.name);
    if (!ex) { const [st, r] = await send('POST', S + '/locations/' + TO + '/customValues', { name: v.name, value: v.value }); ex = r && r.customValue; log.push('custom value "' + v.name + '": ' + (ex ? 'created' : 'NOT created (HTTP ' + st + ')')); }
    if (ex) { map[v.id] = ex.id; if (keyOf(ex) !== keyOf(v)) log.push('custom value "' + v.name + '": key differs in the target (' + keyOf(ex) + ' ≠ ' + keyOf(v) + ') — texts using it must be fixed'); }
  }
  for (const k of wanted) if (!srcV.some((v) => keyOf(v) === k)) log.push('custom value {{custom_values.' + k + '}}: not found in the source sub-account');
  // the forms, matched by name in the target
  const dstForms = ((await send('GET', S + '/forms/?skip=0&limit=100&locationId=' + TO + '&type=form'))[1] || {}).forms || [];
  for (const f of forms) {
    let id = (dstForms.find((d) => d.name === f.name) || {})._id;
    const data = remap(f.formData);
    if (!id) {
      const [st, r] = await send('POST', S + '/forms/', { locationId: TO, name: f.name, formData: data });
      id = r && ((r.form && (r.form._id || r.form.id)) || r._id || r.id);
      log.push('form "' + f.name + '": ' + (id ? 'created' : 'NOT created (HTTP ' + st + ' ' + JSON.stringify(r).slice(0, 160) + ')'));
    } else log.push('form "' + f.name + '": already in the target, kept as it is (may have been edited there)');
    if (id) map[f._id || f.id] = id;
  }
  return { map, log };`;
}
