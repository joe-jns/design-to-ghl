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

1. **Config** — `node design-to-ghl.mjs <name>.json init`, or write it from `examples/demo.json`: `source` (`url` or
   `figma`), `url` / `figma`, `type` (`funnel` if the user says "funnel", else ask), `appUrl` (white-label domain),
   `locationId`, `site`, `page`, `previewDomain`.
2. **Run** — standalone: `node design-to-ghl.mjs <cfg> go` (a browser opens; the user logs into GHL once).
   From Claude Code with the Playwright MCP: start `node design-to-ghl.mjs <cfg> serve` in the background, then run each
   step and execute the script it prints with `browser_run_code_unsafe(filename = …)`:
   `[figma →] capture → convert → [illustrations →] upload → upload --merge → convert → push → ids → compare → report`.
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
  minutes and run `push` again.
- When measuring on a phone width, hide the browser scrollbar (390 px, not 375 px usable) or heights look wrong.
- A page right in the preview can be broken in the GHL **editor** (blocks with `fit-content` / `auto` width
  collapse to 0 px there): after a push, also look at the page in the editor (`/location/<id>/page-builder/<pageId>`).
