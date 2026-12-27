"""
Build Tropis in Blender: tropical Soviet Jakarta, two in the morning.

    python tools/fetch-polyhaven.py <polyhaven dir> --soviet
    python tools/build-tropis.py <polyhaven dir> <work dir> [--quick] [--font <ttf>]
    node tools/prep-tropis.mjs <work dir>

Runs with Blender as a Python module (pip install bpy, Python 3.13), on the
builders of tools/build-soviet.py and tools/build-trassa.py. A composite
night, not a map; everything here is made from code:

  Terminal  three platforms of a city bus terminal under slab canopies on
            round columns, tube lights beneath (Tube), fascia bands and
            hanging route signs in formal Indonesian; at its end the
            terminal building, TERMINAL BLOK M in neon (Neon_0..), the
            ticket windows lit (Loket)
  Bus_A/B   old city minibuses, boxy, faded liveries, windows lit room by
            room (BusWin), destination boards (Dest), head and tail lamps
  Gerobak_0..3  food carts: painted wooden body, a glass case lit inside
            (CartLamp), a tarp roof, the dish painted on the side
  Ruko      a row of shophouses: rolling shutters down, upper windows
            (Window cells, as the blocks'), balconies, shop signs as
            lightboxes (Lightbox), AC units and water tanks on the roofs
  Halte     a bus shelter at the kerb
  Tugu      a roundabout's monument in the Soviet manner: a farmer-soldier
            in a caping hat, a rifle on his back, and a mother offering a
            bowl of rice, in bronze, on a stepped pedestal; uplights
  Stadion   in the distance, a stadium under a great ring roof of radial
            steel, its floodlights along the ring (Flood)

Writes <work dir>/tropis-raw.glb.
"""
import math
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
SV = os.path.join(HERE, 'build-soviet.py')
src = open(SV).read()
__file__ = SV
exec(compile(src[:src.rindex('# -------------------------------------------------------------------- Main')], SV, 'exec'))
__file__ = os.path.join(HERE, 'build-tropis.py')
FONT = args[args.index('--font') + 1] if '--font' in args else '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'

def tmats():
    p = lambda name, n, **k: material(name, **ph(n, vcol=True, **k))
    return {m.name: m for m in [
        p('Canopy', 'dirty_concrete', color=(.62, .6, .55)),
        p('Column', 'concrete_wall_008', color=(.66, .64, .6)),
        material('Fascia', color=(.08, .32, .22), rough=.5, vcol=True),
        material('SignBoard', color=(.82, .84, .86), rough=.4),
        material('SignText', color=(.03, .12, .3), rough=.4),
        material('SignRed', color=(.6, .04, .04), rough=.4),
        material('Tube', color=(.8, .9, .85), rough=.3, emit=(.8, .95, .85)),
        material('Loket', color=(.2, .18, .12), rough=.2, emit=(1, .75, .4)),
        material('Neon', color=(1, .2, .15), rough=.3, emit=(1, .2, .15)),
        material('BusOrange', color=(.75, .28, .06), rough=.42, vcol=True),
        material('BusBlue', color=(.08, .2, .45), rough=.42, vcol=True),
        material('BusGreen', color=(.1, .38, .2), rough=.42, vcol=True),
        material('BusWhite', color=(.78, .78, .72), rough=.42, vcol=True),
        material('BusWin', color=(.02, .02, .02), rough=.1, emit=(1, .9, .7)),
        material('Dest', color=(.02, .02, .02), rough=.3, emit=(1, .6, .1)),
        material('Headlamp', color=(.9, .9, .85), rough=.1, emit=(1, .95, .85)),
        material('Taillamp', color=(.5, .02, .02), rough=.2, emit=(1, .05, .02)),
        material('Rubber', color=(.03, .03, .03), rough=.8),
        p('CartWood', 'ash_veneer', color=(.3, .45, .55)),
        material('CartLamp', color=(.3, .25, .15), rough=.1, emit=(1, .78, .45)),
        material('Tarp', color=(.08, .28, .55), rough=.6),
        material('TarpRed', color=(.55, .08, .06), rough=.6),
        p('Shutter', 'painted_metal_shutter', color=(.6, .62, .62)),
        p('RukoWall', 'painted_plaster_wall', color=(.8, .74, .62)),
        material('Lightbox', color=(.9, .9, .85), rough=.3, emit=(1, 1, 1)),
        material('AC', color=(.72, .72, .7), rough=.5),
        material('Toren', color=(.85, .45, .1), rough=.5),
        p('Granite', 'granite_wall', color=(.55, .52, .5)),
        material('Bronze', color=(.1, .1, .065), rough=.5, metal=.7, vcol=True),  # old, dark, a little green
        material('Uplight', color=(.2, .2, .2), rough=.2, emit=(1, .85, .6)),
        p('StadConcrete', 'dirty_concrete', color=(.55, .53, .5)),
        p('Tiles', 'floor_tiles_09', color=(.6, .56, .5)),
        material('Chrome', color=(.75, .75, .75), rough=.2, metal=1),
        # Jakarta's house paints, and the laundry.
        *[p(f'Paint{n}', 'painted_plaster_wall', color=c) for n, c in (('Mint', (.55, .78, .66)), ('Pink', (.86, .6, .62)), ('Butter', (.9, .82, .5)),
                                                                       ('Sky', (.55, .7, .86)), ('Salmon', (.9, .58, .45)), ('Cream', (.85, .8, .7)))],
        *[material(f'Laundry{k}', color=c, rough=.8) for k, c in enumerate(((.7, .1, .1), (.1, .3, .7), (.85, .85, .8), (.9, .7, .1), (.2, .5, .3)))],
        p('PalmBark', 'bark_brown_02' if os.path.exists(f'{PH}/tex/bark_brown_02_Diffuse_1k.jpg') else 'dirty_concrete', color=(.55, .5, .42)),
        material('Frond', color=(.12, .22, .06), rough=.55, vcol=True),
        material('Coconut', color=(.22, .2, .08), rough=.6),
        p('Grass', 'sparse_grass', color=(.35, .45, .3)),
        material('RoofSteel', color=(.32, .34, .36), rough=.4, metal=.7),
        material('Flood', color=(.9, .95, 1), rough=.2, emit=(.9, .95, 1)),
    ]}

