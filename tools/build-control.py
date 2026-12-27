"""
Build Reaktor's control room in Blender.

    python tools/fetch-polyhaven.py <polyhaven dir> --soviet
    python tools/build-control.py <polyhaven dir> <work dir> [--quick] [--font <ttf with Cyrillic>]
    node tools/prep-control.mjs <work dir>

Runs with Blender as a Python module (pip install bpy, Python 3.13), on the
builders of tools/build-soviet.py and tools/build-trassa.py (loaded from
those files). A Soviet unit control room of the RBMK kind:

  Room     floor of Soviet tiles, walls painted, a wainscot of steel panels,
           a ceiling grid of fluorescent panels (Fluoro), cable trays,
           columns, filing cabinets; an observation window on the left wall
  Panel    the main board, in three facets: in the middle the core map, a
           disc of ~1500 lamps, one per channel (CoreLamp); either side of it
           the rod position dials (Dial) and the annunciator tiles (Annun,
           labelled from an atlas of Cyrillic alarms); on the side facets
           gauges (Gauge) and strip chart recorders (Recorder); below, the
           sloped cabinets of key switches and lamps (KeyLamp); a clock
           (ClockFace); БЛОЧНЫЙ ЩИТ УПРАВЛЕНИЯ along the top
  Desks    three operators' consoles in an arc facing the board: buttons and
           lamps, key switches, a CRT each (CRT), telephones, logbooks; on
           the middle one the АЗ-5 button (AZ5)
  Chairs   three
  Beacons  red alarm lamps on the board's ends and the back wall (Beacon_0..)
  Hall     the reactor hall, two metres down beyond the window: the top of
           the reactor, a square of caps (CapTop, CapGlow between), the
           refuelling crane's bridge, concrete walls

Display materials carry each element's place in a second UV map (column,
row, as fractions), as the blocks' windows do; the app draws them. Occlusion
is baked in Cycles. Writes <work dir>/control-raw.glb.
"""
import math
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
SV = os.path.join(HERE, 'build-soviet.py')
src = open(SV).read()
__file__ = SV
# The last 'Main' header: the first is inside build-soviet's own loader line.
exec(compile(src[:src.rindex('# -------------------------------------------------------------------- Main')], SV, 'exec'))
__file__ = os.path.join(HERE, 'build-control.py')

FONT = next((a for a in [args[args.index('--font') + 1]] if a), None) if '--font' in args else '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'

# ------------------------------------------------------------------ Atlas

LABELS = ['АЗ-5', 'АВАРИЯ', 'РЕАКТОР', 'ДАВЛЕНИЕ', 'ПЕРЕГРЕВ', 'ГЦН 1', 'ГЦН 2', 'ГЦН 3', 'ГЦН 4', 'ПАР', 'ВОДА', 'УРОВЕНЬ', 'МОЩНОСТЬ',
          'ТУРБИНА', 'ГЕНЕРАТОР', 'СУЗ', 'ЛАР', 'АР-1', 'АР-2', 'РР', 'УСП', 'ДРЕГ', 'ПВН', 'КМПЦ', 'БС-1', 'БС-2', 'СЕПАРАТОР', 'ДЕАЭРАТОР',
          'ВЕНТИЛЯЦИЯ', 'ДОЗИМЕТРИЯ', 'РАДИАЦИЯ', 'ВОДОРОД', 'КОНТУР', 'ГРАФИТ', 'РАСХОД', 'НЕЙТР. ПОТОК', 'ПЕРИОД', 'ТРЕВОГА', 'ОХЛАЖДЕНИЕ',
          'СЕТЬ', 'ДИЗЕЛЬ', 'РЕЗЕРВ', 'ВЫБЕГ', 'ЗАЩИТА', 'БЛОКИРОВКА', 'ТЕСТ', 'СИГНАЛ', 'СВЯЗЬ', 'ПОЖАР', 'ДВЕРЬ', 'ШЛЮЗ', 'ФИЛЬТР',
          'КОНДЕНСАТ', 'КЛАПАН', 'ЗАДВИЖКА', 'ПРЕДЕЛ', 'НОРМА', 'ОТКАЗ', 'ПИТАНИЕ', 'ЭНЕРГИЯ', 'ЛИНИЯ', 'ВЫХОД', 'ТЕМП.', 'ЭЦН']

