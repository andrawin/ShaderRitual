"""
Build the architecture of Mikrorayon and Monument in Blender.

    python tools/fetch-polyhaven.py <polyhaven dir> --soviet
    python tools/build-soviet.py <polyhaven dir> <work dir> [--quick]
    node tools/prep-soviet.mjs <work dir>

Runs with Blender as a Python module (pip install bpy, Python 3.13). It reuses
the builders of tools/build-trassa.py (its quads, walls, prefab panels,
balconies, lamp and bus stop), loaded from that file, and adds a lived-in
panel block whose windows carry their place on the facade, and the pieces of
the two scenes. Writes <work dir>/soviet-mikrorayon-raw.glb and
<work dir>/soviet-monument-raw.glb, which tools/prep-soviet.mjs merges with
the Poly Haven props and the Lada.

Every piece is a root named for the app, its origin on the ground, 1 unit to
the metre; its front faces glTF +z (Blender -y).

    Block_A, Block_B (slabs), Block_T (a tower)   panel blocks
    BusStop, Lamp, Kiosk, Garages, Rocket, Pipes, Bench          Mikrorayon
    Plinth, Obelisk, Saucer, DK (+ Neon_0.. children), Planter   Monument

Windows are one material, Window*, its first UV the pane (0..1) and its second
the window's place: (column, floor) as fractions of the facade; stairwell
windows have 2 added to the floor. The app lights them, room by room, from
the atlas in their texture, and turns the facades into a spectrum meter.
Ambient occlusion is baked in Cycles, one atlas per group (blocks, Mikrorayon
pieces, Monument pieces), on a third UV map.
"""
import math
import os
import sys

TR = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'build-trassa.py')
src = open(TR).read()
# Everything above Trassa's main: its materials, Build, Wall, balcony, lamp,
# bus_stop, drawn() and the rest; it reads the same arguments.
exec(compile(src[:src.index('# -------------------------------------------------------------------- Main')], TR, 'exec'))
from mathutils import Euler

# ------------------------------------------------------------ Window cells

class CBuild(Build):
    """Build with a second UV map: where on the facade each window is."""
    def __init__(self, name, mats):
        super().__init__(name, mats); self.cells = []
    def quad(self, a, b, c, d, mat, scale=1., tone=1., uv=None, off=(0, 0), cell=(0., 0.)):
        super().quad(a, b, c, d, mat, scale, tone, uv, off); self.cells += [cell] * 4
    def done(self, smooth=None, merge=.0005):
        me = bpy.data.meshes.new(self.name)
        me.from_pydata(self.v, [], self.f)
        uv = me.uv_layers.new(name='UVMap'); uv.data.foreach_set('uv', np.array(self.uv, np.float32).ravel())
        cl = me.uv_layers.new(name='Cell'); cl.data.foreach_set('uv', np.array(self.cells, np.float32).ravel())
        c = me.color_attributes.new('Col', 'FLOAT_COLOR', 'CORNER'); cc = np.ones((len(self.col), 4), np.float32); cc[:, :3] = np.array(self.col, np.float32)[:, None]; c.data.foreach_set('color', cc.ravel())
        me.polygons.foreach_set('material_index', self.mi)
        for m in self.mats: me.materials.append(m)
        me.validate(); me.update()
        o = bpy.data.objects.new(self.name, me); sc.collection.objects.link(o)
        if merge:
            bm = bmesh.new(); bm.from_mesh(me); bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=merge); bm.to_mesh(me); bm.free()
        if smooth is not None: smooth_by_angle(o, smooth)
        active(o); bpy.ops.object.material_slot_remove_unused()
        return o

def text(body, size, depth, mat, parent, loc, rot=(math.pi / 2, 0, 0), align='CENTER', bevel=0., outline=False, name=None):
    """Letters as a mesh: solid (extruded), or as tubes round their outlines (neon)."""
    cu = bpy.data.curves.new('txt', 'FONT'); cu.body = body; cu.size = size; cu.align_x = align; cu.resolution_u = 3
    if outline: cu.fill_mode = 'NONE'; cu.bevel_depth = bevel; cu.bevel_resolution = 2
    else: cu.extrude = depth; cu.bevel_depth = bevel
    o = bpy.data.objects.new('txt', cu); sc.collection.objects.link(o)
    o.location = loc; o.rotation_euler = rot
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(o.evaluated_get(dg)); bpy.data.objects.remove(o)
    me.transform(Matrix.Translation(loc) @ Euler(rot).to_matrix().to_4x4())
    me.materials.clear(); me.materials.append(M[mat])
    me.uv_layers.new(name='UVMap')
    c = me.color_attributes.new('Col', 'FLOAT_COLOR', 'CORNER'); c.data.foreach_set('color', np.ones(len(me.loops) * 4, np.float32))
    t = bpy.data.objects.new(name or f'{parent.name}_text', me); sc.collection.objects.link(t)
    t.parent = parent
    return t

# --------------------------------------------------------------- Materials

