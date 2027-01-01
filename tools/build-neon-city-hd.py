"""
Build the city Neon City is set in: the towers of tools/source/cyberpunk_city.glb,
and everything the model leaves out.

    python tools/build-neon-city-hd.py <work dir>

(numpy, scipy, scikit-image, numba, pillow.) The model is some 190 towers on a bare
slab. Here it gets:

  streets    the ridges halfway between towers, by chessboard distance, so they run
             square or at 45 degrees as the towers do; traced into lanes for traffic,
             and written as a distance map the street shader paints from
  infill     low blocks packed into the free ground, plant on the roofs
  signs      blade signs and billboards on walls with open air in front of them
  light      a volume of light: how much sky each point of the air sees, and how much
             of each neon group and of the street lamps reaches it, shadowed by the
             buildings and bounced once; the walls, the streets and the fog all read it
  facades    every wall cut into face groups with their own origin and size, so the
             window grid in the shader fits each wall exactly

Writes <work>/neon-city-raw.glb (then tools/prep-neon-city.mjs compresses it) and
public/scenes/neon/{light,streets}.webp.
"""
import json
import math
import os
import struct
import sys

import numpy as np
from numba import njit, prange
from PIL import Image
from scipy import ndimage as ndi
from skimage.morphology import skeletonize

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WORK = sys.argv[1]
OUT = os.path.join(ROOT, 'public/scenes/neon')
os.makedirs(OUT, exist_ok=True)
os.makedirs(WORK, exist_ok=True)
rng = np.random.default_rng(7)
GROUND = 1.353          # the top of the slab the towers stand on
HALF = 52.0             # the map covers -52..52
RES = 1040              # 0.1 unit a pixel


