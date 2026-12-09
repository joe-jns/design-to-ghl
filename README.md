# design-to-ghl

**A Claude Code skill**: type `/design-to-ghl <url>` and Claude turns an existing website (a live URL or a local HTML file) or a Figma frame into a **GoHighLevel** funnel or
website page built from **native GHL blocks**: headings, paragraphs, buttons, images, bullet lists, SVG icons,
rows and columns. You can keep editing every block by hand in the GHL builder afterwards.

[![In Claude Code: /design-to-ghl <page> — click for the 48 s video](docs/demo.gif)](docs/design-to-ghl.mp4)

▶ **[Watch the 48-second explainer](docs/design-to-ghl.mp4)** (MP4, with voice-over)

![Source site next to the GHL page built from native blocks](docs/compare-desktop.jpg)

It works with white-label GHL accounts too: you set your own app URL.

> **Unofficial tool.** It drives the GHL builder through the same private endpoints the builder itself uses.
> They are not a public API and can change without notice. Try it on a test funnel first. The tool never
> publishes anything: you review the page in preview and publish it yourself.

## Use it with Claude Code

design-to-ghl is made to be driven by [Claude Code](https://claude.com/claude-code), in the desktop app or in
the terminal. You give the page and where it goes, Claude does the rest.

**Install once:**

```bash
git clone https://github.com/joe-jns/design-to-ghl
cd design-to-ghl
npm install
npx playwright install chromium        # or use Chrome / Edge: see "Requirements"
mkdir -p ~/.claude/skills && cp -r skill/design-to-ghl ~/.claude/skills/
```

Then, in Claude Code:

```
/design-to-ghl https://example.com/landing — put it in a new funnel of my "Acme" sub-account
```

Claude then:

1. writes the page's config, and asks only for what it can't know: the sub-account id, the funnel or website,
   and a domain connected to it for the preview;
2. runs the tool: capture → convert → upload → push → compare (the first time, a browser window opens on GHL:
   log in once);
3. looks at the screenshots of the GHL preview next to the source, at desktop and phone widths, and fixes what
   differs in the conversion rules, not by hand in the page;
4. gives you the preview link, the fidelity at each width, the number of native blocks, and what is left to
   do (buttons without an action, a form to replace).

Later, ask for small changes in plain words, for example "change the hero title of my Acme page to …". Claude
reads the live page and changes only that block, so what you edited by hand in GHL stays as it is (see
[Your manual edits are never overwritten](#your-manual-edits-are-never-overwritten)).

The skill carries the rules Claude follows:
- native blocks first;
- nothing invented;
- nothing published;
- your manual edits never overwritten;
- no element placed with measured pixels.

Without Claude Code, the same tool runs from the command line: see
[Command line](#command-line-without-claude-code).

## Why

Rebuilding a designed page in the GHL builder by hand takes hours, and pasting the site's code into a Custom
HTML block gives you a page nobody can edit in GHL. design-to-ghl rebuilds the page the way you would do it by
hand: native blocks for the content, and some Custom CSS for what the builder has no setting for (exact font
sizes, gaps, radii, phone layout). It then checks the result against the source, at desktop and phone widths.

## It starts from a URL, not from source code

design-to-ghl never reads your project files. It opens the page in a real browser, lets its JavaScript run,
scrolls it so lazy images load, and reads what is **rendered**: every element, its box and its computed styles.

So the stack the site was built with doesn't matter: plain HTML, React, Next.js, Vue, Svelte, Astro, WordPress,
Webflow, Framer, Wix… The only requirement is a URL the browser can open:

- a live site: `https://example.com/landing`
- a site running on your machine: `http://localhost:3000` (e.g. `npm run dev` of a React app)
- a local HTML file: `file:///…/index.html`, or a path relative to the config

What follows from reading the rendered page:

- Only what is **visible when the page is captured** is rebuilt. Content that appears through the site's own
  scripts (other tabs, other carousel slides, an opened accordion) is not. Small inline scripts that only
  drive elements of the page are carried over (see the table below); the others are not.
- Popups become native GHL popups when they are `<dialog>` elements; custom JavaScript modals are not detected.
- Elements still hidden by an entrance animation at capture time may be missing.
- Pages behind a login can't be reached.
- Forms are not converted; plan a GHL form instead.

Everything that is left out is listed in the report, never guessed. For a Figma source, the frame is first
turned into a local HTML page, which is then captured the same way.

## How it works

```
 source page                            GHL
 ───────────                            ───
 URL / local HTML ─┐
                   ├─► 1 capture ─► 2 convert ─► 3 upload ─► 4 push ─► 5 compare
 Figma frame ──────┘   (browser)    (blocks +    (fonts,    (autosave   (screenshots,
   (rendered to HTML     1440 / 390   Custom CSS)  images →   + one       per-block and
    first)               / 1024 px)                Media)     editor save) pixel diff)
```

### 1. Capture

The source page is opened in a real browser (Playwright) at **1440 px** (desktop) and **390 px** (phone), and
also at **1024 px** for real sites. For every element the capture records its box, its computed styles, its
text and its links. Images, inline SVG icons, `::before`/`::after` decorations and `<dialog>` windows are
recorded too.

### 2. Convert

The DOM is mapped to the GHL page format:

| On the site | In GHL |
|---|---|
| top-level blocks (`header`, `section`, `footer`…) | sections |
| a box whose children sit side by side | a row with one column per child |
| `h1`–`h6`, paragraphs, inline text | native heading / paragraph blocks (inline bold, italic, links and colours kept) |
| links and buttons that look like buttons | native buttons with an action: `#anchor` → scroll to that section, `tel:` → call, `mailto:` → email, URL → open |
| `ul` / `ol` | native bullet list, with the site's own SVG bullets |
| `img` | native image (uploaded to your Media library) |
| inline `svg` | native SVG block |
| `<dialog>` | native popup, opened by its buttons |
| `<details>` / `<summary>` (questions that fold) | the native FAQ block: closed like on the site, opens on click, with the site's colours, borders and spacing |
| an image embedded in the HTML (`data:` URI) | uploaded to Media like any other image |
| element visible on only one device | GHL's own "hide on mobile" / "hide on desktop" setting |
| an embedded form from another tool | a Custom Code block (GHL's form block only shows forms of the sub-account) |
| a form control outside a form (a slider, a checkbox) | the smallest Custom Code block: the control alone, with its own CSS rules from the site |
| an inline script that drives page elements (a bar that shows on scroll, a slider message) | carried over in one Custom Code block at the end of the page, its ids rewritten to the GHL blocks, the states it toggles (`.show`) ported to the Custom CSS. Scripts that open `<dialog>` popups are not needed: native popups do it |
| `li::before` markers (check marks, crosses) | the same pseudo-element on the GHL list items |

The values the GHL builder has no setting for (exact font size and line height, letter spacing, gaps, radii,
shadows, phone-only layout) go into the page's **Custom CSS**, never into the tracking code. The rules target
the blocks by their id, so you can still change a block in the builder.

### Placement: the intent of the site, not its pixels

The tool never places a block with a measured offset (no "left 258 px, top 23 px" to hit the pixel). Such a
page only looks right at the exact width it was measured at. Instead, it rebuilds the layout the way the site
was built:

- **Rows** keep the site's direction, `justify-content`, `align-items`, `flex-wrap` and gaps. Cells of a grid
  share the width like the grid tracks (`1fr 1fr` → two halves). Cells sized by their content stay sized by
  their content and never shrink below their longest word.
- **Stacked blocks** use the margins the site declares (`margin-top: 24px`). A measured distance is only used
  when nothing in the CSS explains it (for example a wrapper that was removed), and then it is rounded.
- **Alignment**: a centred block gets auto margins, a block on the right gets an auto left margin, and a block
  with a `max-width` keeps that `max-width`. Content pushed to the bottom of a box (`align-items: flex-end`)
  stays at the bottom through flex alignment, not a top margin.
- **Heights** come from the content. Only a `min-height` declared by the site, or a fixed height (an image
  with `object-fit: cover`), is kept.

### Responsive values

Spacings, paddings, gaps and font sizes come from the site's own values, measured at each width:

- **Real sites** (captured at 1024 px too): a value that is the same at 1024 and 1440 px stays fixed on
  computers and tablets, like on the site. A value that changes between them follows the width with
  `clamp(min, a + b·vw, max)`. It is exact at both measured widths and never goes beyond them. On phones, the
  site's phone values apply.
- **Figma frames** (drawn at one width, usually with a separate phone frame): each value goes smoothly from its
  phone value to its desktop value.

The demo page in this repo ends up with the same height as the source at 360, 390, 430, 600, 768, 1024, 1280,
1440 and 1920 px (within 1 px), with no horizontal overflow. 0.12 % of pixels differ at 1440 px and 0.08 % at
390 px (text anti-aliasing).

<p align="center"><img src="docs/compare-mobile.jpg" alt="Phone: source site next to the GHL page" width="520"></p>

### 3. Upload

Local images and the site's web fonts are uploaded to a Media folder named after the site. The page then uses
their Media URLs, so nothing depends on the old site.

### 4. Push

The page is created if needed (funnel step or website page), sent with the builder's autosave, then opened
once in the editor and saved, so that GHL compiles its CSS. Your session is the one of the logged-in browser.
The tool never asks for, stores or prints a token.

### 5. Compare

The GHL preview (`https://<your domain>/preview/<pageId>`) is screenshotted at both widths and compared with
the source, block by block and pixel by pixel. `summary.md` gives you the preview link, the fidelity, the
block counts and the list of things to check, such as buttons without an action or forms to replace.

`audit` lists every defect in one pass instead: each section is compared with its own counterpart (a shift that
starts higher up counts once, where it starts), the blocks where a vertical shift begins or that are too wide,
tall, moved or missing, the other screen widths, and a picture source | GHL of every section with differences.

### Local preview: iterate without pushing

A push takes minutes (the GHL editor must compile the page). After the first push, the page can be checked
locally in seconds: `local` draws the current conversion with **GHL's own preview app** (taken from the real
preview of the page), and the CSS GHL's server would write for each block comes from `lib/ghl-css.mjs`, a copy of
GHL's rules checked block by block against real previews (`node test/ghl-css-check.mjs <folder>`: 2 217 / 2 217
blocks identical on 9 real pages; the local page matches the real preview at 0.00 %). Then `compare --local`,
`widths --local`, `report` and `audit` measure the local page; nothing is sent to GHL. Blocks without a CSS generator
(FAQ, navigation menus) reuse what GHL served at the last push, and `local` says when their settings changed since.
One real push at the end confirms the result.

## Your manual edits are never overwritten

The point of native blocks is that you keep editing the page in GHL. So:

- **Every push is guarded.** Before writing, the live page is read back and compared with the page as it was
  right after the last push (`last-push.json`). If someone edited it in GHL since then, nothing is sent:
  `retouch diff` lists their changes. `push --overwrite` overrides the guard, so only use it on purpose. A
  backup of the live page is always saved before writing (`work/<config>/backups/`).
- **Small changes go through `retouch`**, which starts from the live page instead of regenerating it:

```bash
node design-to-ghl.mjs my-site.json retouch read       # live page → ghl-current.json + ghl-edit.json
# edit ghl-edit.json (helpers in lib/retouch.mjs: byText, byId, replaceText, buttonAction, addCss)
node design-to-ghl.mjs my-site.json retouch edit-diff  # what will change
node design-to-ghl.mjs my-site.json retouch send       # refused if the page changed in GHL meanwhile
```

## Requirements

- Node.js 22 or newer
- Python 3 with Pillow (`pip install pillow`), for the pixel comparison
- A GHL account with access to the target sub-account
- For Figma sources: a Figma personal access token with read-only "File content" access

```bash
git clone https://github.com/joe-jns/design-to-ghl
cd design-to-ghl
npm install
npx playwright install chromium   # or set DTG_CHANNEL=chrome / msedge to use a browser you already have
```

## Command line (without Claude Code)

### Quick start (demo page)

The repo ships a small demo landing page (`examples/demo-site/`): a fictional coffee roaster with CC0 photos.

1. In GHL, create (or pick) a sub-account. No domain is needed: previews open on GHL's own preview host.
2. Copy the example config and fill in three values:

```bash
cp examples/demo.json my-demo.json
```

```jsonc
{
  "locationId": "…",              // the id after /v2/location/ in your GHL app URL
  "previewDomain": "go.example.com", // a domain connected to funnels in that sub-account
  "appUrl": "https://app.gohighlevel.com" // or your white-label app URL
}
```

3. Run the whole chain:

```bash
node design-to-ghl.mjs my-demo.json go
```

The first time, a browser window opens on GHL: log in once. The session is kept in
`~/.design-to-ghl/profile`. `go` then captures, converts, uploads, creates the funnel "design-to-ghl demo",
pushes the page, compares it and writes `work/my-demo/summary.md`.

To build a config by answering questions instead: `node design-to-ghl.mjs my-site.json init`.

### Your own site

```bash
node design-to-ghl.mjs acme.json init     # source = https://acme.com, funnel or website, sub-account…
node design-to-ghl.mjs acme.json go
```

Then open the preview link from `work/acme/summary.md`, check the page on desktop and on a phone, and publish
it from GHL when you are happy with it.

## Config

One JSON file per page: it says where the page comes from, where it goes in GHL, and how to convert it. Its
working files go to `work/<config file name without .json>/` (git-ignored), so two configs never share files.

### Create the config

Three ways, all giving the same file:

1. **Questions** — `node design-to-ghl.mjs my-page.json init` asks for the source, the mode, funnel or website, the
   app URL, the sub-account id, the names and the preview domain, then writes the file. Answers can be piped (one per
   line, in that order: `url` / `figma`, the URL or the Figma link, [the frame id for Figma], `native` / `code`,
   `funnel` / `website`, app URL, locationId, funnel name, page name, preview domain or empty line).
2. **Copy an example** — `examples/demo.json` (minimal, runs as is once `locationId` is filled) or
   `examples/all-keys.json` (every key of a native-mode site with a sample value; Figma and code-mode keys are in
   the tables below. A reference to copy from, not a page to run: its files and ids are placeholders).
3. **By hand** — the minimal file:

```json
{
  "source": "url",
  "url": "https://example.com/landing",
  "type": "funnel",
  "appUrl": "https://app.gohighlevel.com",
  "locationId": "AbCdEf123456",
  "site": "Example landing",
  "page": "Home"
}
```

Rules of the file:

- Plain JSON: no comments, no trailing comma, double quotes. An invalid file stops every step with the parse error
  (`config is not valid JSON`).
- Paths in it (`url` of a local file, `extras`, `formCss`, `postConvert`) are relative to the config file.
- **No secret ever goes in it.** The GHL session comes from the logged-in browser; the Figma token from the
  `FIGMA_TOKEN` environment variable or a `.env` file next to `design-to-ghl.mjs`.
- The tool writes back to it: `funnelId` / `pageId` after the first push (`ids`, done by `go`), `images` after an
  upload (`upload --merge`), `idMap` / `cloneOf` with `clone`. Leave those keys alone, or empty them on purpose
  (see below). The tool rewrites the file with 2-space indentation.

### Where the ids are

Open the sub-account in the GHL app and read the address bar:

| key | where |
|---|---|
| `appUrl` | the start of the address: `https://app.gohighlevel.com`, or your white-label domain (`https://app.your-agency.com`) |
| `locationId` | after `/v2/location/`: `…/v2/location/`**`AbCdEf123456`**`/dashboard` |
| `funnelId` | open the funnel or website: `…/funnels-websites/funnels/`**`XyZ987…`**`/…` (only to add a page to an existing funnel; otherwise leave empty) |
| `pageId` | open the page in the builder: `…/page-builder/`**`PqR456…`** (only to replace an existing page; otherwise leave empty) |
| form id (`data-ghl-form`) | Sites → Forms, open the form: the id in its address, or in its embed code |

### Every key

**Source** — what is captured.

| key | type, default | meaning |
|---|---|---|
| `source` | `"url"` (default) or `"figma"` | a page a browser can open, or a Figma frame |
| `url` | string, required with `"url"` | `https://…` (live site, `http://localhost:3000` too), `file:///…/index.html`, or a path relative to the config (a folder means its `index.html`) |
| `figma` | object, required with `"figma"` | `{ "file": "<file key or full link>", "node": "12:34" }`; optional `"mobileNode": "56:78"` (the phone frame), `"autoMobile": false` (do not look for a sibling frame named "mobile" or ≤ 480 px wide). `node` accepts `12-34` too |
| `lang` | string, `"en"` | Figma only: `lang` attribute of the HTML page generated from the frame |
| `desktopWidth` | number, `1440` | width of the desktop capture. At 1100 or less, the 1024 px tablet capture is skipped |
| `designWidth` | number, none | a design drawn at one width (a 1440 mockup): between phone and that width the whole page is scaled (zoom in 32 px steps), above it the content stays centred at that width with full-width backgrounds |
| `mobileDesignWidth` | number, none | a phone design drawn at one width (e.g. `390`): on every phone the page is that design zoomed to the screen. Not on pages with a Stripe order form (Safari draws the card field wider than its box) |

**Target** — where it goes in GHL.

| key | type, default | meaning |
|---|---|---|
| `type` | `"funnel"` or `"website"`, `"website"` | a funnel step or a website page |
| `appUrl` | string, `https://app.gohighlevel.com` | the GHL app address (white-label: yours), without a trailing `/` |
| `locationId` | string, required | the sub-account |
| `site` | string, required | name of the funnel / website **created** at the first push (when `funnelId` is empty), and name of the Media folder |
| `page` | string, required | name of the page (funnel step) created at the first push |
| `funnelId` | string, `""` | empty: the first push **creates a new funnel** named `site`. Set: the page goes into that funnel. Filled in after the first push |
| `pageId` | string, `""` | empty: the push creates a page named `page`. Set: that page is replaced (guarded, see below). Filled in after the first push |
| `previewDomain` | string, none | a domain connected to this funnel / website, for `https://<domain>/preview/<pageId>`. Without it, GHL's own preview host (`sites.leadconnectorhq.com`) is used, which works with no domain |
| `mediaFolder` | string or `{ "name": "…" }`, the `site` value | name of the Media folder the images and fonts go to |
| `mode` | `"native"` (default) or `"code"` | native GHL blocks, or (fallback) the site's own HTML/CSS in Custom HTML blocks |

**Filled in by the tool** — don't write them by hand, except to empty them.

| key | written by | meaning |
|---|---|---|
| `funnelId`, `pageId` | `ids <funnelId> <pageId>` (run by `go` after the push) | the page in GHL; the next push replaces it |
| `images` | `upload --merge` | source image or font → its GHL Media URL. An entry removed is uploaded again; a captured illustration whose bytes changed is sent again (`uploaded-hashes.json`) |
| `idMap`, `cloneOf` | `clone --to <locationId>` | `idMap`: path (relative to the config) of `work/clone-<location>/idmap.json`, the old id → new id map applied to the page after every conversion (forms, custom values, location, funnel, page). `cloneOf`: the ids of the page it was copied from |

**Links and buttons** — what each button does. The order of precedence is `buttons`, then the source markers
(`data-commande`, `data-faq`), then `links`, then the link of the source.

| key | type | meaning |
|---|---|---|
| `buttons` | object: button label → action | wins over everything. The label is the button's text as on the page (spaces collapsed, case kept). Actions: `{ "type": "next-step" }`, `{ "type": "url", "url": "https://…", "newTab": true }`, `{ "type": "scroll-to-element", "target": "<id of the section on the site, without #>" }`, `{ "type": "click-to-call", "tel": "+32…" }`, `{ "type": "click-to-mail", "mail": "…" }`, `{ "type": "none" }`. Use it to keep the actions set by hand in GHL when the page is rebuilt |
| `links` | object: part of a URL → replacement | every button / text link whose `href` **contains** the key gets the value instead (first match wins). The value `"next-step"` makes a button go to the next funnel step: `{ "#commencer": "next-step", "TON-LIEN-CGV": "https://…/conditions" }` |
| `linksWithoutAction` | array of strings | parts of URLs that are placeholders on the source (`["TON-LIEN", "example.com"]`): those buttons get no action, those text links become plain text; all listed in `summary.md` |

A link `#id` becomes "scroll to the block made from the element `id="id"`"; `tel:` and `mailto:` become call / email;
`#` alone becomes no action and is listed in the summary.

**Markers in the source HTML** (no config key, but part of how a page is prepared):

| on the site | in GHL |
|---|---|
| `<div data-ghl-form="<form id>" style="height:…px">` | GHL's native Form block with that form of the target sub-account (style it with `formCss`) |
| `<dialog id="x">` | a native popup; a button with `data-faq="x"` opens it (`data-commande` opens `<dialog id="commande">`) |
| `role="img"` on an HTML illustration | photographed by `illustrations` and placed as an image |
| `id="…"` on any element | target of `#…` links, of `buttons` `target`, of `@@…` in `extras` |

**Look and behaviour** — added to the page after the conversion.

| key | type | meaning |
|---|---|---|
| `extras` | `{ "css": "file.css", "js": "file.js" }` (both optional) | the page's own additions. `@@<site id>` in them becomes the GHL id of the block made from `id="<site id>"`. The CSS is appended to the Custom CSS, the JS goes into one Custom Code block at the end of the page. A missing id is listed in the report |
| `effects` | `true`, or `{ "reveal", "heroIntro", "stickyHeader", "parallax", "countUp" }` | scroll effects in CSS + JS (not GHL's animations). Every effect is on unless set to `false`. `reveal`: blocks fade in and rise on scroll; `heroIntro`: the first section plays in on load (`"own"`: your `extras` animate it, the effects leave it alone); `stickyHeader`: a short first section sticks at the top; `parallax`: large photo backgrounds move slower (computers); `countUp`: a heading like "25 ans" counts up. Reduced-motion respected, page visible without the script |
| `popups` | `true`, or `{ "mobile": "sheet", "close": "round", "radius": 16 }` | look of the native popups: `mobile: "sheet"` rises from the bottom full width on phones; `close: "round"` makes GHL's close image a round × button; `radius` in px. `true` = sheet + round |
| `formCss` | path of a CSS file | look of the native forms (`data-ghl-form`). `@form` in the file becomes a prefix that beats GHL's `!important` field rules: `@form input.form-control{border-radius:10px !important}` |
| `hug` | array of names | boxes that must hug their content (a speech bubble around a word) instead of keeping the width measured on the site. A name is the element's `data-pencil-name`, its `id`, or its first class |
| `headings` | font family name | font of GHL's "headline" page setting. Default: the font of the first `h1` / `h2` of the site |
| `postConvert` | path, or array of paths | scripts run in order after every conversion, with the work dir as argument; they may edit `body.json` (e.g. put a native order form in place of a placeholder). Keep them next to the config: hand edits of `body.json` are lost at the next conversion |

**Code mode only** (`"mode": "code"`).

| key | type, default | meaning |
|---|---|---|
| `scope` | CSS selector, `".dtg-site"` | class the site's CSS is isolated under |
| `fontRenames` | object, `{}` | font names replaced in the site CSS (`{ "Inter Variable": "Inter" }` is always applied when the fonts are not uploaded) |
| `nativeBlocks` | array of ids / classes | blocks wished as native: not supported yet, listed in the report |
| `dialogTriggers` | array of selectors, `["[data-commande]", "[data-faq]", "[aria-haspopup=\"dialog\"]", "[commandfor]"]` | what `compare` clicks to open the popups |

### From the config to GHL

```bash
node design-to-ghl.mjs my-page.json go
```

`go` runs capture → convert → upload (→ upload --merge → convert again when files were sent) → push → ids → compare →
report, then prints the preview link (also in
`work/my-page/summary.md`). The first time, a browser opens on `appUrl`: log in once, the session is kept in
`~/.design-to-ghl/profile` (after that, `DTG_HEADLESS=1` runs without a window). Nothing is published.

What a push does, from the config:

| `funnelId` | `pageId` | result |
|---|---|---|
| empty | empty | a new funnel / website named `site`, with a page named `page` |
| set | empty | a new page named `page` in that funnel |
| set | set | that page replaced, **if nobody edited it in GHL since the last push** (else nothing is sent: `retouch diff`; `push --overwrite` forces it) |
| set | any, with `push --new-page "Name"` | a new page "Name" in that funnel; the config's `pageId` then points to it |

Common cases:

- **Change the page after editing the source**: run `go` again (same config). The page is replaced, guarded.
- **A small change on a live page** (a text, a button): `retouch read` → edit `ghl-edit.json` → `retouch edit-diff` →
  `retouch send`. Hand edits in GHL are kept.
- **A second page in the same funnel**: copy the config, keep `funnelId`, empty `pageId`, change `page` and `url`.
  Use another config file name, or its work dir would mix with the first one.
- **File names unique across folders**: the work dir comes from the file name only, so `a/home.json` and
  `b/home.json` would share `work/home/` (a warning says so). Name configs `<project>-<page>.json`.
- **The same page in another sub-account**: `clone --to <locationId>` (writes `<config>-copy.json`), then `go` on the
  new config.
- **Start over in a new funnel**: empty `funnelId` and `pageId`.
- **Each step alone**, with a script to run in a browser between them: see [Steps](#steps).

## Steps

`go` runs everything. Each step can also be run on its own:

```
node design-to-ghl.mjs <config.json> <step>

init                     questions → config file
go [--overwrite]         the whole chain
figma [--fixture <dir>]  Figma frame → local site (work/<cfg>/site/)
capture                  browser script that records the source page
convert                  capture → GHL page (body.json, report.md)
illustrations            screenshots of HTML illustrations declared role="img"
upload / upload --merge  send fonts and images to the Media folder / store their URLs in the config
push [--new-page "Name"] [--overwrite]
compare [--local] / report  screenshots of the preview (or the local page), differences per block, % of pixels, summary.md
widths [360,375,…] [--local]  site vs preview (or the local page) at several widths
local                    the current conversion drawn locally by GHL's preview app, no push (after one real push + compare)
audit                    every defect at once, section by section, with pictures (audit.md, audit/*.png)
retouch read|edit-diff|send|diff
clone --to <locationId> [--suffix <name>]  copy the page to another sub-account (forms, custom fields and values it uses; id map; new config)
run <script.js>          run a generated browser script (standalone Playwright)

node design-to-ghl.mjs run <script.js> --location <id> [--app <url>]   a script that is not about one page, no config
```

A script run with `run` is `async (page, ghl) => {…}`. `ghl` calls the GHL API with the browser's session:
`await ghl.get('/forms/<id>')` (a path goes to `services.leadconnectorhq.com`), `await ghl.post(ghl.B + '/workflow/' + ghl.loc, body, '2021-04-15')`
(full URL and API version), each returning `{ status, ok, data }`; `ghl.session()` gives the token's userId and companyId.
A syntax error in the script is reported with its line.

**GHL form in the page or a popup:** put `<div data-ghl-form="<form id>" style="height:…">` where the form goes (a form
of the target sub-account). It becomes GHL's native Form block — not an iframe, which iOS Safari lays out wider
than the screen. Style it with `formCss`.

**The push stops when the editor Save did not happen** (editor not loading, or an agency suspended for a failed
payment, reported as such): without it the preview has none of its computed styles. `compare` also checks that
text blocks use the site's fonts; `go` stops when most of them don't.

Browser steps generate a script in the working directory and print how to run it:
`node design-to-ghl.mjs <cfg> run <script.js>`. From Claude Code with the Playwright MCP, use
`browser_run_code_unsafe(filename = <script.js>)` while `node design-to-ghl.mjs <cfg> serve` runs.

Environment variables:

- `DTG_HEADLESS=1`: no browser window; the login must already be in the profile.
- `DTG_PROFILE=<dir>`: where the browser profile is kept.
- `DTG_CHANNEL=chrome|msedge`: use a browser you already have.
- `FIGMA_TOKEN`: your Figma token, for Figma sources.
- `PYTHON`: the Python executable to use.

## Figma (beta)

```json
{ "source": "figma", "figma": { "file": "https://www.figma.com/design/<key>/…?node-id=12-34", "node": "12:34" } }
```

The frame is first rendered to a local HTML page, then goes through the same chain as a site.

What is kept:
- Auto layout becomes flexbox: direction, gap, padding, alignment, wrap, and hug / fill / fixed sizing.
- Fills (solid, gradients, images), strokes, radii, shadows and blurs.
- Text, with its styled runs. Fonts are taken from Google Fonts.
- Vectors and icons, as SVG.
- Layers named `Button…` or `CTA…` become native buttons.

A sibling frame named "mobile" (or ≤ 480 px wide) is used for phones. Without one, general rules apply: rows
that don't fit are stacked, large text is scaled down, and fixed widths become 100 %.

Tested on a fixture shaped like the real API (`test/fixtures/figma/`, run `node test/figma-check.mjs`), but not
yet on many real files, so reports are welcome. Not supported yet: rotated layers, blend modes, image-fill
opacity, lists and links inside text.

## What to expect

- Very close at every width on sites built with ordinary CSS (flex, grid, margins, media queries). Always look
  at the screenshots too, not only at the numbers.
- Forms are not converted, because GHL's form block only reads forms of the sub-account. An iframe of another
  form becomes the only Custom Code block: replace it with a GHL form.
- External scripts, animations and tracking pixels are never copied. Inline scripts are carried over only when
  every element they reach has a GHL block. The report lists both.
- Buttons get their action from the source link. Links to `#` are listed as "button without action".
- GHL switches to its phone layout below 768 px. A site whose own breakpoint is elsewhere (900 px, for
  example) will differ between the two breakpoints.

## Troubleshooting

| Message | What to do |
|---|---|
| `no GHL session` | log into your GHL app in the window that opens, then run the step again |
| `HTTP 401` | the session expired: reload the GHL app, log in again |
| `HTTP 403 / 404` | check `locationId` (the id after `/v2/location/`), `funnelId`, `pageId` |
| `editor did not load` | GHL is rate-limiting or slow: wait a few minutes and run `push` again |
| `page edited in GHL since the last push` | the guard did its job: `retouch diff` shows what changed |
| preview answers HTTP 404 | remove `previewDomain` (GHL's own preview host is then used), or set a domain connected to that funnel/website |

## License

MIT, see `LICENSE`. The demo photos are CC0 (`examples/demo-site/CREDITS.md`).