def sign_atlas():
    """Window-room textures are drawn() by Trassa; this is nothing more: signs are meshes."""

drawn(); dk_mosaic()
M = soviet_mats(); M.update(tmats())
mats = list(M.values())
rnd.seed(42)

def label(o, s, size, mat, loc, rz=0.0, depth=.01, outline=False, name=None):
    return text(s, size, depth, mat, o, loc, rot=(math.pi / 2, 0, rz), outline=outline, bevel=.03 if outline else 0., name=name)

# --------------------------------------------------------------- Terminal

ROUTES = ['JALUR 1  ·  TUJUAN KOTA', 'JALUR 2  ·  TUJUAN LEBAK BULUS', 'JALUR 3  ·  TUJUAN PASAR MINGGU']
NOTICES = ['HARAP TERTIB DAN ANTRE', 'DILARANG MEROKOK DI AREA TERMINAL', 'PERHATIKAN BARANG BAWAAN ANDA', 'BERSAMA KITA WUJUDKAN TERTIB BERLALU LINTAS']

def terminal():
    B = CBuild('Terminal', mats); L = 64.0
    for k, y in enumerate((-20.0, -10.0, 0.0)):
        # The platform: a kerbed island, tiled.
        B.box((-L / 2, y - 1.8, 0), (L / 2, y + 1.8, .24), 'Concrete', 2, .7, skip='T')
        B.quad((-L / 2, y - 1.8, .24), (L / 2, y - 1.8, .24), (L / 2, y + 1.8, .24), (-L / 2, y + 1.8, .24), 'Tiles', 1.2, .85)
        B.box((-L / 2, y - 1.85, 0), (L / 2, y - 1.75, .26), 'Paint', 1, .6)  # the yellow-and-black kerb is painted in the app? here, white
        # Columns and the slab canopy, a fascia round its edge.
        for i in range(9):
            x = -L / 2 + 4 + i * 7.0
            B.tube([(x, y, .24), (x, y, 5.2)], [.3, .26], 'Column', 16, 1.5, .85)
            B.box((x - .5, y - .5, 4.9), (x + .5, y + .5, 5.25), 'Column', 1, .8)
        B.box((-L / 2 - 1, y - 3.6, 5.25), (L / 2 + 1, y + 3.6, 5.6), 'Canopy', 3, .8)
        for s in (-1, 1): B.box((-L / 2 - 1.05, y + s * 3.6 - .05, 5.0), (L / 2 + 1.05, y + s * 3.6 + .05, 5.75), 'Fascia', 2, .9)
        # Tube lights under the slab, cell-coded so the app can make some flicker.
        for i in range(17):
            x = -L / 2 + 1.5 + i * 3.8
            for s in (-1, 1):
                yy = y + s * 1.9
                B.box((x - .65, yy - .07, 5.13), (x + .65, yy + .07, 5.25), 'Paint', .5, .8)
                B.quad((x - .62, yy + .05, 5.125), (x + .62, yy + .05, 5.125), (x + .62, yy - .05, 5.125), (x - .62, yy - .05, 5.125), 'Tube', uv=[(0, 0), (1, 0), (1, 1), (0, 1)], cell=((i + .5) / 17, (k * 2 + (s > 0) + .5) / 6))
        # Hanging route sign mid-platform, both faces.
        for xs in (-14.0, 14.0):
            B.box((xs - 2.6, y - .04, 3.7), (xs + 2.6, y + .04, 4.3), 'SignBoard', 1, .95)
            for c in (-.4, .4): B.tube([(xs + c * 5, y, 4.3), (xs + c * 5, y, 5.25)], [.012] * 2, 'Chrome', 4)
        B.box((-L / 2 + 1, y - .05, 2.0), (-L / 2 + 1.1, y + .05, 2.9), 'Chrome', 1, .7)
    o = B.done()
    for k, y in enumerate((-20.0, -10.0, 0.0)):
        for xs in (-14.0, 14.0):
            for side, ry in ((-1, 0.0), (1, math.pi)):
                label(o, ROUTES[k], .2, 'SignText', (xs, y + side * .05, 3.92), rz=ry)
        # The fascia's notices, along the platform side.
        label(o, NOTICES[k % 4], .32, 'Paint', (0, y - 3.66, 5.3))
        label(o, NOTICES[(k + 1) % 4], .32, 'Paint', (0, y + 3.66, 5.3), rz=math.pi)
    # The terminal building at the west end.
    T = CBuild('TerminalHall', mats); x0 = -L / 2 - 16
    T.box((x0, -24, 0), (x0 + 14, 4, 8.2), 'Concrete', 2.5, .8, skip='')
    W = Wall(T, (x0 + 14, 4, 0), (0, -1, 0), (1, 0, 0))  # its east face, to the platforms
    for i in range(6):
        u = 1.5 + i * 4.3
        W.rect(u, .6, u + 2.4, 2.4, 'Loket', .02, uv=[(0, 0), (1, 0), (1, 1), (0, 1)])
        W.bar(u - .1, 2.4, u + 2.5, 2.6, 0, .6, 'Canopy', 1, .8)
        W.rect(u, 5.5, u + 2.4, 6.6, 'WindowGlass', .01, 1.3)
    W.bar(-1, 6.9, 29, 8.2, 0, .3, 'Fascia', 2, .9)
    W.bar(5.5, 3.95, 22.5, 5.3, 0, .12, 'Fascia', 2, .5)  # the neon's backboard
    o2 = T.done(); o2.parent = o
    word = 'TERMINAL BLOK M'; k = 0
    for i, ch in enumerate(word):
        if ch == ' ': continue
        # Facing the platforms (+x), reading left to right from them.
        label(o2, ch, 1.0, 'Neon', (x0 + 14.35, -10 + (i - (len(word) - 1) / 2) * .85, 4.15), rz=math.pi / 2, outline=True, name=f'Neon_{k}'); k += 1
    label(o2, 'PEMERINTAH PROVINSI DKI JAKARTA  ·  DINAS PERHUBUNGAN', .26, 'Paint', (x0 + 14.33, -10, 7.45), rz=math.pi / 2)
    for i in range(6): label(o2, f'LOKET {i + 1}', .2, 'Paint', (x0 + 14.63, 4 - (1.5 + i * 4.3 + 1.2), 2.5), rz=math.pi / 2)
    return o

