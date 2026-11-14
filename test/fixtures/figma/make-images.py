"""Placeholder photos for the Figma fixture (stand-ins for the image fills a real file would hold).
Usage: python make-images.py <output dir>"""
import sys
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter

out = Path(sys.argv[1])
out.mkdir(parents=True, exist_ok=True)


def scene(w, h, sky, ground, sun, seed):
    im = Image.new("RGB", (w, h), sky[0])
    d = ImageDraw.Draw(im)
    for y in range(h):  # vertical sky gradient
        t = y / h
        d.line([(0, y), (w, y)], fill=tuple(int(sky[0][i] * (1 - t) + sky[1][i] * t) for i in range(3)))
    d.ellipse([w * sun[0] - h * 0.09, h * sun[1] - h * 0.09, w * sun[0] + h * 0.09, h * sun[1] + h * 0.09], fill=(255, 236, 190))
    for k, col in enumerate(ground):  # rolling hills, back to front
        base = h * (0.55 + 0.13 * k)
        pts = [(0, h)]
        for x in range(0, w + 40, 40):
            pts.append((x, base + (h * 0.05) * ((((x + seed * 97 + k * 131) // 40) % 7) - 3) / 3))
        pts.append((w, h))
        d.polygon(pts, fill=col)
    return im.filter(ImageFilter.GaussianBlur(3))


scene(1600, 900, [(120, 160, 140), (205, 220, 190)], [(74, 110, 72), (52, 88, 54), (33, 64, 40)], (0.72, 0.32), 1).save(out / "hero.png")
scene(800, 600, [(210, 196, 170), (240, 232, 214)], [(150, 168, 98), (102, 132, 70)], (0.3, 0.3), 2).save(out / "card-1.png")
scene(800, 600, [(170, 196, 214), (225, 236, 240)], [(96, 140, 110), (60, 104, 80)], (0.7, 0.25), 3).save(out / "card-2.png")
scene(800, 600, [(214, 180, 160), (240, 220, 206)], [(140, 110, 80), (98, 120, 70)], (0.5, 0.35), 4).save(out / "card-3.png")
scene(1160, 960, [(150, 176, 150), (226, 232, 214)], [(84, 120, 80), (58, 92, 60), (40, 70, 46)], (0.25, 0.3), 5).save(out / "team.png")
print("images written to", out)
