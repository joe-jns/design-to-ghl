"""Full audit of a native page in one pass: every defect at once, section by section, instead of one at a time.
Reads the source capture (native/page.json + native/site-<view>.png), the measures and screenshots of the GHL page
(native/ghl-boxes.json + ghl-<view>.png: the real preview, or the local one) and, if present, widths/result.json.
For each view (desktop, mobile):
  - each section compared with its own counterpart (aligned on the section, so a shift coming from above does not
    count twice): % of different pixels, height difference;
  - inside each section, the blocks where something goes wrong: where a vertical shift STARTS (the gap above the
    block differs), blocks too wide / narrow / tall / short, moved sideways, missing;
  - a side-by-side picture (source | GHL) of every section with differences: audit/<view>-<section>.png.
Writes audit.md. Usage: python audit.py <work dir> [--min 0.5]  (sections under --min % are listed as fine)"""
import json
import os
import sys
from PIL import Image, ImageChops

W = sys.argv[1] if len(sys.argv) > 1 else '.'
MIN = float(sys.argv[sys.argv.index('--min') + 1]) if '--min' in sys.argv else 0.5
J = lambda *p: json.load(open(os.path.join(W, *p), encoding='utf-8'))
P = lambda *p: os.path.join(W, *p)

cap, boxes, MAP = J('native', 'page.json'), J('native', 'ghl-boxes.json'), J('map.json')
src = J('native', 'ghl-source.json') if os.path.exists(P('native', 'ghl-source.json')) else {'source': 'ghl'}
views = cap.get('views') or cap.get('vues')
os.makedirs(P('audit'), exist_ok=True)
for f in os.listdir(P('audit')):
    if f.endswith('.png'): os.remove(P('audit', f))

def label(r):
    cls = (r.get('cls') or '').split(' ')[0]
    t = r.get('tag', '') + ('.' + cls if cls else '')
    txt = ''.join(k.get('text', '') for k in r.get('kids', []) if 'text' in k).strip()
    return t + (f' "{txt[:40]}"' if txt else '')

def diff_pct(a, b):
    """% of pixels that differ clearly (tolerates anti-aliasing: threshold 40 on grey levels)"""
    w, h = min(a.width, b.width), min(a.height, b.height)
    if w < 1 or h < 1: return 0.0
    d = ImageChops.difference(a.crop((0, 0, w, h)), b.crop((0, 0, w, h))).point(lambda x: 255 if x > 40 else 0)
    return d.histogram()[255] / (w * h) * 100

