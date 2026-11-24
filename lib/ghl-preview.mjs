// Local GHL preview: GHL's own preview app (Nuxt) renders a page from the data in its HTML ("payload").
// We take a real preview HTML of the page (the "shell"), put our blocks and our CSS in it, drop the markup the
// server had prepared, and the preview app draws the page in the browser exactly like GHL — no push needed.
//   - blocks: the payload's pageData.elements list is replaced by ours (the editor's format is accepted);
//   - CSS: the page's compiled CSS (what the editor's "Save" stores in pageStyles) is replaced by ours.

/** The payload: devalue-serialised array (Nuxt). */
export function readPayload(html) {
  const m = /(<script[^>]*id="__NUXT_DATA__"[^>]*>)([\s\S]*?)(<\/script>)/.exec(html);
  if (!m) throw new Error('no Nuxt payload in this preview HTML');
  return { arr: JSON.parse(m[2]), start: m.index + m[1].length, end: m.index + m[1].length + m[2].length };
}

/** Appends a plain JS value to a devalue array; returns its index. */
export function pushValue(arr, v) {
  if (v === undefined) return -1;
  if (v === null) return -2;
  if (typeof v === 'number' && Number.isNaN(v)) return -3;
  const i = arr.length;
  if (typeof v !== 'object') { arr.push(v); return i; }
  arr.push(null);
  if (Array.isArray(v)) arr[i] = v.map((x) => pushValue(arr, x));
  else { const o = {}; for (const [k, x] of Object.entries(v)) { if (x === undefined) continue; o[k] = pushValue(arr, x); } arr[i] = o; }
  return i;
}

/** Index of the object holding key `key` (first one), or -1 */
export function findObjectWithKey(arr, key) {
  return arr.findIndex((x) => x && typeof x === 'object' && !Array.isArray(x) && key in x);
}

/** The flat element list the preview app expects: hl_main, then each section and its elements. */
export function flatElements(sections) {
  const out = [{ id: 'hl_main', child: sections.map((s) => s.id) }];
  for (const s of sections) {
    out.push({ ...s.metaData, id: s.id, type: 'section', meta: 'section' });
    for (const e of s.elements) out.push(e);
  }
  return out;
}

/**
 * shell: a preview HTML of any page (best: the same page); sections: the editor's sections (body.json
 * pageData.sections); css: the complete compiled page CSS. Returns the HTML to serve on the preview URL.
 */
export function buildPreview(shell, { sections, css, popups, popupsList }) {
  const { arr, start, end } = readPayload(shell);
  const pd = findObjectWithKey(arr, 'pageData');
  if (pd < 0) throw new Error('payload without pageData');
  const pageData = arr[arr[pd].pageData];
  const elIdx = pageData.elements;
  if (sections) arr[elIdx] = flatElements(sections).map((e) => pushValue(arr, e));
  if (popups && 'popup' in pageData) arr[pageData.popup] = popups.map((p) => pushValue(arr, p));
  if (popupsList && 'popupsList' in pageData) arr[pageData.popupsList] = popupsList.map((p) => pushValue(arr, p));
  let html = shell.slice(0, start) + JSON.stringify(arr).replace(/<\//g, '<\\/') + shell.slice(end);
  // the markup the server prepared: removed, the app renders from the payload
  const a = html.indexOf('<div id="__nuxt">');
  const b = html.indexOf('<script', a);
  if (a > 0 && b > a) html = html.slice(0, a) + '<div id="__nuxt"></div>' + html.slice(b);
  // the page's compiled CSS: the <style> that holds it (the biggest one with element rules) is replaced
  if (css !== undefined) {
    let best = null;
    for (const m of html.matchAll(/<style([^>]*)>([\s\S]*?)<\/style>/g)) if (/hl_page-preview--content/.test(m[2]) && (!best || m[2].length > best[2].length)) best = m;
    if (!best) throw new Error('no page CSS in this preview HTML');
    html = html.slice(0, best.index) + '<style' + best[1] + '>' + css.replace(/<\/style/gi, '<\\/style') + '</style>' + html.slice(best.index + best[0].length);
  }
  return html;
}