# -------------------------------------------------------------------- Bus

def bus(name, body, band, dest):
    """A city minibus, 8.6 m: nose to -x. Windows down both sides, lit."""
    B = CBuild(name, mats); L, Wd, H = 8.6, 2.3, 2.9
    x0 = -L / 2
    B.box((x0 + .2, -Wd / 2, .45), (-x0, Wd / 2, 1.2), body, 1, .85)
    B.box((x0 + .2, -Wd / 2, 1.2), (-x0, Wd / 2, 1.38), band, 1, .9)
    B.box((x0 + .2, -Wd / 2, 2.35), (-x0, Wd / 2, H), body, 1, .85)
    B.box((x0, -Wd / 2 + .05, .45), (x0 + .25, Wd / 2 - .05, 2.85), body, 1, .8)  # the nose
    for s, sgn in ((-Wd / 2, -1), (Wd / 2, 1)):
        n = 7
        for i in range(n):
            u = x0 + 1.4 + i * (L - 1.9) / n
            P = lambda x, z, d=0: Vector((x, s + sgn * d, z))
            q = [P(u + .05, 1.42), P(u + (L - 1.9) / n - .05, 1.42), P(u + (L - 1.9) / n - .05, 2.3), P(u + .05, 2.3)]
            B.quad(*(q if sgn > 0 else q[::-1]), 'BusWin', uv=[(0, 0), (1, 0), (1, 1), (0, 1)], cell=((i + .5) / n, .5 + sgn * .25))
            B.box((u - .03, s - .02, 1.38), (u + .03, s + .02, 2.35), 'Chrome', .3, .7)
        if sgn < 0:  # the door, open
            B.box((x0 + .3, s - .03, .45), (x0 + 1.25, s + .01, 2.3), 'Interior', 1, .5)
    # Windscreen, lamps, the destination board.
    B.quad((x0 - .01, Wd / 2 - .1, 1.4), (x0 - .01, -Wd / 2 + .1, 1.4), (x0 - .01, -Wd / 2 + .1, 2.3), (x0 - .01, Wd / 2 - .1, 2.3), 'WindowGlass', 1.3)
    B.quad((x0 - .02, Wd / 2 - .25, 2.42), (x0 - .02, -Wd / 2 + .25, 2.42), (x0 - .02, -Wd / 2 + .25, 2.75), (x0 - .02, Wd / 2 - .25, 2.75), 'Dest', uv=[(0, 0), (1, 0), (1, 1), (0, 1)], cell=(.5, .5))
    for y in (-.8, .8):
        B.box((x0 - .04, y - .14, .7), (x0 + .02, y + .14, .88), 'Headlamp', .3, 1)
        B.box((-x0 - .02, y - .12, .7), (-x0 + .04, y + .12, .9), 'Taillamp', .3, 1)
    B.box((x0 - .08, -Wd / 2, .3), (x0 + .1, Wd / 2, .55), 'Chrome', .5, .7)  # bumper
    for x in (x0 + 1.5, -x0 - 1.6):
        for y in (-Wd / 2 + .02, Wd / 2 - .02):
            B.tube([(x, y - .16 * (1 if y > 0 else -1), .48), (x, y + .02 * (1 if y > 0 else -1), .48)], [.48, .48], 'Rubber', 18, cap=True)
            B.tube([(x, y + .025 * (1 if y > 0 else -1), .48), (x, y + .035 * (1 if y > 0 else -1), .48)], [.25, .25], 'Chrome', 12, cap=True)
    o = B.done()
    label(o, dest, .13, 'Dest', (x0 - .03, 0, 2.53), rz=-math.pi / 2, name=f'{name}_dest')
    return o

# --------------------------------------------------------------- Gerobak

def gerobak(k, dish):
    B = CBuild(f'Gerobak_{k}', mats)
    B.box((-.9, -.4, .45), (.9, .4, 1.0), 'CartWood', 1, rnd.uniform(.7, 1))
    B.box((-.9, -.4, 1.0), (.3, .4, 1.55), 'WindowGlass', 1, .9)
    B.quad((-.88, -.405, 1.02), (.28, -.405, 1.02), (.28, -.405, 1.53), (-.88, -.405, 1.53), 'CartLamp', uv=[(0, 0), (1, 0), (1, 1), (0, 1)], cell=(k / 4 + .1, .5))
    B.box((.3, -.4, 1.0), (.9, .4, 1.05), 'CartWood', 1, .8)
    for x in (-.85, .85): B.tube([(x, 0, 1.05), (x, 0, 2.1)], [.025] * 2, 'Chrome', 6)
    mat = 'Tarp' if k % 2 else 'TarpRed'
    B.quad((-1.15, -.75, 2.2), (1.15, -.75, 2.2), (1.15, .6, 2.05), (-1.15, .6, 2.05), mat, 1, .9)
    B.quad((-1.15, .6, 2.05), (1.15, .6, 2.05), (1.15, -.75, 2.2), (-1.15, -.75, 2.2), mat, 1, .7)
    for x in (-.6, .6): B.tube([(x, -.42, .35), (x, .42, .35)], [.3, .3], 'Rubber', 14, cap=True)
    o = B.done()
    label(o, dish, .17, 'Paint', (0, -.41, .72))
    return o