def annun_atlas():
    """64 alarm labels, 8 x 8, white on black: the app lights them."""
    from PIL import Image, ImageDraw, ImageFont
    cw, ch = 128, 90
    im = Image.new('RGB', (cw * 8, ch * 8), (0, 0, 0)); d = ImageDraw.Draw(im)
    for k, t in enumerate(LABELS):
        x, y = k % 8 * cw, k // 8 * ch
        size = 30 if len(t) <= 6 else 22 if len(t) <= 9 else 16
        f = ImageFont.truetype(FONT, size)
        w = d.textlength(t, font=f)
        d.text((x + (cw - w) / 2, y + ch / 2 - size * .6), t, fill=(255, 255, 255), font=f)
        d.rectangle((x + 3, y + 3, x + cw - 4, y + ch - 4), outline=(90, 90, 90), width=2)
    im.save(f'{WORK}/annun.png')

# -------------------------------------------------------------- Materials

def control_mats():
    p = lambda name, n, **k: material(name, **ph(n, vcol=True, **k))
    return {m.name: m for m in [
        # Smooth painted steel (the app weathers it): the board's grey-green,
        # the cabinets' dark grey, the consoles' beige.
        material('PanelPaint', color=(.36, .45, .43), rough=.5, vcol=True),
        material('PanelDark', color=(.07, .08, .08), rough=.45, vcol=True),
        material('DeskPaint', color=(.5, .49, .44), rough=.5, vcol=True),
        p('Wall', 'painted_plaster_wall', color=(.6, .67, .63)),
        p('FloorTiles', 'floor_tiles_09', color=(.6, .55, .5)),
        p('HallFloor', 'concrete_floor_painted', color=(.5, .5, .48)),
        material('CeilingPaint', color=(.55, .56, .54), rough=.9),
        material('Fluoro', color=(.9, .95, 1), rough=.3, emit=(.85, .95, 1)),
        material('Bakelite', color=(.02, .02, .02), rough=.35),
        material('Chrome', color=(.8, .8, .8), rough=.18, metal=1),
        material('Leatherette', color=(.12, .07, .05), rough=.45),
        material('PaperM', color=(.78, .76, .68), rough=.9),
        material('AZ5', color=(.6, .02, .02), rough=.3, emit=(1, .05, .02)),
        material('Beacon', color=(.5, .02, .02), rough=.2, emit=(1, .05, .02)),
        material('CoreLamp', color=(.05, .05, .05), rough=.2, emit=(1, .9, .7)),
        material('Dial', color=(.8, .78, .7), rough=.3),
        material('Gauge', color=(.85, .84, .78), rough=.3),
        material('Annun', f'{WORK}/annun.png', rough=.3),
        material('CRT', color=(.02, .05, .03), rough=.1, emit=(.2, 1, .4)),
        material('Recorder', color=(.85, .82, .72), rough=.6),
        material('KeyLamp', color=(.1, .1, .1), rough=.2, emit=(1, .8, .3)),
        material('ClockFace', color=(.9, .9, .86), rough=.3),
        material('CapTop', color=(.5, .52, .55), rough=.32, metal=.8, vcol=True),
        material('CapGlow', color=(.02, .05, .1), rough=.4, emit=(.2, .5, 1)),
        p('HallWall', 'concrete_wall_008', color=(.55, .55, .52)),
    ]}

annun_atlas(); drawn(); dk_mosaic()
M = soviet_mats(); M.update(control_mats())
mats = list(M.values())
rnd.seed(21)

# ----------------------------------------------------------------- Pieces

def cellq(B, W, u0, z0, u1, z1, d, mat, cell, uv=((0, 0), (1, 0), (1, 1), (0, 1))):
    B.quad(W.P(u0, z0, d), W.P(u1, z0, d), W.P(u1, z1, d), W.P(u0, z1, d), mat, uv=list(uv), cell=cell)

