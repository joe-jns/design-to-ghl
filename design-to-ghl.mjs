#!/usr/bin/env node
// design-to-ghl — one command per step; each config has its own working directory (work/<config name>/).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadConfig, fail, appUrl, isCodeMode, previewUrl, serverMounts, localSource, pageType, SERVER, FIGMA_SITE, DEFAULT_APP_URL } from './lib/config.mjs';
import { startServer, servedDir, PORT } from './serve.mjs';
import vm from 'node:vm';
import { sessionCode } from './lib/guard.mjs';
import { cloneCode, needsOf, mapFile, mergeMap, remapBody, recordPushed } from './lib/clone.mjs';

const USAGE = `design-to-ghl — turn a website (URL or local HTML) or a Figma frame into a GoHighLevel page
made of native GHL blocks ("native" mode) or of the site's own code in Custom HTML blocks ("code" mode).

Usage: node design-to-ghl.mjs <config.json> <step> [options]

  init                      questions → writes the config file (source, GHL account, funnel/website, names)
  go [--overwrite] [--fixture <dir>]
                            the whole chain, standalone (Playwright): [figma →] capture → convert →
                            illustrations → upload → upload --merge → convert → push → ids → compare → report
                            (figma: figma → upload → upload --merge → figma again, then the chain above)
                            stops at the first error or blocked guard; ends with work/<cfg>/summary.md

  serve                     serve work/<cfg>/ on http://127.0.0.1:${PORT}/ (leave it running; "run"/"go" start it)
  figma [--fixture <dir>]   Figma frame → local site work/<cfg>/site/ + code-files.json (env FIGMA_TOKEN or .env;
                            config "source": "figma"; --fixture reads saved API responses, offline)
  capture                   → browser script capture-native.js (native) or capture-code.js (code)
  convert                   capture → GHL page: body.json, map.json, report.md (native.mjs or build-code.mjs)
  illustrations             (native) HTML illustrations declared role="img" → capture-illustrations.js
  upload                    → upload.js: files to send to the site's Media folder (fonts, illustrations, local images)
  upload --merge            copy the Media URLs received (images.json) into the config ("images")
  push [--new-page "Name"] [--overwrite]
                            → push.js: create the funnel/website and page if needed, send body.json, editor Save
                            (refuses if the page was edited by hand in GHL since the last push, unless --overwrite)
  ids <funnelId> <pageId>   store the ids returned by push.js in the config
  compare [--local]         → compare-native.js (native) or compare.js (code): screenshots + measures of the preview
                            (after a real page: also saves it in snapshot/, the shell of the local page);
                            --local measures the local page instead (nothing sent to GHL)
  local                     (native) the current conversion rendered locally by GHL's own preview app, no push:
                            local/preview.html (needs one real push + compare of this page first)
  report                    differences > 2 px per block, % of different pixels, summary.md
  widths [w1,w2,…] [--local] → widths.js: site and preview (or the local page) at 360, 375, 412, 430, 1280, 1920 px
  audit [--min 0.5]         (native) every defect at once: each section compared with its own counterpart, where each
                            shift starts, blocks too wide / tall / moved / missing, pictures source | GHL per section,
                            other widths (after widths) → audit.md + audit/*.png
  widths --report [w1,…]    % of different pixels per width (widths/diff-<w>.png)
  cycle                     (native) push + compare in one script → cycle.js
  retouch read|edit-diff|send|diff
                            targeted edit of the live page without overwriting manual GHL edits (see retouch.mjs)
  clone --to <locationId> [--suffix <name>] [--overwrite]
                            copy this page to another sub-account: creates there the forms, custom fields and
                            custom values it uses (matched by name), keeps old id → new id in
                            work/clone-<locationId>/idmap.json and writes <config>-<suffix>.json ("idMap") → go
  run <script.js>           run a browser script standalone: Playwright, persistent profile
                            ~/.design-to-ghl/profile (log into GHL once in the window it opens).
                            The script is async (page, ghl) => {…}: ghl.get/post/put/del(url, data, version) call
                            the GHL API with the session (see ghlHelper)
  (no config) run <script.js> [--location <id>] [--app <url>]
                            same, for a script that is not about one page (env DTG_LOCATION / DTG_APP_URL)

Browser steps print the script they generate. Run it either with
  node design-to-ghl.mjs <cfg> run <script.js>
or, from Claude Code with the Playwright MCP: browser_run_code_unsafe(filename = <script.js>)
(then keep "node design-to-ghl.mjs <cfg> serve" running).
Env: DTG_HEADLESS=1 (no window; the GHL login must already be in the profile), DTG_PROFILE=<dir>,
     DTG_CHANNEL=chrome|msedge (use an installed browser instead of Playwright's Chromium),
     PYTHON=<python with Pillow>, FIGMA_TOKEN=<Figma personal access token>.`;