# ------------------------------------------------------------------ Ruko

PAINTS = ['PaintMint', 'PaintPink', 'PaintButter', 'PaintSky', 'PaintSalmon', 'PaintCream']

def holed(W, u0, u1, z0, z1, wins, mat, tone, scale=2.):
    """A wall from u0 to u1, z0 to z1, open where the windows are (u0, z0, u1, z1 each)."""
    if not wins:
        W.rect(u0, z0, u1, z1, mat, 0, scale, tone); return
    h0 = min(w[1] for w in wins); h1 = max(w[3] for w in wins)
    W.rect(u0, z0, u1, h0, mat, 0, scale, tone); W.rect(u0, h1, u1, z1, mat, 0, scale, tone)
    x = u0
    for a, b, c, d in sorted(wins):
        W.rect(x, h0, a, h1, mat, 0, scale, tone)
        W.rect(a, h0, c, b, mat, 0, scale, tone); W.rect(a, d, c, h1, mat, 0, scale, tone)
        x = c
    W.rect(x, h0, u1, h1, mat, 0, scale, tone)

def laundry(B, W, u0, u1, z):
    """A line across a balcony, clothes on it."""
    B.tube([tuple(W.P(u0, z, .9)), tuple(W.P(u1, z, .9))], [.006, .006], 'Chrome', 3)
    u = u0 + .1
    while u < u1 - .4:
        w, h = rnd.uniform(.25, .55), rnd.uniform(.35, .8); m = f'Laundry{rnd.randrange(5)}'
        a, b, c, d = W.P(u, z - h, .9), W.P(u + w, z - h, .9), W.P(u + w, z, .9), W.P(u, z, .9)
        B.quad(a, b, c, d, m, 1, rnd.uniform(.7, 1)); B.quad(d, c, b, a, m, 1, .6)
        u += w + rnd.uniform(.05, .3)

def kampung(name, n, seed):
    """A packed row of narrow houses facing -y: each its own width, height and paint."""
    rr = __import__('random').Random(seed)
    B = CBuild(name, mats)
    ws = [rr.uniform(3.4, 5.4) for _ in range(n)]; L = sum(ws); u = -L / 2
    fl = [rr.choice((2, 2, 3, 3, 3, 4, 4, 5)) for _ in range(n)]; F = max(fl)
    for i, w in enumerate(ws):
        paint = rr.choice(PAINTS); tone = rr.uniform(.6, 1.0); g0, st = 3.4, 3.0
        H = g0 + (fl[i] - 1) * st; d = rr.uniform(9, 14)
        W = Wall(B, (u, 0, 0), (1, 0, 0), (0, -1, 0))
        # The ground floor: a shutter, a door and a window, or an open warung, lit.
        kind = rr.random()
        if kind < .45:
            W.rect(.2, 0, w - .2, 2.9, 'Shutter', -.12, 1.2, rr.uniform(.5, 1)); W.rect(.2, 2.9, w - .2, g0, paint, 0, 2, tone)
            W.rect(0, 0, .2, g0, paint, 0, 2, tone); W.rect(w - .2, 0, w, g0, paint, 0, 2, tone)
        elif kind < .8:
            win = (1.6, 1.0, min(w - .4, 2.9), 2.3)
            holed(W, 0, w, 0, g0, [(.4, 0, 1.3, 2.3), win], paint, tone)
            W.rect(.4, 0, 1.3, 2.3, 'Interior', -.15)
            cwin(W, *win, ((i + .7) / n, .5 / F))
        else:
            holed(W, 0, w, 0, g0, [(.3, .1, w - .3, 2.8)], paint, tone)
            W.rect(.3, .1, w - .3, 2.8, 'Loket', -.6, uv=[(0, 0), (1, 0), (1, 1), (0, 1)])
            W.bar(-.2, 2.8, w + .2, 2.95, 0, 1.1, 'Rusty', 1, .8)  # a tin awning
        # The floors above: windows (lit by the app), some with a balcony and laundry.
        for f in range(1, fl[i]):
            z = g0 + (f - 1) * st
            nw = 2 if w > 4.2 else 1
            wins = [(.5 + c * (w - 1) / nw + .15, z + .9, .5 + (c + 1) * (w - 1) / nw - .15, z + 2.4) for c in range(nw)]
            holed(W, 0, w, z, z + st, wins, paint, tone)
            for c, win in enumerate(wins): cwin(W, *win, ((i + (c + .5) / nw) / n, (f + .5) / F))
            if rr.random() < .45:
                W.bar(0, z - .05, w, z + .12, 0, 1.0, 'Concrete', 1, .7)
                W.bar(0, z + .95, w, z + 1.0, .95, 1.0, 'Rusty', 1, .5)
                for k in range(int(w / .5) + 1): W.bar(k * .5, z + .12, k * .5 + .03, z + .95, .96, .99, 'Rusty', 1, .5)
                if rr.random() < .6: laundry(B, W, .2, w - .2, z + 2.2)
        B.box((u, 0, 0), (u + w, d, H), paint, 3, tone * .8, skip='S')
        W.bar(-.02, H, w + .02, H + .6, 0, .12, paint, 2, tone * .8)
        # The roof: a tin shack, a tank, an AC unit, an aerial.
        if rr.random() < .35: B.box((u + .4, d * .45, H), (u + w - .4, d - .4, H + 2.3), 'Rusty', 1.5, rr.uniform(.5, .9))
        if rr.random() < .55: B.tube([(u + w * .6, d * .3, H), (u + w * .6, d * .3, H + 1.3)], [.5, .5], 'Toren', 16, cap=True)
        if rr.random() < .5: B.box((u + .5, .8, H), (u + 1.3, 1.4, H + .55), 'AC', .5, .8)
        if rr.random() < .4: B.tube([(u + w * .3, d * .6, H), (u + w * .3, d * .6, H + 4)], [.02, .02], 'Chrome', 4)
        u += w
    return B.done()