def facet(B, a, b, z0=0.0, kind='side', seed=0):
    """A stretch of the board from a to b (floor points), facing the room."""
    a, b = Vector((a[0], a[1], 0)), Vector((b[0], b[1], 0))
    L = (b - a).length; U = (b - a).normalized(); N = Vector((U.y, -U.x, 0))
    W = Wall(B, (a.x, a.y, z0), U, N)
    # The cabinet below: steel, a sloped desk of switches on top.
    W.bar(0, 0, L, .9, 0, .5, 'PanelDark', 1.2, .8)
    P = W.P
    B.quad(P(0, .9, .5), P(L, .9, .5), P(L, 1.08, .05), P(0, 1.08, .05), 'PanelPaint', 1.2, .9)
    B.quad(P(0, .9, .5), P(0, 1.08, .05), P(0, .9, .05), P(0, .9, .5), 'PanelDark')
    n = int(L / .16)
    for i in range(n):
        for r in range(2):
            t = (r + .5) / 2; u = (i + .5) * L / n
            c = P(u, .9 + .18 * t, .5 - .45 * t)
            B.box(c + Vector((-.018, -.018, 0)), c + Vector((.018, .018, .045)), 'Bakelite', .2, .8)
            k = P(u + .05, .9 + .18 * t + .03, .5 - .45 * t - .02)
            B.quad(k + Vector((-.012, 0, -.012)) + N * .002, k + Vector((.012, 0, -.012)) + N * .002, k + Vector((.012, 0, .012)) + N * .002, k + Vector((-.012, 0, .012)) + N * .002,
                   'KeyLamp', uv=[(0, 0), (1, 0), (1, 1), (0, 1)], cell=(u / L, r / 2 + seed * .1 % 1))
    # The board: modules 0.8 m wide, seams between.
    mods = max(1, round(L / .8)); mw = L / mods
    for i in range(mods):
        W.rect(i * mw + .01, 1.08, (i + 1) * mw - .01, 3.7, 'PanelPaint', 0, 1.2, rnd.uniform(.85, 1.0))
        W.rect(i * mw, 1.08, (i + 1) * mw, 3.7, 'Seam', -.005)
    W.bar(0, 3.7, L, 4.3, -.05, .12, 'PanelDark', 1.2, .7)
    W.bar(0, 1.04, L, 1.1, 0, .06, 'Chrome', 1, .8)
    if kind == 'side':
        # Gauges in two rows, strip recorders, a grid of small lamps.
        g = int(L / .42)
        for i in range(g):
            u = (i + .5) * L / g
            for zr, row in ((2.95, 0), (2.45, 1)):
                cellq(B, W, u - .13, zr - .13, u + .13, zr + .13, .015, 'Gauge', ((i + .5) / g, row / 2 + .25))
                W.bar(u - .15, zr - .15, u + .15, zr + .15, 0, .012, 'Bakelite', 1, .6)
        rcs = int(L / .7)
        for i in range(rcs):
            u = (i + .5) * L / rcs
            cellq(B, W, u - .2, 1.55, u + .2, 1.95, .03, 'Recorder', ((i + .5) / rcs, .5))
            W.bar(u - .23, 1.5, u + .23, 2.0, 0, .028, 'PanelDark', 1, .5)
            W.bar(u - .23, 1.98, u + .23, 2.02, .028, .06, 'Chrome', 1, .7)
        lc = int(L / .09)
        for i in range(lc):
            for r in range(3):
                u = (i + .5) * L / lc; z = 3.35 + r * .1
                cellq(B, W, u - .025, z - .025, u + .025, z + .025, .012, 'KeyLamp', ((i + .5) / lc, (r + .5) / 3 * .5 + .5))
    return W, L