const TOOL = path.dirname(fileURLToPath(import.meta.url));
const PYTHON = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
let [cfgArg, step, ...rest] = process.argv.slice(2);
if (!cfgArg || !step || cfgArg === '--help' || cfgArg === '-h') { console.log(USAGE); process.exit(cfgArg && !step ? 1 : 0); }
// "run <script.js>" with no config (a script that is not about one page: forms, custom values, workflows…):
// a scratch config ~/.design-to-ghl/_run.json from --location / --app (or env DTG_LOCATION / DTG_APP_URL)
if (cfgArg === 'run') {
  const args = [step, ...rest];
  const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args.splice(i, 2)[1] : undefined; };
  const loc = opt('--location') || process.env.DTG_LOCATION || '';
  const app = opt('--app') || process.env.DTG_APP_URL || DEFAULT_APP_URL;
  const f = path.join(os.homedir(), '.design-to-ghl', '_run.json');
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify({ locationId: loc, appUrl: app }, null, 2));
  cfgArg = f; step = 'run'; rest = args;
}

// ——— init: config wizard (before loading, the file may not exist yet) ———
if (step === 'init') { await init(path.resolve(cfgArg)); process.exit(0); }

const { cfgPath, W } = loadConfig(cfgArg);
/** The config is re-read at every use: steps (upload --merge, ids) rewrite it. */
const readCfg = () => loadConfig(cfgPath).cfg;
const rel = (f) => path.join(W, f);

/** Runs one of the tool's node/python scripts; exits on failure unless soft. capture → returns stdout too. */
function exec(cmd, args, { soft = false, capture = false } = {}) {
  const r = spawnSync(cmd, args, { cwd: TOOL, stdio: capture ? ['inherit', 'pipe', 'inherit'] : 'inherit', encoding: 'utf8', env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
  if (capture && r.stdout) process.stdout.write(r.stdout);
  if (r.error) { if (soft) return null; fail(`${cmd}: ${r.error.message}`); }
  if (r.status !== 0) { if (soft) return null; process.exit(r.status || 1); }
  return capture ? r.stdout || '' : true;
}
const node = (script, ...args) => exec(process.execPath, [path.join(TOOL, script), cfgPath, ...args]);
/** diff-pixels.py; returns the % of different pixels (number) or null. */
function pixels(...args) {
  const out = exec(PYTHON, [path.join(TOOL, 'diff-pixels.py'), ...args], { soft: true, capture: true });
  if (out === null) { console.log(`(diff-pixels.py failed — needs Python 3 + Pillow: "pip install pillow"; set PYTHON if "${PYTHON}" is not your interpreter)`); return null; }
  const m = /different pixels: ([\d.]+) %/.exec(out);
  return m ? +m[1] : null;
}
function next(file) {
  console.log(`\n→ next: node design-to-ghl.mjs ${cfgArg} run "${file}"`);
  console.log(`  (Claude Code: browser_run_code_unsafe(filename = "${file}"), with "serve" running)`);
}
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(rel(f), 'utf8')); } catch { return null; } };

// ——— steps that only build files ———
function capture(cfg) {
  if (cfg.source === 'figma' && !fs.existsSync(rel(FIGMA_SITE))) fail(`source is figma but ${rel(FIGMA_SITE)} does not exist: run the "figma" step first`);
  if (isCodeMode(cfg)) { node('capture-code.mjs'); return rel('capture-code.js'); }
  node('capture-native.mjs'); return rel('capture-native.js');
}
// config "postConvert": a script of the site's own (path relative to the config), or a list of them run in order,
// after every conversion with <work dir> as argument — it may edit body.json (e.g. put a native block the
// converter cannot make, an order form). Then config "idMap" (a cloned page, see lib/clone.mjs): every id of the
// source sub-account in body.json is replaced by its twin in this one.
const convert = (cfg) => {
  node(isCodeMode(cfg) ? 'build-code.mjs' : 'native.mjs');
  const base = path.dirname(path.resolve(cfgPath));
  for (const p of [].concat(cfg.postConvert || [])) exec(process.execPath, [path.resolve(base, p), rel('.')]);
  if (cfg.idMap) {
    const f = path.resolve(base, cfg.idMap);
    if (!fs.existsSync(f)) fail(`config "idMap": ${f} not found (written by the "clone" step)`);
    console.log(`idMap: ${remapBody(W, f)} id(s) of the source sub-account replaced`);
  }
};
function illustrations() { node('capture-illustrations.mjs'); return rel('capture-illustrations.js'); }
function hasIllustrations() {
  const list = readJson(path.join('native', 'captures.json'));
  return !!list && Object.keys(list).length > 0;
}
function compare(cfg, args = []) {
  if (isCodeMode(cfg)) { if (args.includes('--local')) fail('--local: native mode only'); node('compare-code.mjs'); return rel('compare.js'); }
  node('compare-native.mjs', ...args); return rel('compare-native.js');
}
/** Figma → work/<cfg>/site/ (+ code-files.json: fonts and images to upload). Token: env FIGMA_TOKEN or .env. */
function figma(cfg, args = []) {
  if (!cfg.figma?.file || !cfg.figma?.node) fail('config: "figma": { "file": "<file key>", "node": "<node id>" } is required when "source" is "figma"');
  const envFile = path.join(TOOL, '.env');
  const hasToken = process.env.FIGMA_TOKEN || (fs.existsSync(envFile) && /^\s*FIGMA_TOKEN\s*=/m.test(fs.readFileSync(envFile, 'utf8')));
  if (!hasToken && !args.includes('--fixture')) fail('FIGMA_TOKEN is not set — create a personal access token in Figma (Settings → Security → Personal access tokens, scope "File content: read"), then set the FIGMA_TOKEN environment variable or put FIGMA_TOKEN=… in ' + envFile + ' (never in the config)');
  node('figma-import.mjs', ...args);
}
function saveIds(funnelId, pageId) {
  if (!funnelId || !pageId) fail('usage: ids <funnelId> <pageId>');
  const cfg = readCfg();
  if (cfg.funnelId === funnelId && cfg.pageId === pageId) return;
  cfg.funnelId = funnelId; cfg.pageId = pageId;
  fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
  console.log('config updated:', funnelId, pageId);
  recordPushed(cfg, funnelId, pageId);
}