def rusun(name, floors, units, seed, blok):
    """A rumah susun: open corridors along the front, doors and windows behind, a stair core of slot windows."""
    rr = __import__('random').Random(seed)
    B = CBuild(name, mats); uw, st, d, cor = 4.2, 2.9, 12.0, 1.7
    L = units * uw; x0 = -L / 2; paint = rr.choice(('PaintCream', 'PaintSky', 'PaintMint')); H = floors * st
    W = Wall(B, (x0, cor, 0), (1, 0, 0), (0, -1, 0))  # the inner wall, behind the corridor
    for f in range(floors):
        z = f * st
        wins = []
        for k in range(units):
            u = k * uw
            wins += [(u + .4, z, u + 1.3, z + 2.1), (u + 1.8, z + .9, u + 3.6, z + 2.2)]
        holed(W, 0, L, z, z + st, wins, paint, rr.uniform(.7, .95))
        for k in range(units):
            u = k * uw
            W.rect(u + .4, z, u + 1.3, z + 2.1, 'Interior', -.1)
            cwin(W, u + 1.8, z + .9, u + 3.6, z + 2.2, ((k + .5) / units, (f + .5) / floors))
        if f:
            # The corridor's slab edge and parapet, and laundry hung over it.
            B.box((x0, -.15, z - .2), (x0 + L, cor, z), 'Concrete', 2, .7)
            B.box((x0, -.15, z), (x0 + L, -.05, z + 1.0), paint, 2, .75)
            Wp = Wall(B, (x0, -.15, 0), (1, 0, 0), (0, -1, 0))
            for k in range(units):
                if rr.random() < .5: laundry(B, Wp, k * uw + .3, k * uw + uw - .3, z + 1.0 + .1)
    for x in range(units + 1): B.box((x0 + x * uw - .15, -.15, 0), (x0 + x * uw + .15, cor, H), 'Concrete', 2, .75)
    B.box((x0 - .3, -.15, H), (x0 + L + .3, d, H + .4), 'Concrete', 2, .7)
    B.box((x0, cor, 0), (x0 + L, d, H), paint, 3, .7, skip='S')
    # The stair core at the east end: slot windows, cold tubes behind them.
    S = Wall(B, (x0 + L, -1, 0), (1, 0, 0), (0, -1, 0))
    B.box((x0 + L, -1, 0), (x0 + L + 3.6, d - 2, H + 2), paint, 3, .65, skip='S')
    slots = [(1.4, f * st + .6, 2.2, f * st + 2.4) for f in range(floors)]
    for f, sl in enumerate(slots):
        holed(S, 0, 3.6, f * st, (f + 1) * st, [sl], paint, .65)
        cwin(S, *sl, (.5, 2 + (f + .5) / floors), stair=True)
    S.rect(0, H, 3.6, H + 2, paint, 0, 2, .65)
    for k in range(3): B.tube([(x0 + 4 + k * 6, d * .5, H + .4), (x0 + 4 + k * 6, d * .5, H + 2.2)], [.9, .9], 'Toren', 18, cap=True)
    o = B.done()
    label(o, f'RUMAH SUSUN SEDERHANA  ·  BLOK {blok}', .7, 'Paint', (x0 + L * .5, -.2, H - 1.2))
    return o

SHOPS = ['APOTIK SEHAT', 'TOKO BESI SUMBER MAKMUR', 'BENGKEL MOTOR JAYA', 'FOTOKOPI & ATK', 'WARTEL', 'PANGKAS RAMBUT', 'RUMAH MAKAN PADANG',
         'TOKO EMAS', 'KANTOR NOTARIS', 'SERVIS ELEKTRONIK', 'TOKO KELONTONG', 'PERCETAKAN', 'TOKO OBAT CINA', 'WARUNG KOPI', 'KURSUS MENJAHIT', 'TOKO SEPATU']

def ruko(n=16):
    """A row of shophouses facing -y; units 4.5 m, three storeys."""
    B = CBuild('Ruko', mats); w, H = 4.5, 11.0; L = n * w; x0 = -L / 2
    signs = []
    for i in range(n):
        u = x0 + i * w; tone = rnd.uniform(.7, 1.0)
        W = Wall(B, (u, 0, 0), (1, 0, 0), (0, -1, 0))
        W.rect(0, 0, .25, H, 'RukoWall', 0, 2, tone); W.rect(w - .25, 0, w, H, 'RukoWall', 0, 2, tone)
        W.rect(.25, 0, w - .25, 3.2, 'Shutter', -.15, 1.2, rnd.uniform(.6, 1.0))
        W.bar(.25, 3.2, w - .25, 3.4, -.15, 0, 'RukoWall', 2, tone * .8)
        W.rect(.25, 3.4, w - .25, 4.4, 'Lightbox', .12, uv=[(0, 0), (1, 0), (1, 1), (0, 1)])
        W.bar(.2, 3.35, w - .2, 4.45, 0, .1, 'Paint', 1, .5)
        signs.append((u + w / 2, SHOPS[i % len(SHOPS)]))
        for f in (1, 2):
            z = 4.4 + (f - 1) * 3.3
            wins = [(.6 + c * 1.9, z + .9, .6 + c * 1.9 + 1.3, z + 2.6) for c in range(2)]
            holed(W, .25, w - .25, z, z + 3.3, wins, 'RukoWall', tone)
            for c, win in enumerate(wins): cwin(W, *win, ((i * 2 + c + .5) / (n * 2), (f - .5) / 2))
            W.bar(.25, z + .1, w - .25, z + .9, -.0, .6, 'Rusty', 1, .7) if f == 1 else None
        W.bar(0, H, w, H + .5, -.05, .1, 'RukoWall', 2, tone * .8)
        B.box((u + .3, .3, 0), (u + w - .3, 12, H), 'RukoWall', 3, tone * .75, skip='S')
        if rnd.random() < .7: B.box((u + 1, .5, H + .5), (u + 1.9, 1.2, H + 1.1), 'AC', .5, .8)
        if rnd.random() < .6: B.tube([(u + 3.2, 3, H + .5), (u + 3.2, 3, H + 1.8)], [.55, .55], 'Toren', 20, cap=True)
    o = B.done()
    for x, t in signs: label(o, t, .32 if len(t) < 16 else .24, 'SignText', (x, -.13, 3.75))
    return o