# --- The model. ----------------------------------------------------------------
def load(path):
    b = open(path, 'rb').read()
    n = struct.unpack('<I', b[12:16])[0]
    j = json.loads(b[20:20 + n])
    buf = b[20 + n + 8:]
    ct = {5120: 'i1', 5121: 'u1', 5122: 'i2', 5123: 'u2', 5125: 'u4', 5126: 'f4'}
    nc = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}

    def acc(i):
        a = j['accessors'][i]
        v = j['bufferViews'][a['bufferView']]
        k, dt = nc[a['type']], np.dtype(ct[a['componentType']])
        off, st = v.get('byteOffset', 0) + a.get('byteOffset', 0), v.get('byteStride', 0)
        w = k * dt.itemsize
        if st and st != w:
            raw = np.frombuffer(buf, 'u1', st * (a['count'] - 1) + w, off)
            return raw[np.arange(a['count'])[:, None] * st + np.arange(w)].copy().view(dt).reshape(-1, k)
        return np.frombuffer(buf, dt, a['count'] * k, off).reshape(-1, k)

    tris, lines = [], []

    def mat(n):
        if 'matrix' in n: return np.array(n['matrix']).reshape(4, 4).T
        m = np.eye(4)
        if 'rotation' in n:
            x, y, z, w = n['rotation']
            m[:3, :3] = [[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
                         [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
                         [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]]
        if 'scale' in n: m[:3, :3] = m[:3, :3] @ np.diag(n['scale'])
        if 'translation' in n: m[:3, 3] = n['translation']
        return m

    def walk(i, p):
        n = j['nodes'][i]
        m = p @ mat(n)
        for pr in j['meshes'][n['mesh']]['primitives'] if 'mesh' in n else []:
            P = acc(pr['attributes']['POSITION']).astype('f8') @ m[:3, :3].T + m[:3, 3]
            I = acc(pr['indices']).ravel().astype(int) if 'indices' in pr else np.arange(len(P))
            mode = pr.get('mode', 4)
            if mode == 4: tris.append(P[I.reshape(-1, 3)])
            elif mode == 1 and j['materials'][pr['material']].get('pbrMetallicRoughness', {}).get('baseColorFactor', [1, 1, 1, 1])[3] > 0.05: lines.append(P[I.reshape(-1, 2)])
        for c in n.get('children', []): walk(c, m)

    for r in j['scenes'][0]['nodes']: walk(r, np.eye(4))
    T = np.concatenate(tris)
    L = np.concatenate(lines) if lines else np.zeros((0, 2, 3))
    lo, hi = T.reshape(-1, 3).min(0), T.reshape(-1, 3).max(0)
    s = 100 / max(hi[0] - lo[0], hi[2] - lo[2])
    off = np.array([(lo[0] + hi[0]) / 2, lo[1], (lo[2] + hi[2]) / 2])
    return (T - off) * s, (L - off) * s


T, L = load(os.path.join(ROOT, 'tools/source/cyberpunk_city.glb'))
print('towers', len(T), 'tris;', len(L), 'outline segments')


def px(v): return np.clip(((np.asarray(v) + HALF) / (2 * HALF) * RES).astype(int), 0, RES - 1)


def heightmap(T):
    H = np.zeros((RES, RES))
    e1, e2 = T[:, 1] - T[:, 0], T[:, 2] - T[:, 0]
    a = np.abs(e1[:, 0] * e2[:, 2] - e1[:, 2] * e2[:, 0]) / 2
    k = np.repeat(np.arange(len(T)), np.ceil(a * 900).astype(int))
    u = rng.random((len(k), 2))
    f = u.sum(1) > 1
    u[f] = 1 - u[f]
    P = T[k, 0] + e1[k] * u[:, :1] + e2[k] * u[:, 1:]
    np.maximum.at(H, (px(P[:, 2]), px(P[:, 0])), P[:, 1])
    return ndi.grey_closing(H, 3)


H = heightmap(T)
slab = ndi.binary_fill_holes(H > 1.2)
inner = ndi.binary_erosion(slab & (H < 1.6) | (H > 2.4), iterations=2)
inner = ndi.binary_fill_holes(ndi.binary_opening(ndi.binary_fill_holes(inner), iterations=3))
tower = ndi.binary_opening(H > 2.3, iterations=2)
label, n_tower = ndi.label(tower)
print(n_tower, 'buildings')

# --- Streets: halfway between the towers. ---------------------------------------
sq = np.ones((3, 3), bool)
dist, idx = ndi.distance_transform_cdt(~tower, metric='chessboard', return_indices=True)
near = label[idx[0], idx[1]]
ridge = np.zeros_like(tower)
ridge[:, 1:] |= near[:, 1:] != near[:, :-1]
ridge[1:] |= near[1:] != near[:-1]
# A street needs room: where two towers nearly touch there is only an alley.
core = ndi.binary_erosion(inner, iterations=9)
ridge &= core & (dist > 3)
# And a ring road just inside the wall.
ridge |= core & ~ndi.binary_erosion(core, iterations=2)
skel = skeletonize(ndi.binary_dilation(ridge, iterations=3))


def trace(sk):
    """The skeleton as polylines between its junctions."""
    pts = set(map(tuple, np.argwhere(sk)))
    nb = lambda p: [q for q in ((p[0] + a, p[1] + b) for a in (-1, 0, 1) for b in (-1, 0, 1) if a or b) if q in pts]
    deg = {p: len(nb(p)) for p in pts}
    nodes = {p for p in pts if deg[p] != 2}
    seen, out = set(), []
    for p in nodes:
        for q in nb(p):
            if (p, q) in seen: continue
            path, a, b = [p, q], p, q
            while b not in nodes:
                nx = [r for r in nb(b) if r != a and r not in path[-3:]]
                if not nx: break
                a, b = b, nx[0]
                path.append(b)
            seen.add((path[0], path[1]))
            seen.add((path[-1], path[-2]))
            out.append(np.array(path, float))
    return out


roads = []
for p in trace(skel):
    if len(p) < 14: continue
    xz = np.stack([p[:, 1], p[:, 0]], 1) * (2 * HALF / RES) - HALF
    xz = ndi.gaussian_filter1d(xz, 3, axis=0, mode='nearest')
    roads.append(xz)
roads.sort(key=len, reverse=True)
length = sum(np.linalg.norm(np.diff(r, axis=0), axis=1).sum() for r in roads)
print(len(roads), 'streets,', round(length), 'units')
road_mask = np.zeros((RES, RES), bool)
for r in roads: road_mask[px(r[:, 1]), px(r[:, 0])] = True
road_d = ndi.distance_transform_edt(~road_mask) * (2 * HALF / RES)

# --- Infill: low blocks wherever there is room. ----------------------------------
ROAD_HALF, WALK = 0.42, 0.24
free = inner & ~ndi.binary_dilation(H > 1.7, sq, iterations=3) & (road_d > ROAD_HALF + WALK)
boxes = []
S = 2 * HALF / RES
for size_lo, size_hi, tries in ((1.6, 3.2, 30000), (0.9, 1.8, 50000), (0.5, 1.0, 50000)):
    c = np.argwhere(free)
    c = c[rng.integers(0, len(c), tries)]
    for z, x in c:
        if not free[z, x]: continue
        w, d = (rng.uniform(size_lo, size_hi, 2) / S).astype(int)
        z0, x0 = z - d // 2, x - w // 2
        if z0 < 1 or x0 < 1 or z0 + d >= RES - 1 or x0 + w >= RES - 1 or not free[z0:z0 + d, x0:x0 + w].all(): continue
        # Then pushed out until it meets a neighbour, so the blocks stand in rows.
        x1_, z1_, lim = x0 + w, z0 + d, int(size_hi * 1.5 / S)
        for _ in range(lim):
            if x1_ - x0 < lim:
                if free[z0:z1_, x1_].all(): x1_ += 1
                if free[z0:z1_, x0 - 1].all(): x0 -= 1
            if z1_ - z0 < lim:
                if free[z1_, x0:x1_].all(): z1_ += 1
                if free[z0 - 1, x0:x1_].all(): z0 -= 1
        w, d = x1_ - x0, z1_ - z0
        free[z0 - 1:z0 + d + 1, x0 - 1:x0 + w + 1] = False
        h = 0.5 + rng.random() ** 2.2 * 4.2 * min(1.0, size_hi / 2) + 0.35 * min(w, d) * S
        boxes.append((x0 * S - HALF, z0 * S - HALF, (x0 + w) * S - HALF, (z0 + d) * S - HALF, GROUND, GROUND + h))
print(len(boxes), 'infill blocks')
for (x0, z0, x1, z1, y0, y1) in boxes: H[px(z0):px(z1) + 1, px(x0):px(x1) + 1] = np.maximum(H[px(z0):px(z1) + 1, px(x0):px(x1) + 1], y1)

# Plant on the roofs: of the infill, and of every broad flat tower top.
plant = []
for (x0, z0, x1, z1, y0, y1) in boxes:
    for _ in range(rng.integers(1, 5)):
        w, d, h = rng.uniform(0.1, 0.38), rng.uniform(0.1, 0.38), rng.uniform(0.06, 0.24)
        if x1 - x0 < w + 0.2 or z1 - z0 < d + 0.2: continue
        x, z = rng.uniform(x0 + 0.08, x1 - w - 0.08), rng.uniform(z0 + 0.08, z1 - d - 0.08)
        plant.append((x, z, x + w, z + d, y1, y1 + h))
flat = (ndi.maximum_filter(H, 5) - ndi.minimum_filter(H, 5) < 0.04) & tower
c = np.argwhere(flat)
for z, x in c[rng.integers(0, len(c), 2600)]:
    w, d, h = rng.uniform(0.12, 0.5), rng.uniform(0.12, 0.5), rng.uniform(0.08, 0.35)
    X, Z, y = x * S - HALF, z * S - HALF, H[z, x]
    k = (slice(px(Z), px(Z + d) + 1), slice(px(X), px(X + w) + 1))
    if not flat[k].all() or np.ptp(H[k]) > 0.04: continue
    flat[k] = False
    plant.append((X, Z, X + w, Z + d, y, y + h))
print(len(plant), 'pieces of roof plant')


def box_tris(b, bottom=False):
    x0, z0, x1, z1, y0, y1 = b
    v = np.array([[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]])
    f = [[0, 5, 1], [0, 4, 5], [1, 6, 2], [1, 5, 6], [2, 7, 3], [2, 6, 7], [3, 4, 0], [3, 7, 4], [4, 6, 5], [4, 7, 6]]
    return v[np.array(f)]


# --- Face groups: each wall's own origin and size, for its window grid. ------------
def normals(T):
    n = np.cross(T[:, 1] - T[:, 0], T[:, 2] - T[:, 0])
    l = np.linalg.norm(n, axis=1, keepdims=True)
    return n / np.maximum(l, 1e-12), l[:, 0] / 2


def faces(T, bid):
    """Per triangle: normal, kind, and per vertex (u, v) in the wall and the wall's size."""
    N, A = normals(T)
    keep = A > 1e-7
    T, N, A, bid = T[keep], N[keep], A[keep], bid[keep]
    wall = np.abs(N[:, 1]) < 0.35
    # The model's faces may wind either way; both sides of a wall are one group.
    sgn = np.where(N[:, 0] + N[:, 2] * 1.0001 < 0, -1, 1)
    az = np.round(np.arctan2(N[:, 2] * sgn, N[:, 0] * sgn) * 180 / math.pi / 5).astype(int)
    a = az * 5 * math.pi / 180
    nx, nz = np.cos(a), np.sin(a)
    cen = T.mean(1)
    off = np.round((cen[:, 0] * nx + cen[:, 2] * nz) / 0.06).astype(int)
    key = np.stack([bid, az, off], 1)
    _, g = np.unique(key[wall], axis=0, return_inverse=True)
    g = g.ravel()
    uv = np.zeros((len(T), 3, 2))
    size = np.zeros((len(T), 2))
    tx, tz = -nz, nx
    uh = T[:, :, 0] * tx[:, None] + T[:, :, 2] * tz[:, None]
    wi = np.flatnonzero(wall)
    ng = g.max() + 1
    lo, hi = np.full(ng, 1e9), np.full(ng, -1e9)
    ylo, yhi = np.full(ng, 1e9), np.full(ng, -1e9)
    np.minimum.at(lo, g, uh[wi].min(1)); np.maximum.at(hi, g, uh[wi].max(1))
    np.minimum.at(ylo, g, T[wi, :, 1].min(1)); np.maximum.at(yhi, g, T[wi, :, 1].max(1))
    uv[wi, :, 0] = uh[wi] - lo[g][:, None]
    uv[wi, :, 1] = T[wi, :, 1] - ylo[g][:, None]
    size[wi, 0], size[wi, 1] = hi[g] - lo[g], yhi[g] - ylo[g]
    return T, N, uv, size, wall, bid


cen = T.mean(1)
bid = near[px(cen[:, 2]), px(cen[:, 0])]
# The slab itself, its wall and the towers' plinths: below the streets, or flat on them.
is_slab = (T[:, :, 1].max(1) < GROUND + 0.75) & ~tower[px(cen[:, 2]), px(cen[:, 0])] | (T[:, :, 1].max(1) < GROUND + 0.08)
parts = [(T[~is_slab], bid[~is_slab], 0), (T[is_slab], np.zeros(is_slab.sum(), int), 2)]
parts.append((np.concatenate([box_tris(b) for b in boxes]), np.repeat(np.arange(len(boxes)) + 1000, 10), 1))
parts.append((np.concatenate([box_tris(b) for b in plant]), np.repeat(np.arange(len(plant)) + 9000, 10), 3))

# The far shore: a skyline in the haze all the way round the bay, denser and lower.
far = []
for _ in range(1500):
    a, r = rng.uniform(0, 2 * math.pi), 175 + 190 * rng.random() ** 1.4
    w, d = rng.uniform(3, 9, 2)
    bump = 0.35 + 0.65 * (0.5 + 0.5 * math.sin(a * 3 + 1)) * (0.5 + 0.5 * math.sin(a * 7.0))
    h = 2 + rng.random() ** 2.2 * 46 * bump
    x, z = math.cos(a) * r, math.sin(a) * r
    far.append((x - w / 2, z - d / 2, x + w / 2, z + d / 2, 0, h))
parts.append((np.concatenate([box_tris(b) for b in far]), np.repeat(np.arange(len(far)) + 30000, 10), 4))

V, NV, UV, UW, SD = [], [], [], [], []
walls = []
for (t, b, kind) in parts:
    t, n, uv, size, wall, b = faces(t, b)
    seed = (np.sin(b * 127.1) * 43758.5453) % 1
    V.append(t.reshape(-1, 3)); NV.append(np.repeat(n, 3, 0)); UV.append(uv.reshape(-1, 2)); UW.append(np.repeat(size, 3, 0))
    SD.append(np.repeat(np.stack([seed, np.full(len(t), kind, float)], 1), 3, 0))
    if kind in (0, 1): walls.append((t[wall], n[wall], size[wall], uv[wall], seed[wall], kind))
counts = [len(v) for v in V]
V, NV, UV, UW, SD = (np.concatenate(a).astype('f4') for a in (V, NV, UV, UW, SD))
print(len(V) // 3, 'triangles')

# --- Signs: on walls with open air in front. ---------------------------------------
signs = []      # x, y, z, nx, nz, width, height, kind (0 blade, 1 board, 2 screen), group (0, 1), seed
used = []


def clear_of(p, r):
    return all((p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2 > (r + q[3]) ** 2 for q in used)


cand = []
for (t, n, size, uv, seed, kind) in walls:
    # One candidate a face group: its middle and size.
    key = np.round(np.concatenate([np.abs(n[:, [0, 2]]), size], 1), 2)
    plane = np.round((t.mean(1)[:, [0, 2]] * np.abs(n[:, [0, 2]])).sum(1), 1)
    q, first = np.unique(np.concatenate([key, plane[:, None], np.round(seed * 1e4)[:, None]], 1), axis=0, return_index=True)
    for i in first:
        W, Hh = size[i]
        if W < 0.5 or Hh < 0.45: continue
        nn = np.array([n[i, 0], n[i, 2]]); nn /= np.linalg.norm(nn)
        a = round(math.atan2(nn[1], nn[0]) * 180 / math.pi / 5) * 5 * math.pi / 180
        # The group's origin: from this triangle's first corner and its (u, v).
        s = -1 if nn[0] + nn[1] * 1.0001 < 0 else 1
        aa = round(math.atan2(nn[1] * s, nn[0] * s) * 180 / math.pi / 5) * 5 * math.pi / 180
        tx, tz = -math.sin(aa), math.cos(aa)
        o = t[i, 0] - np.array([tx * uv[i, 0, 0], uv[i, 0, 1], tz * uv[i, 0, 0]])
        cand.append((o, np.array([tx, tz]), nn, W, Hh, kind))
rng.shuffle(cand)


def open_in_front(x, z, nn, y, reach):
    """How far the air in front of a wall is open, at height y; 0 if the wall faces inwards."""
    for k in range(1, 30):
        r = 0.06 + k * 0.1
        if H[px(z + nn[1] * r), px(x + nn[0] * r)] > y: return r
        if r > reach: break
    return 9.0


for (o, tan, nn, W, Hh, kind) in cand:
    # Which way is out? The side with the open air.
    mx, mz = o[0] + tan[0] * W / 2, o[2] + tan[1] * W / 2
    my = o[1] + Hh * 0.5
    f, b = open_in_front(mx, mz, nn, my, 2), open_in_front(mx, mz, -nn, my, 2)
    if max(f, b) < 0.5: continue
    if b > f: nn = -nn
    made = 0
    if W > 1.5 and Hh > 2.4 and kind == 0 and rng.random() < 0.20:
        # A big screen, high on the tower.
        w = min(W * 0.72, rng.uniform(1.5, 3.4)); h = min(Hh * 0.5, w * rng.uniform(0.55, 1.5))
        y = o[1] + Hh - h * 0.5 - rng.uniform(0.25, max(0.3, Hh * 0.45))
        y = max(y, GROUND + 2)
        if clear_of((mx, y, mz), max(w, h) * 0.9):
            signs.append((mx + nn[0] * 0.07, y, mz + nn[1] * 0.07, nn[0], nn[1], w, h, 2)); used.append((mx, y, mz, max(w, h) * 0.5)); made += 1
    for _ in range(3 if kind == 0 else 2):
        r = rng.random()
        if r < 0.52:
            # A blade: edge-on to the wall, tall, hung over the street.
            h = min(Hh * 0.8, rng.uniform(0.5, 2.6) if kind == 0 else rng.uniform(0.35, 1.1)); w = np.clip(h * rng.uniform(0.2, 0.3), 0.14, 0.42)
            u = rng.choice([0.08, 0.92, rng.uniform(0.2, 0.8)]) * W
            y = max(GROUND + 0.35 + h / 2, o[1] + 0.3 + h / 2) + rng.random() ** 2 * min(Hh - h, 5) * 0.8
            if y + h / 2 > o[1] + Hh: continue
            x, z = o[0] + tan[0] * u + nn[0] * (w / 2 + 0.05), o[2] + tan[1] * u + nn[1] * (w / 2 + 0.05)
            if not clear_of((x, y, z), max(0.35, h * 0.55)): continue
            signs.append((x, y, z, nn[0], nn[1], w, h, 0)); used.append((x, y, z, h * 0.5))
        elif r < 0.85:
            # A board flat on the wall, over the shops.
            w = min(W * 0.85, rng.uniform(0.5, 1.5)); h = w * rng.uniform(0.22, 0.4)
            if h > Hh * 0.6: continue
            u = rng.uniform(w / 2 / W, 1 - w / 2 / W) * W if W > w else W / 2
            y = max(GROUND + 0.38, o[1] + 0.25) + h / 2 + rng.random() ** 3 * min(3.0, max(0, Hh - h - 0.5))
            if y + h / 2 > o[1] + Hh: continue
            x, z = o[0] + tan[0] * u + nn[0] * 0.05, o[2] + tan[1] * u + nn[1] * 0.05
            if not clear_of((x, y, z), max(0.35, w * 0.5)): continue
            signs.append((x, y, z, nn[0], nn[1], w, h, 1)); used.append((x, y, z, w * 0.45))
signs = np.array(signs)
# The biggest first, and no more than the eye can take.
order = np.argsort((signs[:, 7] == 2) * -100.0 - signs[:, 5] * signs[:, 6] - rng.random(len(signs)) * 0.5)
signs = signs[order[:900]]
group = (rng.random(len(signs)) < 0.5).astype(float)
signs = np.concatenate([signs, group[:, None], rng.random((len(signs), 1))], 1)
print(len(signs), 'signs', [int((signs[:, 7] == k).sum()) for k in range(3)])

# --- Street lamps. ------------------------------------------------------------------
lamps = []
for r in roads:
    d = np.linalg.norm(np.diff(r, axis=0), axis=1); s = np.concatenate([[0], np.cumsum(d)])
    for k, at in enumerate(np.arange(0.6, s[-1], 1.5)):
        x, z = np.interp(at, s, r[:, 0]), np.interp(at, s, r[:, 1])
        x2, z2 = np.interp(at + 0.2, s, r[:, 0]), np.interp(at + 0.2, s, r[:, 1])
        t = np.array([x2 - x, z2 - z]); t /= np.linalg.norm(t) + 1e-9
        side = 1 if k % 2 else -1
        lamps.append((x - t[1] * side * (ROAD_HALF + 0.05), z + t[0] * side * (ROAD_HALF + 0.05), -t[1] * side, t[0] * side))
lamps = np.array(lamps)
print(len(lamps), 'street lamps')

# --- The light in the air. -----------------------------------------------------------
NX, NY = 224, 40
LH = 104.0
ys = GROUND - 0.1 + 33.0 * (np.arange(NY) / (NY - 1)) ** 1.7
H2 = H.astype('f4')


@njit(parallel=True, fastmath=True)
def splat(lights, NX, NY, ys, H, radius):
    vol = np.zeros((4, NY, NX, NX), np.float32)
    cell = 104.0 / NX
    R = H.shape[0]
    for iy in prange(NY):
        y = ys[iy]
        for l in range(lights.shape[0]):
            lx, ly, lz, nx, nz, k = lights[l, 0], lights[l, 1], lights[l, 2], lights[l, 3], lights[l, 4], lights[l, 5]
            ch = int(lights[l, 6]); rad = radius[l]
            if abs(y - ly) > rad: continue
            x0, x1 = max(0, int((lx - rad + 52) / cell)), min(NX - 1, int((lx + rad + 52) / cell))
            z0, z1 = max(0, int((lz - rad + 52) / cell)), min(NX - 1, int((lz + rad + 52) / cell))
            for iz in range(z0, z1 + 1):
                z = (iz + 0.5) * cell - 52
                for ix in range(x0, x1 + 1):
                    x = (ix + 0.5) * cell - 52
                    dx, dy, dz = x - lx, y - ly, z - lz
                    d2 = dx * dx + dy * dy + dz * dz
                    if d2 > rad * rad: continue
                    d = math.sqrt(d2)
                    face = 1.0 if nx == 0 and nz == 0 else max(0.0, 0.25 + 0.75 * (dx * nx + dz * nz) / max(d, 1e-3))
                    if face <= 0: continue
                    # Is anything in the way? Step along the line over the height map.
                    steps = int(d / 0.16) + 1
                    vis = 1.0
                    for s in range(1, steps):
                        f = s / steps
                        h = H[min(R - 1, max(0, int((lz + dz * f + 52) / 104 * R))), min(R - 1, max(0, int((lx + dx * f + 52) / 104 * R)))]
                        if h > ly + dy * f + 0.05:
                            vis = 0.0
                            break
                    if vis == 0: continue
                    w = 1 - d / rad
                    vol[ch, iy, iz, ix] += k * face * w * w / (0.25 + d2)
    return vol


@njit(parallel=True, fastmath=True)
def sky(NX, NY, ys, H):
    out = np.zeros((NY, NX, NX), np.float32)
    cell = 104.0 / NX
    R = H.shape[0]
    for iy in prange(NY):
        for iz in range(NX):
            for ix in range(NX):
                x, z, y = (ix + 0.5) * cell - 52, (iz + 0.5) * cell - 52, ys[iy] + 0.05
                tot = 0.0
                for a in range(16):
                    ca, sa = math.cos(a * 0.3926991 + ix * 1.7 + iz * 2.3), math.sin(a * 0.3926991 + ix * 1.7 + iz * 2.3)
                    top = 0.0
                    r = 0.2
                    while r < 14:
                        px_, pz_ = int((x + ca * r + 52) / 104 * R), int((z + sa * r + 52) / 104 * R)
                        if px_ < 0 or pz_ < 0 or px_ >= R or pz_ >= R: break
                        top = max(top, (H[pz_, px_] - y) / r)
                        r *= 1.25
                    tot += 1 - top / math.sqrt(1 + top * top)
                out[iy, iz, ix] = tot / 16
    return out


lights, radius = [], []
for (x, y, z, nx, nz, w, h, kind, g, sd) in signs:
    a = w * h
    k = [1.5, 1.2, 1.0][int(kind)] * (0.25 + a) * 0.55
    both = kind == 0        # a blade shines both ways along the street
    for yy in np.linspace(y - h * 0.35, y + h * 0.35, max(1, min(4, int(h / 0.7)))):
        n = max(1, min(4, int(h / 0.7)))
        lights.append((x + nx * 0.2, yy, z + nz * 0.2, 0 if both else nx, 0 if both else nz, k / n, 1 + g)); radius.append(min(9.0, 2.6 + 2.2 * math.sqrt(a)))
for (x, z, nx, nz) in lamps: lights.append((x - nx * 0.15, GROUND + 0.62, z - nz * 0.15, 0, 0, 0.16, 3)); radius.append(2.4)
# The shops: every wall at street level leaks a little light.
vol = splat(np.array(lights, 'f4'), NX, NY, ys.astype('f4'), H2, np.array(radius, 'f4'))
vol[0] = sky(NX, NY, ys.astype('f4'), H2)
# One bounce, near enough: light spreads through the air the buildings leave.
cellx = (np.arange(NX) + 0.5) * LH / NX - 52
Hc = H[np.ix_(px(cellx), px(cellx))]
air = (ys[:, None, None] > Hc[None]).astype('f4')
for c in range(4):
    v = vol[c] * air if c else vol[c]
    num, den = v.copy(), air.copy() if c else np.ones_like(air)
    wide = ndi.gaussian_filter(num, (1.2, 2.6, 2.6)) / np.maximum(ndi.gaussian_filter(den, (1.2, 2.6, 2.6)), 0.06)
    fine = ndi.gaussian_filter(num, (0.5, 0.7, 0.7)) / np.maximum(ndi.gaussian_filter(den, (0.5, 0.7, 0.7)), 0.08)
    vol[c] = fine if c == 0 else fine * 0.8 + wide * 0.35
scale = [1.0] + [float(np.percentile(vol[c][air > 0], 99.9)) for c in (1, 2, 3)]
print('light scale', [round(s, 3) for s in scale], 'mean', [round(float(v.mean()), 4) for v in vol])
# Grey tiles, 16 across: four channels of forty layers. Square-rooted for the darks.
atlas = np.zeros((10 * NX, 16 * NX), 'u1')
for c in range(4):
    for k in range(NY):
        i = c * NY + k
        r, q = divmod(i, 16)
        atlas[r * NX:(r + 1) * NX, q * NX:(q + 1) * NX] = (np.sqrt(np.clip(vol[c][k] / scale[c], 0, 1)) * 255 + 0.5).astype('u1')
Image.fromarray(atlas).convert('RGB').save(os.path.join(OUT, 'light.webp'), quality=92, method=6)

# --- The street map: distance to the street's middle, to the nearest wall; how high the roofs are. ---
wall_d = ndi.distance_transform_edt(H < GROUND + 0.35) * S
m = np.stack([np.clip(road_d / 2, 0, 1), np.clip(wall_d / 2, 0, 1), np.clip(ndi.maximum_filter(H, 3) / 36, 0, 1)], -1)
Image.fromarray((m * 255 + 0.5).astype('u1')).save(os.path.join(OUT, 'streets.webp'), lossless=True, method=6)
Image.fromarray((np.clip(H / 25, 0, 1) ** .5 * 255).astype('u1')).save(os.path.join(WORK, 'plan.png'))

# --- A drive: a long closed loop through the streets. ------------------------------------
import heapq
nodes, ends = [], []
for r in roads:
    e = []
    for p in (r[0], r[-1]):
        for i, q in enumerate(nodes):
            if np.hypot(*(p - q)) < 0.9: e.append(i); break
        else: nodes.append(p.copy()); e.append(len(nodes) - 1)
    ends.append(e)
adj = {i: [] for i in range(len(nodes))}
for i, (a, b) in enumerate(ends):
    if a == b: continue
    l = np.linalg.norm(np.diff(roads[i], axis=0), axis=1).sum()
    adj[a].append((b, i, l)); adj[b].append((a, i, l))


def route(a, b, avoid):
    """The shortest way from a to b that keeps off streets already used."""
    best, prev, q = {a: 0}, {}, [(0, a)]
    while q:
        d, n = heapq.heappop(q)
        if n == b: break
        if d > best[n]: continue
        for (m, i, l) in adj[n]:
            c = d + l * (6 if i in avoid else 1)
            if c < best.get(m, 1e9): best[m] = c; prev[m] = (n, i); heapq.heappush(q, (c, m))
    path, n = [], b
    while n != a and n in prev: path.append((prev[n][0], n, prev[n][1])); n = prev[n][0]
    return path[::-1]


want = [(math.cos(a) * r, math.sin(a) * r) for a, r in zip(np.linspace(0, 2 * math.pi, 9)[:-1], [22, 10, 26, 14, 24, 9, 20, 15])]
stops = [min((n for n in adj if len(adj[n]) > 1), key=lambda n: np.hypot(nodes[n][0] - w[0], nodes[n][1] - w[1])) for w in want]
drive, used_roads = [], set()
for a, b in zip(stops, stops[1:] + stops[:1]):
    for (n, m, i) in route(a, b, used_roads):
        used_roads.add(i)
        r = roads[i] if ends[i][0] == n else roads[i][::-1]
        drive.append(r[2:-2])
drive = np.concatenate(drive)
for _ in range(2): drive = ndi.gaussian_filter1d(drive, 4, axis=0, mode='wrap')
d = np.linalg.norm(np.diff(np.concatenate([drive, drive[:1]]), axis=0), axis=1); s = np.concatenate([[0], np.cumsum(d)])
n = int(s[-1] / 0.6)
at = np.linspace(0, s[-1], n, endpoint=False)
dr = np.concatenate([drive, drive[:1]])
drive = np.stack([np.interp(at, s, dr[:, 0]), np.interp(at, s, dr[:, 1])], 1)
print('drive', round(s[-1]), 'units; closest wall', round(float(wall_d[px(drive[:, 1]), px(drive[:, 0])].min()), 2))

# --- Air lanes: straight lines between the towers, where nothing stands in the way. ---------
wide = ndi.maximum_filter(H, 9)
air = []
for _ in range(6000):
    y = rng.uniform(5, 22)
    a = rng.integers(0, 8) * math.pi / 4
    o = rng.uniform(-36, 36)
    k = np.linspace(-62, 62, 500)
    x, z = math.cos(a) * k - math.sin(a) * o, math.sin(a) * k + math.cos(a) * o
    if (wide[px(z), px(x)] > y - 0.5).any(): continue
    if any(abs(y - q[4]) < 1.2 and abs(o - q[5]) < 4 and (a - q[6]) % math.pi < 0.1 for q in air): continue
    air.append((x[0], z[0], x[-1], z[-1], y, o, a))
    if len(air) == 16: break
print(len(air), 'air lanes at', sorted(round(a[4], 1) for a in air))

# --- Lines: the model's own outlines, and the infill's. -----------------------------------
bl = []
for (x0, z0, x1, z1, y0, y1) in boxes:
    c = [(x0, z0), (x1, z0), (x1, z1), (x0, z1)]
    for (a, b) in zip(c, c[1:] + c[:1]): bl.append([[a[0], y1, a[1]], [b[0], y1, b[1]]])
    for a in c: bl.append([[a[0], y0, a[1]], [a[0], y1, a[1]]])
LV = np.concatenate([L, np.array(bl)]).reshape(-1, 3).astype('f4')


def road_out(r):
    k = np.linspace(0, len(r) - 1, max(2, int(len(r) / 6))).astype(int)
    return np.round(r[k], 2).ravel().tolist()


meta = dict(ground=GROUND, light=dict(nx=NX, ny=NY, half=52, y0=float(ys[0]), span=33.0, pow=1.7, scale=scale), roadHalf=ROAD_HALF, walk=WALK,
            roads=[road_out(r) for r in roads], air=np.round([a[:5] for a in air], 2).ravel().tolist(), drive=np.round(drive, 2).ravel().tolist(),
            signs=np.round(signs, 3).ravel().tolist(), lamps=np.round(lamps, 3).ravel().tolist(), counts=counts)

# --- The file. ---------------------------------------------------------------------------------
blob, views, accs = b'', [], []


def add(a, kind, mm=False):
    global blob
    views.append(dict(buffer=0, byteOffset=len(blob), byteLength=a.nbytes))
    ac = dict(bufferView=len(views) - 1, componentType={'f4': 5126, 'u4': 5125}[a.dtype.str[1:]], count=len(a), type=kind)
    if mm: ac.update(min=a.min(0).tolist(), max=a.max(0).tolist())
    accs.append(ac)
    blob += a.tobytes() + b'\0' * (-a.nbytes % 4)
    return len(accs) - 1


near_n = sum(counts[:4])
prims = []
for name, sl in (('City', slice(0, near_n)), ('Far', slice(near_n, None))):
    prims.append(dict(name=name, primitives=[dict(attributes=dict(POSITION=add(V[sl], 'VEC3', True), NORMAL=add(NV[sl], 'VEC3'), TEXCOORD_0=add(UV[sl], 'VEC2'),
                 TEXCOORD_1=add(UW[sl], 'VEC2'), TEXCOORD_2=add(SD[sl], 'VEC2')), material=0)]))
prims.append(dict(name='Lines', primitives=[dict(attributes=dict(POSITION=add(LV, 'VEC3', True)), mode=1, material=1)]))
g = dict(asset=dict(version='2.0', generator='tools/build-neon-city-hd.py'), scene=0, scenes=[dict(nodes=[0, 1, 2, 3])],
         nodes=[dict(name=p['name'], mesh=i) for i, p in enumerate(prims)] + [dict(name='Layout', extras=dict(sr=json.dumps(meta, separators=(',', ':'))))],
         meshes=prims, materials=[dict(name='City'), dict(name='Lines')], buffers=[dict(byteLength=len(blob))], bufferViews=views, accessors=accs)
js = json.dumps(g, separators=(',', ':')).encode()
js += b' ' * (-len(js) % 4)
with open(os.path.join(WORK, 'neon-city-raw.glb'), 'wb') as f:
    f.write(struct.pack('<III', 0x46546C67, 2, 12 + 8 + len(js) + 8 + len(blob)) + struct.pack('<II', len(js), 0x4E4F534A) + js + struct.pack('<II', len(blob), 0x004E4942) + blob)
print('raw', (28 + len(js) + len(blob)) >> 20, 'MB; layout', len(json.dumps(meta)) >> 10, 'KB')
