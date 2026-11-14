# design-to-ghl

Turn an existing website (live URL or local HTML file) or a Figma frame into a **GoHighLevel** funnel or website
page made of **native GHL blocks** — headings, paragraphs, buttons, images, lists, SVG icons, rows and columns
you can keep editing by hand in the GHL builder. Custom CSS is used only as a supplement, Custom Code only when
something truly can't be native (e.g. a form from another account).

It works with white-label GHL accounts too (set your own app URL).

> Unofficial tool. It drives the GHL builder through the same private endpoints the builder uses. They are not a
> public API and can change without notice. Work on a test funnel first; nothing is ever published by this tool.

## How it works

1. **Capture** — the source page is opened in a browser at 1440 px (desktop) and 390 px (mobile); every element is
   recorded with its box and computed styles.
2. **Convert** — the DOM is mapped to native GHL blocks: top-level blocks become sections, horizontal boxes become
   rows of columns (widths in %, so the page stays fluid), text becomes headings/paragraphs with their own font,
   size, colour and line height per view, links that look like buttons become native buttons (anchors scroll to
   sections), `<dialog>` becomes native popups. Placement keeps the *intent* of the site (centred → auto margins,
   max-width → same max-width), so it is right at every width, not only at the two measured ones.
   **Nothing is ever positioned with a measured offset** (no "left 258 px, top 23 px" to hit the pixel): rows use
   the site's own direction, justification, alignment and gaps, cells share the width like the site's grid
   tracks, content pushed to the bottom of a box stays there through flex alignment. Spacings and font sizes are
   responsive: a real site is also measured at 1024 px — a value that stays the same from 1024 to 1440 stays
   fixed on large screens (like the site), one that changes follows the width (`clamp()` + `vw`); phones keep the
   site's phone values. A Figma frame (one drawn width) goes smoothly from its phone value to its desktop value.
3. **Upload** — fonts and local images go to a Media folder named after the site; the page uses their Media URLs.
4. **Push** — the page is created if needed, sent with the builder's autosave, then saved once in the editor so
   GHL compiles its CSS.
5. **Compare** — the GHL preview is screenshotted at both widths and compared with the source, block by block and
   pixel by pixel; a summary tells you what to check.

A Figma frame goes through the same chain: it is first turned into a local HTML page (auto layout → flexbox), then
captured like any site.

## Requirements

- Node.js 22 or newer
- Python 3 with Pillow (`pip install pillow`) for the pixel comparison
- A GHL account (agency or sub-account access to the target sub-account)
- For Figma sources: a Figma personal access token (read-only "File content")

```bash
git clone https://github.com/joe-jns/design-to-ghl
cd design-to-ghl
npm install
npx playwright install chromium   # or set DTG_CHANNEL=chrome / msedge to use an installed browser
```

## Quick start (demo page)

The repo ships a small demo landing page (`examples/demo-site/`, a fictional coffee roaster, CC0 photos).

```bash
cp examples/demo.json my-demo.json
# edit my-demo.json: locationId (the id after /v2/location/ in your GHL app URL), previewDomain, appUrl if white-label
node design-to-ghl.mjs my-demo.json go
```

The first time, a browser window opens on GHL: log in once (the session is kept in `~/.design-to-ghl/profile`).
`go` then runs the whole chain and ends with `work/my-demo/summary.md`: preview link, desktop/mobile fidelity,
block counts, and anything left to do (for example buttons without an action).

To create a config by answering questions instead: `node design-to-ghl.mjs my-site.json init`.

## Config

One JSON file per page. Its working files go to `work/<config name>/` (git-ignored).