def halte():
    B = CBuild('Halte', mats)
    B.box((-3.2, -.9, 0), (3.2, .9, .2), 'Concrete', 2, .7)
    for x in (-3.0, 3.0): B.tube([(x, .7, .2), (x, .7, 2.7)], [.06] * 2, 'Chrome', 8)
    B.box((-3.4, -1.2, 2.7), (3.4, 1.0, 2.85), 'Fascia', 2, .9)
    B.box((-3.0, .65, .2), (3.0, .75, 2.4), 'WindowGlass', 1.3, .9)
    B.box((-2.2, .2, .45), (2.2, .6, .5), 'Chrome', .5, .8)
    o = B.done()
    label(o, 'HALTE', .3, 'Paint', (0, -1.21, 2.72))
    return o

# ------------------------------------------------------------------ Tugu

def figure(name, pose):
    """A statue's body grown from a posed skeleton with the Skin modifier."""
    J, E, R = pose
    me = bpy.data.meshes.new(name); names = list(J)
    me.from_pydata([J[n] for n in names], [(names.index(a), names.index(b)) for a, b in E], [])
    o = bpy.data.objects.new(name, me); sc.collection.objects.link(o)
    sk = o.modifiers.new('skin', 'SKIN'); sk.branch_smoothing = .7
    for i, n in enumerate(names):
        v = me.skin_vertices[0].data[i]; v.radius = R.get(n, (.05, .05)); v.use_root = n == 'pelvis'
    ss = o.modifiers.new('sub', 'SUBSURF'); ss.levels = 2
    active(o); bpy.ops.object.modifier_apply(modifier='skin'); bpy.ops.object.modifier_apply(modifier='sub')
    me.materials.append(M['Bronze']); me.uv_layers.new(name='UVMap')
    me.polygons.foreach_set('use_smooth', [True] * len(me.polygons))
    c = me.color_attributes.new('Col', 'FLOAT_COLOR', 'CORNER'); cc = np.ones((len(me.loops), 4), np.float32)
    z = np.array([me.vertices[l.vertex_index].co.z for l in me.loops]); cc[:, :3] = (.65 + .35 * (z - z.min()) / max(np.ptp(z), 1e-3))[:, None]
    c.data.foreach_set('color', cc.ravel())
    return o

def farmer(s=3.9):
    """Striding, the right fist up; a rifle slung; the caping hat after."""
    J = {'pelvis': (0, 0, 1.0), 'spine': (0, -.02, 1.2), 'chest': (0, -.03, 1.42), 'neck': (0, -.04, 1.58), 'head': (0, -.05, 1.72), 'top': (0, -.05, 1.82),
         'shL': (.2, -.03, 1.5), 'elL': (.3, .05, 1.25), 'haL': (.32, .02, 1.02), 'shR': (-.2, -.03, 1.5), 'elR': (-.33, -.12, 1.72), 'haR': (-.36, -.2, 1.98),
         'hipL': (.1, 0, .96), 'knL': (.13, -.22, .55), 'anL': (.12, -.32, .1), 'toL': (.12, -.46, .04), 'hipR': (-.1, 0, .96), 'knR': (-.11, .12, .52), 'anR': (-.12, .3, .12), 'toR': (-.12, .18, .03)}
    E = [('pelvis', 'spine'), ('spine', 'chest'), ('chest', 'neck'), ('neck', 'head'), ('head', 'top'), ('chest', 'shL'), ('shL', 'elL'), ('elL', 'haL'), ('chest', 'shR'), ('shR', 'elR'), ('elR', 'haR'),
         ('pelvis', 'hipL'), ('hipL', 'knL'), ('knL', 'anL'), ('anL', 'toL'), ('pelvis', 'hipR'), ('hipR', 'knR'), ('knR', 'anR'), ('anR', 'toR')]
    R = {'pelvis': (.17, .12), 'spine': (.15, .11), 'chest': (.19, .13), 'neck': (.06, .06), 'head': (.1, .11), 'top': (.08, .08), 'shL': (.07, .07), 'shR': (.07, .07), 'elL': (.05, .05), 'elR': (.05, .05),
         'haL': (.055, .045), 'haR': (.065, .06), 'hipL': (.1, .1), 'hipR': (.1, .1), 'knL': (.07, .07), 'knR': (.07, .07), 'anL': (.05, .05), 'anR': (.05, .05), 'toL': (.05, .03), 'toR': (.05, .03)}
    J = {k: tuple(c * s for c in v) for k, v in J.items()}; R = {k: (a * s, b * s) for k, (a, b) in R.items()}
    o = figure('Farmer', (J, E, R))
    # The caping: a wide shallow cone on the head; the rifle across the back.
    bpy.ops.mesh.primitive_cone_add(vertices=40, radius1=.33 * s, radius2=.02 * s, depth=.17 * s, location=(0, -.05 * s, 1.86 * s))
    hat = bpy.context.object; hat.data.materials.append(M['Bronze'])
    bpy.ops.mesh.primitive_cylinder_add(vertices=10, radius=.025 * s, depth=1.15 * s, location=(.05 * s, .14 * s, 1.3 * s), rotation=(0, .7, 0))
    rifle = bpy.context.object; rifle.data.materials.append(M['Bronze'])
    for x in (hat, rifle):
        x.data.uv_layers.new(name='UVMap'); c = x.data.color_attributes.new('Col', 'FLOAT_COLOR', 'CORNER'); c.data.foreach_set('color', np.ones(len(x.data.loops) * 4, np.float32))
    active(o, [hat, rifle]); bpy.ops.object.join()
    return bpy.context.object