out = ['# Audit — ' + ('LOCAL page (not pushed)' if src.get('source') == 'local' else 'GHL preview'), '']
out.append('Every section is compared with its own counterpart (aligned), so a shift that starts higher up is counted once, where it starts.')
out.append('"starts here" = the space above this block differs from the source: this is where a vertical shift begins.')
for view in ('desktop', 'mobile'):
    v = views[view]; T = v.get('tree') or v.get('arbre'); G = boxes[view]
    site = Image.open(P('native', f'site-{view}.png')).convert('L'); ghl = Image.open(P(f'ghl-{view}.png')).convert('L')
    siteRGB = Image.open(P('native', f'site-{view}.png')).convert('RGB'); ghlRGB = Image.open(P(f'ghl-{view}.png')).convert('RGB')
    # blocks with a measure on both sides, top to bottom
    items = []
    for k, gid in MAP.items():
        r, g = T.get(k), G.get(gid)
        if not r or r['box'][3] < 1 or r['box'][2] < 1: continue
        x, y, w, h = r['box']
        if not g: continue
        cs = r.get('cs') or {}
        num = lambda t: float(str(t or '0').replace('px', '') or 0) if str(t or '0').replace('px', '').replace('.', '', 1).lstrip('-').isdigit() else 0.0
        # GHL images are measured inside their border (compare-native measures the <img>): same box on the source
        if gid.startswith('image-') and r.get('tag') == 'img':
            bl, br, bt, bb = (num(cs.get(f'border{s}Width')) for s in ('Left', 'Right', 'Top', 'Bottom'))
            x, y, w, h = x + bl, y + bt, w - bl - br, h - bt - bb
        # a text inline on the source (<strong> in a line): its box is its glyphs, GHL's is its whole line —
        # position and size are not comparable, only "missing" is
        inline = cs.get('display') == 'inline'
        missing = g['w'] == 0 and g['h'] == 0
        items.append({'k': k, 'id': gid, 'r': r, 'y': y, 'h': h, 'missing': missing, 'inline': inline,
                      'dx': round(g['x'] - x), 'dy': round(g['y'] - y), 'dw': round(g['w'] - w), 'dh': round(g['h'] - h)})
    # one GHL block for several source elements (the FAQ: one block, many <details>) and boxes that float
    # (position fixed: a bar pinned to the screen) cannot be compared block by block: the pictures show them
    count = {}
    for i in items: count[i['id']] = count.get(i['id'], 0) + 1
    def floats(r):
        while r:
            if (r.get('cs') or {}).get('position') in ('fixed', 'sticky'): return True
            r = T.get(r.get('p')) if r.get('p') else None
        return False
    items = [i for i in items if count[i['id']] == 1 and not floats(i['r'])]
    items.sort(key=lambda i: (i['y'], -i['h']))
    sections = [i for i in items if i['id'].startswith('section-') and i['h'] >= 5 and not i['missing']]
    hs, hg = v.get('height') or v.get('hauteur'), G.get('__height')
    out += ['', f'## {view} — height source {hs} / GHL {hg} ({hg - hs:+d} px)' if hs and hg else f'## {view}', '']
    out += ['| section | source y | starts at (dy) | height diff | different pixels in the section |', '|---|---|---|---|---|']
    details = []
    for s in sections:
        y0, h = int(s['y']), int(s['h']); gy = y0 + s['dy']
        hh = max(1, min(h, site.height - y0, ghl.height - gy))
        pct = diff_pct(site.crop((0, y0, site.width, y0 + hh)), ghl.crop((0, gy, ghl.width, gy + hh)))
        out.append(f"| {s['id']} {label(s['r'])[:40]} | {y0} | {s['dy']:+d} | {s['dh']:+d} | {pct:.1f} %{' ✗' if pct >= MIN or abs(s['dh']) > 2 else ''} |")
        if pct < MIN and abs(s['dh']) <= 2: continue
        # blocks of this section with a defect of their own
        inside = [i for i in items if y0 <= i['y'] < y0 + h and i is not s]
        rows, prev = [], s['dy']
        for i in inside:
            what = []
            if i['missing']: what.append('MISSING in GHL')
            elif i['inline']: pass
            else:
                if abs(i['dy'] - prev) > 2: what.append(f"starts here: {i['dy'] - prev:+d} px vs the block above")
                if abs(i['dh']) > 2: what.append(f"height {i['dh']:+d}")
                if abs(i['dw']) > 2: what.append(f"width {i['dw']:+d}")
                if abs(i['dx']) > 2 and abs(i['dx'] + i['dw'] / 2) > 2: what.append(f"moved {i['dx']:+d} px sideways")
                prev = i['dy']
            if what: rows.append(f"  - y{int(i['y'])} {i['id']} ({label(i['r'])[:50]}): " + '; '.join(what))
        # side by side picture: source | GHL
        hh2 = max(1, min(h + 40, siteRGB.height - y0, ghlRGB.height - gy))
        a = siteRGB.crop((0, max(0, y0 - 20), siteRGB.width, y0 - 20 + hh2)); b = ghlRGB.crop((0, max(0, gy - 20), ghlRGB.width, gy - 20 + hh2))
        im = Image.new('RGB', (a.width + b.width + 16, max(a.height, b.height)), 'red'); im.paste(a, (0, 0)); im.paste(b, (a.width + 16, 0))
        sc = min(1.0, 1800 / im.width); im = im.resize((int(im.width * sc), int(im.height * sc)))
        pic = P('audit', f"{view}-{s['id']}.png"); im.save(pic)
        details.append(f"\n### {view} · {s['id']} — {pct:.1f} % · height {s['dh']:+d}\n\n{pic}\n" + ('\n'.join(rows) if rows else '  - no block off by more than 2 px: look at the picture (colours, fonts, borders, wrapping)'))
    out += details
# other widths
if os.path.exists(P('widths', 'result.json')):
    wr = J('widths', 'result.json')
    out += ['', f"## Other widths ({'local page' if wr.get('source') == 'local' else 'GHL preview'})", '', '| width | height source / GHL | different pixels | overflow GHL |', '|---|---|---|---|']
    for w, r in sorted(wr['widths'].items(), key=lambda x: int(x[0])):
        pa, pb = P('widths', f'site-{w}.png'), P('widths', f'ghl-{w}.png')
        pct = diff_pct(Image.open(pa).convert('L'), Image.open(pb).convert('L')) if os.path.exists(pa) and os.path.exists(pb) else None
        sh, gh = r.get('site', {}).get('h'), r.get('ghl', {}).get('h'); ov = r.get('ghl', {}).get('overflow', 0)
        out.append(f"| {w} | {sh} / {gh} ({(gh or 0) - (sh or 0):+d}) | {'' if pct is None else f'{pct:.1f} %'} | {'✗ ' + str(ov) + ' px' if ov else 'none'} |")
open(P('audit.md'), 'w', encoding='utf-8').write('\n'.join(out) + '\n')
print('\n'.join(out))
print('\n(written to ' + P('audit.md') + ')')
