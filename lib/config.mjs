// Config loading and the few derived values every step needs (source URL, GHL app URL, preview URL).
// One config file = one page; its working directory is work/<config file name>/.
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { workdir, ROOT } from './workdir.mjs';

/** Local server (serve.mjs) that serves the working directory: GET reads a file, POST writes it. */
export const SERVER = 'http://127.0.0.1:5198/';
export const SERVER_PORT = 5198;
export const DEFAULT_APP_URL = 'https://app.gohighlevel.com';
/** Where figma-import.mjs writes the generated site, relative to the working directory. */
export const FIGMA_SITE = 'site/index.html';
/** URL prefix under which a local source site (relative path or file:// URL) is served. */
export const SOURCE_MOUNT = '__source/';

export function fail(msg) {
  console.error('error: ' + msg);
  process.exit(1);
}

/** Reads the config and creates its working directory. */
export function loadConfig(cfgPath) {
  if (!cfgPath) fail('missing config file argument');
  const file = path.resolve(cfgPath);
  if (!fs.existsSync(file)) fail(`config not found: ${file} — create one with: node design-to-ghl.mjs ${cfgPath} init`);
  let cfg;
  try { cfg = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { fail(`config is not valid JSON (${file}): ${e.message}`); }
  // remembered for resolving relative source paths; not enumerable → never written back to the file
  Object.defineProperty(cfg, '__file', { value: file, enumerable: false });
  return { cfg, cfgPath: file, W: workdir(file) };
}

/**
 * Local source site: "url" is a file:// URL or a path (relative to the config file, the current directory or
 * the repo). Returns { dir, file } (absolute) or null for an http(s) site.
 */
export function localSource(cfg) {
  if (cfg.source === 'figma' || !cfg.url || /^https?:\/\//i.test(cfg.url)) return null;
  if (/^file:/i.test(cfg.url)) { const f = fileURLToPath(cfg.url); return { dir: path.dirname(f), file: f }; }
  const bases = [cfg.__file ? path.dirname(cfg.__file) : null, process.cwd(), ROOT].filter(Boolean);
  for (const b of bases) { const f = path.resolve(b, cfg.url); if (fs.existsSync(f)) { const html = fs.statSync(f).isDirectory() ? path.join(f, 'index.html') : f; return { dir: path.dirname(html), file: html }; } }
  fail(`config: "url" ${cfg.url} is neither an http(s) URL nor an existing local file (looked next to the config, in the current directory and in the repo)`);
}

/** Page that is captured: the live site, a local site (served by serve.mjs), or the site generated from Figma. */
export function sourceUrl(cfg) {
  if (cfg.source === 'figma') return SERVER + FIGMA_SITE;
  if (!cfg.url) fail('config: "url" is required when "source" is "url"');
  const local = localSource(cfg);
  if (local) return SERVER + SOURCE_MOUNT + path.basename(local.file);
  return cfg.url;
}

/** Mounts for serve.mjs: { "__source/": <dir of the local source site> } */
export const serverMounts = (cfg) => { const l = localSource(cfg); return l ? { [SOURCE_MOUNT]: l.dir } : {}; };

/** Local file behind a URL served by serve.mjs (working dir or source mount) or a file:// URL, else null. */
export function localPathOf(url, cfg, W) {
  if (url.startsWith('file:')) return fileURLToPath(url);
  if (!url.startsWith(SERVER)) return null;
  const rel = decodeURIComponent(new URL(url).pathname).replace(/^\/+/, '');
  const local = localSource(cfg);
  if (local && rel.startsWith(SOURCE_MOUNT)) return path.join(local.dir, rel.slice(SOURCE_MOUNT.length));
  return path.join(W, rel);
}

export const isCodeMode = (cfg) => cfg.mode === 'code';
/** Key of an image in cfg.images: its src, or — for an image embedded in the HTML (data: URI, often megabytes) —
 *  a short key from its hash, so the config stays readable */
export const imageKey = (src) => (/^data:/.test(src || '') ? 'embedded/' + crypto.createHash('sha1').update(src).digest('hex').slice(0, 12) : src);
export const desktopWidth = (cfg) => cfg.desktopWidth || 1440;
export const pageType = (cfg) => (cfg.type === 'funnel' ? 'funnel' : 'website');
export const appUrl = (cfg) => String(cfg.appUrl || DEFAULT_APP_URL).replace(/\/+$/, '');

export function requireKeys(cfg, keys, step) {
  const missing = keys.filter((k) => cfg[k] === undefined || cfg[k] === null || cfg[k] === '');
  if (missing.length) fail(`config: ${missing.map((k) => `"${k}"`).join(', ')} required for step "${step}" (node design-to-ghl.mjs <cfg> init writes a config)`);
}

/** GHL's own preview host: works for any page, with or without a connected domain */
export const DEFAULT_PREVIEW_DOMAIN = 'sites.leadconnectorhq.com';
/** Preview of the page in GHL: https://<previewDomain>/preview/<pageId> (default: GHL's own preview host) */
export function previewUrl(cfg, step) {
  if (!cfg.pageId) fail(`config: no "pageId" yet — push the page first (step "push"), then "ids <funnelId> <pageId>"`);
  const domain = String(cfg.previewDomain || DEFAULT_PREVIEW_DOMAIN).replace(/^https?:\/\//, '').replace(/\/+$/, '');
  return `https://${domain}/preview/${cfg.pageId}`;
}

/** Media folder name: "mediaFolder" (string, or { name }) or the site name. */
export const mediaFolderName = (cfg) => (typeof cfg.mediaFolder === 'string' ? cfg.mediaFolder : cfg.mediaFolder?.name) || cfg.site;
