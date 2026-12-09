---
name: design-to-ghl
description: Turns an existing website (URL, deployed repo or local HTML file) or a Figma frame into a GoHighLevel (GHL, also white-label) funnel or website page made of native GHL blocks, checked against the source at desktop and mobile widths, and edits live pages without overwriting manual GHL edits. Use when the user says "put this site in GHL", "rebuild this page in GoHighLevel", "convert this Figma frame to a GHL funnel", "/design-to-ghl", or asks to change a page that was made this way.
---

# design-to-ghl

Tool repo: the folder containing `design-to-ghl.mjs` (clone of https://github.com/joe-jns/design-to-ghl). **Read its
README.md first** (config keys, steps, limits). Everything goes through `node design-to-ghl.mjs <config.json> <step>`.

**GHL page format:** `reference/ghl-page-format.md` (next to this file) lists the page tree, every block and its
settings, button actions, visibility, popups, where Custom CSS goes, the editor pitfalls and retouch recipes.
Read it before editing `ghl-edit.json` by hand or changing a rule in `native.mjs`; open the block's template in
`lib/catalog/` for any key it doesn't list. Never guess a key.

## Rules

- **Native blocks first.** Custom CSS only as a supplement; Custom Code only when truly impossible (say so).
- **Never position with measured pixels.** No "padding-left 15 px / margin-top 26 px" to hit the pixel: placement
  comes from the site's intent (alignment, justification, gaps, max-width, shares in %), spacings and font sizes
  from the site's declared values, responsive (`clamp()` when they change with the width). A pixel-perfect
  result obtained with measured offsets is a failure, even at 0 %.
- **Never invent content.** Texts, colours, fonts and images come from the source. Missing things (a button without
  action, no mobile design) are reported to the user, not guessed.
- **Nothing public without consent.** Work on the preview (`/preview/<pageId>`); never publish, never delete a funnel,
  page or Media file unless the user asks.
- **Manual edits are never overwritten.** A small change on a live page → `retouch read`, edit only what is asked in
  `ghl-edit.json` (helpers in `lib/retouch.mjs`), `retouch edit-diff`, `retouch send`. A full regeneration blocked by
  the guard → show `retouch diff` to the user and ask; `push --overwrite` only on their explicit request.
- **Secrets stay out of files.** The GHL session comes from the logged-in browser; `FIGMA_TOKEN` from the environment
  or `.env`. Never ask the user to paste a token in the chat.

## Flow

1. **Config** — one JSON file per page; the full reference (every key, its type, default and example; where each id is
   read; what a push does with `funnelId` / `pageId`) is README → **Config**, and `examples/all-keys.json` shows every
   key. Write it yourself with the Write tool (`init` is interactive; it accepts piped answers in the README order):
   - **Ask the user only** for what you can't read: the sub-account (`locationId`, after `/v2/location/` in their GHL
     address), funnel or website (`type`; "funnel" said → `funnel`), and whether the page joins an existing funnel
     (`funnelId`, after `/funnels-websites/funnels/`) or replaces an existing page (`pageId`, after `/page-builder/`).
     Otherwise leave both `""`: the first push creates a funnel named `site` with a page named `page`.
   - `appUrl`: the white-label app domain the user logs into (default `https://app.gohighlevel.com`). `site` / `page`:
     names from the source (its brand / page title) unless the user gives them. `previewDomain`: leave it out unless
     the user names a domain connected to that funnel.
   - Source: `"source": "url"` + `url` (live URL, `http://localhost…`, or a path relative to the config), or
     `"source": "figma"` + `figma: { file, node }` (token in `FIGMA_TOKEN`, never in the file).
   - Add the optional keys only when the page needs them: `buttons` / `links` / `linksWithoutAction` (actions),
     `effects`, `popups`, `formCss` + `data-ghl-form` markers, `extras`, `postConvert`, `designWidth` /
     `mobileDesignWidth` (mockups drawn at one width), `hug`, `headings`.
   - Never write `images`, `idMap`, `cloneOf` by hand; `funnelId` / `pageId` are filled in by the first push.
   - **Where configs live**: one folder per project **next to the tool repo**, never inside it (`<repo>/../<project>/
     <project>-<page>.json`, with its `extras.*`, `forms.css`, `postConvert` scripts; e.g. `../acme/acme-home.json`,
     `../acme/acme-order.json`). The tool repo is public: no client config in it.
   - **File name unique across all projects**: the work dir is `<repo>/work/<file name without .json>/`, from the file
     name only — two `home.json` in two folders would share it (a warning says so). Use `<project>-<page>.json`.
   - **Changing a page that already exists**: find its config first, never write a new one (a new one without
     `pageId` would create a second page). Search the project folders next to the repo for the `pageId` (in the GHL
     address after `/page-builder/`), the funnel id, or the page / funnel name the user gives
     (`grep -rl "<pageId>" ../*/*.json`). Not found → ask the user which config, or whether to start a new page.