def board():
    B = CBuild('Panel', mats)
    # The main facet, 8.4 m: the core map in the middle, dials and alarms either side.
    W, L = facet(B, (-4.2, 6.5), (4.2, 6.5), kind='main')
    cu, cz, R = L / 2, 2.38, 1.3
    # The core map's plate, and its lamps on a grid within the circle.
    ring = 48
    for k in range(ring):
        a0, a1 = k / ring * 2 * math.pi, (k + 1) / ring * 2 * math.pi
        for r0, r1, mat, d in ((0, R + .1, 'PanelDark', .01), (R + .1, R + .16, 'Chrome', .02)):
            B.quad(W.P(cu + r0 * math.cos(a0), cz + r0 * math.sin(a0), d), W.P(cu + r1 * math.cos(a0), cz + r1 * math.sin(a0), d),
                   W.P(cu + r1 * math.cos(a1), cz + r1 * math.sin(a1), d), W.P(cu + r0 * math.cos(a1), cz + r0 * math.sin(a1), d), mat)
    N = 42; pitch = 2 * R / N; s = pitch * .38
    for i in range(N):
        for j in range(N):
            x, z = -R + (i + .5) * pitch, -R + (j + .5) * pitch
            if x * x + z * z > R * R: continue
            cellq(B, W, cu + x - s, cz + z - s, cu + x + s, cz + z + s, .022, 'CoreLamp', ((i + .5) / N, (j + .5) / N))
    # Rod position dials to the left: 9 x 12.
    cols, rows = 9, 12
    for i in range(cols):
        for j in range(rows):
            u = .45 + i * .2; z = 1.3 + j * .195
            cellq(B, W, u - .08, z - .08, u + .08, z + .08, .015, 'Dial', ((i + .5) / cols, (j + .5) / rows))
            W.bar(u - .09, z - .09, u + .09, z + .09, 0, .012, 'Bakelite', 1, .5)
    # Annunciators to the right: 8 x 12 tiles, each its label from the atlas.
    for i in range(8):
        for j in range(12):
            u = L - 2.25 + i * .25; z = 1.35 + j * .185; k = (i * 12 + j * 7) % 64
            x0, y0 = k % 8 / 8, 1 - (k // 8 + 1) / 8
            cellq(B, W, u, z, u + .23, z + .16, .02, 'Annun', ((i + .5) / 8, (j + .5) / 12), uv=((x0, y0), (x0 + 1 / 8, y0), (x0 + 1 / 8, y0 + 1 / 8), (x0, y0 + 1 / 8)))
            W.bar(u - .01, z - .01, u + .24, z + .17, 0, .018, 'PanelDark', 1, .5)
    # The clock over the core map.
    cellq(B, W, cu - .22, 3.32, cu + .22, 3.76, .14, 'ClockFace', (.5, .5))
    W.bar(cu - .25, 3.3, cu + .25, 3.78, 0, .13, 'Bakelite', 1, .6)
    o = B.done()
    text('БЛОЧНЫЙ ЩИТ УПРАВЛЕНИЯ', .2, .01, 'Paint', o, W.P(cu, 3.92, .13))
    # The side facets, turned to the room.
    B2 = CBuild('PanelSides', mats)
    facet(B2, (-9.3, 4.4), (-4.2, 6.5), seed=1)
    facet(B2, (4.2, 6.5), (9.3, 4.4), seed=2)
    o2 = B2.done(); o2.parent = o
    return o

def desk(B, cx, cy, ang, az5=False, k=0):
    """An operator's console at (cx, cy), the operator at its -y side, facing +y turned by ang."""
    m = Matrix.Translation((cx, cy, 0)) @ Matrix.Rotation(ang, 4, 'Z')
    T = lambda x, y, z: m @ Vector((x, y, z))
    w, d = 2.6, .85
    B.box((-w / 2, -d / 2, 0), (w / 2, d / 2, .72), 'DeskPaint', 1, .85, m=m)
    B.box((-w / 2 - .02, -d / 2 - .04, .72), (w / 2 + .02, d / 2, .76), 'PanelDark', 1, .7, m=m)
    # The sloped control surface, rising away from the operator.
    a, b, c, e = T(-w / 2, -d / 2 + .1, .76), T(w / 2, -d / 2 + .1, .76), T(w / 2, d / 2, 1.02), T(-w / 2, d / 2, 1.02)
    B.quad(a, b, c, e, 'PanelPaint', 1, .95)
    B.quad(T(-w / 2, d / 2, .76), T(w / 2, d / 2, .76), c, e, 'DeskPaint')
    B.quad(T(-w / 2, -d / 2 + .1, .76), a, e, T(-w / 2, d / 2, .76), 'DeskPaint'); B.quad(b, T(w / 2, -d / 2 + .1, .76), T(w / 2, d / 2, .76), c, 'DeskPaint')
    slope = lambda x, t: T(x, -d / 2 + .1 + (d - .1) * t, .76 + .26 * t + .004)
    for i in range(22):
        for r in range(4):
            x = -w / 2 + .12 + i * (w - .24) / 21; t = .15 + r * .22
            if az5 and abs(x) < .3 and r > 1: continue
            p = slope(x, t)
            if (i + r) % 3:
                B.box(p + Vector((-.02, -.02, 0)), p + Vector((.02, .02, .025)), 'Bakelite', .2, .8)
            q = slope(x, t + .07)
            B.quad(q + Vector((-.012, -.012, 0)), q + Vector((.012, -.012, 0)), q + Vector((.012, .012, .002)), q + Vector((-.012, .012, .002)), 'KeyLamp',
                   uv=[(0, 0), (1, 0), (1, 1), (0, 1)], cell=((i + .5) / 22, (r + .5) / 4 * .5 + k * .15 % .5))
    # The CRT on its stand at the back, its screen to the operator.
    for sx in ((-.55, .55) if az5 else (0.0,)):
        B.box((sx - .26, d / 2 - .5, 1.02), (sx + .26, d / 2 - .02, 1.45), 'DeskPaint', 1, .7, m=m)
        sc = [T(sx - .2, d / 2 - .505, 1.07), T(sx + .2, d / 2 - .505, 1.07), T(sx + .2, d / 2 - .505, 1.4), T(sx - .2, d / 2 - .505, 1.4)]
        B.quad(*sc, 'CRT', uv=[(0, 0), (1, 0), (1, 1), (0, 1)], cell=((k * 2 + (sx > 0)) / 8 + .06, .5))
    # A telephone and a logbook.
    B.box((w / 2 - .45, -d / 2 + .12, .76), (w / 2 - .2, -d / 2 + .3, .84), 'Bakelite', .3, .7, m=m)
    B.tube([T(w / 2 - .43, -d / 2 + .21, .87), T(w / 2 - .22, -d / 2 + .21, .87)], [.025, .025], 'Bakelite', 8)
    B.box((-w / 2 + .15, -d / 2 + .12, .76), (-w / 2 + .5, -d / 2 + .38, .775), 'PaperM', .5, .9, m=m)
    if az5:
        # АЗ-5: the red mushroom under its raised guard.
        p = slope(0, .62)
        B.tube([p, p + Vector((0, 0, .05)), p + Vector((0, 0, .06))], [.05, .05, .045], 'AZ5', 16, cap=True)
        B.box(p + Vector((-.09, -.09, 0)), p + Vector((.09, .09, .02)), 'Chrome', .3, .8)
        for sx in (-.085, .085): B.box(p + Vector((sx - .005, -.09, .02)), p + Vector((sx + .005, .09, .1)), 'Chrome', .3, .8)

def chair(B, cx, cy, ang):
    m = Matrix.Translation((cx, cy, 0)) @ Matrix.Rotation(ang, 4, 'Z')
    for a in range(5):
        t = a / 5 * 2 * math.pi
        B.tube([m @ Vector((0, 0, .06)), m @ Vector((.3 * math.cos(t), .3 * math.sin(t), .04))], [.02, .02], 'Chrome', 6)
    B.tube([m @ Vector((0, 0, .05)), m @ Vector((0, 0, .45))], [.03, .03], 'Chrome', 8)
    B.box((-.24, -.24, .45), (.24, .24, .53), 'Leatherette', .5, .9, m=m)
    B.box((-.22, -.28, .55), (.22, -.22, 1.0), 'Leatherette', .5, .9, m=m)

def room():
    B = CBuild('Room', mats); X, Y, H = 10.0, 7.0, 4.3
    B.quad((-X, -Y, 0), (X, -Y, 0), (X, Y, 0), (-X, Y, 0), 'FloorTiles', 1.2)
    B.quad((-X, Y, H), (X, Y, H), (X, -Y, H), (-X, -Y, H), 'CeilingPaint', 2)
    win = (-2.2, 2.6, 1.0, 2.7)  # y0, y1, z0, z1 of the window on the left wall
    walls = [((-X, -Y, 0), (1, 0, 0), (0, 1, 0), 2 * X, None), ((X, -Y, 0), (0, 1, 0), (-1, 0, 0), 2 * Y, None), ((-X, Y, 0), (0, -1, 0), (1, 0, 0), 2 * Y, win)]
    for p, u, n, L, hole in walls:
        W = Wall(B, p, u, n)
        if hole:
            a, b = Y - hole[1], Y - hole[0]  # along this wall (it runs from +y to -y)
            for u0, z0, u1, z1 in ((0, 0, a, H), (b, 0, L, H), (a, 0, b, hole[2]), (a, hole[3], b, H)):
                W.rect(u0, z0, u1, z1, 'Wall', 0, 1.5, .9)
            for d in (0, -.3):
                pass
            W.bar(a - .1, hole[2] - .1, b + .1, hole[2], -.3, .08, 'PanelDark', 1, .7)
            W.bar(a - .1, hole[3], b + .1, hole[3] + .1, -.3, .05, 'PanelDark', 1, .7)
            for uu in (a - .1, b, (a + b) / 2 - .04): W.bar(uu, hole[2], uu + .1 if uu != (a + b) / 2 - .04 else uu + .08, hole[3], -.3, .05, 'PanelDark', 1, .7)
            # the reveal through the wall
            for (q0, q1) in ((a, a), (b, b)):
                pass
        else:
            W.rect(0, 1.1, L, H, 'Wall', 0, 1.5, .9)
            W.bar(0, 0, L, 1.1, 0, .04, 'PanelDark', 1, .75)
        W.bar(0, H - .25, L, H - .05, 0, .3, 'Rusty', 1, .6)  # the cable tray along the top
    if True:  # the wainscot on the window wall, round the opening
        W = Wall(B, (-X, Y, 0), (0, -1, 0), (1, 0, 0))
        a, b = Y - win[1], Y - win[0]
        W.bar(0, 0, a, 1.1, 0, .04, 'PanelDark', 1, .75); W.bar(b, 0, 2 * Y, 1.1, 0, .04, 'PanelDark', 1, .75)
        W.bar(a, 0, b, win[2], 0, .04, 'PanelDark', 1, .75)
    # Fluorescent panels in the ceiling grid.
    for i in range(7):
        for j in range(6):
            x = -7.8 + i * 2.6; y = -5.2 + j * 2.1
            B.box((x - .66, y - .2, H - .1), (x + .66, y + .2, H), 'CeilingPaint', 1, .7, skip='B')
            B.quad((x - .6, y + .16, H - .1), (x + .6, y + .16, H - .1), (x + .6, y - .16, H - .1), (x - .6, y - .16, H - .1), 'Fluoro', uv=[(0, 0), (1, 0), (1, 1), (0, 1)], cell=((i + .5) / 7, (j + .5) / 6))
    # Columns, cabinets at the back, the shift supervisor's desk.
    for x in (-6.0, 6.0):
        B.box((x - .3, -1.6, 0), (x + .3, -1.0, H), 'Wall', 1.5, .85)
        B.box((x - .32, -1.62, 0), (x + .32, -.98, 1.1), 'PanelDark', 1, .7)
    for i in range(9):
        x = -8.8 + i * .62
        B.box((x, -Y + .05, 0), (x + .6, -Y + .6, 1.35), 'DeskPaint', 1, rnd.uniform(.7, .95))
        for k in range(3): B.box((x + .25, -Y + .6, .25 + k * .4), (x + .35, -Y + .62, .29 + k * .4), 'Chrome', .2, .8)
    B.box((3.0, -5.6, 0), (5.2, -4.7, .74), 'DeskPaint', 1, .8)
    for k in range(6): B.box((3.2 + k * .3, -5.4 + (k % 2) * .2, .74), (3.42 + k * .3, -5.1 + (k % 2) * .2, .745 + k * .003), 'PaperM', .3, .9)
    return B.done()

def beacons():
    out = []
    for k, (x, y, z) in enumerate(((-4.1, 6.45, 4.42), (4.1, 6.45, 4.42), (-9.3, 4.3, 4.0), (9.3, 4.3, 4.0), (0, -6.9, 3.6))):
        B = CBuild(f'Beacon_{k}', mats)
        B.tube([(x, y, z - .12), (x, y, z), (x, y, z + .1), (x, y, z + .14)], [.07, .07, .06, .02], 'Beacon', 14, cap=True)
        B.box((x - .08, y - .08, z - .16), (x + .08, y + .08, z - .12), 'Chrome', .2, .8)
        out.append(B.done(smooth=40))
    return out

def hall():
    """The reactor hall beyond the window: its floor 2 m below, the top of the reactor a square of caps."""
    B = CBuild('Hall', mats); x0, x1, y0, y1, z0, H = -40.0, -10.4, -14.0, 16.0, -2.0, 14.0
    B.quad((x0, y0, z0), (x1, y0, z0), (x1, y1, z0), (x0, y1, z0), 'HallFloor', 2.5)
    for p, u, n, L in (((x0, y0, z0), (1, 0, 0), (0, 1, 0), x1 - x0), ((x1, y1, z0), (-1, 0, 0), (0, -1, 0), x1 - x0), ((x0, y1, z0), (0, -1, 0), (1, 0, 0), y1 - y0)):
        W = Wall(B, p, u, n); W.rect(0, 0, L, H, 'HallWall', 0, 3, .8)
        for zz in (4, 8, 12): W.bar(0, zz, L, zz + .3, 0, .2, 'Concrete', 2, .6)
    # The reactor top: 34 x 34 caps, 0.42 m each, a little raised, glow between.
    cx, cy, n, s = -25.0, 1.0, 34, .42
    B.quad((cx - n * s / 2 - .4, cy - n * s / 2 - .4, z0 + .02), (cx + n * s / 2 + .4, cy - n * s / 2 - .4, z0 + .02), (cx + n * s / 2 + .4, cy + n * s / 2 + .4, z0 + .02), (cx - n * s / 2 - .4, cy + n * s / 2 + .4, z0 + .02), 'CapGlow',
           uv=[(0, 0), (1, 0), (1, 1), (0, 1)], cell=(.5, .5))
    for i in range(n):
        for j in range(n):
            x = cx - n * s / 2 + (i + .5) * s; y = cy - n * s / 2 + (j + .5) * s
            if math.hypot(x - cx, y - cy) > n * s / 2 * 1.02: continue
            h = .12 + .04 * ((i * 7 + j * 3) % 3)
            B.box((x - s * .44, y - s * .44, z0 + .02), (x + s * .44, y + s * .44, z0 + h), 'CapTop', .45, rnd.uniform(.75, 1.0))
    # The refuelling crane's bridge, across the hall on its rails.
    for y in (y0 + .6, y1 - .6): B.box((x0, y - .3, z0 + 9), (x1, y + .3, z0 + 9.6), 'Rusty', 2, .7)
    # Parked at the far end, clear of the fusion core over the reactor.
    B.box((-38, y0 + .6, z0 + 8.6), (-34, y1 - .6, z0 + 10.2), 'Rusty', 2, .8)
    B.box((-37.2, -2, z0 + 3.5), (-34.8, 2, z0 + 8.6), 'GarageGreen', 1.5, .8)
    return B.done()

pan = board()
R = room()
D = CBuild('Desks', mats)
for k, (x, y, a) in enumerate(((-3.6, 2.4, -.22), (0, 2.9, 0), (3.6, 2.4, .22))): desk(D, x, y, a, az5=(k == 1), k=k)
Dk = D.done()
C = CBuild('Chairs', mats)
for x, y, a in ((-3.75, 1.55, -.22), (0, 2.0, 0), (3.75, 1.55, .22)): chair(C, x, y, a)
Ch = C.done(smooth=40)
bs = beacons()
hl = hall()
for o in [pan, R, Dk, Ch, hl]: print(o.name, tris(o))
bake_group([R, pan, Dk, Ch], 1024 if QUICK else 2048, 'ctl')
bake_group([hl], 512 if QUICK else 1024, 'hall')
for o in bpy.data.objects:
    if o.type == 'MESH' and 'Col' in o.data.color_attributes: o.data.color_attributes.active_color = o.data.color_attributes['Col']
export([pan, R, Dk, Ch, hl] + bs, f'{WORK}/control-raw.glb')