def mother(s=3.5):
    """Kneeling on one knee, offering a bowl up in both hands."""
    J = {'pelvis': (0, 0, .62), 'spine': (0, -.03, .82), 'chest': (0, -.06, 1.02), 'neck': (0, -.08, 1.16), 'head': (0, -.1, 1.29), 'top': (0, -.1, 1.38),
         'shL': (.17, -.06, 1.08), 'elL': (.2, -.22, 1.0), 'haL': (.07, -.36, 1.14), 'shR': (-.17, -.06, 1.08), 'elR': (-.2, -.22, 1.0), 'haR': (-.07, -.36, 1.14),
         'hipL': (.09, 0, .6), 'knL': (.1, -.36, .45), 'anL': (.1, -.36, .05), 'hipR': (-.09, 0, .6), 'knR': (-.1, -.05, .05), 'anR': (-.1, .32, .07)}
    E = [('pelvis', 'spine'), ('spine', 'chest'), ('chest', 'neck'), ('neck', 'head'), ('head', 'top'), ('chest', 'shL'), ('shL', 'elL'), ('elL', 'haL'), ('chest', 'shR'), ('shR', 'elR'), ('elR', 'haR'),
         ('pelvis', 'hipL'), ('hipL', 'knL'), ('knL', 'anL'), ('pelvis', 'hipR'), ('hipR', 'knR'), ('knR', 'anR')]
    R = {'pelvis': (.2, .16), 'spine': (.13, .1), 'chest': (.15, .11), 'neck': (.05, .05), 'head': (.09, .1), 'top': (.09, .08), 'shL': (.06, .06), 'shR': (.06, .06), 'elL': (.045, .045), 'elR': (.045, .045),
         'haL': (.05, .04), 'haR': (.05, .04), 'hipL': (.12, .12), 'hipR': (.12, .12), 'knL': (.08, .08), 'knR': (.1, .08), 'anL': (.06, .05), 'anR': (.06, .05)}
    J = {k: tuple(c * s for c in v) for k, v in J.items()}; R = {k: (a * s, b * s) for k, (a, b) in R.items()}
    o = figure('Mother', (J, E, R))
    bpy.ops.mesh.primitive_uv_sphere_add(radius=.11 * s, location=(0, -.38 * s, 1.2 * s)); bowl = bpy.context.object; bowl.scale.z = .45; bowl.data.materials.append(M['Bronze'])
    bowl.data.uv_layers.new(name='UVMap'); c = bowl.data.color_attributes.new('Col', 'FLOAT_COLOR', 'CORNER'); c.data.foreach_set('color', np.ones(len(bowl.data.loops) * 4, np.float32))
    active(o, [bowl]); bpy.ops.object.transform_apply(location=True, rotation=True, scale=True); bpy.ops.object.join()
    return bpy.context.object

def tugu():
    B = CBuild('Tugu', mats)
    # The roundabout's garden kerb, then the stepped pedestal.
    for k in range(48):
        a0, a1 = k / 48 * 2 * math.pi, (k + 1) / 48 * 2 * math.pi
        for r0, r1, z, mat in ((9.5, 9.8, .3, 'Concrete'), (0, 9.5, .25, 'Grass' if 'Grass' in M else 'Concrete')):
            B.quad((r0 * math.cos(a0), r0 * math.sin(a0), z), (r1 * math.cos(a0), r1 * math.sin(a0), z), (r1 * math.cos(a1), r1 * math.sin(a1), z), (r0 * math.cos(a1), r0 * math.sin(a1), z), mat, 2, .7)
    for i, (w, h) in enumerate(((7, .6), (5.4, .6), (4.2, 5.2), (4.8, .5))):
        z0 = sum(hh for _, hh in ((7, .6), (5.4, .6), (4.2, 5.2), (4.8, .5))[:i]) + .25
        B.box((-w / 2, -w / 2, z0), (w / 2, w / 2, z0 + h), 'Granite', 1.6, .85 - i * .05)
    for a in range(4):
        t = a / 4 * 2 * math.pi + math.pi / 4
        B.box((math.cos(t) * 3.4 - .2, math.sin(t) * 3.4 - .2, .85), (math.cos(t) * 3.4 + .2, math.sin(t) * 3.4 + .2, 1.15), 'Uplight', .3, 1)
    o = B.done()
    f = farmer(); f.location = (.4, .3, 7.15); f.parent = o
    m = mother(); m.location = (-.6, -1.25, 7.15); m.rotation_euler.z = math.pi * .85; m.parent = o
    label(o, 'PAHLAWAN TANI', .45, 'Bronze', (0, -2.12, 4.3), depth=.05)
    return o

# --------------------------------------------------------------- Stadion