// ——— clone: this page to another sub-account (lib/clone.mjs) ———
async function clone(args) {
  const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
  const to = opt('--to');
  if (!to) fail('usage: clone --to <locationId> [--suffix <name>]   (the target sub-account id)');
  const cfg = readCfg();
  if (to === cfg.locationId) fail('--to is this page\'s own sub-account');
  if (!fs.existsSync(rel('body.json'))) fail('no conversion yet: run "convert" (or "go") on this config first');
  const suffix = opt('--suffix') || 'copy';
  const out = cfgPath.replace(/\.json$/i, '') + '-' + suffix + '.json';
  if (fs.existsSync(out) && !args.includes('--overwrite')) fail(`${out} exists — pass --overwrite to write it again`);
  const needs = needsOf(W), file = mapFile(to);
  const known = (() => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; } })();
  console.log(`page uses: ${needs.forms.length} native form(s), ${needs.values.length} custom value(s)`);
  const script = rel('clone.js');
  fs.writeFileSync(script, `async (page) => {${sessionCode(cfg, 'dashboard')}${cloneCode(to, needs, known)}\n}`);
  const r = await runScript(script);
  await closeBrowser();
  if (problem(r)) fail(problem(r));
  mergeMap(file, r.map);
  for (const l of r.log) console.log('- ' + l);
  // the new config: same source and options, target sub-account, ids filled by the first push
  const n = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  const funnelTwin = (JSON.parse(fs.readFileSync(file, 'utf8')))[cfg.funnelId];
  Object.assign(n, { locationId: to, funnelId: funnelTwin || '', pageId: '', idMap: path.relative(path.dirname(out), file).split(path.sep).join('/'), cloneOf: { locationId: cfg.locationId, funnelId: cfg.funnelId || '', pageId: cfg.pageId || '' } });
  fs.writeFileSync(out, JSON.stringify(n, null, 2) + '\n');
  console.log(`\nwritten: ${out}${funnelTwin ? ` (same funnel as the pages already cloned: ${funnelTwin})` : ' (a new funnel/website is created by its first push)'}`);
  console.log(`next: node design-to-ghl.mjs ${path.relative(process.cwd(), out)} go`);
  console.log('Not copied: calendars, workflows, products, payment settings. Clone every page of the funnel, then run "go" again on the first ones: links to the other pages are replaced once those exist.');
}

// ——— report + summary.md ———
function report(cfg) {
  const px = {};
  let blockDiffs = null, fonts = null;
  if (isCodeMode(cfg)) {
    const b = rel('behaviours.json');
    if (fs.existsSync(b)) console.log(fs.readFileSync(b, 'utf8'));
    for (const t of ['desktop', 'mobile']) { console.log('— pixels ' + t); px[t] = fs.existsSync(rel(`ghl-${t}.png`)) ? pixels(W, `site-${t}.png`, `ghl-${t}.png`, `diff-${t}.png`) : null; }
  } else {
    if (!fs.existsSync(rel('native/ghl-boxes.json'))) fail('no measure of the GHL preview yet: run "compare" (and its script) first');
    const out = exec(process.execPath, [path.join(TOOL, 'compare-native.mjs'), cfgPath, '--report'], { capture: true });
    blockDiffs = Object.fromEntries([...out.matchAll(/=== (desktop|mobile): (\d+) difference\(s\) > 2 px over (\d+) blocks/g)].map((m) => [m[1], `${m[2]} / ${m[3]}`]));
    fonts = Object.fromEntries([...out.matchAll(/=== (desktop|mobile) fonts: (\d+) \/ (\d+)/g)].map((m) => [m[1], [+m[2], +m[3]]]));
    for (const t of ['desktop', 'mobile']) { console.log('\n— pixels ' + t); px[t] = pixels(W, `native/site-${t}.png`, `ghl-${t}.png`, `diff-${t}.png`); }
  }
  const text = summary(cfg, px, blockDiffs, fonts);
  fs.writeFileSync(rel('summary.md'), text);
  console.log('\n' + text + '\n(written to ' + rel('summary.md') + ')');
  return { px, blockDiffs, fonts };
}
/** Most text blocks in another font than the site: the styles GHL computes at the editor Save are missing. */
const fontsBroken = (fonts) => Object.entries(fonts || {}).filter(([, [bad, all]]) => all >= 3 && bad / all > 0.3).map(([v, [bad, all]]) => `${v} ${bad}/${all}`);

