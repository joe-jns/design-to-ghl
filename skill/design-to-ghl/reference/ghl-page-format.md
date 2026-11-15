# GHL page format — reference for design-to-ghl

Read this before editing `work/<cfg>/ghl-edit.json` by hand (a `retouch`) or changing a rule in `native.mjs`.
Everything here comes from the block templates in `lib/catalog/*.json` (copied from real GHL pages), from
`lib/blank-page.json` and from the tool's code. When in doubt, open the template of the block in `lib/catalog/`
rather than guessing a key, then check the result in the GHL editor.

## 1. The files of a page

| file (in `work/<cfg>/`) | what it is |
|---|---|
| `native/page.json` | the capture of the source: every element's box and computed styles at 1440 / 390 (and 1024) px |
| `body.json` | the GHL page built by `convert`, the body that `push` sends to the builder's autosave |
| `map.json` | source element key → GHL element id (used by `compare`) |
| `last-push.json` | the page as GHL saved it right after the last push: the guard's reference |
| `ghl-current.json` | the live page, read back by `retouch read` (or saved by a blocked push) |
| `ghl-edit.json` | a copy of `ghl-current.json` to change for a retouch; `retouch send` sends it |
| `backups/before-*.json` | the live page saved before every write |
| `report.md` / `summary.md` | the conversion report / the final summary (preview link, fidelity, what to check) |

`ghl-current.json`, `ghl-edit.json` and `last-push.json` hold the page's own keys only:
`sections, settings, general, pageStyles, trackingCode, fontsForPreview, popups, popupsList`.
`body.json` wraps them: `{ funnelId, pageData: { …those keys… }, pageVersion, pageType, manualSave, integrations }`.

## 2. The tree: section → row → column → element

A page is a list of **sections**. Each section is a flat list of everything inside it; the tree is given by
the `child` arrays (ids):

```
section (metaData)      child: [row ids]
└─ row                  child: [col ids]
   └─ col               child: [element ids, or nested row ids]
      └─ element        child: []
```

```jsonc
{
  "id": "section-heroxx0011",
  "metaData": { "id": "section-heroxx0011", "type": "section", "child": ["row-heroxx0012"], "class": {…}, "styles": {…}, "extra": {…}, … },
  "elements": [ { "id": "row-heroxx0012", "type": "row", "child": ["col-heroxx0013"], … }, { "id": "col-…", "type": "col", … }, { "id": "heading-…", "type": "element", "meta": "heading", … } ],
  "sequence": 1,                   // order of the section on the page
  "pageId": "…", "funnelId": "…", "locationId": "…",
  "general": { "colors": [], "fontsForPreview": [], "rootVars": {}, "sectionStyles": "", "customFonts": [] }
}
```

- An element id is `<meta>-<10 chars>` (e.g. `heading-hxxxxx0016`, `button-btnxxx0020`). It is also its id in the
  page's DOM, so Custom CSS targets it with `#heading-hxxxxx0016`.
- `type` is `section`, `row`, `col` or `element`; for an element, `meta` says which block it is (table in §4).
- A column holds elements **and** nested rows: a row inside a column is how boxes inside boxes are built.

## 3. Values: how a setting is written

Almost every setting is an object with a `value` (and a `unit` when it is a size):

```jsonc
"paddingTop":      { "unit": "px", "value": 16 }
"lineHeight":      { "value": 1.3, "unit": "em" }
"color":           { "value": "var(--text-color)" }      // a page colour variable, or "rgb(…)" / "#…"
"fontWeight":      { "value": "normal", "desktop": "700" }
"desktopFontSize": { "value": 48, "unit": "px" }
"mobileFontSize":  { "value": 48, "unit": "px" }
"visibility":      { "value": { "hideDesktop": false, "hideTablet": false, "hideMobile": false } }
```

Where the settings live on an element:

| key | holds |
|---|---|
| `extra` | content and behaviour: text, image URL, SVG code, button action, popup id, visibility, font sizes |
| `styles` | look: colours, padding, border, radius, shadow, font weight, line height, letter spacing, alignment |
| `wrapper` | the box around the element: margins, width, height |
| `mobileStyles` / `mobileWrapper` | phone-only overrides of `styles` / `wrapper` (only the keys that change) |
| `tabletStyles` / `tabletWrapper` | tablet overrides (design-to-ghl leaves them empty: tablets get the desktop rules) |
| `class` | animations (`entranceAnimation`…), button hover effects, row alignment (`alignRow`), section width |
| `customCss` | per-element CSS list (design-to-ghl keeps it empty and uses the page Custom CSS, §6) |