| key | meaning |
|---|---|
| `source` | `"url"` (live site or local HTML) or `"figma"` |
| `url` | `https://…`, `file:///…`, or a path relative to the config file |
| `figma` | `{ "file": "<file key or link>", "node": "<frame id, e.g. 12:34>" }` — optional `mobileNode`, `autoMobile` |
| `mode` | `"native"` (default) or `"code"` (the site's own HTML/CSS in Custom HTML blocks — fallback) |
| `type` | `"funnel"` or `"website"` |
| `appUrl` | GHL app URL, default `https://app.gohighlevel.com` (white-label: your own) |
| `locationId` | sub-account id |
| `site` | funnel / website name, also the Media folder name (`mediaFolder` to override) |
| `page` | page name |
| `previewDomain` | domain connected to this funnel/website in GHL, used for `/preview/<pageId>` comparisons |
| `funnelId`, `pageId` | filled automatically after the first push |
| `images` | source file → GHL Media URL, filled by `upload --merge` |
| `buttons` | (Figma sources) button label → action: `{ "type": "url", "url": "…" }`, `{ "type": "scroll-to-element", "target": "<section>" }`, `click-to-call`, `click-to-mail` |
| `designWidth` | for designs drawn at a fixed width (e.g. 1440): scaled between phone and that width, centred above it |
| `desktopWidth`, `dialogTriggers`, `scope`, `fontRenames`, `nativeBlocks`, `headings` | advanced, see the source of each step |

Secrets never go in the config: the GHL session comes from the logged-in browser, the Figma token from the
`FIGMA_TOKEN` environment variable or a `.env` file.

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
compare / report         screenshots of the preview, differences per block, % of pixels, summary.md
widths [360,375,…]       site vs preview at several widths
retouch read|edit-diff|send|diff
run <script.js>          run a generated browser script (standalone Playwright)
```

Browser steps generate a script in the working directory and print how to run it:
`node design-to-ghl.mjs <cfg> run <script.js>`, or, from Claude Code with the Playwright MCP,
`browser_run_code_unsafe(filename = <script.js>)` while `node design-to-ghl.mjs <cfg> serve` runs.

Environment: `DTG_HEADLESS=1` (no window, the login must already be in the profile), `DTG_PROFILE=<dir>`,
`DTG_CHANNEL=chrome|msedge`, `FIGMA_TOKEN`, `PYTHON` (python executable).

## Your manual edits are never overwritten

The point of native blocks is that you keep editing the page in GHL. So:

- **Every push is guarded.** Before writing, the live page is read back and compared with the page as it was right
  after the last push (`last-push.json`). If someone edited it in GHL since, nothing is sent; `retouch diff` lists
  the changes. `push --overwrite` overrides it — only do that on purpose. A backup of the live page is always saved
  before writing (`work/<cfg>/backups/`).
- **Small changes go through `retouch`**, starting from the live page instead of regenerating it:

```bash
node design-to-ghl.mjs my-site.json retouch read       # live page → ghl-current.json + ghl-edit.json
# change ghl-edit.json (helpers in lib/retouch.mjs: byText, byId, replaceText, buttonAction, addCss)
node design-to-ghl.mjs my-site.json retouch edit-diff  # check what will change
node design-to-ghl.mjs my-site.json retouch send       # refused if the page changed in GHL meanwhile
```

## Mobile

The mobile layout comes from the source at 390 px. For a Figma frame (usually desktop only) general rules are
applied: rows that don't fit are stacked, icon + label pairs and short words stay on one line, large text is
scaled, fixed widths become 100 %. A sibling frame named "mobile" (or ≤ 480 px wide) is used instead when present.

Sections that exist only on one device use GHL's own visibility settings (hide on mobile / hide on desktop).

## Figma (beta)

```json
{ "source": "figma", "figma": { "file": "https://www.figma.com/design/<key>/…?node-id=12-34", "node": "12:34" } }
```

Auto layout becomes flexbox (direction, gap, padding, alignment, wrap, hug/fill/fixed sizing), fills (solid,
gradients, images), strokes, radii, shadows and blurs are kept, text keeps its styled runs, vectors and icons
become SVG, layers named `Button…`/`CTA…` become native buttons. Fonts are taken from Google Fonts.
Tested on a fixture shaped like the real API (`test/fixtures/figma/`); not yet on many real files — reports welcome.
Not supported yet: rotated layers, blend modes, image-fill opacity, lists and links inside text.

## Claude Code skill

`skill/design-to-ghl/SKILL.md` lets Claude Code drive the tool (`/design-to-ghl <url or Figma link>`).
Install it with:

```bash
mkdir -p ~/.claude/skills && cp -r skill/design-to-ghl ~/.claude/skills/
```

## What to expect

- Exact on the two measured widths in most sections; check the `summary.md` list and the screenshots.
- Forms are not converted (GHL's form block only reads forms of the sub-account): an iframe of another form becomes
  the only Custom Code block. Replace it with a GHL form if you can.
- Site scripts and tracking pixels are never copied; the report lists them.
- Buttons get their action from the source link (`#section` → scroll, `tel:`, `mailto:`, URLs). Links to `#` are
  listed as "button without action".

## License

MIT — see `LICENSE`. The demo photos are CC0 (`examples/demo-site/CREDITS.md`).