function summary(cfg, px, blockDiffs, fonts = null) {
  const L = [];
  const plain = (h) => String(h || '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
  L.push(`# ${cfg.site || 'Site'} — ${cfg.page || 'page'}`, '');
  L.push(`- Source: ${cfg.source === 'figma' ? `Figma ${cfg.figma?.file} / ${cfg.figma?.node}` : cfg.url} (${isCodeMode(cfg) ? 'code' : 'native'} mode, ${pageType(cfg)})`);
  if (cfg.pageId) L.push(`- Preview: ${previewUrl(cfg, 'report')}`);
  const src = readJson('native/ghl-source.json');
  if (src?.source === 'local') {
    const lr = readJson('local/report.json') || {};
    L.push(`- Measured on: the LOCAL page (local.mjs, ${src.at}) — not pushed to GHL` + ((lr.unverified || []).length ? `; not exact: ${lr.unverified.join(', ')}` : ''));
    for (const w of lr.warnings || []) L.push('- Warning: ' + w);
  }
  if (cfg.pageId && cfg.locationId) L.push(`- Edit in GHL: ${appUrl(cfg)}/location/${cfg.locationId}/page-builder/${cfg.pageId}?source=${pageType(cfg)}`);
  // heights
  const h = { desktop: [null, null], mobile: [null, null] };
  if (isCodeMode(cfg)) {
    const b = readJson('behaviours.json') || {};
    for (const t of ['desktop', 'mobile']) h[t] = [b['site-' + t]?.h, b['ghl-' + t]?.h];
  } else {
    const cap = readJson('native/page.json'), g = readJson('native/ghl-boxes.json');
    const views = cap?.views || cap?.vues || {};
    for (const t of ['desktop', 'mobile']) h[t] = [views[t]?.height ?? views[t]?.hauteur, g?.[t]?.__height];
  }
  L.push('', '## Fidelity', '', '| | desktop | mobile |', '|---|---|---|');
  const pct = (v) => (v === null || v === undefined ? '—' : v.toFixed(2) + ' %');
  L.push(`| different pixels | ${pct(px.desktop)} | ${pct(px.mobile)} |`);
  L.push(`| height site / GHL | ${h.desktop.map((v) => v ?? '—').join(' / ')} | ${h.mobile.map((v) => v ?? '—').join(' / ')} |`);
  if (blockDiffs) L.push(`| blocks off by > 2 px | ${blockDiffs.desktop ?? '—'} | ${blockDiffs.mobile ?? '—'} |`);
  if (fonts && (fonts.desktop || fonts.mobile)) L.push(`| text blocks in another font | ${fonts.desktop ? fonts.desktop.join(' / ') : '—'} | ${fonts.mobile ? fonts.mobile.join(' / ') : '—'} |`);
  // blocks
  const body = readJson('body.json');
  const missing = [];
  if (body) {
    const els = [...(body.pageData.sections || []).flatMap((s) => s.elements || []), ...(body.pageData.popupsList || []).flatMap((p) => p.elements || [])];
    const count = {};
    for (const e of els) { const k = e.meta || e.type; count[k] = (count[k] || 0) + 1; }
    const code = count['custom-code'] || 0;
    const structure = new Set(['section', 'row', 'col', 'popup', 'hl_main_popup', 'custom-code']);
    const nativeN = Object.entries(count).filter(([k]) => !structure.has(k)).reduce((a, [, v]) => a + v, 0);
    L.push('', '## Blocks', '', `- Native content blocks: ${nativeN} (${Object.entries(count).filter(([k]) => !structure.has(k)).map(([k, v]) => `${k} ${v}`).join(', ') || 'none'})`);
    L.push(`- Custom Code blocks: ${code}`, `- Sections: ${(body.pageData.sections || []).length}, popups: ${(body.pageData.popupsList || []).length}`);
    for (const e of els) if (e.meta === 'button' && (e.extra?.action?.value || 'none') === 'none') missing.push(`Button without action: ${e.id}${plain(e.extra?.text?.value) ? ` "${plain(e.extra.text.value).slice(0, 60)}"` : ''} (config "buttons", or set it in GHL)`);
  }
  const cfgNow = readCfg();
  const reportMd = fs.existsSync(rel('report.md')) ? fs.readFileSync(rel('report.md'), 'utf8') : '';
  const notes = reportMd.split('\n').filter((l) => l.startsWith('- ') && !/^- (GHL blocks|Blocks|Native popups|Custom Code|Custom CSS|Fonts|Site CSS|Inline scripts carried over):/i.test(l)).map((l) => l.slice(2));
  if (!cfgNow.pageId) missing.push('page not pushed yet ("push")');
  const fb = fontsBroken(fonts);
  if (fb.length) missing.unshift(`STYLES MISSING: most text blocks are not in the site's font (${fb.join(', ')}) — the editor Save did not run (or the fonts are missing): push again`);
  L.push('', '## To check / missing', '');
  for (const m of [...missing, ...notes]) L.push('- ' + m);
  if (!missing.length && !notes.length) L.push('- nothing reported');
  const shots = (isCodeMode(cfg) ? ['site-desktop', 'ghl-desktop', 'diff-desktop', 'site-mobile', 'ghl-mobile', 'diff-mobile'] : ['native/site-desktop', 'ghl-desktop', 'diff-desktop', 'native/site-mobile', 'ghl-mobile', 'diff-mobile']).map((f) => rel(f + '.png')).filter((f) => fs.existsSync(f));
  L.push('', '## Screenshots', '');
  for (const s of shots) L.push('- ' + s);
  if (!shots.length) L.push('- none yet');
  return L.join('\n');
}

// ——— standalone browser executor ———
let browserCtx = null, server = null, sessionReady = false;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function ensureServer() {
  const served = await servedDir(PORT);
  if (served === null) {
    try { server = await startServer(W, PORT, true, serverMounts(readCfg())); } catch (e) { fail(e.message); }
    return;
  }
  if (path.resolve(served) === path.resolve(W)) return;
  fail(`port ${PORT} is already used ${served ? 'by a design-to-ghl server for ' + served : 'by another program'} — stop it (close the terminal running "serve"), then run again; each project has its own working directory`);
}

async function browser() {
  if (browserCtx) return browserCtx;
  let chromium;
  try { ({ chromium } = await import('playwright')); } catch { fail(`Playwright is not installed: run "npm install" in ${TOOL}, then "npx playwright install chromium"`); }
  const profile = process.env.DTG_PROFILE || path.join(os.homedir(), '.design-to-ghl', 'profile');
  fs.mkdirSync(profile, { recursive: true });
  try {
    browserCtx = await chromium.launchPersistentContext(profile, { headless: process.env.DTG_HEADLESS === '1', viewport: { width: 1440, height: 900 }, ...(process.env.DTG_CHANNEL ? { channel: process.env.DTG_CHANNEL } : {}) });
  } catch (e) {
    if (/Executable doesn't exist|playwright install/i.test(e.message)) fail('the Playwright browser is not installed: run "npx playwright install chromium" in ' + TOOL + ' (or use an installed Chrome/Edge: DTG_CHANNEL=chrome or msedge)');
    if (/already in use|ProcessSingleton|SingletonLock|profile.*lock/i.test(e.message)) fail(`the browser profile ${profile} is open in another window (an earlier "run"?): close that window and run again`);
    throw e;
  }
  return browserCtx;
}

/** First run: the user logs into GHL in the window; we wait until the app sends a request with a token-id header. */
async function ensureGhlSession(ctx, page) {
  if (sessionReady) return;
  const cfg = readCfg();
  if (!cfg.locationId) fail('config: "locationId" is required (the sub-account id: the part after /v2/location/ in the GHL app URL)');
  let seen = false;
  const onRequest = (r) => { if (r.headers()['token-id']) seen = true; };
  ctx.on('request', onRequest);
  const target = `${appUrl(cfg)}/v2/location/${cfg.locationId}/funnels-websites/funnels`;
  await page.goto(target, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch((e) => console.log(`(could not open ${target}: ${e.message.split('\n')[0]} — check "appUrl")`));
  for (let t = Date.now(); !seen && Date.now() - t < 20000;) await sleep(500);
  if (!seen) {
    if (process.env.DTG_HEADLESS === '1') { ctx.off('request', onRequest); fail('not logged into GHL and DTG_HEADLESS=1: run once without it and log in in the window'); }
    console.log(`\nNot logged into GHL yet: log in in the browser window that just opened (${appUrl(cfg)}).`);
    console.log('The session is kept in the profile for the next runs. Waiting (up to 15 min)…');
    for (let t = Date.now(); !seen && Date.now() - t < 15 * 60000;) await sleep(2000);
    if (!seen) { ctx.off('request', onRequest); fail('no GHL session after 15 min — run again and log in in the window'); }
    console.log('Logged in.');
    await sleep(3000);
  }
  ctx.off('request', onRequest);
  sessionReady = true;
}

/**
 * Second argument of a script run by "run": `async (page, ghl) => {…}` — the GHL API with the browser's session,
 * so a hand-written script needs no token boilerplate:
 *   await ghl.get('/forms/<id>')                       → { status, ok, data }   (path → services.leadconnectorhq.com)
 *   await ghl.post(ghl.B + '/workflow/' + ghl.loc, body, '2021-04-15')   (full URL, API version)
 *   ghl.loc, ghl.app, ghl.S, ghl.B; await ghl.session() → { token, userId, companyId }; await ghl.headers(version)
 */
function ghlHelper(page, cfg) {
  const S = 'https://services.leadconnectorhq.com', B = 'https://backend.leadconnectorhq.com';
  let sess = null;
  const session = async () => {
    if (sess) return sess;
    if (!cfg.locationId) throw new Error('ghl: no location — pass --location <id> (or set "locationId" in the config)');
    const reqP = page.waitForRequest((r) => !!r.headers()['token-id'], { timeout: 60000 });
    await page.goto(`${appUrl(cfg)}/v2/location/${cfg.locationId}/dashboard`).catch(() => {});
    const r = await reqP.catch(() => null);
    if (!r) throw new Error('ghl: no GHL session in this browser profile — run once without DTG_HEADLESS and log in');
    const token = r.headers()['token-id'];
    let p = {}; try { p = JSON.parse(Buffer.from(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString()); } catch {}
    sess = { token, userId: p.user_id, companyId: p.company_id };
    return sess;
  };
  const headers = async (version = '2021-07-28') => ({ 'token-id': (await session()).token, channel: 'APP', source: 'WEB_USER', version, 'content-type': 'application/json', accept: 'application/json' });
  const api = async (method, url, data, version) => {
    const r = await page.request.fetch(/^https?:/.test(url) ? url : S + url, { method, headers: await headers(version), data, timeout: 120000 });
    const t = await r.text(); let json = null; try { json = JSON.parse(t); } catch {}
    return { status: r.status(), ok: r.ok(), data: json ?? t };
  };
  return { S, B, loc: cfg.locationId, app: appUrl(cfg), session, headers, api,
    get: (u, v) => api('GET', u, undefined, v), post: (u, d, v) => api('POST', u, d, v), put: (u, d, v) => api('PUT', u, d, v), del: (u, v) => api('DELETE', u, undefined, v) };
}

/** Runs a generated `async (page) => {…}` file, as browser_run_code_unsafe does; returns its result. */
async function runScript(file) {
  if (!fs.existsSync(file)) fail('script not found: ' + file);
  const code = fs.readFileSync(file, 'utf8');
  // syntax first, with the line: new AsyncFunction would only say "Unexpected token"
  try { new vm.Script('(' + code + '\n)', { filename: file }); } catch (e) {
    if (e instanceof SyntaxError) fail(`syntax error in ${file}:\n${String(e.stack).split('\n').slice(0, 4).join('\n')}`);
  }
  await ensureServer();
  const ctx = await browser();
  const page = ctx.pages()[0] || await ctx.newPage();
  if (code.includes('token-id') || /\bghl\.(get|post|put|del|api|session|headers)\b/.test(code)) await ensureGhlSession(ctx, page);
  console.log(`running ${file} …`);
  const AsyncFunction = (async () => {}).constructor;
  const fn = new AsyncFunction('page', 'ghl', `return await (${code})(page, ghl);`);
  const result = await fn(page, ghlHelper(page, readCfg()));
  console.log(JSON.stringify(result, null, 2));
  return result;
}
async function closeBrowser() {
  if (browserCtx) await browserCtx.close().catch(() => {});
  browserCtx = null;
  if (server) { server.close(); server = null; }
}

/** Reason to stop the chain, from a script result (error, blocked guard, failed autosave). */
function problem(result) {
  if (!result || typeof result !== 'object') return null;
  for (const k of ['push', 'measure']) if (result[k] && typeof result[k] === 'object') { const p = problem(result[k]); if (p) return k + ': ' + p; }
  if (result.blocked) return result.blocked;
  if (result.error) return result.error + (result.detail ? ' — ' + result.detail : '');
  if (result.autosave !== undefined && result.autosave !== 201) return `autosave ${result.autosave} ${result.err || ''}`;
  // autosave OK but the editor Save did not happen: the preview would show the page without its computed CSS
  // (system fonts, no colours) and a compare would still report a few % only — stop here
  if (result.autosave === 201 && result.err) return result.err;
  if (result.autosave === 201 && result.editorSave !== undefined && result.editorSave !== 201) return `editor Save answered ${result.editorSave} (expected 201): the preview may lack its computed styles — push again`;
  if (Array.isArray(result.errors) && result.errors.length) return 'upload errors: ' + result.errors.join('; ');
  if (Array.isArray(result) && result.some((x) => /: not found$/.test(x))) return 'some illustrations were not found: ' + result.filter((x) => /: not found$/.test(x)).join(', ');
  return null;
}

async function go() {
  const cfg = readCfg();
  for (const k of ['locationId', 'site', 'page']) if (!cfg[k]) fail(`config: "${k}" is required (node design-to-ghl.mjs ${cfgArg} init writes a config)`);
  const canCompare = true; // without "previewDomain", GHL's own preview host is used
  const stepRun = async (label, file) => {
    console.log(`\n=== ${label}`);
    let r;
    try { r = await runScript(file); } catch (e) { await closeBrowser(); fail(`${label}: ${e.message}`); }
    const p = problem(r);
    if (p) { await closeBrowser(); fail(`${label}: ${p}`); }
    return r;
  };
  const say = (label) => console.log(`\n=== ${label}`);
  const fixture = rest.includes('--fixture') ? ['--fixture', rest[rest.indexOf('--fixture') + 1]] : [];
  const pushArgs = rest.filter((a, i) => a !== '--fixture' && rest[i - 1] !== '--fixture');
  if (cfg.source === 'figma') {
    // the Figma site's images and fonts go to Media first, then the site is generated again with their
    // GHL URLs (CSS backgrounds), and only then captured
    say('figma'); figma(cfg, fixture);
    say('upload (Figma images and fonts)'); node('upload.mjs');
    const upF = await stepRun('upload (run)', rel('upload.js'));
    if (upF && upF.uploaded) { say('upload --merge'); node('upload.mjs', '--merge'); say('figma (with Media URLs)'); figma(readCfg(), fixture); }
  }
  await stepRun('capture', capture(cfg));
  say('convert'); convert(cfg);
  if (!isCodeMode(cfg) && hasIllustrations()) await stepRun('illustrations', illustrations());
  say('upload'); node('upload.mjs');
  const up = await stepRun('upload (run)', rel('upload.js'));
  if (up && up.uploaded) { say('upload --merge'); node('upload.mjs', '--merge'); say('convert (with Media URLs)'); convert(readCfg()); }
  say('push'); node('push.mjs', ...pushArgs);
  const pushed = await stepRun('push (run)', rel('push.js'));
  saveIds(pushed.funnelId, pushed.pageId);
  if (!canCompare) {
    await closeBrowser();
    const text = summary(readCfg(), {}, null);
    fs.writeFileSync(rel('summary.md'), text);
    console.log('\n' + text + `\n\nPushed. Add "previewDomain" to the config, then: compare, run, report.`);
    return;
  }
  say('compare'); await stepRun('compare (run)', compare(readCfg()));
  await closeBrowser();
  say('report'); const rep = report(readCfg());
  const fb = fontsBroken(rep.fonts);
  if (fb.length) fail(`the preview shows most text blocks in another font than the site (${fb.join(', ')}): its computed styles are missing — push again (the % of different pixels alone does not show it)`);
}

// ——— init ———
async function init(file) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: process.stdin.isTTY });
  const lines = rl[Symbol.asyncIterator](); // buffers lines (works with piped answers too)
  const ask = async (q, def = '', check = null) => {
    for (;;) {
      process.stdout.write(`${q}${def ? ` [${def}]` : ''}: `);
      const { value, done } = await lines.next();
      if (done && !def && check) fail('input ended before the config was complete');
      if (!process.stdin.isTTY) process.stdout.write((value ?? '') + '\n');
      const a = String(value ?? '').trim() || def;
      const err = check ? check(a) : null;
      if (!err) return a;
      console.log('  ' + err);
    }
  };
  const oneOf = (...v) => (a) => (v.includes(a) ? null : 'answer ' + v.join(' or '));
  const required = (a) => (a ? null : 'required');
  try {
    if (fs.existsSync(file) && (await ask(`${file} exists — overwrite? (y/n)`, 'n', oneOf('y', 'n'))) !== 'y') { console.log('nothing written'); return; }
    const cfg = {};
    cfg.source = await ask('Source: a website ("url") or a Figma frame ("figma")', 'url', oneOf('url', 'figma'));
    if (cfg.source === 'url') {
      cfg.url = await ask('Site URL (https://…) or path of a local HTML file', '', required);
    } else {
      const f = await ask('Figma file key, or the frame link (Copy link to selection)', '', required);
      const m = /figma\.com\/(?:file|design|proto)\/([\w-]+)[^?]*(?:\?.*node-id=([\w%:-]+))?/.exec(f);
      const node = m?.[2] ? decodeURIComponent(m[2]).replace('-', ':') : '';
      cfg.figma = { file: m ? m[1] : f, node: await ask('Frame node id (e.g. 12:34)', node, required) };
      console.log('  (the Figma token is read from the FIGMA_TOKEN environment variable or a .env file, never stored here)');
    }
    cfg.mode = await ask('Mode: native GHL blocks ("native") or the site code in Custom HTML blocks ("code")', 'native', oneOf('native', 'code'));
    cfg.type = await ask('GHL target: "funnel" or "website"', 'funnel', oneOf('funnel', 'website'));
    cfg.appUrl = await ask('GHL app URL (white-label: your own app domain)', DEFAULT_APP_URL, (a) => (/^https?:\/\//.test(a) ? null : 'starts with https://'));
    cfg.locationId = await ask('Sub-account id (locationId: the part after /v2/location/ in the app URL)', '', required);
    let site = 'My site';
    if (cfg.url && /^https?:/.test(cfg.url)) { try { site = new URL(cfg.url).hostname.replace(/^www\./, ''); } catch {} }
    cfg.site = await ask(`${cfg.type === 'funnel' ? 'Funnel' : 'Website'} name in GHL (also the Media folder name)`, site, required);
    cfg.page = await ask('Page name', 'Home', required);
    cfg.previewDomain = await ask('Domain for the preview (optional: empty = GHL\'s own preview host, works without a domain)', '');
    if (!cfg.previewDomain) delete cfg.previewDomain;
    Object.assign(cfg, { funnelId: '', pageId: '', images: {}, buttons: {} });
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(cfg, null, 2) + '\n');
    console.log(`\nwritten: ${file}\nnext: node design-to-ghl.mjs ${path.relative(process.cwd(), file) || file} go`);
  } finally { rl.close(); }
}

// ——— steps ———
const cfg = readCfg();
try {
  switch (step) {
    case 'serve': {
      const s = await servedDir(PORT);
      if (s !== null) fail(`port ${PORT} already in use${s ? ' (serving ' + s + ')' : ' by another program'} — stop it first`);
      await startServer(W, PORT, false, serverMounts(cfg));
      break; // keeps running
    }
    case 'figma':
      if (cfg.source !== 'figma') console.log('note: config "source" is not "figma" — set "source": "figma" so that capture reads the generated site');
      figma(cfg, rest);
      console.log('→ then: upload, run upload.js, upload --merge, figma again (background images get their Media URLs), capture');
      console.log(`\n→ capture URL: ${SERVER}${FIGMA_SITE} (served by "serve", or started by "run")`);
      break;
    case 'capture':
      next(capture(cfg));
      if (localSource(cfg)) console.log('  (local source: served by "serve" / "run" under ' + SERVER + '__source/)');
      console.log(`→ then: node design-to-ghl.mjs ${cfgArg} convert`);
      break;
    case 'convert': convert(cfg); break;
    case 'illustrations':
      if (isCodeMode(cfg)) fail('illustrations: native mode only');
      next(illustrations());
      console.log(`→ then: upload, run upload.js, upload --merge, convert`);
      break;
    case 'upload':
      node('upload.mjs', ...rest);
      if (!rest.includes('--merge')) next(rel('upload.js'));
      break;
    case 'push':
      node('push.mjs', ...rest);
      next(rel('push.js'));
      console.log(`→ then: node design-to-ghl.mjs ${cfgArg} ids <funnelId> <pageId>   (if the page was just created; "run" does it for you)`);
      break;
    case 'ids': saveIds(rest[0], rest[1]); break;
    case 'compare': next(compare(cfg, rest)); console.log(`→ then: node design-to-ghl.mjs ${cfgArg} report`); break;
    case 'local': if (isCodeMode(cfg)) fail('local: native mode only'); node('local.mjs'); console.log(`→ then: node design-to-ghl.mjs ${cfgArg} compare --local, run it, then report`); break;
    case 'report': report(cfg); break;
    case 'audit': {
      if (isCodeMode(cfg)) fail('audit: native mode only');
      if (!fs.existsSync(rel('native/ghl-boxes.json'))) fail('no measure yet: run "compare" (or "compare --local") and its script first');
      if (exec(PYTHON, [path.join(TOOL, 'audit.py'), W, ...rest], { soft: true }) === null) fail('audit.py failed — needs Python 3 + Pillow ("pip install pillow")');
      break;
    }
    case 'widths':
      node('widths.mjs', ...rest);
      if (!rest.includes('--report')) { next(rel('widths.js')); console.log(`→ then: node design-to-ghl.mjs ${cfgArg} widths --report`); }
      break;
    case 'cycle':
      if (isCodeMode(cfg)) fail('cycle: native mode only (code mode: push, then compare)');
      previewUrl(cfg, 'cycle');
      node('push.mjs', ...rest); node('compare-native.mjs'); node('cycle-native.mjs');
      next(rel('cycle.js'));
      console.log(`→ then: node design-to-ghl.mjs ${cfgArg} report`);
      break;
    case 'retouch': {
      const sub = rest[0];
      if (!['read', 'edit-diff', 'send', 'diff'].includes(sub)) fail('usage: retouch read|edit-diff|send|diff');
      exec(process.execPath, [path.join(TOOL, 'retouch.mjs'), cfgPath, sub]);
      if (sub === 'read') { next(rel('retouch-read.js')); console.log('→ then: edit ghl-edit.json (helpers: lib/retouch.mjs), retouch edit-diff, retouch send'); }
      if (sub === 'send') next(rel('retouch-send.js'));
      break;
    }
    case 'run': {
      if (!rest[0]) fail('usage: run <script.js>');
      const file = path.isAbsolute(rest[0]) || fs.existsSync(rest[0]) ? path.resolve(rest[0]) : rel(rest[0]);
      const r = await runScript(file);
      await closeBrowser();
      const p = problem(r);
      if (p) fail(p);
      if (path.basename(file) === 'push.js' && r?.funnelId && r?.pageId) saveIds(r.funnelId, r.pageId);
      if (path.basename(file) === 'cycle.js' && r?.push?.funnelId && r?.push?.pageId) saveIds(r.push.funnelId, r.push.pageId);
      break;
    }
    case 'go': await go(); break;
    case 'clone': await clone(rest); break;
    default:
      console.log('unknown step: ' + step + '\n');
      console.log(USAGE);
      process.exit(1);
  }
} catch (e) {
  await closeBrowser();
  console.error('error: ' + (e && e.stack || e));
  process.exit(1);
}
