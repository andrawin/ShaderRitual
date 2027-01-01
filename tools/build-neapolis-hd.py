"""
What the Neapolis scene adds to its scan, worked out from the scan itself:

    node tools/dump-neapolis.mjs public/scenes/neapolis.glb <work dir>
    python tools/build-neapolis-hd.py <work dir> <sky.hdr>

Wherever the scanned surface is green something grows: ivy on the walls, grass
and weeds on the flat, each tuft with the scan's own colour under it. None of it
grows on a synth, or where the drone flies. Writes public/scenes/neapolis/:

  growth.bin   16 bytes a tuft: position (int16 x3, 1/1800 m), normal (int8 x3),
               size (uint8), colour (uint8 x3), kind (0 ivy, 1 grass), 4 spare
  sky.webp     the sky over the site, without its sun: the square root of
               light / (4 x mean light), upper half of the panorama

The sky is a Poly Haven HDRI (kloofendal_48d_partly_cloudy_puresky, CC0).
"""
import glob
import json
import os
import sys

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter
from scipy.spatial import cKDTree

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WORK, HDR = sys.argv[1:3]
OUT = os.path.join(ROOT, 'public/scenes/neapolis')
os.makedirs(OUT, exist_ok=True)
N = 60000
rng = np.random.default_rng(7)


def growth():
    pos, nor, col = [], [], []
    for k in range(len(glob.glob(f'{WORK}/p*.f32'))):
        p = np.fromfile(f'{WORK}/p{k}.f32', 'f4').reshape(-1, 3)
        t = np.fromfile(f'{WORK}/i{k}.u32', 'u4').reshape(-1, 3)
        u = np.fromfile(f'{WORK}/u{k}.f32', 'f4').reshape(-1, 2)
        im = np.asarray(Image.open(f'{WORK}/t{k}.webp').convert('RGB').resize((1024, 1024), Image.BOX))
        a = p[t]
        n = np.cross(a[:, 1] - a[:, 0], a[:, 2] - a[:, 0])
        area = np.linalg.norm(n, axis=1) / 2
        n /= np.maximum(area[:, None] * 2, 1e-9)
        m = rng.poisson(area * 1000)
        ti = np.repeat(np.arange(len(t)), m)
        r = rng.random((len(ti), 2))
        s = np.sqrt(r[:, 0])
        b = np.stack([1 - s, s * (1 - r[:, 1]), s * r[:, 1]], 1)[..., None]
        q = (u[t[ti]] * b).sum(1) % 1
        pos.append((a[ti] * b).sum(1)); nor.append(n[ti])
        col.append(im[np.minimum((q[:, 1] * 1024).astype(int), 1023), np.minimum((q[:, 0] * 1024).astype(int), 1023)])
    pos, nor, col = map(np.concatenate, (pos, nor, col))
    c = col / 255
    green = c[:, 1] - 0.5 * (c[:, 0] + c[:, 2])
    keep = rng.random(len(pos)) < np.clip((green - 0.025) / 0.07, 0, 1) * (c.mean(1) > 0.06)
    for b in json.load(open(f'{WORK}/synths.json')).values():
        lo, hi = np.array(b[:3]) - 0.16, np.array(b[3:]) + 0.16
        keep &= ~((pos > lo) & (pos < hi)).all(1)
    cam = np.array(json.load(open(f'{WORK}/flight.json'))['cam']).reshape(-1, 3)
    keep &= cKDTree(cam).query(pos)[0] > 0.55
    i = np.flatnonzero(keep)
    i = rng.permutation(i)[:N]
    pos, nor, c, green = pos[i], nor[i], c[i], green[i]
    grass = nor[:, 1] > 0.72
    size = np.clip(0.35 + 0.5 * rng.random(len(i)) ** 1.6 + green * 1.5, 0, 1)
    out = np.zeros(len(i), dtype=[('p', '<i2', 3), ('n', 'i1', 3), ('s', 'u1'), ('c', 'u1', 3), ('k', 'u1'), ('x', 'u1', 2)])
    out['p'] = np.round(pos * 1800); out['n'] = np.round(nor * 127); out['s'] = size * 255
    out['c'] = np.round(c * 255); out['k'] = grass
    # Neighbours together, for the file's sake and the culling's.
    o = np.lexsort(((pos[:, 0] // 1).astype(int), (pos[:, 2] // 5).astype(int), (pos[:, 0] // 5).astype(int)))
    out[o].tofile(f'{OUT}/growth.bin')
    print(f'{len(i)} tufts ({grass.sum()} grass), {os.path.getsize(OUT + "/growth.bin") >> 10} KB')


def hdr(path):
    """A Radiance picture, run-length encoded."""
    d = open(path, 'rb').read()
    i = d.index(b'\n\n') + 2
    j = d.index(b'\n', i)
    _, h, _, w = d[i:j].split()
    h, w, i = int(h), int(w), j + 1
    a = np.frombuffer(d, 'u1')
    im = np.zeros((h, 4, w), 'u1')
    for y in range(h):
        i += 4
        for c in range(4):
            x = 0
            while x < w:
                n = int(a[i])
                if n > 128: im[y, c, x:x + n - 128] = a[i + 1]; x += n - 128; i += 2
                else: im[y, c, x:x + n] = a[i + 1:i + 1 + n]; x += n; i += n + 1
    m = im.transpose(0, 2, 1).astype(float)
    return m[..., :3] * np.exp2(m[..., 3:] - 136)


def sky():
    im = hdr(HDR)
    im = im[:im.shape[0] // 2]
    lum = im.mean(-1)
    y, x = np.unravel_index(gaussian_filter(np.minimum(lum, 500), 6).argmax(), lum.shape)
    print(f'sun at azimuth {x / im.shape[1] * 360:.0f}, height {90 - y / im.shape[0] * 90:.0f}')
    mean = np.median(lum)
    v = np.clip(im / (4 * mean), 0, 1) ** 0.5
    Image.fromarray((v * 255 + 0.5).astype('u1')).save(f'{OUT}/sky.webp', quality=88, method=5)
    print(f'sky {im.shape[1]}x{im.shape[0]}, {os.path.getsize(OUT + "/sky.webp") >> 10} KB')


growth()
sky()