2. **Run (inject into GHL)** — `DTG_HEADLESS=1 node design-to-ghl.mjs <cfg> go`. It captures, converts, uploads,
   pushes (creates the funnel / page if the ids are empty, else replaces the page, guarded), saves the ids into the
   config, compares and writes `summary.md`. Always headless (no window on the user's screen).
   - **Login**: the GHL session is the browser profile's (`~/.design-to-ghl/profile`). If a step fails with "not
     logged into GHL and DTG_HEADLESS=1" or "no GHL session", stop and ask the user to log in once: write a one-line script
     `login.js`: `async (page, ghl) => (await ghl.session()).userId`, run
     `node design-to-ghl.mjs <cfg> run login.js` **without** `DTG_HEADLESS` (the only time a window is allowed, say so
     to the user): it opens `appUrl`, the user logs in there, the script returns their id and the session is kept. Never loop on retries, never ask for a password or token in the chat. An HTTP 401 later = session
     expired, same fix.
   - **Step by step** (to fix one stage): each browser step writes a script; run it with
     `DTG_HEADLESS=1 node design-to-ghl.mjs <cfg> run <script.js>` — the local server starts by itself, and after
     `push.js` the ids are saved into the config by `run`. Order:
     `[figma →] capture → convert → [illustrations →] upload → upload --merge → convert → push → compare → report`.
     With the Playwright MCP instead (`browser_run_code_unsafe(filename = …)` while `serve` runs in the background),
     nothing saves the ids: read `funnelId` / `pageId` in the object push.js returns and run
     `node design-to-ghl.mjs <cfg> ids <funnelId> <pageId>` before `compare`.
3. **Audit everything at once** — after the first push + compare (and `widths`), run `audit` and read `audit.md`: every
   section compared with its own counterpart, where each vertical shift **starts**, blocks too wide / tall / moved /
   missing, other widths, and a picture source | GHL per section with differences (`audit/*.png`) — look at every one
   of them. Make the list of ALL defects first, then fix them together; never fix one, push, measure, find the next.
4. **Iterate locally, push once** — after fixing `native.mjs`: `convert → local → compare --local` (+ `widths --local`)
   `→ report / audit`. The local page is drawn by GHL's own preview app from our blocks, with the CSS GHL's server
   would write (`lib/ghl-css.mjs`, checked block by block: `node test/ghl-css-check.mjs` on saved real previews) —
   identical to the real preview (0.00 % on real pages), in seconds, nothing sent. Blocks without a CSS generator
   (FAQ, menus) reuse the CSS of the last real push: `local` lists them when their settings changed. When the audit is
   clean, one real `push` + `compare` confirms it.
5. **Judge** — read `work/<cfg>/summary.md` and `report.md`, and **look at** the desktop and mobile screenshots
   (`work/<cfg>/ghl-desktop.png`, `ghl-mobile.png`, `diff-*.png`): a short line or a clipped text does not always show in
   the numbers. Then `widths` (360, 375, 412, 430, 1280, 1920): centred, no horizontal overflow, heights close to the source.
6. **Fix the rules, not the page** — a systematic difference is fixed in `native.mjs` (or `figma-import.mjs`), then the
   chain is run again; hand edits of `body.json` are lost at the next run.
7. **Report** — preview link, desktop/mobile fidelity, native blocks vs Custom Code, what is missing (buttons without
   action, forms), full paths of the screenshots.

## Before saying it is done (mistakes already made — do not repeat)

1. **Check the source first.** When the source is generated (a Maquette / Figma design turned into HTML), compare it
   with the design's own render before converting: broken images (paths like `C:\…` a page cannot load), merged
   buttons, missing photos are defects of the source, not of GHL. Fix the generator, not the page.
2. **Design drawn at one width only** (a 1440 mockup): set `"designWidth": 1440` in the config — scaled between phone
   and 1440, centred above. Without it the page overflows at 1280 and sits on the left at 1920.
3. **Every width, every time:** `widths --local` at 360, 375, 412, 430, 1024, 1280, 1440, 1680, 1920. Nothing
   overflows (`overflow` 0), the content is centred at 1920 like the source, no text cut, then `audit` and look at
   every `audit/*.png`. Measuring at 1440 / 390 only is not a check.
4. **A step that failed is re-run before any conclusion** (screenshot refused, memory short): the files on disk are
   then from the previous run — never report numbers from them.
5. **A design not made for phones** (the source stacks everything): the phone version must be clean, not identical —
   no overflow, readable, compositions kept (they are scaled, `native.mjs`), buttons that fit.

## Pitfalls

- After a push, the preview can serve an old build for a few seconds: `compare` reloads until styles are applied.
- The GHL editor is needed once per push to compile CSS; if it does not load (GHL rate limits, `429`), wait a few
  minutes and run `push` again. The push now **fails** when the editor Save did not run (before, the autosave's 201
  hid it and `compare` reported 0.7 % / 2.4 % on a page in Times New Roman with no colours). A suspended agency
  (failed payment: the app redirects to `/inactive?type=failed-payment`) is reported as such: the API still works,
  the editor does not — tell the user, nothing to fix in the page.
- `compare` also checks fonts: `report` counts text blocks whose font differs from the site's, and `go` stops when
  most of them do (styles not computed). Read that line in `summary.md`, the pixel % alone does not show it.
- When measuring on a phone width, hide the browser scrollbar (390 px, not 375 px usable) or heights look wrong.
- A page right in the preview can be broken in the GHL **editor** (blocks with `fit-content` / `auto` width
  collapse to 0 px there): after a push, also look at the page in the editor (`/location/<id>/page-builder/<pageId>`).

## More lessons (a sales funnel with forms, popups and an order form, Dec 2026)

Tool side (already in the code, use it):

1. **Check the editor in both modes** after a push, not only the preview: desktop, then mobile
   (`#pg-funnel-builder__btn--mobile`). The editor's mobile mode is a 390 px canvas (`.previewer`) inside a wide
   window, so `@media` rules see the window. `native.mjs` makes the canvas a **named** container
   (`.previewer{container:dtg-canvas / inline-size}`) and repeats the breakpoint rules as `@container dtg-canvas (…)`.
   It must stay named: GHL's own blocks can be containers, and an unnamed query asks the nearest one (a 400 px
   column hid its own content).