def soviet_mats():
    base = building_mats()
    p = lambda name, n, **k: material(name, **ph(n, vcol=True, **k))
    more = [
        material('Window', f'{WORK}/windows.png', rough=.08),
        p('Door', 'painted_metal_shutter', color=(.42, .3, .22)),
        material('EntryLamp', color=(1, .9, .75), rough=.3, emit=(1, .82, .55)),
        material('Paint', color=(.78, .74, .66), rough=.8),
        material('Tar', color=(.035, .034, .033), rough=.9),
        p('GarageIron', 'corrugated_iron_02'), p('GarageGreen', 'green_metal_rust'), p('GarageBlue', 'blue_metal_plate'),
        material('RocketRed', color=(.5, .05, .03), rough=.45, metal=.3), material('RocketYellow', color=(.75, .5, .05), rough=.45, metal=.3),
        material('RocketBlue', color=(.05, .16, .42), rough=.45, metal=.3),
        material('Alu', color=(.6, .61, .62), rough=.32, metal=.9),
        material('BenchWood', color=(.07, .2, .11), rough=.6),
        p('Granite', 'granite_wall', color=(.62, .6, .6)),
        material('Bronze', color=(.3, .19, .1), rough=.32, metal=1.),
        material('StarRuby', color=(.45, .01, .01), rough=.15, emit=(1, .05, .03), double=True),
        material('Neon', color=(1, .12, .1), rough=.3, emit=(1, .12, .1)),
        material('Globe', color=(1, .92, .82), rough=.2, emit=(1, .85, .65)),
        material('HallGlow', color=(.2, .15, .1), rough=.3, emit=(1, .72, .42)),
        material('Lobby', color=(.04, .035, .03), rough=.1, emit=(.85, .62, .38)),
        material('DKMosaic', f'{WORK}/dk_mosaic.png', rough=.35),
        p('Floor', 'concrete_floor_worn_001'),
        p('PaintedConcrete', 'painted_concrete', color=(.75, .78, .82)),
        material('KioskBlue', color=(.06, .2, .38), rough=.5, metal=.4),
    ]
    return {m.name: m for m in base + more}

def dk_mosaic():
    """A House of Culture's mural in small tiles: a cosmonaut under a red star, rays, a sputnik, waves."""
    from PIL import Image, ImageDraw
    r = np.random.default_rng(9)
    W, H = 1440, 320  # 36 m by 8 m, 2.5 cm a tile at 1440
    im = Image.new('RGB', (W, H), (34, 52, 86)); d = ImageDraw.Draw(im)
    cx, cy = 520, 330
    for k in range(28):  # rays
        a0 = math.pi + k * math.pi / 28; a1 = a0 + math.pi / 56
        d.polygon([(cx, cy), (cx + math.cos(a0) * 1600, cy + math.sin(a0) * 1600), (cx + math.cos(a1) * 1600, cy + math.sin(a1) * 1600)], fill=(200, 150, 60) if k % 2 else (176, 70, 44))
    d.ellipse((cx - 150, cy - 150, cx + 150, cy + 150), fill=(228, 196, 96))
    # The cosmonaut: helmet, visor, shoulders, a raised arm with a sputnik.
    hx, hy = 520, 150
    d.rounded_rectangle((hx - 120, hy + 70, hx + 120, H + 20), 40, fill=(226, 222, 210))
    d.ellipse((hx - 82, hy - 82, hx + 82, hy + 82), fill=(232, 228, 214)); d.ellipse((hx - 56, hy - 46, hx + 56, hy + 50), fill=(40, 80, 120))
    d.text((hx - 36, hy + 120), 'СССР', fill=(176, 40, 34))
    d.polygon([(hx + 110, hy + 110), (hx + 250, hy - 40), (hx + 285, hy - 15), (hx + 150, hy + 140)], fill=(226, 222, 210))
    sx, sy = 820, 70
    d.ellipse((sx - 26, sy - 26, sx + 26, sy + 26), fill=(214, 214, 204))
    for a in (2.4, 2.8, 3.3, 3.8): d.line((sx, sy, sx + math.cos(a) * 110, sy + math.sin(a) * 110 + 40), fill=(214, 214, 204), width=5)
    def star(x, y, R, col):
        d.polygon([(x + math.cos(-math.pi / 2 + i * math.pi / 5) * (R if i % 2 == 0 else R * .42), y + math.sin(-math.pi / 2 + i * math.pi / 5) * (R if i % 2 == 0 else R * .42)) for i in range(10)], fill=col)
    star(1180, 120, 110, (190, 36, 30)); star(150, 80, 50, (214, 160, 60)); star(1360, 250, 36, (214, 160, 60))
    for k in range(6):  # waves at the right, rising
        y = 210 + k * 22
        d.line([(x, y + 10 * math.sin(x / 40 + k)) for x in range(900, W, 8)], fill=(70, 140, 150) if k % 2 else (24, 60, 92), width=11)
    a = np.asarray(im, np.float32)
    # Into tiles: each 8 px its own shade, mortar between, some fallen out.
    t = 8; h, w = H // t, W // t
    c = a[:h * t, :w * t].reshape(h, t, w, t, 3).mean((1, 3)) * r.uniform(.78, 1.1, (h, w, 1))
    gone = r.random((h, w)) < .03; c[gone] = (120, 114, 104)
    big = np.kron(c, np.ones((t, t, 1))); g = (np.arange(h * t) % t == 0)[:, None] | (np.arange(w * t) % t == 0)[None]; big[g] = (86, 82, 76)
    Image.fromarray(np.clip(big, 0, 255).astype(np.uint8)).save(f'{WORK}/dk_mosaic.png')

# ------------------------------------------------------------ Panel blocks

def cwin(W, u0, z0, u1, z1, cell, deep=.2, stair=False):
    """A window: reveals, the pane (cell-coded), a frame and mullions, a tin sill."""
    P, B = W.P, W.B
    for a, b, c, d in ((P(u0, z0), P(u0, z0, -deep), P(u0, z1, -deep), P(u0, z1)), (P(u1, z0, -deep), P(u1, z0), P(u1, z1), P(u1, z1, -deep)),
                       (P(u0, z0), P(u1, z0), P(u1, z0, -deep), P(u0, z0, -deep)), (P(u0, z1, -deep), P(u1, z1, -deep), P(u1, z1), P(u0, z1))):
        B.quad(a, b, c, d, 'Panel', 2.7, .72)
    B.quad(P(u0, z0, -deep), P(u1, z0, -deep), P(u1, z1, -deep), P(u0, z1, -deep), 'Window', uv=[(0, 0), (1, 0), (1, 1), (0, 1)], cell=cell)
    f, w = .055, u1 - u0
    dn, df = -deep + .002, -deep + .055
    ft = rnd.uniform(.75, 1.15)
    W.bar(u0, z0, u0 + f, z1, dn, df, 'Frame', tone=ft); W.bar(u1 - f, z0, u1, z1, dn, df, 'Frame', tone=ft)
    W.bar(u0 + f, z0, u1 - f, z0 + f, dn, df, 'Frame', tone=ft); W.bar(u0 + f, z1 - f, u1 - f, z1, dn, df, 'Frame', tone=ft)
    for k in ((.5,) if stair else (.36,) if w < 1.8 else (.3, .66)):
        W.bar(u0 + w * k, z0 + f, u0 + w * k + f, z1 - f, dn, df, 'Frame', tone=ft)
    if not stair:  # the transom, and the fortochka in it
        zt = z1 - (z1 - z0) * .3; W.bar(u0 + f, zt, u1 - f, zt + f, dn, df, 'Frame', tone=ft)
    W.bar(u0 - .06, z0 - .05, u1 + .06, z0, 0, .09, 'Rusty', tone=.8)

