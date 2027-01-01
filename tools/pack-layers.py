"""
Fetch the Poly Haven surfaces the remastered scenes share (all CC0, polyhaven.com/license),
and pack each into two images for a texture array (shaders/hd-kit.ts, loadLayers):

    python tools/pack-layers.py <cache dir>

<id>_c.webp is the colour, its occlusion multiplied in; <id>_n.webp the normal's x and y,
and the roughness in blue. 1024 square. Writes public/scenes/hd/.
"""
import concurrent.futures as cf
import io
import json
import os
import sys
import urllib.request

import numpy as np
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE, OUT = sys.argv[1], os.path.join(ROOT, 'public/scenes/hd')
IDS = json.load(open(os.path.join(ROOT, 'tools/layers.json')))
os.makedirs(CACHE, exist_ok=True)
os.makedirs(OUT, exist_ok=True)


def read(url): return urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'asset-fetch'}), timeout=60).read()


def get(i, k):
    p = f'{CACHE}/{i}_{k}_1k.jpg'
    if not os.path.exists(p):
        f = json.loads(read(f'https://api.polyhaven.com/files/{i}'))
        data = read(f[k]['1k']['jpg']['url'])
        with open(p, 'wb') as o: o.write(data)
    return np.asarray(Image.open(p).convert('RGB').resize((1024, 1024), Image.LANCZOS), float) / 255


def pack(i):
    if os.path.exists(f'{OUT}/{i}_n.webp'): return f'{i} (there)'
    c, n, a = get(i, 'Diffuse'), get(i, 'nor_gl'), get(i, 'arm')
    c = c * (0.35 + 0.65 * a[..., :1]) ** (1 / 2.2)
    m = np.stack([n[..., 0], n[..., 1], a[..., 1]], -1)
    sz = 0
    for s, im, q in (('c', c, 80), ('n', m, 84)):
        Image.fromarray((np.clip(im, 0, 1) * 255 + 0.5).astype('u1')).save(f'{OUT}/{i}_{s}.webp', quality=q, method=5)
        sz += os.path.getsize(f'{OUT}/{i}_{s}.webp')
    return f'{i} {sz >> 10} KB'


with cf.ThreadPoolExecutor(4) as ex:
    for r in ex.map(pack, IDS): print(r)