def stadion():
    """A stadium under a ring roof: an oval bowl, columns round it, radial steel to a ring, floodlights."""
    B = CBuild('Stadion', mats); A, Bb, N = 150.0, 115.0, 120
    P = lambda a, s, z: (A * s * math.cos(a), Bb * s * math.sin(a), z)
    for i in range(N):
        a0, a1 = i / N * 2 * math.pi, (i + 1) / N * 2 * math.pi
        # The outer wall, in bays.
        B.quad(P(a0, 1, 0), P(a1, 1, 0), P(a1, 1, 22), P(a0, 1, 22), 'StadConcrete', 4, rnd.uniform(.7, .9))
        if i % 2 == 0: B.box(tuple(c - d for c, d in zip(P(a0, 1.012, 0), (1, 1, 0))), tuple(c + d for c, d in zip(P(a0, 1.012, 24), (1, 1, 0))), 'StadConcrete', 3, .85)
        # The roof: radial members from the outer ring in to the inner ring, with a skin between.
        B.quad(P(a0, 1.02, 24), P(a1, 1.02, 24), P(a1, .72, 29), P(a0, .72, 29), 'RoofSteel', 6, .7)
        B.quad(P(a0, .72, 29), P(a1, .72, 29), P(a1, 1.02, 24), P(a0, 1.02, 24), 'RoofSteel', 6, .5)
        if i % 3 == 0:
            B.tube([P(a0, 1.03, 24.5), P(a0, .87, 28.5), P(a0, .7, 29.4)], [.6, .5, .4], 'RoofSteel', 6)
            B.quad(P(a0, .705, 28.9), P(a0 + .02, .705, 28.9), P(a0 + .02, .705, 29.6), P(a0, .705, 29.6), 'Flood', uv=[(0, 0), (1, 0), (1, 1), (0, 1)], cell=(i / N, .5))
    B.tube([P(a, .7, 29.4) for a in np.linspace(0, 2 * math.pi, 121)], [.8] * 121, 'RoofSteel', 8)
    B.tube([P(a, 1.02, 24.2) for a in np.linspace(0, 2 * math.pi, 121)], [.9] * 121, 'RoofSteel', 8)
    return B.done(smooth=40)

# ----------------------------------------------------------------- Palms

def palm(k, h):
    """A coconut palm: a leaning, curving, ringed trunk; a crown of fronds,
    each a drooping rachis with modelled leaflets, a few dead and hanging."""
    B = CBuild(f'Palm_{k}', mats); rr = __import__("random").Random(k * 7 + 3)
    lean = Vector((rr.uniform(-1, 1), rr.uniform(-1, 1), 0)).normalized() * rr.uniform(.08, .22)
    pts = [Vector((0, 0, 0)) + lean * (t * t) * h + Vector((0, 0, t * h)) for t in np.linspace(0, 1, 14)]
    radii = [.24 - .09 * t + (.018 if i % 2 else 0) for i, t in enumerate(np.linspace(0, 1, 14))]
    B.tube([tuple(p) for p in pts], radii, 'PalmBark', 12, 1.2, rr.uniform(.7, 1))
    top = pts[-1]
    B.tube([tuple(top - Vector((0, 0, .5))), tuple(top + Vector((0, 0, .25)))], [.2, .12], 'PalmBark', 10, .6, .6)
    for c in range(rr.randint(3, 6)):
        a = c / 5 * 2 * math.pi; cp = top + Vector((math.cos(a) * .22, math.sin(a) * .22, -.25))
        B.tube([tuple(cp), tuple(cp + Vector((0, 0, .2)))], [.11, .11], 'Coconut', 8, cap=True)
    nf = 16
    for f in range(nf):
        a = f / nf * 2 * math.pi + rr.uniform(-.15, .15)
        dead = f % 7 == 3
        up = rr.uniform(.1, .7) if not dead else -1.2
        L = rr.uniform(3.4, 4.4)
        d0 = Vector((math.cos(a), math.sin(a), 0))
        # The rachis: out and up, then drooping.
        spine = [top + d0 * (L * t) + Vector((0, 0, L * (up * t - .55 * t * t))) for t in np.linspace(0, 1, 12)]
        B.tube([tuple(p) for p in spine], [.035 * (1 - t) + .008 for t in np.linspace(0, 1, 12)], 'Frond', 4, 1, .5)
        side = d0.cross(Vector((0, 0, 1))).normalized()
        tone = .45 if dead else rr.uniform(.8, 1.1)
        for i in range(3, 12):
            p = spine[i - 1]; tang = (spine[i] - spine[i - 2]).normalized()
            t = i / 12; ll = .75 * math.sin(math.pi * min(1, t * 1.1)) + .12
            for s in (-1, 1):
                for j in range(2):
                    base = p + tang * (j * .13)
                    tip = base + side * s * ll + tang * .22 + Vector((0, 0, -ll * (.55 if not dead else 1.0)))
                    w = side * 0 + tang * .055
                    B.quad(tuple(base - w), tuple(base + w), tuple(tip + w * .2), tuple(tip - w * .2), 'Frond', .5, tone * rr.uniform(.85, 1.1))
                    B.quad(tuple(tip - w * .2), tuple(tip + w * .2), tuple(base + w), tuple(base - w), 'Frond', .5, tone * .7)
    return B.done()

T = terminal()
palms = [palm(k, h) for k, h in enumerate((9.5, 11.5, 8.0, 12.5))]
buses = [bus('Bus_A', 'BusOrange', 'BusBlue', 'S 75  BLOK M – PASAR MINGGU'), bus('Bus_B', 'BusGreen', 'BusWhite', 'P 20  LEBAK BULUS – SENEN')]
carts = [gerobak(k, d) for k, d in enumerate(('BAKSO MALANG', 'NASI GORENG', 'MIE AYAM', 'SATE MADURA'))]
R = ruko(); H = halte(); G = tugu(); S = stadion()
packed = [kampung('Kampung_A', 14, 1), kampung('Kampung_B', 12, 2), kampung('Kampung_C', 16, 3), rusun('Rusun_A', 12, 9, 4, 'C'), rusun('Rusun_B', 14, 7, 5, 'F')]
for o in [T, *buses, *carts, R, H, G, S, *palms, *packed]: print(o.name, tris(o))
bake_group([T, R, H], 1024 if QUICK else 2048, 'trm')
bake_group(buses + carts + [G], 1024 if QUICK else 2048, 'veh')
bake_group(packed, 1024 if QUICK else 2048, 'kmp')
for o in bpy.data.objects:
    if o.type == 'MESH' and 'Col' in o.data.color_attributes: o.data.color_attributes.active_color = o.data.color_attributes['Col']
export([T, *buses, *carts, R, H, G, S, *palms, *packed], f'{WORK}/tropis-raw.glb')
