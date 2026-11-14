// Helpers for a targeted edit of the GHL page read back (ghl-edit.json): only touch what is asked.
//   import { load, elements, byText, byId, replaceText, buttonAction, addCss, diff } from './lib/retouch.mjs'
//   const p = load('work/<cfg>');                    // ghl-edit.json
//   const [el] = byText(p.data, /Book a discovery call/);
//   buttonAction(el, { url: 'https://…' });  addCss(p.data, '#id{…}');  p.save();
import fs from 'node:fs';
import path from 'node:path';

export function load(W) {
  const f = path.join(W, 'ghl-edit.json');
  const data = JSON.parse(fs.readFileSync(f, 'utf8'));
  return { data, save: () => fs.writeFileSync(f, JSON.stringify(data)) };
}

/** All elements of the page (sections + popups), with their section */
export function elements(data) {
  const out = [];
  for (const s of data.sections || []) for (const e of s.elements || []) out.push({ el: e, section: s.id });
  for (const p of data.popupsList || []) for (const e of p.elements || []) out.push({ el: e, section: 'popup:' + p.id });
  return out;
}
const textOf = (e) => String(e.extra?.text?.value ?? '');
const plain = (html) => html.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();

/** Elements whose text (without tags) matches */
export const byText = (data, re) => elements(data).filter(({ el }) => re.test(plain(textOf(el)))).map((x) => x.el);
export const byId = (data, id) => elements(data).find(({ el }) => el.id === id)?.el;

/** Replaces part of an element's text (keeps its tags and styles) */
export function replaceText(el, before, after) {
  const v = textOf(el);
  if (!v.includes(before)) throw new Error(`"${before}" not found in the text of ${el.id}`);
  el.extra.text.value = v.replace(before, after);
}

/** Button action: { url, newTab }, { section } (GHL id), { tel }, { mail }, or { none: true } */
export function buttonAction(el, a) {
  if (a.url) { el.extra.action = { value: 'url' }; el.extra.visitWebsite = { value: { url: a.url, newTab: !!a.newTab } }; }
  else if (a.section) { el.extra.action = { value: 'scroll-to-element' }; el.extra.scrollToElement = { value: a.section }; }
  else if (a.tel) { el.extra.action = { value: 'click-to-call' }; el.extra.phoneNumber = { value: a.tel }; }
  else if (a.mail) { el.extra.action = { value: 'click-to-mail' }; el.extra.emailAddress = { value: a.mail }; }
  else if (a.none) el.extra.action = { value: 'none' };
}

/** CSS rule appended in an "Edits" block at the end of the Custom CSS (the rest is untouched) */
export function addCss(data, rule) {
  const g = data.general.general;
  const MARK = '/* Edits */';
  if (!g.pageStyles.includes(MARK)) g.pageStyles += '\n' + MARK;
  g.pageStyles += '\n' + rule;
}

/** Human-readable differences between two states of the page (a → b) */
export function diff(a, b) {
  const out = [];
  const ida = new Map(elements(a).map((x) => [x.el.id, x])), idb = new Map(elements(b).map((x) => [x.el.id, x]));
  const sa = (a.sections || []).map((s) => s.id), sb = (b.sections || []).map((s) => s.id);
  for (const s of sb) if (!sa.includes(s)) out.push(`+ section added: ${s}`);
  for (const s of sa) if (!sb.includes(s)) out.push(`- section removed: ${s}`);
  if (sa.filter((s) => sb.includes(s)).join() !== sb.filter((s) => sa.includes(s)).join()) out.push('~ section order changed');
  for (const [id, x] of idb) if (!ida.has(id)) out.push(`+ ${x.el.meta || x.el.type || 'element'} added: ${id} (${x.section})${textOf(x.el) ? ' "' + plain(textOf(x.el)).slice(0, 60) + '"' : ''}`);
  for (const [id, x] of ida) if (!idb.has(id)) out.push(`- ${x.el.meta || 'element'} removed: ${id} (${x.section})${textOf(x.el) ? ' "' + plain(textOf(x.el)).slice(0, 60) + '"' : ''}`);
  const diffObj = (p, u, v, acc) => {
    if (JSON.stringify(u) === JSON.stringify(v)) return;
    if (u && v && typeof u === 'object' && typeof v === 'object' && !Array.isArray(u)) { for (const k of new Set([...Object.keys(u), ...Object.keys(v)])) diffObj(p + '.' + k, u[k], v[k], acc); return; }
    acc.push(`${p}: ${JSON.stringify(u)?.slice(0, 70)} → ${JSON.stringify(v)?.slice(0, 70)}`);
  };
  for (const [id, x] of idb) {
    const y = ida.get(id); if (!y) continue;
    const acc = [];
    for (const k of ['extra', 'styles', 'mobileStyles', 'wrapper', 'child', 'meta']) diffObj(k, y.el[k], x.el[k], acc);
    if (acc.length) {
      const t = acc.find((l) => l.startsWith('extra.text.value'));
      out.push(`~ ${id}${textOf(y.el) ? ' "' + plain(textOf(y.el)).slice(0, 40) + '"' : ''}${t ? ' → "' + plain(textOf(x.el)).slice(0, 60) + '"' : ''}`);
      for (const l of acc.filter((l) => !l.startsWith('extra.text.value')).slice(0, 8)) out.push('    ' + l);
    }
  }
  const ca = (a.general?.general?.pageStyles || '').split('\n'), cb = (b.general?.general?.pageStyles || '').split('\n');
  const setA = new Set(ca), setB = new Set(cb);
  const added = cb.filter((l) => !setA.has(l)), removed = ca.filter((l) => !setB.has(l));
  if (added.length || removed.length) { out.push(`~ Custom CSS: +${added.length} / -${removed.length} line(s)`); for (const l of removed.slice(0, 5)) out.push('    - ' + l.slice(0, 140)); for (const l of added.slice(0, 5)) out.push('    + ' + l.slice(0, 140)); }
  for (const k of ['headerCode', 'footerCode']) if ((a.trackingCode?.[k] || '') !== (b.trackingCode?.[k] || '')) out.push(`~ Tracking Code (${k}) changed`);
  if (JSON.stringify(a.settings) !== JSON.stringify(b.settings)) out.push('~ page settings (fonts, colors, background) changed');
  return out;
}
