"""
Draw Neon City's signs, as one atlas.

    python tools/neon-signs.py <dir with the @fontsource packages>

The fonts are Dela Gothic One, Rampart One, Monoton, Bebas Neue and Yusei Magic, all under the
SIL Open Font License, from npm (@fontsource/...). Sixteen blades (128 x 512) on the
left, sixteen boards (512 x 128) on the right. Red is the tube, green its halo, blue the box.
Writes public/scenes/neon/signs.webp.
"""
import glob
import io
import os
import sys

import numpy as np
from fontTools.ttLib import TTFont
from PIL import Image, ImageDraw, ImageFont
from scipy import ndimage as ndi

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = sys.argv[1]
fonts = {}


def files(name):
    if name not in fonts:
        fonts[name] = []
        for f in sorted(glob.glob(f'{SRC}/node_modules/@fontsource/{name}/files/*-400-normal.woff2')):
            t = TTFont(f)
            cm = set(t.getBestCmap())
            t.flavor = None
            b = io.BytesIO(); t.save(b)
            fonts[name].append((cm, b.getvalue()))
    return fonts[name]


def glyph(name, ch, size):
    for cm, data in files(name):
        if ord(ch) in cm: return ImageFont.truetype(io.BytesIO(data), size)
    raise SystemExit(f'{name} has no {ch}')


def text(name, s, w, h, vertical):
    """The text as large as the box allows, white on black."""
    S = 160
    if vertical:
        ims = []
        for ch in s:
            f = glyph(name, ch, S); b = f.getbbox(ch)
            im = Image.new('L', (S + 40, b[3] - b[1] + 22)); ImageDraw.Draw(im).text(((S + 40 - (b[2] - b[0])) / 2 - b[0], 11 - b[1]), ch, 255, f); ims.append(im)
        full = Image.new('L', (S + 40, sum(i.height for i in ims))); y = 0
        for i in ims: full.paste(i, (0, y)); y += i.height
    else:
        x, parts = 0, []
        for ch in s:
            f = glyph(name, ch, S); parts.append((x, ch, f)); x += f.getlength(ch)
        full = Image.new('L', (int(x) + 40, S * 2)); d = ImageDraw.Draw(full)
        for (x, ch, f) in parts: d.text((x + 20, 30), ch, 255, f)
    full = full.crop(full.getbbox())
    k = min(w / full.width, h / full.height, 1.9 * (w / full.width))
    full = full.resize((max(1, int(full.width * k)), max(1, int(full.height * k))), Image.LANCZOS)
    out = Image.new('L', (w, h)); out.paste(full, ((w - full.width) // 2, (h - full.height) // 2))
    return np.asarray(out, float) / 255


def sign(name, s, w, h, vertical, style):
    pad = 20
    m = np.zeros((h, w)); m[pad:h - pad, pad:w - pad] = text(name, s, w - 2 * pad, h - 2 * pad, vertical)
    box = np.zeros((h, w)); im = Image.fromarray(box.astype('u1')); d = ImageDraw.Draw(im)
    if style != 2: d.rounded_rectangle([5, 5, w - 6, h - 6], 10, outline=255, width=4)
    line = np.asarray(im, float) / 255
    tube = m
    if style == 1:      # only the letters' outline is lit
        tube = np.clip(ndi.gaussian_filter(m, 1.2) * 4 * (1 - ndi.gaussian_filter(m, 1.6)), 0, 1) * 1.0
    face = np.ones((h, w))
    if style == 3: tube = 1 - m; tube[:6] = tube[-6:] = 0; tube[:, :6] = tube[:, -6:] = 0; line *= 0   # a lit box, dark letters
    t = np.clip(tube + line, 0, 1)
    halo = np.clip(ndi.gaussian_filter(t, 5) * 0.9 + ndi.gaussian_filter(t, 14) * 1.1, 0, 1)
    return np.stack([t, halo, face * (0.35 + 0.65 * (style == 3))], -1)


D, R, M, B, Y = 'dela-gothic-one', 'rampart-one', 'monoton', 'bebas-neue', 'yusei-magic'
BLADES = [(D, 'ラーメン', 0), (D, 'カラオケ', 3), (B, 'HOTEL', 0), (Y, '深夜営業', 1), (D, '電脳街', 0), (B, 'KOPI', 3), (D, 'サウナ', 1), (D, '酒場', 0),
          (B, 'CLUB', 1), (Y, '占い', 3), (D, 'ゲーム', 0), (B, 'BAR', 0), (D, '薬', 3), (D, 'シンセ', 1), (B, 'OPEN 24', 0), (D, '夜市', 0)]
BOARDS = [(M, 'NOCTURNE', 0), (D, 'ネオン横丁', 0), (B, 'NASI GORENG 24H', 3), (M, 'SYNTH', 2), (D, '中古レコード', 1), (B, 'PAWN & REPAIR', 0), (B, 'WARUNG KOPI', 1), (D, '眠らない街', 2),
          (M, 'ARCADE', 0), (B, 'CAPSULE HOTEL', 3), (D, 'ライブハウス', 0), (B, 'NOODLES', 0), (M, 'RITUAL', 2), (D, '義体修理', 3), (B, 'NIGHT MARKET', 1), (D, '焼鳥', 0)]
atlas = np.zeros((1024, 2048, 3))
for i, (f, s, st) in enumerate(BLADES):
    y, x = (i // 8) * 512, (i % 8) * 128
    atlas[y:y + 512, x:x + 128] = sign(f, s, 128, 512, True, st)
for i, (f, s, st) in enumerate(BOARDS):
    y, x = (i // 2) * 128, 1024 + (i % 2) * 512
    atlas[y:y + 128, x:x + 512] = sign(f, s, 512, 128, False, st)
Image.fromarray((atlas * 255 + 0.5).astype('u1')).save(os.path.join(ROOT, 'public/scenes/neon/signs.webp'), quality=88, method=6)