2. **Changed illustration, same file name**: `upload.mjs` compares the bytes (`uploaded-hashes.json`) and sends it
   again. Before this, GHL kept showing the old picture.
3. **Button to the next funnel step**: config `"links": {"#start": "next-step"}` → action
   `go-to-next-funnel-step` (e.g. every "Start" button → the order page).
4. **A block the converter cannot make** (order form…): config `"postConvert": "script.mjs"` (or a list) runs after every
   conversion with the work dir as argument; it may edit `body.json` (e.g. replace a placeholder paragraph by a native
   block). Keep that script next to the config, not in `body.json` by hand.

GHL pitfalls for custom effects (`extras` / `effects`):

5. **GHL forces `animation:none !important` on rows/columns** on phones and tablets (`.--mobile #id`,
   `@media (max-width:1024px)`). Custom animations there need `!important` and a stronger selector
   (`.fx-on.fx-on #id{animation:… !important}`), or they silently do nothing on phones.
6. **GHL re-renders each section when it scrolls into view** and drops classes, inline styles and children added by
   JS. Extras JS: one `ensure()` that re-applies everything, re-run by a MutationObserver + scroll; clicks listened to
   on `document` (capture). Find form fields by their `name` attribute, never by their placeholder (you may change
   it yourself).
7. **The editor gives texts no natural width**: `max-content` collapses there. Use `min-width` floors measured on the
   design (texts, tab labels AND their columns: `.c-column:has(> .inner > #id){min-width:…}`).

Payment (GHL order form):

8. **Order form**: the converter does not make it. Put a placeholder paragraph in the source, replace it in
   `postConvert` by a `one-step-order` element (`meta: "one-step-order"`, `tagName: "c-order"`, `extra.step1` texts,
   `termsAndConditions`, `saleAction`, `customClass` for styling, `visibility` per desktop/mobile version). Products
   belong to the **funnel step**, not the element: `POST https://backend.leadconnectorhq.com/funnels/order-form/products`
   `{locationId, funnel, step, name, product, price, quantity:{allowMultiple:false,max:1}, bumpProduct:false}`
   (list: `GET …/order-form/products/?locationId&funnel&step`). Create product + prices with the public API first
   (tax ids on the product). Style it through its custom class (`.container-order-form-two-step.<class>`); hide its
   product list / summary when drawn plan cards drive it (click its hidden radios), never `display:none` them (keep
   them clickable). Keep that
   `postConvert` script and its `extras.*` in the project folder, next to the config.
