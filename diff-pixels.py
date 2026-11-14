"""Compares the GHL screenshot with the source screenshot, pixel by pixel (same width).
Tolerates a ±1 px shift (rounding). Output: <work>/<out> (differing areas in red)
+ the 100 px bands with the most differences.
Usage: python diff-pixels.py <work dir> [reference.png ghl.png out.png]
       (defaults: native/site-desktop.png ghl-desktop.png diff-desktop.png)"""
import os
import sys
from PIL import Image, ImageChops as C

W = sys.argv[1] if len(sys.argv) > 1 else '.'
REF, GHL, OUT = (sys.argv[2:5] + ['native/site-desktop.png', 'ghl-desktop.png', 'diff-desktop.png'][len(sys.argv[2:5]):])
A = Image.open(os.path.join(W, REF)).convert('RGB')
B = Image.open(os.path.join(W, GHL)).convert('RGB')
w, h = min(A.width, B.width), min(A.height, B.height)
a, b = A.crop((0, 0, w, h)), B.crop((0, 0, w, h))

best = None
for dx in (-1, 0, 1):
    for dy in (-1, 0, 1):
        diff = C.difference(a, C.offset(b, dx, dy)).convert('L')
        best = diff if best is None else C.darker(best, diff)
mask = best.point(lambda v: 255 if v > 48 else 0)

over = Image.blend(b, Image.new('RGB', b.size, (255, 255, 255)), 0.6)
over.paste(Image.new('RGB', b.size, (230, 30, 30)), mask=mask)
os.makedirs(os.path.dirname(os.path.join(W, OUT)) or '.', exist_ok=True)
over.save(os.path.join(W, OUT))

flat = mask.get_flattened_data if hasattr(mask, 'get_flattened_data') else mask.getdata
px = list(flat())
total = sum(1 for v in px if v) / (w * h) * 100
bands = []
for y in range(0, h, 100):
    band = mask.crop((0, y, w, min(h, y + 100)))
    bflat = band.get_flattened_data if hasattr(band, 'get_flattened_data') else band.getdata
    n = sum(1 for v in bflat() if v)
    bands.append((n / (band.width * band.height) * 100, y))
print(f'widths {A.width} / {B.width}, heights {A.height} / {B.height}')
print(f'different pixels: {total:.2f} %')
for pct, y in sorted(bands, reverse=True)[:8]:
    if pct > 0.5:
        print(f'  y {y}-{y + 100}: {pct:.1f} %')