## 4. The blocks and their useful settings

(full list of keys: the matching `lib/catalog/el-*.json`)

| block | `meta` / tag | useful `extra` | useful `styles` |
|---|---|---|---|
| Headline | `heading` / `h1`–`h6` | `text` (HTML: `<h1>…</h1>`, inline `<strong> <em> <a> <span style>`), `desktopFontSize`, `mobileFontSize`, `typography` (`var(--headlinefont)` or `var(--contentfont)`), `visibility` | `color`, `linkTextColor`, `boldTextColor`, `italicTextColor`, `fontWeight`, `lineHeight`, `letterSpacing`, `textAlign`, `textTransform`, padding, `backgroundColor` |
| Sub-Headline | `sub-heading` | same as Headline | same |
| Paragraph | `paragraph` / `p` | same as Headline (`text` is `<p>…</p>`) | same |
| Bullet list | `bulletList` / `ul` | `text` (`<ul><li>…</li></ul>`), `icon` (Font Awesome: `{unicode, name, fontFamily}`), `itemSpacing`, font sizes | same as text + `iconColor` |
| Button | `button` | `text`, `subText`, `action` + its target (below), `iconStart` / `iconEnd`, font sizes | `backgroundColor`, `color`, `borderColor/Width/Style`, `borderRadius`, padding, `width`, `boxShadow` |
| Image | `image` | `imageProperties: { url, altText, compression }`, `imageActions` (same targets as a button) | `borderRadius`, `width`, `height`, `opacity`, `boxShadow` |
| SVG | `svg` | `svgProperties: { url, width, height, svgCode }`, `svgImageActions` | `textAlign`, margins |
| Video | `video` | `videoProperties`, `playBackControls` | radius, border |
| Divider | `divider` | `dividerProperties: { width, height, borderStyle, align, color }` | padding |
| FAQ | `faq` | `faqList: [{ id, heading: "<h4>…</h4>", text: "<p>…</p>", active, showImage, image }]`, `faqType` (`separated`), `faqCustomOptions` (`openIcon` / `closeIcon` Font Awesome, `iconPosition`, `expandAll`, `firstItemOpen`), `featureHeadlineDesktopFontSize` / `…MobileFontSize` (questions), `desktopFontSize` / `mobileFontSize` (answers) | `faqClosedTitleTextColor`, `faqOpenTitleTextColor`, `faq…BackgroundColor`, `faqContentTextColor`, `faqDividerColor`, `faqHeadingFontFamily`, `faqContentFontFamily`, `fontWeight` |
| Code | `custom-code` | `customCode` (HTML) — the last resort, see the skill's rules | — |
| Form | `form` | `formId` (a form of this sub-account only) | — |
| Navigation menu | `nav-menu-v2` | `menuItems`, `menuLayout`, logo options | many item / hover colours |
| Row | `row` | `rowWidth`, `bgImage`, `visibility` | padding, background, border, radius; `class.alignRow` |
| Column | `col` | `columnLayout` (`column`/`row`), `justifyContentColumnLayout`, `alignContentColumnLayout`, `forceColumnLayoutForMobile`, `bgImage`, `visibility` | `width` (% of the row), padding, background, border |
| Section | `section` (`metaData`) | `sticky`, `bgImage`, `allowRowMaxWidth`, `visibility` | padding, margins, background, border; `class.width` (`fullSection`…) |

### Button / image actions

`extra.action.value`, then the key it reads:

