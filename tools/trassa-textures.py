"""
Compose the textures and skies of Trassa, for tools/build-trassa.py.

    python tools/trassa-textures.py <polyhaven dir> <out dir> [road] [skies]

Needs numpy, scipy, pillow and bpy (Blender as a Python module: pip install bpy).

road    An 8 x 16 m stretch of a worn Soviet highway at 256 px/m, seamless along
        its length (every noise is made in the frequency domain, so it wraps):
        two asphalts mixed, wheel ruts, patches, tar seams, cracks, crazing,
        potholes and worn paint. road_orm.png holds, for the app's road shader,
        R the height (puddles fill the low ground), G roughness, B the paint.
skies   Poly Haven 4k HDRIs, the half above the horizon only, rolled so the sun
        (or moon) sits at the middle column, as half-float DWAA EXRs under
        public/skies. The sun's elevation is printed; the app has it in SKIES.
"""
import os
import sys
import numpy as np
from PIL import Image

SRC, OUT = sys.argv[1], sys.argv[2]
DO = sys.argv[3:] or ['road', 'skies']
HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.makedirs(OUT, exist_ok=True)


def road():
    from scipy.ndimage import gaussian_filter, distance_transform_edt
    from scipy.spatial import cKDTree
    PX = 256
    W, H = 8 * PX, 16 * PX
    rng = np.random.default_rng(7)

    def noise(scale_m, seed, octaves=1):
        """Seamless noise, 0..1-ish (mean .5), features about scale_m across."""
        out = np.zeros((H // 2, W // 2), np.float32)
        fy = np.fft.fftfreq(H // 2, 2 / PX)[:, None]
        fx = np.fft.rfftfreq(W // 2, 2 / PX)[None]
        f = np.sqrt(fx * fx + fy * fy)
        for o in range(octaves):
            s = scale_m / 2 ** o
            n = np.random.default_rng(seed * 31 + o).standard_normal(out.shape)
            g = np.fft.irfft2(np.fft.rfft2(n) * np.exp(-(f * s * 1.6) ** 2), out.shape)
            out += (g / g.std() * 0.5 ** o).astype(np.float32)
        out = out / out.std() * 0.18 + 0.5
        return np.asarray(Image.fromarray(out).resize((W, H), Image.BILINEAR))

    smooth = lambda a, b, x: (lambda t: t * t * (3 - 2 * t))(np.clip((x - a) / (b - a), 0, 1))

    def tile(name, kind, metres, dx=0, dy=0):
        im = Image.open(f'{SRC}/tex/{name}_{kind}_2k.jpg').convert('RGB').resize((int(metres * PX),) * 2, Image.LANCZOS)
        a = np.asarray(im, np.float32) / 255
        a = np.tile(a, (H // a.shape[0] + 1, W // a.shape[1] + 1, 1))[:H, :W]
        return np.roll(a, (int(dy * PX), int(dx * PX)), (0, 1))

    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32) / PX
    xx -= 4
    # Two offset copies, mixed by noise, so the 4 m tile does not show.
    m = smooth(0.42, 0.58, noise(1.6, 1, 2))[..., None]
    base = tile('asphalt_04', 'Diffuse', 4) * m + tile('asphalt_04', 'Diffuse', 4, 1.7, 2.3) * (1 - m)
    nrm = tile('asphalt_04', 'nor_gl', 4) * m + tile('asphalt_04', 'nor_gl', 4, 1.7, 2.3) * (1 - m)
    rough = (tile('asphalt_04', 'arm', 4) * m + tile('asphalt_04', 'arm', 4, 1.7, 2.3) * (1 - m))[..., 1]
    old = tile('asphalt_02', 'Diffuse', 4)
    base = base.mean(2, keepdims=True) * 0.8 + base * 0.2
    base = base / base.mean() * 0.36
    base *= (0.85 + 0.3 * noise(0.9, 5, 3))[..., None]
    h = (noise(2.2, 9, 3) - 0.5) * 1.2  # centimetres

    # Ruts: worn smooth and a little low under the wheels, oily between them.
    for lane in (-1.75, 1.75):
        for w in (-0.72, 0.72):
            r = np.exp(-((xx - lane - w + (noise(5, 11) - .5) * .3) / 0.27) ** 2)
            h -= r * 0.55
            rough -= r * 0.09
            base *= 1 - 0.13 * r[..., None]
        oil = np.exp(-((xx - lane) / 0.3) ** 2) * smooth(0.4, 0.7, noise(1.1, 13, 3))
        base *= 1 - 0.25 * oil[..., None]

    # Patches: cut-out squares of newer, darker asphalt, sealed with tar round the edge.
    seam = np.zeros((H, W), np.float32)
    patched = np.zeros((H, W), np.float32)
    wob_ = (noise(0.25, 17, 2) - .5) * 0.06
    for (x, y, w, l, k) in [(-1.6, 2.4, 1.5, 2.1, .62), (1.9, 6.6, 2.3, 1.2, .72), (-2.4, 10.7, 1.1, 3.4, .66), (0.7, 13.4, 1.4, 1.6, .56), (2.7, 14.9, .9, 1.3, .7)]:
        dy = np.abs((yy - y + 8) % 16 - 8)
        d = np.maximum(np.abs(xx - x) - w / 2, dy - l / 2) + wob_
        inside = smooth(0.02, -0.02, d)
        fresh = np.repeat(old.mean(2, keepdims=True), 3, 2) * 1.0
        base = base * (1 - inside[..., None]) + (base * 0.35 + fresh * 0.65 * k) * inside[..., None]
        h += inside * 0.35
        patched = np.maximum(patched, inside)
        rough += inside * 0.05
        seam = np.maximum(seam, smooth(0.045, 0.02, np.abs(d)))

    # Cracks: wandering lines along and across; some filled with tar.
    from PIL import ImageDraw
    def lines(n, along, width, seed, wander=0.16):
        S = 2
        im = Image.new('L', (W // S, H // S * 3)); g = ImageDraw.Draw(im)
        r = np.random.default_rng(seed)
        def walk(x, y, a, length, wd, depth=0):
            pts = [(x, y)]
            for _ in range(int(length / 0.05)):
                a += r.normal(0, wander) - (a - a0) * 0.07
                x += np.sin(a) * .05; y += np.cos(a) * .05
                pts.append((x, y))
                if depth < 2 and r.random() < 0.02: walk(x, y, a + r.choice([-1, 1]) * r.uniform(.5, 1.2), length * r.uniform(.1, .35), wd * .6, depth + 1)
            g.line([((px + 4) * PX / S, (py + 16) * PX / S) for px, py in pts], fill=255, width=max(1, int(wd * PX / S)))
        for _ in range(n):
            a0 = r.normal(0, .12) if along else np.pi / 2 + r.normal(0, .15)
            walk(r.uniform(-3.4, 3.4) if along else r.uniform(-3.6, -1), r.uniform(0, 16), a0, r.uniform(2, 7) if along else r.uniform(2, 7), width)
        a = np.asarray(im, np.float32) / 255
        a = np.maximum.reduce([a[i * H // S:(i + 1) * H // S] for i in range(3)])
        return np.asarray(Image.fromarray(a).resize((W, H), Image.BILINEAR))
    crack = np.maximum(lines(7, True, .012, 3), lines(6, False, .012, 4))
    tar = np.maximum(lines(3, True, .05, 5, .1), lines(4, False, .05, 6, .1))
    # Crazing: the edges of small cells, where the road has given way.
    pts = rng.uniform(0, 1, (5200, 2)) * (8, 16)
    q = np.stack([xx[::2, ::2].ravel() + 4 + (noise(.12, 21)[::2, ::2].ravel() - .5) * .2, yy[::2, ::2].ravel()], 1) % (8, 16)
    dd, _ = cKDTree(pts, boxsize=(8, 16)).query(q, k=2, workers=-1)
    cell = smooth(.016, .003, (dd[:, 1] - dd[:, 0]).reshape(H // 2, W // 2)).astype(np.float32)
    cell = np.asarray(Image.fromarray(cell).resize((W, H), Image.BILINEAR))
    where = smooth(.70, .84, noise(1.7, 23, 2) + .1 * np.exp(-((np.abs(xx) - 2.6) / .5) ** 2))
    crack = np.maximum(crack, cell * where * (1 - patched * .85) * .9)
    # Potholes, with a ragged, crumbled edge and gravel in the bottom.
    pot = np.zeros((H, W), np.float32)
    for (x, y, r) in [(-2.9, 6.2, .33), (2.75, 3.1, .26), (1.05, 10.2, .22), (-3.2, 14.6, .42)]:
        d = np.hypot(xx - x, ((yy - y + 8) % 16 - 8) * .7) / r + (noise(.18, 27, 3) - .5) * 1.6
        pot = np.maximum(pot, smooth(1.05, .7, d))

    soft = gaussian_filter(crack, 5, mode='wrap')
    base *= (1 - .75 * crack - .3 * np.clip(soft, 0, 1))[..., None]
    tarry = np.maximum(seam, tar) * smooth(.3, .45, noise(.5, 29, 2))
    base = base * (1 - .8 * tarry[..., None]) + .035 * .8 * tarry[..., None]
    grit = tile('asphalt_02', 'Diffuse', 2).mean(2, keepdims=True)
    base = base * (1 - pot[..., None]) + grit * np.array([.95, .86, .74]) * .62 * pot[..., None]
    h -= crack * .5 + pot * 3.2
    h += tarry * .12
    rough = np.clip(rough + pot * .1 + crack * .1, 0, 1) * (1 - tarry) + .42 * tarry

    # Paint: broken white dashes down the middle and a line at each edge, worn away.
    dash = smooth(.075, .066, np.abs(xx)) * smooth(1.55, 1.53, np.abs((yy + 4) % 8 - 4))
    edge = smooth(.06, .052, np.abs(np.abs(xx) - 3.28))
    wear = smooth(.36, .56, noise(.35, 31, 4) * .6 + noise(.05, 33, 2) * .4 + .04 * (grit[..., 0] - .4))
    paint = np.maximum(dash, edge * .92) * wear * (1 - crack) * (1 - pot) * (1 - tarry * .8)
    base = base * (1 - paint[..., None]) + np.array([.78, .77, .72]) * (.8 + .3 * noise(.3, 35, 2))[..., None] * paint[..., None]
    rough = rough * (1 - paint) + .55 * paint
    h += paint * .12

    # The height's own slope, on top of the photographed grain.
    hs = gaussian_filter(h, 1.2, mode='wrap') / 100 * PX
    gx = (np.roll(hs, -1, 1) - np.roll(hs, 1, 1)) / 2
    gy = (np.roll(hs, -1, 0) - np.roll(hs, 1, 0)) / 2
    n = nrm * 2 - 1
    n[..., :2] *= (1 - .6 * tarry - .4 * paint)[..., None]
    n[..., 0] -= np.clip(gx * 1.6, -1, 1)
    n[..., 1] += np.clip(gy * 1.6, -1, 1)
    n /= np.linalg.norm(n, axis=2, keepdims=True)
    height = smooth(-2.0, 1.4, h - .5 * smooth(2.6, 3.6, np.abs(xx)))
    save = lambda a, f: Image.fromarray((np.clip(a, 0, 1) * 255 + .5).astype(np.uint8)).save(f'{OUT}/{f}')
    save(base, 'road_base.png')
    save(n * .5 + .5, 'road_nor.png')
    save(np.stack([height, rough, paint], 2), 'road_orm.png')
    print('road', base.mean(), rough.mean(), height.mean())


def skies():
    import bpy
    dst = f'{HERE}/public/skies'
    os.makedirs(dst, exist_ok=True)
    for name, src in [('day', 'kloofendal_48d_partly_cloudy_puresky'), ('dusk', 'table_mountain_2_puresky'), ('night', 'kloppenheim_07_puresky')]:
        im = bpy.data.images.load(os.path.abspath(f'{SRC}/hdr/{src}_4k.hdr'))
        w, hh = im.size
        a = np.empty(w * hh * 4, np.float32)
        im.pixels.foreach_get(a)
        a = a.reshape(hh, w, 4)[hh // 2:]  # Blender's rows run bottom up
        lum = a[..., :3] @ np.array([.2126, .7152, .0722], np.float32)
        y, x = np.unravel_index(lum.argmax(), lum.shape)
        a = np.roll(a, w // 2 - x, 1)
        # The app draws the disc and lights the scene with its own sun; without the
        # clamp the sky would light everything a second time, and in fireflies.
        lum = np.roll(lum, w // 2 - x, 1)
        a[..., :3] *= np.minimum(1, 40 / np.maximum(lum, 1e-6))[..., None]
        out = bpy.data.images.new(name, w, hh // 2, float_buffer=True, alpha=False)
        out.pixels.foreach_set(a.ravel())
        sc = bpy.context.scene
        s = sc.render.image_settings
        s.file_format = 'OPEN_EXR'
        s.color_mode, s.color_depth, s.exr_codec = 'RGB', '16', 'DWAA'
        sc.view_settings.view_transform = 'Raw'
        out.save_render(f'{dst}/trassa-{name}.exr', scene=sc)
        print(name, src, 'elevation %.1f deg' % ((y + .5) / (hh // 2) * 90), os.path.getsize(f'{dst}/trassa-{name}.exr') / 1e6, 'MB')


if 'road' in DO: road()
if 'skies' in DO: skies()