def living(name, bays, floors, mats, kind='slab', seed=1, depth=12., number='7'):
    """
    A lived-in panel block. slab: entrances every fourth bay on the front,
    balconies on the back and beside the entrances, blank ends with the
    house number. tower: square, windows all round, corner balconies.
    """
    rnd.seed(seed)
    B = CBuild(name, mats); L = bays * CW; x0 = -L / 2; H = floors * CH; base = .7
    if kind == 'tower': depth = L
    walls = [((x0, -depth / 2, base), (1, 0, 0), (0, -1, 0), L, 'front'), ((-x0, depth / 2, base), (-1, 0, 0), (0, 1, 0), L, 'back'),
             ((x0, depth / 2, base), (0, -1, 0), (-1, 0, 0), depth, 'end' if kind == 'slab' else 'side'),
             ((-x0, -depth / 2, base), (0, 1, 0), (1, 0, 0), depth, 'end' if kind == 'slab' else 'side')]
    ends = []
    for p, u, n, Lw, role in walls:
        W = Wall(B, p, u, n)
        nb = 4 if role == 'end' else bays
        w = Lw / nb
        if role == 'end': ends.append(W)
        for i in range(nb):
            W.rect(i * w, -base, (i + 1) * w, 0, 'Concrete', .06, 3, (.4, .4, .65, .65), None, (i * .3, 0))
            B.quad(W.P(i * w, 0, .06), W.P((i + 1) * w, 0, .06), W.P((i + 1) * w, 0, 0), W.P(i * w, 0, 0), 'Concrete')
            entry = role == 'front' and (i % 4 == 2 if kind == 'slab' else i == bays // 2)
            balc = (role == 'back' and i % 2 == 1) or (role == 'front' and kind == 'slab' and i % 4 in (1, 3)) or (role == 'side' and i in (0, nb - 1))
            for f in range(floors):
                u0, z = i * w, f * CH
                cell = ((i + .5) / nb, (f + .5) / floors)
                if role == 'end':
                    W.panel(u0, z, w, mat='Panel', low=.6 if f == 0 else .9); continue
                if entry and f == 0:
                    hole = (u0 + .9, z + SEAM, u0 + 2.3, z + 2.2)
                    W.panel(u0, z, holes=hole, low=.5)
                    P = W.P
                    for a, b, c, d in ((P(hole[0], hole[1]), P(hole[0], hole[1], -.3), P(hole[0], hole[3], -.3), P(hole[0], hole[3])), (P(hole[2], hole[1], -.3), P(hole[2], hole[1]), P(hole[2], hole[3]), P(hole[2], hole[3], -.3)),
                                       (P(hole[0], hole[3], -.3), P(hole[2], hole[3], -.3), P(hole[2], hole[3]), P(hole[0], hole[3]))):
                        B.quad(a, b, c, d, 'Concrete', 2, .6)
                    W.rect(hole[0], hole[1], hole[2], hole[3], 'Door', -.3, 1.2, .8)
                    W.bar(hole[0] + .66, hole[1], hole[0] + .74, hole[3], -.3, -.26, 'Frame', tone=.5)
                    W.bar(u0 + .25, z + 2.42, u0 + 2.95, z + 2.6, 0, 1.7, 'Concrete', 2, .8)  # the canopy
                    for x in (u0 + .4, u0 + 2.7): W.bar(x, -base, x + .1, z + 2.42, 1.5, 1.6, 'Rusty', 1, .6)
                    W.bar(u0 + .55, -base, u0 + 2.65, z, 0, 1.6, 'Concrete', 2, .7)  # the steps
                    W.bar(u0 + .4, -base, u0 + 2.8, z - .35, 1.6, 2.2, 'Concrete', 2, .65)
                    W.bar(hole[0] + .5, z + 2.24, hole[0] + .9, z + 2.38, 0, .1, 'EntryLamp')
                    continue
                if entry:  # the stairwell: a tall narrow window between the floors
                    win = (u0 + 1.0, z + .55, u0 + 2.2, z + 2.35)
                    W.panel(u0, z, holes=win, low=.9)
                    cwin(W, *win, (cell[0], cell[1] + 2), stair=True)
                    continue
                hb = balc and f > 0
                win = (u0 + .7, z + SEAM, u0 + 2.75, z + 2.3) if hb else (u0 + .8, z + .85, u0 + 2.5, z + 2.3)
                W.panel(u0, z, holes=win, low=.62 if f == 0 else .92)
                if hb:  # a balcony door and its window, one pane
                    cwin(W, u0 + .7, z + SEAM, u0 + 1.55, z + 2.3, cell); cwin(W, u0 + 1.6, z + .85, u0 + 2.75, z + 2.3, cell)
                    W.rect(u0 + 1.55, z + SEAM, u0 + 1.6, z + 2.3, 'Panel', -.2, 2.7, .7); W.rect(u0 + 1.6, z + SEAM, u0 + 2.75, z + .85, 'Panel', -.2, 2.7, .7)
                    balcony(W, u0 + .25, z, CW - .4)
                else:
                    cwin(W, *win, cell)
        for i in range(nb):
            W.bar(i * w, H, (i + 1) * w, H + .55, -.25, .05, 'Concrete', 3, rnd.uniform(.6, .85))
    # The roof: tar, the lift rooms over the entrances, vents, the aerials.
    R = base + H
    B.quad((x0, -depth / 2, R + .02), (-x0, -depth / 2, R + .02), (-x0, depth / 2, R + .02), (x0, depth / 2, R + .02), 'Tar', 3)
    for i in range(bays):
        x = x0 + (i + .5) * CW
        if (kind == 'slab' and i % 4 == 2) or (kind == 'tower' and i == bays // 2): B.box((x - 1.5, -2.2, R), (x + 1.5, 2.2, R + 2.6), 'Plaster', 1.8, .7)
        elif i % 3 == 1: B.box((x - .35, 1.5, R), (x + .35, 2.4, R + 1.1), 'Brick', 1.5, .7)
        if rnd.random() < .7:
            y = rnd.uniform(-depth / 2 + 1.5, depth / 2 - 1.5); h = rnd.uniform(2.2, 3.8); B.tube([(x, y, R), (x + .1, y, R + h)], [.025] * 2, 'Rust', 4)
            a = rnd.uniform(0, 3)
            for k in range(4):
                d = Vector((math.cos(a), math.sin(a), 0)) * (.5 - k * .07); c = Vector((x + .1, y, R + h - .15 - k * .22))
                B.tube([c - d, c + d], [.012] * 2, 'Rust', 3)
    o = B.done()
    # The house number, big, painted on the ends.
    for W in ends:
        c = W.P(depth / 2, H - 2.2, .03)
        rz = math.atan2(W.u.y, W.u.x)
        text(number, 3.2, .0, 'Paint', o, c, rot=(math.pi / 2, 0, rz), name=f'{name}_number')
    return o

# -------------------------------------------------------- Mikrorayon pieces

def kiosk():
    """A news kiosk: glazed on a concrete base, a sloping roof, ПЕЧАТЬ over the window."""
    B = CBuild('Kiosk', list(M.values()))
    B.box((-1.6, -1.1, 0), (1.6, 1.1, .7), 'PaintedConcrete', 1.2, .75)
    for x in (-1.6, 1.53):
        for y in (-1.1, 1.03): B.box((x, y, .7), (x + .07, y + .07, 2.4), 'KioskBlue')
    W = Wall(B, (-1.55, -1.08, .7), (1, 0, 0), (0, -1, 0)); W.rect(0, 0, 3.1, 1.7, 'Lobby', 0, uv=[(0, 0), (1, 0), (1, 1), (0, 1)])
    for k in range(1, 4): W.bar(k * 3.1 / 4 - .02, 0, k * 3.1 / 4 + .02, 1.7, 0, .03, 'KioskBlue')
    for p, u, n in (((1.55, -1.05, .7), (0, 1, 0), (1, 0, 0)), ((-1.55, 1.05, .7), (0, -1, 0), (-1, 0, 0))):
        Wall(B, p, u, n).rect(0, 0, 2.1, 1.7, 'Lobby', 0, uv=[(0, 0), (.5, 0), (.5, 1), (0, 1)])
    Wall(B, (1.55, 1.08, .7), (-1, 0, 0), (0, 1, 0)).rect(0, 0, 3.1, 1.7, 'KioskBlue', 0, 1.)
    B.box((-1.8, -1.45, 2.4), (1.8, 1.3, 2.75), 'KioskBlue', 1, .8)
    B.box((-1.7, -1.25, 2.75), (1.7, 1.2, 2.85), 'Tar')
    B.box((-1.6, -1.5, 2.45), (1.6, -1.44, 2.72), 'Paint', 1, .9)
    o = B.done()
    text('ПЕЧАТЬ', .26, .02, 'KioskBlue', o, (0, -1.52, 2.5))
    return o

def garages(n=6):
    """A row of lock-up garages: brick walls, iron doors each its own colour, tar roofs; one ajar and lit."""
    B = CBuild('Garages', list(M.values())); w, D, H = 3.3, 6.2, 2.6; L = n * w; x0 = -L / 2
    for i in range(n + 1):
        x = x0 + i * w; B.box((x - .12, -D / 2, 0), (x + .12, D / 2, H), 'Brick', 1.5, rnd.uniform(.6, .85))
    B.box((x0, D / 2 - .24, 0), (-x0, D / 2, H), 'Brick', 1.5, .7, skip='S')
    for i in range(n):
        x = x0 + i * w; mat = rnd.choice(('GarageGreen', 'GarageBlue', 'GarageIron', 'GarageGreen'))
        W = Wall(B, (x + .12, -D / 2, 0), (1, 0, 0), (0, -1, 0)); ww = w - .24
        W.bar(0, 0, ww, .15, -.05, .05, 'Concrete', 2, .6); W.bar(0, 2.25, ww, H, -.05, .02, 'Concrete', 2, .7)
        if i == 2:  # ajar: one leaf swung out, the light on inside
            W.rect(0, .15, ww, 2.25, 'Lobby', -5.8, uv=[(.1, .1), (.9, .1), (.9, .9), (.1, .9)])
            W.bar(0, .15, ww / 2, 2.25, 0, .05, mat, 1.5, .9)
            m = Matrix.Translation(W.P(ww, .15, 0)) @ Matrix.Rotation(-1.1, 4, 'Z')
            B.box((-ww / 2, -.05, 0), (0, 0, 2.1), mat, 1.5, .9, m=m)
        else:
            W.bar(0, .15, ww / 2 - .01, 2.25, 0, .05, mat, 1.5, rnd.uniform(.7, 1)); W.bar(ww / 2 + .01, .15, ww, 2.25, 0, .05, mat, 1.5, rnd.uniform(.7, 1))
            W.bar(ww / 2 - .2, 1.0, ww / 2 + .2, 1.08, .05, .1, 'Rust')
    B.box((x0 - .3, -D / 2 - .35, H), (-x0 + .3, D / 2 + .1, H + .18), 'Tar', 2)
    B.box((x0 - .3, -D / 2 - .35, H - .1), (-x0 + .3, -D / 2 - .2, H + .18), 'Concrete', 2, .6)
    return B.done()

def rocket():
    """The playground rocket: a cage of painted pipe, a nose, three fins, a ladder; rust where the paint has gone."""
    B = CBuild('Rocket', list(M.values()))
    rings = [(.3, 1.1), (1.4, 1.1), (2.5, 1.1), (3.6, 1.1), (4.6, .95), (5.5, .7), (6.3, .4), (7.0, .12)]
    N = 10
    for k, (z, r) in enumerate(rings[:-1]):
        B.tube([(r * math.cos(a), r * math.sin(a), z) for a in np.linspace(0, 2 * math.pi, 25)], [.035] * 25, ('RocketRed', 'RocketYellow', 'RocketBlue')[k % 3], 6)
    for j in range(N):
        a = j / N * 2 * math.pi
        B.tube([(r * math.cos(a), r * math.sin(a), z) for z, r in rings], [.03] * len(rings), 'RocketRed' if j % 2 else 'Rust', 6)
    B.tube([(0, 0, 7.0), (0, 0, 7.9)], [.04, .02], 'RocketYellow', 6)
    for j in range(3):
        a = j / 3 * 2 * math.pi + .3; c, s = math.cos(a), math.sin(a)
        B.tube([(c * 1.1, s * 1.1, 2.6), (c * 2.0, s * 2.0, .9), (c * 2.0, s * 2.0, 0), (c * 1.1, s * 1.1, 0), (c * 1.1, s * 1.1, 2.6)], [.04] * 5, 'RocketBlue', 6)
        for t in (.3, .6): B.tube([(c * (1.1 + .9 * t), s * (1.1 + .9 * t), 0), (c * (1.1 + .9 * t), s * (1.1 + .9 * t), 2.6 - 1.7 * t)], [.025] * 2, 'RocketBlue', 5)
    for z in np.arange(.35, 5.4, .35): B.tube([(-.25, -1.12, z), (.25, -1.12, z)], [.02] * 2, 'Alu', 5)
    for x in (-.25, .25): B.tube([(x, -1.12, 0), (x, -1.12, 5.5)], [.025] * 2, 'Alu', 5)
    return B.done(smooth=50)

def pipes():
    """Heating mains in silver cladding on concrete supports, arched over the path; 60 m along Blender y."""
    B = CBuild('Pipes', list(M.values()))
    def path(x):
        pts = [(x, -30, 1.0), (x, -7.2, 1.0)]
        for k in range(1, 6): a = k / 6 * math.pi / 2; pts.append((x, -7.2 + math.sin(a) * .9, 1.0 + (1 - math.cos(a)) * .9))
        pts += [(x, -6.3, 4.1)]
        for k in range(1, 6): a = k / 6 * math.pi / 2; pts.append((x, -6.3 + (1 - math.cos(a)) * .9, 4.1 + math.sin(a) * .9))
        pts += [(x, 5.4, 5.0)]
        for k in range(1, 6): a = k / 6 * math.pi / 2; pts.append((x, 5.4 + math.sin(a) * .9, 5.0 - (1 - math.cos(a)) * .9))
        pts += [(x, 6.3, 1.9)]
        for k in range(1, 6): a = k / 6 * math.pi / 2; pts.append((x, 6.3 + (1 - math.cos(a)) * .9, 1.9 - math.sin(a) * .9))
        return pts + [(x, 30, 1.0)]
    for x in (-.36, .36):
        pts = path(x); B.tube(pts, [.27] * len(pts), 'Alu', 14, 1.5, .95)
        for y in np.arange(-29.5, 30, 1.0):
            if abs(y) < 7.5: continue
            B.tube([(x, y, 1.0), (x, y + .04, 1.0)], [.285] * 2, 'Alu', 14, 1, .7)
    for y in np.arange(-28, 29, 6):
        if abs(y) < 8: continue
        B.box((-.8, y - .25, 0), (.8, y + .25, .72), 'Concrete', 1.5, .7)
        B.box((-.75, y - .2, .72), (.75, y + .2, .74), 'Rust', 1, .6)
    for y in (-6.75, 5.85):
        for x in (-.75, .75): B.tube([(x, y, 0), (x, y, 5.6)], [.06] * 2, 'Rust', 6)
        B.tube([(-.75, y, 3.6 if y < 0 else 4.5), (.75, y, 3.6 if y < 0 else 4.5)], [.05] * 2, 'Rust', 6)
    return B.done(smooth=45)

def bench():
    B = CBuild('Bench', list(M.values()))
    for x in (-.8, .8): B.box((x - .08, -.25, 0), (x + .08, .25, .42), 'Concrete', 1, .7); B.box((x - .06, .18, .42), (x + .06, .26, .85), 'Concrete', 1, .7)
    for k in range(4): B.box((-1, -.24 + k * .11, .42), (1, -.16 + k * .11, .46), 'BenchWood', .6, rnd.uniform(.7, 1))
    for k in range(2): B.box((-1, .27, .55 + k * .14), (1, .31, .65 + k * .14), 'BenchWood', .6, rnd.uniform(.7, 1))
    return B.done()

# ---------------------------------------------------------- Monument pieces

def plinth():
    """Three granite steps, a clad pedestal with a bronze band and СЛАВА ТРУДУ; the head goes on top (y 5.35)."""
    B = CBuild('Plinth', list(M.values()))
    for k, (w, d) in enumerate(((24, 18), (20, 15), (16, 12))):
        B.box((-w / 2, -d / 2, k * .45), (w / 2, d / 2, (k + 1) * .45), 'Granite', 1.6, .85 - k * .05)
    lo, hi = Vector((-5, -3.5, 1.35)), Vector((5, 3.5, 5.35))
    for p, u, n, Lw in (((-5, -3.5, 1.35), (1, 0, 0), (0, -1, 0), 10), ((5, 3.5, 1.35), (-1, 0, 0), (0, 1, 0), 10), ((-5, 3.5, 1.35), (0, -1, 0), (-1, 0, 0), 7), ((5, -3.5, 1.35), (0, 1, 0), (1, 0, 0), 7)):
        W = Wall(B, p, u, n); k = round(Lw / 1.25)
        for i in range(k):
            for j in range(4):
                W.rect(i * Lw / k + .012, j + .012, (i + 1) * Lw / k - .012, j + 1 - .012, 'Granite', 0, 1.6, rnd.uniform(.75, .95))
                W.rect(i * Lw / k, j, (i + 1) * Lw / k, j + 1, 'Seam', -.01)
        W.bar(0, 3.3, Lw, 3.5, 0, .06, 'Bronze')
    B.box((-5.2, -3.7, 5.35), (5.2, 3.7, 5.6), 'Granite', 1.6, .8)
    B.quad((-5.2, -3.7, 5.6), (5.2, -3.7, 5.6), (5.2, 3.7, 5.6), (-5.2, 3.7, 5.6), 'Granite', 1.6, .9)
    o = B.done()
    text('СЛАВА ТРУДУ', .9, .08, 'Bronze', o, (0, -3.52, 2.2))
    text('1917 — 1977', .45, .05, 'Bronze', o, (0, -3.52, 1.6))
    return o

def star_mesh(B, c, R, depth, mat, up=(0, -1, 0)):
    """A ruby star, faceted: each point a pyramid between the front and back peaks."""
    pts = [Vector((math.cos(math.pi / 2 + i * math.pi / 5) * (R if i % 2 == 0 else R * .4), 0, math.sin(math.pi / 2 + i * math.pi / 5) * (R if i % 2 == 0 else R * .4))) + Vector(c) for i in range(10)]
    f, b = Vector(c) + Vector((0, -depth, 0)), Vector(c) + Vector((0, depth, 0))
    for i in range(10):
        p, q = pts[i], pts[(i + 1) % 10]
        B.quad(q, p, f, f + Vector((0, 0, 1e-4)), mat); B.quad(p, q, b, b + Vector((0, 0, 1e-4)), mat)

def obelisk():
    """A tapering granite shaft with bronze bands, a ruby star on top (centre about y 49.5)."""
    B = CBuild('Obelisk', list(M.values()))
    zs = [0, 2, 46]
    B.tube([(0, 0, z) for z in zs], [3.4, 3.2, 1.7], 'Granite', 4, 2.5, .85, cap=True)
    for z in (2.0, 16, 30, 44):
        r = 3.2 - (3.2 - 1.7) * (z - 2) / 44 + .06
        B.tube([(0, 0, z), (0, 0, z + .5)], [r, r - .01], 'Bronze', 4, 1)
    for z in (46, 47.3): B.tube([(0, 0, z), (0, 0, z + .3)], [1.0, .9], 'Bronze', 12)
    B.tube([(0, 0, 46.3), (0, 0, 47.4)], [.5, .4], 'Bronze', 12)
    # The shaft turned a quarter so its faces, not its corners, face the square;
    # the star, added after, faces the square too.
    rz = Matrix.Rotation(math.pi / 4, 3, 'Z'); B.v = [rz @ v for v in B.v]
    star_mesh(B, (0, 0, 49.6), 2.4, .7, 'StarRuby')
    return B.done(smooth=30)

def saucer():
    """The congress hall: a glazed drum behind concrete fins, a ribbed saucer roof with a lit band, a shallow dome."""
    B = CBuild('Saucer', list(M.values())); N = 48
    B.tube([(0, 0, .3), (0, 0, 9.2)], [15.6, 15.6], 'Lobby', N, 3)
    for i in range(N):
        a = i / N * 2 * math.pi; m = Matrix.Rotation(a, 4, 'Z')
        B.box((-.22, 15.7, 0), (.22, 17.2, 9.6), 'Concrete', 2.5, rnd.uniform(.7, .9), m=m)
    B.box((-18, -18, 0), (18, 18, .3), 'Granite', 2, .7)
    prof = [(15.2, 9.4), (27.0, 11.4), (27.3, 12.4), (26.2, 13.3), (18, 14.6), (9, 15.6), (0, 16.0)]
    K = 96
    for (r0, z0), (r1, z1) in zip(prof, prof[1:]):
        for i in range(K):
            a, b = i / K * 2 * math.pi, (i + 1) / K * 2 * math.pi
            mat = 'HallGlow' if (r0, z0) == (27.0, 11.4) else 'Concrete'
            B.quad((r0 * math.cos(a), r0 * math.sin(a), z0), (r0 * math.cos(b), r0 * math.sin(b), z0), (r1 * math.cos(b), r1 * math.sin(b), z1), (r1 * math.cos(a), r1 * math.sin(a), z1), mat, 3, .8,
                   uv=[(i / K * 30, z0 / 3), ((i + 1) / K * 30, z0 / 3), ((i + 1) / K * 30, z1 / 3), (i / K * 30, z1 / 3)] if mat == 'Concrete' else None)
    for i in range(N):
        a = (i + .5) / N * 2 * math.pi; c, s = math.cos(a), math.sin(a)
        B.tube([(c * 15.4, s * 15.4, 9.3), (c * 26.6, s * 26.6, 11.25)], [.28, .14], 'Concrete', 4, 2, .65)
    # The tower beside it, a star on top.
    tw = Vector((22, -6, 0))
    B.box(tw + Vector((-2.5, -2.5, 0)), tw + Vector((2.5, 2.5, 58)), 'Panel', 2.8, .85)
    for z in range(4, 58, 6): B.box(tw + Vector((-2.6, -2.6, z)), tw + Vector((2.6, 2.6, z + .35)), 'Concrete', 2, .7)
    for z in range(6, 56, 6):
        Wt = Wall(B, tw + Vector((-2.5, -2.5, 0)), (1, 0, 0), (0, -1, 0)); cwin(Wt, 1.6, z, 3.4, z + 3.6, (.5, z / 58 + 2), stair=True)
    star_mesh(B, tw + Vector((0, 0, 62)), 2.2, .55, 'StarRuby')
    B.tube([tw + Vector((0, 0, 58)), tw + Vector((0, 0, 59.6))], [.3, .2], 'Bronze', 8)
    return B.done(smooth=40)

def dk():
    """
    A House of Culture, 64 m long: a glazed lobby behind pilotis, a mural
    across the front between banks of windows, windows round the back and
    sides; ДОМ КУЛЬТУРЫ in neon tubes on a frame on the roof (Neon_0..).
    """
    B = CBuild('DK', list(M.values())); L, D, H, G = 64., 18., 14., 5.
    x0 = -L / 2
    # The lobby: a slab floor out to the colonnade, glass set back.
    B.box((x0, -D / 2 - 3, 0), (-x0, D / 2, .35), 'Granite', 2, .75)
    Wl = Wall(B, (x0, -D / 2 + 3, .35), (1, 0, 0), (0, -1, 0))
    for i in range(16):
        Wl.rect(i * 4, 0, (i + 1) * 4, G - .35, 'Lobby', 0, uv=[(i % 2 * .5, .1), (i % 2 * .5 + .5, .1), (i % 2 * .5 + .5, .9), (i % 2 * .5, .9)])
        Wl.bar(i * 4 - .05, 0, i * 4 + .05, G - .35, 0, .12, 'Frame', tone=.5)
    for i in range(13): x = x0 + 2 + i * 5; B.box((x - .35, -D / 2 - .35, .35), (x + .35, -D / 2 + .35, G), 'Concrete', 2.5, .8)
    B.quad((x0, -D / 2 + 3, G), (-x0, -D / 2 + 3, G), (-x0, -D / 2 - .4, G), (x0, -D / 2 - .4, G), 'Concrete', 3, .5)
    walls = [((x0, -D / 2, G), (1, 0, 0), (0, -1, 0), L, 'front'), ((-x0, D / 2, 0), (-1, 0, 0), (0, 1, 0), L, 'back'),
             ((x0, D / 2, 0), (0, -1, 0), (-1, 0, 0), D, 'side'), ((-x0, -D / 2, 0), (0, 1, 0), (1, 0, 0), D, 'side')]
    rows = 3
    for p, u, n, Lw, role in walls:
        W = Wall(B, p, u, n)
        h0 = 0 if role == 'front' else G
        if role != 'front':  # the ground floor round the back: plinth wall, small windows
            nb = round(Lw / 4)
            for i in range(nb):
                W.panel(i * Lw / nb, 0, Lw / nb, G, mat='Panel', low=.55)
        cols = round(Lw / 3.2); w = Lw / cols
        for i in range(cols):
            for f in range(rows):
                z = h0 + f * 3.0; u0 = i * w
                if role == 'front' and 4 <= i < cols - 4:
                    continue
                win = (u0 + .35, z + .7, u0 + w - .35, z + 2.6)
                W.panel(u0, z, w, 3.0, holes=win, low=.85)
                cwin(W, *win, ((i + .5) / cols, (f + .5) / rows), deep=.25)
        if role == 'front':  # the mural, framed
            u0, u1 = 4 * w, (cols - 4) * w
            W.rect(u0, h0, u1, h0 + 9, 'DKMosaic', 0, uv=[(0, 0), (1, 0), (1, 1), (0, 1)])
            W.bar(u0 - .3, h0 - .1, u0, h0 + 9.1, 0, .3, 'Concrete', 2, .8); W.bar(u1, h0 - .1, u1 + .3, h0 + 9.1, 0, .3, 'Concrete', 2, .8)
        top = (G if role == 'front' else 0) + (9 if role == 'front' else H)
        W.bar(0, top, Lw, top + .8, -.3, .15, 'Concrete', 3, .75)
    B.quad((x0, -D / 2, H + .02), (-x0, -D / 2, H + .02), (-x0, D / 2, H + .02), (x0, D / 2, H + .02), 'Tar', 3)
    # The sign's frame on the roof.
    fy = -D / 2 + 1.2
    for x in np.arange(-26, 26.1, 2.6): B.tube([(x, fy, H), (x, fy, H + 4.6)], [.05] * 2, 'Rust', 5)
    for z in (H + .1, H + 4.5): B.tube([(-26, fy, z), (26, fy, z)], [.05] * 2, 'Rust', 5)
    for x in np.arange(-26, 24, 5.2): B.tube([(x, fy, H), (x + 2.6, fy, H + 4.6)], [.03] * 2, 'Rust', 4); B.tube([(x, fy + 2, H), (x, fy, H + 4.4)], [.03] * 2, 'Rust', 4)
    o = B.done()
    word = 'ДОМ КУЛЬТУРЫ'; adv = 4.1; k = 0
    for i, ch in enumerate(word):
        if ch == ' ': continue
        x = (i - (len(word) - 1) / 2) * adv
        text(ch, 4.0, 0, 'Neon', o, (x, fy - .25, H + .6), outline=True, bevel=.07, name=f'Neon_{k}'); k += 1
    return o

def planter():
    B = CBuild('Planter', list(M.values()))
    for i in range(6):
        a, b = i / 6 * 2 * math.pi, (i + 1) / 6 * 2 * math.pi
        for r0, r1, z0, z1, mat in ((1.2, 1.2, 0, .7, 'Concrete'), (1.2, 1.0, .7, .7, 'Concrete'), (1.0, 0, .62, .62, 'Floor')):
            B.quad((r0 * math.cos(a), r0 * math.sin(a), z0), (r0 * math.cos(b), r0 * math.sin(b), z0), (r1 * math.cos(b), r1 * math.sin(b), z1), (r1 * math.cos(a), r1 * math.sin(a), z1), mat, 1.5, .75)
        if True:
            B.quad((1.0 * math.cos(b), 1.0 * math.sin(b), .62), (1.0 * math.cos(a), 1.0 * math.sin(a), .62), (1.0 * math.cos(a), 1.0 * math.sin(a), .7), (1.0 * math.cos(b), 1.0 * math.sin(b), .7), 'Concrete', 1.5, .5)
    return B.done()

# ------------------------------------------------------------------- Bake

def bake_group(objs, size, tag):
    """Trassa's AO bake, for one group, into its own atlas and its own copies of the materials."""
    for o in objs:
        for i, m in enumerate(o.data.materials):
            key = f'{m.name}.{tag}'
            mm = bpy.data.materials.get(key)
            if not mm: mm = m.copy(); mm.name = key
            o.data.materials[i] = mm
    others = [o for o in bpy.data.objects if o.type == 'MESH' and o not in objs and o.parent not in objs]
    for o in others: o.location.z -= 5000
    im = bpy.data.images.new(f'AO_{tag}', size, size); im.colorspace_settings.name = 'Non-Color'
    for i, o in enumerate(objs):
        o.location = (i * 160, 0, 0); uv = o.data.uv_layers.new(name='AO'); o.data.uv_layers.active = uv
    bpy.ops.mesh.primitive_plane_add(size=3000); floor = bpy.context.object; floor.data.materials.append(bpy.data.materials.new('floor'))
    active(objs[0], objs[1:]); bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=math.radians(50), island_margin=.0004, area_weight=0, correct_aspect=False, scale_to_bounds=False)
    bpy.ops.uv.select_all(action='SELECT'); bpy.ops.uv.average_islands_scale(); bpy.ops.uv.pack_islands(margin=.0004, rotate=True, shape_method='AABB')
    bpy.ops.object.mode_set(mode='OBJECT')
    mats = {m for o in objs for m in o.data.materials}
    for m in mats: n = m.node_tree.nodes.new('ShaderNodeTexImage'); n.image = im; n.name = 'AO'; m.node_tree.nodes.active = n
    sc.cycles.samples = 4 if QUICK else 24
    w = bpy.data.worlds.new('w'); sc.world = w; w.light_settings.distance = 4
    active(objs[0], objs[1:]); sc.render.bake.margin = 3
    bpy.ops.object.bake(type='AO', uv_layer='AO')
    from PIL import Image, ImageFilter
    a = np.empty(size * size * 4, np.float32); im.pixels.foreach_get(a); a = a.reshape(size, size, 4)[::-1, :, 0]
    Image.fromarray((np.clip(a, 0, 1) * 255).astype(np.uint8)).filter(ImageFilter.MedianFilter(3)).convert('RGB').save(f'{WORK}/ao_{tag}.png')
    ao = image(f'{WORK}/ao_{tag}.png', True); g = occlusion_group()
    for m in mats:
        nt = m.node_tree; n = nt.nodes['AO']; n.image = ao; u = nt.nodes.new('ShaderNodeUVMap'); u.uv_map = 'AO'; nt.links.new(u.outputs[0], n.inputs[0])
        gn = nt.nodes.new('ShaderNodeGroup'); gn.node_tree = g; nt.links.new(n.outputs[0], gn.inputs[0])
    for o in objs: o.location = (0, 0, 0); o.data.uv_layers.active_index = 0; o.data.uv_layers[0].active_render = True
    for o in others: o.location.z += 5000
    bpy.data.objects.remove(floor)
    print('ao', tag, a[a > 0].mean())

def export(objs, path):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
        for c in o.children_recursive: c.select_set(True)
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', use_selection=True, export_image_format='AUTO', export_apply=False, export_yup=True, export_cameras=False, export_lights=False,
                              export_animations=False, export_vertex_color='ACTIVE', export_all_vertex_colors=False, export_active_vertex_color_when_no_material=True, export_tangents=False)
    n = sum(tris(o) for o in objs) + sum(tris(c) for o in objs for c in o.children_recursive if c.type == 'MESH')
    print(os.path.basename(path), n, 'triangles', round(os.path.getsize(path) / 1e6, 1), 'MB')