| action | target key | value |
|---|---|---|
| `url` | `visitWebsite` | `{ "url": "https://…", "newTab": false }` |
| `scroll-to-element` | `scrollToElement` | the **GHL id** of a section or element (not the source site's anchor) |
| `click-to-call` | `phoneNumber` | `"+32…"` |
| `click-to-mail` | `emailAddress` | `"name@example.com"` |
| `openPopup` | `popupId` | `"hl_main_popup-…"` (an id from `popupsList`) |
| `none` | — | no action |

(`lib/retouch.mjs` → `buttonAction(el, { url | section | tel | mail | none })` writes these for you.)

### Showing a block on one device only

`extra.visibility.value = { hideDesktop, hideTablet, hideMobile }`. Phone only:
`{ "hideDesktop": true, "hideTablet": true, "hideMobile": false }`. Desktop only: `{ …false, false, "hideMobile": true }`.

## 5. Popups

`popupsList` is the list of native popups: `{ id: "hl_main_popup-…", elements: [the popup container, row, col,
elements…], activeElementId }`. The popup container's `extra` holds its overlay, width and position. A button
opens one with `action: openPopup` + `popupId`. The GHL editor adds an empty `hl_main_popup` on save; that is
normal. GHL can't open a popup from inside another one: `native.mjs` adds a tiny footer script for that case only.

## 6. Custom CSS, fonts, colours

- **Custom CSS** is the page setting `general.general.pageStyles` (one string). It is **never** the tracking code
  (`trackingCode.headerCode / footerCode`), which only gets the source's structured data (JSON-LD).
- Selectors that work, by element id:
  - `#heading-…` the wrapper; `#heading-… :is(h1,h2,h3,h4,h5,h6,p)` the text itself; `#paragraph-… > .text-output`
  - `#button-…_btn` the button itself; `#button-… .main-heading-button` its label
  - `#bulletList-… :is(ul,ol) > li` the items; `#image-… img`; `#svg-… svg`
  - `#col-… > .inner`, `#row-… > .inner` the flex box inside a column / row; `#section-… > .inner`
  - FAQ: `#faq-… .hl-faq-child` one question box, `.hl-faq-child-heading` the question, `.hl-faq-child-panel` the answer
- Phone rules go in `@media (max-width:767px){…}` (GHL's own breakpoint). design-to-ghl writes the desktop rules
  first, then one phone block.
- Fonts: the page has two font variables, `--headlinefont` and `--contentfont` (set in `settings.typography`);
  `extra.typography` of a text block picks one. Other site fonts are uploaded to Media and declared with
  `@font-face` in the Custom CSS.
- Colours: `var(--…)` page variables or plain `rgb()` / hex values both work.

## 7. Rules that keep the page right — in the preview AND in the editor

- **Never place a block with measured pixels** (no `margin-left:258px` to hit the pixel): use the site's
  alignment, gaps, max-width and shares in %. Spacings and font sizes come from the site's values, responsive
  (`clamp()` when they change with the width).
- **No `width: fit-content` / `width: auto` on rows, columns or blocks.** In the GHL *editor* (not the preview)
  blocks have no intrinsic width, so such a block collapses to 0 px wide: one letter per line. A block sized by
  its content gets its content width in px with `max-width:100%` and `flex-shrink`.
- **Inline text styles:** the editor turns any `font-weight` or `font-style` written on an inline tag into
  bold / italic marks, even `400` or `normal`. Write them only when they differ from the surrounding text.
- **Link colour** in the editor comes from `styles.linkTextColor`, not from the link's inline style: set it.
- **Links inside text** to a section: `href="#<GHL id>"`, never an absolute URL of the source.
- After any push, open the page once in the editor and save it (the tool does it): GHL compiles the Custom CSS
  only then. Always look at the result in the **editor** too, not only in the preview.

## 8. Retouch recipes (`ghl-edit.json`)

```js
import { load, byText, byId, replaceText, buttonAction, addCss } from './lib/retouch.mjs';
const p = load('work/acme');                                   // ghl-edit.json

// change a text (keeps its tags and styles)
const [h] = byText(p.data, /Small-batch coffee/);
replaceText(h, 'Small-batch coffee', 'Fresh coffee');

// give a button an action
const [b] = byText(p.data, /^Plan a visit$/);
buttonAction(b, { url: 'https://example.com/book', newTab: true });

// hide a block on phones (native setting, no CSS)
byId(p.data, 'paragraph-copyxx0118').extra.visibility.value.hideMobile = true;

// a CSS adjustment: appended to an "Edits" block at the end of the Custom CSS, the rest untouched
addCss(p.data, '#heading-hxxxxx0016 :is(h1){letter-spacing:-0.02em}');

p.save();
```

Then `node design-to-ghl.mjs <cfg> retouch edit-diff` (check that only what was asked changes) and
`node design-to-ghl.mjs <cfg> retouch send` (refused if the page changed in GHL since `read`).
Change only what was asked: everything else in `ghl-edit.json` is the user's live page.