9. **No phone zoom on a page with Stripe**: `"mobileDesignWidth"` scales the body with `zoom`; Safari then draws the
   Stripe iframe wider than its box (cut on the right) and texts look 10 % too big. Leave it out on order pages: the
   phone layout is fluid.
   **GHL native form, by hand** (forms builder, no public API) — **on a page, use `data-ghl-form` (n° 11) instead**;
   what follows is for editing the form itself by API, or a page where the marker can't be used: `POST https://services.leadconnectorhq.com/forms/duplicate/<id>`
   `{name}`, `GET /forms/<id>`, change `formData.form.fields`, `POST /forms/<id> {name, formData}`, then open it in the
   form builder and click its Save button (labelled in the interface language: "Sauvegarder" in French; GHL regenerates its field CSS). On the page: element `meta:"form"`,
   `tagName:"c-form"`, `extra.formId`, `extra.action:"go-to-next-funnel-step"`, `customClass`; it renders inline (page
   CSS applies). Its field rule is `.form-<element id> #_builder-form .form-builder--item input[type=text][class=form-control]`
   with `!important`: beat it with `.x.x #_builder-form .form-builder--item input.form-control[type][class]`.
   Radios: click the `<label for>` (not the input); GHL clears preset choices while it mounts → retry ~30 s, stop at the
   first trusted click of the visitor. Selected states: change colour/shadow only, never padding or border width.
10. **In the editor, GHL draws its order form as a stub** ("Dynamic Item", $99): normal, not a defect of the page.

Forms and popups (built in since Dec 2026, prefer them to a postConvert):

11. **GHL form on the page or in a popup**: in the source, `<div data-ghl-form="<form id>" style="height:…">` (the
    form's height) → a native Form block with that form, class `dtg-form`. Never an iframe of the form: iOS Safari
    lays a framed form out wider than the window (cut on iPhone, whatever the CSS). The form must belong to the
    target sub-account. Its look: config `"formCss": "forms.css"`, where `@form` becomes a prefix that beats GHL's
    `!important` field rules (`@form input.form-control{border-radius:10px !important}`).
12. **Popups**: config `"popups": {"mobile": "sheet", "close": "round", "radius": 16}` — on phones the popup rises
    from the bottom, full width (GHL centres it with `translateX(-50%)`: reset, and animate with `translate`, or it
    lands half off-screen); GHL's grey close image becomes a round button; corners. A `<dialog id="x">` + a button
    `data-faq="x"` stays the way to make the popup itself.
13. **After saving a form by API, a GET right away may return the old version**: read it again a few seconds later
    before concluding the save failed.

Copy to another sub-account (`clone`):

14. `node design-to-ghl.mjs <cfg> clone --to <locationId> [--suffix ma]` creates in the target what the page uses (the
    forms of its `data-ghl-form` / form blocks, the custom fields those forms use, the custom values its texts use —
    matched by name when they already exist; an existing form is never overwritten), keeps old → new ids in
    `work/clone-<locationId>/idmap.json` (one per target, shared by all pages) and writes `<cfg>-<suffix>.json` with
    `"idMap"`. Every conversion of that config replaces the old ids; every push of it adds its funnel and page ids, and
    the next page cloned joins the same funnel. Clone all pages of a funnel, then `go` again on the first ones so their
    links to the later pages are replaced. Not copied: calendars, workflows, products — say so to the user.
15. `"postConvert"` may be a list of scripts (run in order) — no more wrapper scripts that only chain two.

Scripts that are not about one page (forms, custom values, workflows):

16. `node design-to-ghl.mjs run <script.js> --location <id> --app <white-label url>` — no config needed. The script is
    `async (page, ghl) => {…}`: `ghl.get('/forms/<id>')`, `ghl.post(ghl.B + '/workflow/' + ghl.loc, body, '2021-04-15')`
    return `{status, ok, data}` with the browser's session (`ghl.session()` gives userId / companyId). No token
    boilerplate to copy. A syntax error is reported with its file, line and caret.

Measuring:

17. **"Different pixels %" lies when a block changes height**: everything below shifts and counts as different.
    Before reporting a high %, realign band by band (find the best vertical offset per 50–100 px band) and say both
    numbers; a deliberate change (a longer text, a tab spacing the user asked for) is not a defect.