# -------------------------------------------------------------------- Main

drawn(); dk_mosaic()
M = soviet_mats()
mats = list(M.values())
blocks = [living('Block_A', 12, 9, mats, seed=3, number='14'), living('Block_B', 8, 12, mats, seed=7, depth=13, number='9'), living('Block_T', 5, 16, mats, kind='tower', seed=11, number='3')]
stop = bus_stop(mats); active(stop); bpy.ops.object.material_slot_remove_unused()
mk = [stop, kiosk(), garages(), rocket(), pipes(), bench()]
mo = [plinth(), obelisk(), saucer(), dk(), planter()]
for o in blocks + mk + mo: print(o.name, tris(o))
bake_group(blocks, 1024 if QUICK else 2048, 'blocks')
bake_group(mk, 1024 if QUICK else 2048, 'mk')
bake_group(mo, 1024 if QUICK else 2048, 'mo')
lp = lamp()
for o in bpy.data.objects:
    if o.type == 'MESH' and 'Col' in o.data.color_attributes: o.data.color_attributes.active_color = o.data.color_attributes['Col']
export(blocks + mk + [lp], f'{WORK}/soviet-mikrorayon-raw.glb')
export(blocks[:2] + mo + [lp], f'{WORK}/soviet-monument-raw.glb')
bpy.ops.wm.save_as_mainfile(filepath=f'{WORK}/soviet.blend')
