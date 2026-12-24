"""
Build the models of Trassa in Blender.

    python tools/build-trassa.py <polyhaven dir> <work dir> [--quick]

Runs with Blender as a Python module (pip install bpy); from the app it is
Blender -b --factory-startup -P tools/build-trassa.py -- <the same>.
<polyhaven dir> comes from tools/fetch-polyhaven.py, <work dir> holds the output
of tools/trassa-textures.py. Writes <work dir>/trassa-raw.glb, which
tools/prep-trassa.mjs compresses into public/scenes/trassa-hd.glb.

Every prop is a root named for the app (shaders/scene-trassa.ts), its origin on
the ground, 1 unit to the metre. Blender's +y is down the road (glTF -z).

    Car, CarWheel_FL.. (children)   the Lada, its materials rebuilt
    Wreck                           the same car, burnt out and stripped
    Block_A, Block_B, Block_Ruin, Works, WaterTower, BusStop   buildings
    Pole, Lamp, Guardrail, Barrier_A.., Barrel_A.., Tyre, Boulder, Pylon, Log,
    Stump, Bush_A.., Tree_A.., Rubble, Fir_A.. (crossed cards)
    CoolingTower, Mast              the horizon
    Tex_*                           quads carrying the ground's textures

The buildings' ambient occlusion is baked in Cycles into one atlas on their
second UV map, and exported as glTF occlusion.
"""
import bpy
import bmesh
import math
import os
import random
import sys
import numpy as np
from mathutils import Matrix, Vector, noise as mnoise

args = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else sys.argv[1:]
PH, WORK = (os.path.abspath(a) for a in args[:2])
QUICK = '--quick' in args
HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
sc.render.engine = 'CYCLES'

# --------------------------------------------------------------- Materials

IMAGES = {}
def image(path, data=False):
    if path not in IMAGES:
        im = bpy.data.images.load(path)
        im.colorspace_settings.name = 'Non-Color' if data else 'sRGB'
        IMAGES[path] = im
    return IMAGES[path]

def occlusion_group():
    g = bpy.data.node_groups.get('glTF Material Output')
    if not g:
        g = bpy.data.node_groups.new('glTF Material Output', 'ShaderNodeTree')
        g.interface.new_socket('Occlusion', in_out='INPUT', socket_type='NodeSocketFloat')
    return g

def material(name, base=None, nor=None, arm=None, color=(1, 1, 1), rough=.8, metal=0., emit=None, alpha=1., nor_scale=1., double=False, coat=0., vcol=False, clip=False, ao_uv=None):
    if name in bpy.data.materials: bpy.data.materials[name].name = name + '_src'  # an imported one
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    b = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
    def tex(p, data):
        n = nt.nodes.new('ShaderNodeTexImage'); n.image = image(p, data); return n
    col = None
    if base:
        t = tex(base, False); col = t.outputs[0]
        if tuple(color) != (1, 1, 1):
            mx = nt.nodes.new('ShaderNodeMix'); mx.data_type = 'RGBA'; mx.blend_type = 'MULTIPLY'; mx.inputs[0].default_value = 1
            nt.links.new(col, mx.inputs[6]); mx.inputs[7].default_value = (*color, 1); col = mx.outputs[2]
        if clip:
            nt.links.new(t.outputs[1], b.inputs['Alpha'])
        nt.links.new(col, b.inputs['Base Color'])
    else:
        b.inputs['Base Color'].default_value = (*color, 1)
    b.inputs['Roughness'].default_value = rough
    b.inputs['Metallic'].default_value = metal
    if arm:
        t = tex(arm, True); s = nt.nodes.new('ShaderNodeSeparateColor'); nt.links.new(t.outputs[0], s.inputs[0])
        nt.links.new(s.outputs[1], b.inputs['Roughness'])
        if metal > 0: nt.links.new(s.outputs[2], b.inputs['Metallic'])
    if nor:
        t = tex(nor, True); n = nt.nodes.new('ShaderNodeNormalMap'); n.inputs[0].default_value = nor_scale
        nt.links.new(t.outputs[0], n.inputs[1]); nt.links.new(n.outputs[0], b.inputs['Normal'])
    if emit: b.inputs['Emission Color'].default_value = (*emit, 1); b.inputs['Emission Strength'].default_value = 1
    if coat: b.inputs['Coat Weight'].default_value = coat; b.inputs['Coat Roughness'].default_value = .06
    if alpha < 1: b.inputs['Alpha'].default_value = alpha
    m.use_backface_culling = not double
    return m

def ph(name, **kw):
    t = f'{PH}/tex/{name}'
    return dict(base=f'{t}_Diffuse_1k.jpg', nor=f'{t}_nor_gl_1k.jpg', arm=f'{t}_arm_1k.jpg', **kw)

# ---------------------------------------------------------------- Meshes

class Build:
    """Quads with a material and planar UVs in metres, gathered into one mesh."""
    def __init__(self, name, mats):
        self.name, self.mats, self.index = name, mats, {m.name: i for i, m in enumerate(mats)}
        self.v, self.f, self.uv, self.mi, self.col = [], [], [], [], []
    def quad(self, a, b, c, d, mat, scale=1., tone=1., uv=None, off=(0, 0)):
        """a b c d anticlockwise from outside. scale: metres per texture repeat."""
        i = len(self.v)
        a, b, c, d = map(Vector, (a, b, c, d))
        self.v += [a, b, c, d]; self.f.append((i, i + 1, i + 2, i + 3)); self.mi.append(self.index[mat])
        if uv is None:
            u = (b - a).length; v = (d - a).length
            uv = [(off[0], off[1]), (off[0] + u / scale, off[1]), (off[0] + u / scale, off[1] + v / scale), (off[0], off[1] + v / scale)]
        self.uv += uv
        t = tone if isinstance(tone, (list, tuple)) else (tone,) * 4
        self.col += t
    def box(self, lo, hi, mat, scale=1., tone=1., skip='', m=None):
        x0, y0, z0 = lo; x1, y1, z1 = hi
        P = lambda *p: (m @ Vector(p)) if m else Vector(p)
        o = (random.random(), random.random())
        q = lambda k, *p: None if k in skip else self.quad(*[P(*x) for x in p], mat, scale, tone, off=o)
        q('S', (x0, y0, z0), (x1, y0, z0), (x1, y0, z1), (x0, y0, z1)); q('N', (x1, y1, z0), (x0, y1, z0), (x0, y1, z1), (x1, y1, z1))
        q('E', (x1, y0, z0), (x1, y1, z0), (x1, y1, z1), (x1, y0, z1)); q('W', (x0, y1, z0), (x0, y0, z0), (x0, y0, z1), (x0, y1, z1))
        q('T', (x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1)); q('B', (x0, y1, z0), (x1, y1, z0), (x1, y0, z0), (x0, y0, z0))
    def tube(self, pts, radii, mat, sides=8, scale=1., tone=1., cap=False):
        """A tube through points, UVs wrapped round it."""
        pts = [Vector(p) for p in pts]
        rings = []
        ref = Vector((0, 0, 1)) if abs((pts[-1] - pts[0]).normalized().z) < .9 else Vector((1, 0, 0))
        L = 0; Ls = [0]
        for i, p in enumerate(pts):
            d = (pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]).normalized()
            s = d.cross(ref).normalized(); u = s.cross(d); ref = u
            rings.append([p + (s * math.cos(a) + u * math.sin(a)) * radii[i] for a in (j / sides * 2 * math.pi for j in range(sides))])
            if i: L += (p - pts[i - 1]).length; Ls.append(L)
        rep = max(1, round(2 * math.pi * radii[0] / scale))
        for i in range(len(pts) - 1):
            for j in range(sides):
                k = (j + 1) % sides
                self.quad(rings[i][k], rings[i][j], rings[i + 1][j], rings[i + 1][k], mat, tone=tone, uv=[((j + 1) / sides * rep, Ls[i] / scale), (j / sides * rep, Ls[i] / scale), (j / sides * rep, Ls[i + 1] / scale), ((j + 1) / sides * rep, Ls[i + 1] / scale)])
        if cap:
            for j in range(1, sides - 1, 2):
                r = rings[-1]; self.quad(r[0], r[(j + 2) % sides], r[j + 1], r[j], mat, tone=tone)
    def done(self, smooth=None, merge=.0005):
        me = bpy.data.meshes.new(self.name)
        me.from_pydata(self.v, [], self.f)
        uv = me.uv_layers.new(name='UVMap'); uv.data.foreach_set('uv', np.array(self.uv, np.float32).ravel())
        c = me.color_attributes.new('Col', 'FLOAT_COLOR', 'CORNER'); cc = np.ones((len(self.col), 4), np.float32); cc[:, :3] = np.array(self.col, np.float32)[:, None]; c.data.foreach_set('color', cc.ravel())
        me.polygons.foreach_set('material_index', self.mi)
        for m in self.mats: me.materials.append(m)
        me.validate(); me.update()
        o = bpy.data.objects.new(self.name, me); sc.collection.objects.link(o)
        if merge:
            bm = bmesh.new(); bm.from_mesh(me); bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=merge); bm.to_mesh(me); bm.free()
        if smooth is not None: smooth_by_angle(o, smooth)
        return o

def smooth_by_angle(o, deg):
    me = o.data
    me.polygons.foreach_set('use_smooth', [True] * len(me.polygons))
    me.set_sharp_from_angle(angle=math.radians(deg))

def active(o, others=()):
    bpy.ops.object.select_all(action='DESELECT')
    for x in (o, *others): x.select_set(True)
    bpy.context.view_layer.objects.active = o

def modify(o, kind, **kw):
    m = o.modifiers.new(kind, kind)
    for k, v in kw.items(): setattr(m, k, v)
    active(o); bpy.ops.object.modifier_apply(modifier=m.name)

def tris(o):
    return sum(len(p.vertices) - 2 for p in o.data.polygons)

def bring(name, pick=None, new=None, target=None, join=True, ground=True, tint=None):
    """A Poly Haven model: its meshes joined, decimated to target triangles, origin at its foot."""
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=f'{PH}/models/{name}/{name}.gltf')
    got = [o for o in bpy.data.objects if o not in before]
    bpy.context.view_layer.update()
    keep = [o for o in got if o.type == 'MESH' and (not pick or pick(o.name))]
    for o in keep:
        mw = o.matrix_world.copy(); o.parent = None; o.data = o.data.copy(); o.data.transform(mw); o.matrix_world = Matrix()
    for o in got:
        if o not in keep: bpy.data.objects.remove(o)
    o = keep[0]
    if len(keep) > 1: active(o, keep[1:]); bpy.ops.object.join()
    o.name = new or name
    lo, hi = bounds(o)
    o.data.transform(Matrix.Translation((-(lo.x + hi.x) / 2, -(lo.y + hi.y) / 2, -lo.z if ground else 0)))
    if target and tris(o) > target: modify(o, 'DECIMATE', ratio=target / tris(o))
    return o

def bounds(o):
    a = np.empty(len(o.data.vertices) * 3, np.float32); o.data.vertices.foreach_get('co', a); a = a.reshape(-1, 3)
    return Vector(a.min(0)), Vector(a.max(0))

rnd = random.Random(11)
random.seed(5)

# ------------------------------------------------- Drawn textures (work dir)

def drawn():
    """Small textures nobody photographed: lit windows, and a bus stop's mosaic."""
    from PIL import Image, ImageDraw, ImageFilter
    r = np.random.default_rng(3)
    # Eight rooms behind eight windows: lamp light, curtains, a plant, a telly.
    W = Image.new('RGB', (1024, 512))
    for i in range(8):
        hue = [(255, 190, 110), (255, 214, 150), (255, 170, 90), (190, 215, 255), (255, 200, 120), (255, 196, 130), (240, 230, 190), (150, 175, 225)][i]
        yy, xx = np.mgrid[0:256, 0:256] / 256
        cx, cy = r.uniform(.3, .7), r.uniform(.05, .3)
        g = np.exp(-(((xx - cx) / .45) ** 2 + ((yy - cy) / .6) ** 2)) * .95 + .12
        a = g[..., None] * np.array(hue)
        wall = 1 - .25 * (np.sin(xx * 60) > .6)
        a *= wall[..., None]
        im = Image.fromarray(np.clip(a, 0, 255).astype(np.uint8)); d = ImageDraw.Draw(im)
        if i in (1, 4): d.rectangle((20, 150, 90, 256), fill=(40, 24, 14)); d.rectangle((26, 90, 84, 150), fill=(70, 40, 20))
        if i in (0, 6): [d.ellipse((150 + k * 9, 150 - k * 11 % 60, 190 + k * 6, 230), fill=(14, 26, 10)) for k in range(5)]
        a = np.asarray(im.filter(ImageFilter.GaussianBlur(2)), np.float32)
        if i not in (3,):  # curtains, their folds lit from behind
            w = r.uniform(.16, .5)
            fold = .55 + .45 * np.sin(xx * 95 + 3 * np.sin(yy * 3))
            c = np.clip(np.maximum(w - xx, xx - 1 + w) * 40, 0, 1)
            cloth = np.array([(140, 92, 60), (160, 140, 100), (120, 90, 60), (0, 0, 0), (150, 120, 70), (120, 70, 46), (150, 150, 130), (60, 64, 84)][i])
            a = a * (1 - c[..., None]) + (cloth * (.35 + .75 * fold[..., None] * g[..., None])) * c[..., None]
        W.paste(Image.fromarray(np.clip(a, 0, 255).astype(np.uint8)), (i % 4 * 256, i // 4 * 256))
    W.save(f'{WORK}/windows.png')
    # A sun, a rocket and waves, in 4 cm tiles, some of them gone.
    n, m = 110, 58
    yy, xx = np.mgrid[0:m, 0:n].astype(float)
    ang = np.arctan2(46 - yy, xx - 30); rad = np.hypot(46 - yy, xx - 30)
    c = np.where((np.floor(ang * 11 / np.pi) % 2 == 0)[..., None], (214, 160, 60), (176, 70, 44)).astype(float)
    c[rad < 17] = (226, 190, 90); c[rad < 13] = (190, 52, 36)
    wave = 46 + 3 * np.sin(xx * .22); c[yy > wave] = (38, 92, 120); c[yy > wave + 4] = (70, 140, 150); c[yy > wave + 8] = (24, 60, 92)
    rk = (np.abs(xx - 82) < 5 * np.clip((yy - 8) / 10, 0, 1)) & (yy > 8) & (yy < 38); c[rk] = (226, 226, 214)
    c[(np.abs(xx - 82) < 9) & (yy > 30) & (yy < 40) & (np.abs(xx - 82) < yy - 27)] = (180, 40, 34)
    c[(np.hypot(xx - 82, yy - 20) < 2.6)] = (40, 80, 120)
    c *= r.uniform(.72, 1.1, (m, n, 1)); gone = r.random((m, n)) < .035 + .3 * (np.hypot(xx - 98, yy - 50) < 13); c[gone] = (120, 114, 104)
    big = np.kron(c, np.ones((9, 9, 1)))
    g = (np.arange(m * 9) % 9 == 0)[:, None] | (np.arange(n * 9) % 9 == 0)[None]; big[g] = (88, 84, 78)
    Image.fromarray(np.clip(big, 0, 255).astype(np.uint8)).resize((1024, 512)).save(f'{WORK}/mosaic.png')

# ------------------------------------------------------------------- Car

def carmaps():
    """The Lada's own textures, regraded: deeper paint, a lacquer mask, brighter chrome."""
    from PIL import Image
    src = bpy.data.images
    out = {}
    def arr(m, kind):
        nt = bpy.data.materials[m].node_tree
        for n in nt.nodes:
            if n.type == 'TEX_IMAGE':
                l = [k.to_node.type for o in n.outputs for k in o.links]
                k = 'nor' if 'NORMAL_MAP' in l else 'arm' if 'SEPARATE_COLOR' in l or 'SEPRGB' in l else 'base'
                if k == kind:
                    w, h = n.image.size; a = np.empty(w * h * 4, np.float32); n.image.pixels.foreach_get(a)
                    return a.reshape(h, w, 4)[::-1, :, :3].copy()
    sm = lambda a, b, x: (lambda t: t * t * (3 - 2 * t))(np.clip((x - a) / (b - a), 0, 1))
    def save(a, f): Image.fromarray((np.clip(a, 0, 1) * 255 + .5).astype(np.uint8)).save(f'{WORK}/{f}.png')
    b, o, n = (arr('CarBody', k) for k in ('base', 'arm', 'nor'))
    red = sm(.10, .30, b[..., 0] - b[..., 2])
    dusty = sm(.16, .34, b[..., 1])
    rich = np.stack([b[..., 0] * 1.04, b[..., 1] * .42, b[..., 2] * .40], 2)
    keep = red * (1 - .55 * dusty)
    save(b * (1 - keep[..., None]) + rich * keep[..., None], 'car_base')
    rough = np.where(o[..., 2] > .5, o[..., 1] * .55, o[..., 1] * (1 - red * .35))
    save(np.stack([o[..., 0], rough, o[..., 2]], 2), 'car_orm'); save(n, 'car_nor')
    save(np.repeat((red * (1 - .7 * dusty))[..., None], 3, 2), 'car_coat')
    b, o, n = (arr('Details', k) for k in ('base', 'arm', 'nor'))
    met = sm(.35, .75, o[..., 2])[..., None]
    save(b * (1 - met) + (np.clip(b, 0, 1) ** .55 * .95) * met, 'det_base')
    save(np.stack([o[..., 0], o[..., 1] * (1 - .55 * met[..., 0]), o[..., 2]], 2), 'det_orm'); save(n, 'det_nor')
    for m, s in (('Bottom', 'bot'), ('Interior', 'int')):
        for k in ('base', 'arm', 'nor'):
            a = arr(m, k)
            if a is not None: save(a, f'{s}_{"orm" if k == "arm" else k}')

def islands(bm):
    seen = set()
    for f0 in bm.faces:
        if f0 in seen: continue
        st, out = [f0], []; seen.add(f0)
        while st:
            g = st.pop(); out.append(g)
            for v in g.verts:
                for h in v.link_faces:
                    if h not in seen: seen.add(h); st.append(h)
        yield out

def split(o, faces, name):
    """Move a set of face indices into an object of their own."""
    d = o.copy(); d.data = o.data.copy(); d.name = name; sc.collection.objects.link(d)
    for x, keep in ((o, False), (d, True)):
        bm = bmesh.new(); bm.from_mesh(x.data); bm.faces.ensure_lookup_table()
        bmesh.ops.delete(bm, geom=[f for f in bm.faces if (f.index in faces) != keep], context='FACES'); bm.to_mesh(x.data); bm.free()
    return d

def car():
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=f'{HERE}/tools/source/vaz-2107.glb')
    got = [o for o in bpy.data.objects if o not in before]
    bpy.context.view_layer.update()
    carmaps()
    parts = {}
    for o in [o for o in got if o.type == 'MESH']:
        mw = Matrix.Rotation(math.pi, 4, 'Z') @ Matrix.Translation((0, -.25, 0)) @ Matrix.Scale(.01, 4) @ o.matrix_world
        o.parent = None; o.data.transform(mw); o.matrix_world = Matrix(); parts[o.name.replace('Car_', '').rsplit('_', 1)[0]] = o
    for o in got:
        if o.type != 'MESH': bpy.data.objects.remove(o)
    w = lambda n: f'{WORK}/{n}.png'
    paint = material('CarPaint', w('car_base'), w('car_nor'), w('car_orm'), metal=1, coat=1)
    nt = paint.node_tree; b = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
    t = nt.nodes.new('ShaderNodeTexImage'); t.image = image(w('car_coat'), True); nt.links.new(t.outputs[0], b.inputs['Coat Weight'])
    det = material('CarTrim', w('det_base'), w('det_nor'), w('det_orm'), metal=1, double=True)
    M = {
        'CarBody': paint, 'Details': det, 'Bottom': material('CarUnder', w('bot_base'), w('bot_nor'), w('bot_orm'), metal=1, double=True),
        'Interior': material('CarInterior', w('int_base'), w('int_nor'), color=(.5, .5, .5), rough=.85, double=True),
        'Windows': material('CarGlass', color=(.012, .014, .014), rough=.04, alpha=.72, double=True),
    }
    def lens(name, rough):
        m = material(name, w('det_base'), w('det_nor'), rough=rough, alpha=.999)
        nt = m.node_tree; b = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED'); t = next(n for n in nt.nodes if n.type == 'TEX_IMAGE' and n.image.name.startswith('det_base'))
        nt.links.new(t.outputs[0], b.inputs['Emission Color']); b.inputs['Emission Strength'].default_value = 1; b.inputs['Alpha'].default_value = 1
        return m
    head, tail = material('HeadLens', color=(.9, .92, .95), rough=.05, nor=w('det_nor'), emit=(1, 1, 1), alpha=.45), lens('TailLens', .12)
    for k, m in M.items(): parts[k].data.materials.clear(); parts[k].data.materials.append(m)
    lenses = parts['Details_Transparent']; lenses.data.materials.clear(); lenses.data.materials.append(head); lenses.data.materials.append(tail)
    for p in lenses.data.polygons: p.material_index = 0 if p.center.y > 0 else 1
    body = parts['CarBody']
    # The wheels: every island inside a tyre's box, taken off to spin.
    bot = parts['Bottom']; sets = {}
    lo = lambda fs, i: min(v.co[i] for f in fs for v in f.verts); hi = lambda fs, i: max(v.co[i] for f in fs for v in f.verts)
    bm = bmesh.new(); bm.from_mesh(bot.data); bm.faces.ensure_lookup_table(); tyres = {}
    bm2 = bm.copy(); fmap = {}
    # glTF splits vertices at seams: weld a copy to find the islands, keep the indices.
    ly = bm2.faces.layers.int.new('src')
    for f in bm2.faces: f[ly] = f.index
    bmesh.ops.remove_doubles(bm2, verts=bm2.verts, dist=1e-4)
    isl = [(fs, [lo(fs, i) for i in range(3)], [hi(fs, i) for i in range(3)]) for fs in islands(bm2)]
    for fs, a, z in isl:
        if len(fs) > 550 and z[2] - a[2] > .55:
            tyres[('F' if a[1] > 0 else 'B') + ('R' if a[0] > 0 else 'L')] = (a, z)
    for k, (a, z) in tyres.items():
        sets[k] = {f[ly] for fs, l, h in isl if all(l[i] > a[i] - .015 and h[i] < z[i] + .015 for i in range(3)) and max(abs(l[0]), abs(h[0])) > .66 for f in fs}
    bm.free(); bm2.free()
    wheels = []
    # Each split renumbers the faces, so take all four from a pristine copy.
    src = bot.data.copy()
    allf = set().union(*sets.values())
    for k, fs in sets.items():
        o = bot.copy(); o.data = src.copy(); sc.collection.objects.link(o); d = split(o, fs, f'CarWheel_{k}'); bpy.data.objects.remove(o)
        a, z = tyres[k]; c = Vector(((a[0] + z[0]) / 2, (a[1] + z[1]) / 2, (a[2] + z[2]) / 2))
        d.data.transform(Matrix.Translation(-c)); d.location = c; wheels.append(d)
    d = split(bot, allf, 'tmp'); bpy.data.objects.remove(d)
    print('wheels', {k: len(v) for k, v in sets.items()})
    wreck(parts)
    root = bpy.data.objects.new('Car', None); sc.collection.objects.link(root)
    for k, o in parts.items(): o.name = f'Car_{k}'; o.parent = root
    for o in wheels: o.parent = root
    return root

def wreck(parts):
    """The same car, burnt out: rusted through, dented, stripped of glass and wheels."""
    ds = []
    for k in ('CarBody', 'Bottom', 'Interior'):
        d = parts[k].copy(); d.data = d.data.copy(); sc.collection.objects.link(d); ds.append(d)
    active(ds[0], ds[1:]); bpy.ops.object.join(); o = ds[0]; o.name = 'Wreck'
    bm = bmesh.new(); bm.from_mesh(o.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=.0008)
    bmesh.ops.subdivide_edges(bm, edges=[e for e in bm.edges if e.calc_length() > .28], cuts=1, use_grid_fill=True)
    for v in bm.verts:
        n = mnoise.noise_vector(v.co * 1.9 + Vector((3, 1, 7))) * .055 + mnoise.noise_vector(v.co * 6) * .014
        v.co += n
        v.co.z -= .13 * max(0, mnoise.noise(v.co * .9 + Vector((9, 2, 0)))) * (v.co.z > .8)  # the roof sags
        v.co.z -= .17
    uv = bm.loops.layers.uv.active; col = bm.loops.layers.float_color.get('Col') or bm.loops.layers.float_color.new('Col')
    for f in bm.faces:
        n = f.normal; ax = max(range(3), key=lambda i: abs(n[i])); i, j = [(1, 2), (0, 2), (0, 1)][ax]
        for l in f.loops:
            p = l.vert.co; l[uv].uv = (p[i] * .55, p[j] * .55)
            t = .42 + .5 * min(1, max(0, p.z)) + .25 * mnoise.noise(p * 2.3); l[col] = (t, t * .97, t * .94, 1)
    bm.to_mesh(o.data); bm.free()
    o.data.materials.clear(); o.data.materials.append(material('WreckRust', **ph('rusty_metal_04', metal=.0, double=True, vcol=True, color=(.8, .72, .66))))
    for p in o.data.polygons: p.material_index = 0
    smooth_by_angle(o, 32)

# ------------------------------------------------------------- Buildings

def building_mats():
    p = lambda name, n, **k: material(name, **ph(n, vcol=True, **k))
    return [
        p('Panel', 'concrete_wall_008', color=(.86, .87, .88)), p('Plaster', 'worn_plaster_wall'), p('Concrete', 'dirty_concrete', color=(.8, .8, .78)),
        material('Seam', color=(.035, .033, .03), rough=.95, vcol=True), material('Frame', color=(.42, .41, .38), rough=.6, vcol=True),
        material('WindowGlass', color=(.012, .015, .018), rough=.07), material('Interior', color=(.008, .008, .009), rough=1.),
        lit_mat(), p('Rusty', 'rusty_metal_02', metal=.0, color=(.62, .64, .66)), p('Rust', 'rusty_metal_04', metal=.0),
        material('Mosaic', f'{WORK}/mosaic.png', rough=.35), material('BalconyBlue', **ph('rusty_metal_02', color=(.36, .5, .56), vcol=True)),
        p('Brick', 'factory_brick'),
    ]

def lit_mat():
    m = material('WindowLit', f'{WORK}/windows.png', rough=.15)
    nt = m.node_tree; b = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED'); t = next(n for n in nt.nodes if n.type == 'TEX_IMAGE')
    nt.links.new(t.outputs[0], b.inputs['Emission Color']); b.inputs['Emission Strength'].default_value = 1
    return m

CW, CH, SEAM = 3.2, 2.8, .05

class Wall:
    """Draws on a wall: u along it, z up, d out of it."""
    def __init__(self, B, p, u, n): self.B, self.p, self.u, self.n = B, Vector(p), Vector(u), Vector(n)
    def P(self, u, z, d=0): return self.p + self.u * u + self.n * d + Vector((0, 0, z))
    def rect(self, u0, z0, u1, z1, mat, d=0, scale=2.7, tone=1., uv=None, off=(0, 0)):
        if u1 - u0 < 1e-4 or z1 - z0 < 1e-4: return
        self.B.quad(self.P(u0, z0, d), self.P(u1, z0, d), self.P(u1, z1, d), self.P(u0, z1, d), mat, scale, tone, uv, (off[0] + u0 / scale, off[1] + z0 / scale))
    def bar(self, u0, z0, u1, z1, d0, d1, mat, scale=1., tone=1.):
        P = self.P; q = lambda *a: self.B.quad(*a, mat, scale, tone)
        q(P(u0, z0, d1), P(u1, z0, d1), P(u1, z1, d1), P(u0, z1, d1)); q(P(u0, z1, d1), P(u1, z1, d1), P(u1, z1, d0), P(u0, z1, d0)); q(P(u0, z0, d0), P(u1, z0, d0), P(u1, z0, d1), P(u0, z0, d1))
        q(P(u0, z0, d0), P(u0, z0, d1), P(u0, z1, d1), P(u0, z1, d0)); q(P(u1, z0, d1), P(u1, z0, d0), P(u1, z1, d0), P(u1, z1, d1))
    def window(self, u0, z0, u1, z1, state, wall='Panel', deep=.17):
        P, B = self.P, self.B
        dd = 1.1 if state == 'hole' else deep
        t = (.5, .5, .8, .8) if state != 'hole' else (.6, .15, .15, .6)
        for a, b, c, d in ((P(u0, z0), P(u0, z0, -dd), P(u0, z1, -dd), P(u0, z1)), (P(u1, z0, -dd), P(u1, z0), P(u1, z1), P(u1, z1, -dd)),
                           (P(u0, z0), P(u1, z0), P(u1, z0, -dd), P(u0, z0, -dd)), (P(u0, z1, -dd), P(u1, z1, -dd), P(u1, z1), P(u0, z1))):
            B.quad(a, b, c, d, wall, 2.7, .75 if state != 'hole' else .4)
        if state == 'hole':
            self.rect(u0, z0, u1, z1, 'Interior', -dd)
        elif state == 'lit':
            i = rnd.randrange(8); x, y = i % 4 / 4, .5 - i // 4 / 2; e = .01
            self.rect(u0, z0, u1, z1, 'WindowLit', -deep, uv=[(x + e, y + e), (x + .25 - e, y + e), (x + .25 - e, y + .5 - e), (x + e, y + .5 - e)])
        else:
            self.rect(u0, z0, u1, z1, 'Rusty' if state == 'board' else 'WindowGlass', -deep, scale=1.3, tone=.6 if state == 'board' else 1)
            if state == 'board': return
        f, w = .055, u1 - u0
        dn, df = -deep, -deep + .05
        if state == 'hole' and rnd.random() < .5:
            # Shards still in the frame.
            for _ in range(3):
                a = rnd.uniform(u0, u1 - .3); h = rnd.uniform(.15, .5); s = rnd.choice((z0, z1)); k = h if s == z0 else -h
                pts = [P(a, s, dn), P(a + rnd.uniform(.15, .4), s, dn), P(a + rnd.uniform(0, .2), s + k, dn)]
                if k < 0: pts = [pts[1], pts[0], pts[2]]
                B.quad(pts[0], pts[1], pts[2], pts[2] + self.u * .002, 'WindowGlass')
        if state == 'hole' and rnd.random() < .4: return
        ft = rnd.uniform(.6, 1.1)
        self.bar(u0, z0, u0 + f, z1, dn, df, 'Frame', tone=ft); self.bar(u1 - f, z0, u1, z1, dn, df, 'Frame', tone=ft); self.bar(u0 + f, z0, u1 - f, z0 + f, dn, df, 'Frame', tone=ft); self.bar(u0 + f, z1 - f, u1 - f, z1, dn, df, 'Frame', tone=ft)
        for k in ((.36,) if w < 1.8 else (.3, .66)):
            self.bar(u0 + w * k, z0 + f, u0 + w * k + f, z1 - f, dn, df, 'Frame', tone=ft)
        self.bar(u0 - .06, z0 - .05, u1 + .06, z0, 0, .07, 'Rusty', tone=.8)  # the sill's tin
    def panel(self, u, z, w=CW, h=CH, mat='Panel', holes=(), low=1., top=1.):
        """One prefab panel: the seam round it, its own tone and dirt, a rectangular hole."""
        t = rnd.uniform(.72, 1.04); o = (rnd.random(), rnd.random())
        T = lambda z0, z1: tuple(t * (low + (top - low) * k) for k in ((z0 - z) / h, (z0 - z) / h, (z1 - z) / h, (z1 - z) / h))
        s = SEAM
        self.rect(u, z, u + s, z + h, 'Seam'); self.rect(u + s, z, u + w, z + s, 'Seam')
        r = lambda u0, z0, u1, z1, k=1.: self.rect(u0, z0, u1, z1, mat, 0, 2.7, tuple(x * k for x in T(z0, z1)), None, o)
        if not holes: r(u + s, z + s, u + w, z + h); return
        a, b, c, d = holes
        r(u + s, z + s, a, z + h); r(c, z + s, u + w, z + h); r(a, d, c, z + h)
        # Streaked where the rain has run off the sill.
        self.rect(a, z + s, c, b, mat, 0, 2.7, tuple(x * k for x, k in zip(T(z + s, b), (.85, .85, .55, .55))), None, o)

def state(lit=.14, broken=.4):
    r = rnd.random()
    return 'lit' if r < lit else 'hole' if r < lit + broken else 'board' if r < lit + broken + .06 else 'glass'

def balcony(W, u, z, w):
    W.bar(u, z - .12, u + w, z + .02, 0, 1.0, 'Concrete', 3, .75)
    k = rnd.random(); mat = 'BalconyBlue' if k < .4 else 'Rusty' if k < .65 else 'Plaster'
    t = rnd.uniform(.6, 1)
    W.bar(u + .02, z + .08, u + w - .02, z + 1.0, .94, .98, mat, 1.6, t)
    W.bar(u + .02, z + .08, u + .06, z + 1.0, 0, .94, mat, 1.6, t); W.bar(u + w - .06, z + .08, u + w - .02, z + 1.0, 0, .94, mat, 1.6, t)
    W.bar(u, z + 1.0, u + w, z + 1.05, .9, 1.02, 'Rust', 1, .8)
    if rnd.random() < .35:  # glazed in by whoever lived there
        W.bar(u + .03, z + 1.05, u + .07, z + 2.45, .92, .98, 'Frame'); W.bar(u + w - .07, z + 1.05, u + w - .03, z + 2.45, .92, .98, 'Frame'); W.bar(u + .03, z + 2.4, u + w - .03, z + 2.5, 0, 1.0, 'Rusty', 2, .8)
        for i in range(4):
            if rnd.random() < .75: W.rect(u + .07 + i * (w - .14) / 4, z + 1.05, u + .04 + (i + 1) * (w - .14) / 4, z + 2.4, 'WindowGlass', .95)

def block(name, bays, floors, mats, depth=12., gone=lambda i, f: False, lit=.14, broken=.4, balconies=(1, 2), entries=(0,)):
    B = Build(name, mats); L = bays * CW; x0 = -L / 2; H = floors * CH; base = .7
    front, back = Wall(B, (x0, -depth / 2, base), (1, 0, 0), (0, -1, 0)), Wall(B, (-x0, depth / 2, base), (-1, 0, 0), (0, 1, 0))
    for W, side in ((front, 0), (back, 1)):
        for i in range(bays):
            bi = i if side == 0 else bays - 1 - i
            W.rect(i * CW, -base, (i + 1) * CW, 0, 'Concrete', .06, 3, (.4, .4, .65, .65), None, (i * .3, 0))
            B.quad(W.P(i * CW, 0, .06), W.P((i + 1) * CW, 0, .06), W.P((i + 1) * CW, 0, 0), W.P(i * CW, 0, 0), 'Concrete')
            for f in range(floors):
                if gone(bi, f): continue
                u, z = i * CW, f * CH
                stair = side == 0 and (i % 4) == 2
                hb = side == 0 and (i % 4) in balconies and f > 0
                if stair and f == 0:
                    W.panel(u, z, holes=(u + .9, z + SEAM, u + 2.3, z + 2.15), low=.5)
                    W.window(u + .9, z + SEAM, u + 2.3, z + 2.15, 'hole')
                    W.bar(u + .5, z + 2.3, u + 2.7, z + 2.45, 0, 1.5, 'Concrete', 2, .8); W.bar(u + .6, z - .7, u + 2.6, z, 0, 1.6, 'Concrete', 2, .7)
                    continue
                win = (u + .95, z + 1.0, u + 2.35, z + 2.3) if stair else (u + .7, z + SEAM, u + 2.75, z + 2.3) if hb else (u + .8, z + .85, u + 2.5, z + 2.3)
                W.panel(u, z, holes=win, low=.62 if f == 0 else .9)
                W.window(*win, state(lit * (f > 0), broken + .25 * (f == 0)))
                if hb: balcony(W, u + .25, z, CW - .4)
        # Grass-roots damp and the parapet.
        for i in range(bays):
            bi = i if side == 0 else bays - 1 - i
            if not gone(bi, floors - 1): W.bar(i * CW, H, (i + 1) * CW, H + .55, -.25, .05, 'Concrete', 3, rnd.uniform(.6, .85))
    for x, n, b in ((x0, -1, 0), (-x0, 1, bays - 1)):
        W = Wall(B, (x, depth / 2 if n < 0 else -depth / 2, base), (0, 1 if n > 0 else -1, 0), (n, 0, 0))
        k = 4; w = depth / k
        for j in range(k):
            W.rect(j * w, -base, (j + 1) * w, 0, 'Concrete', .0, 3, (.4, .4, .65, .65))
            for f in range(floors):
                if gone(b, f): continue
                if j in (1,) and name != 'Block_B': win = (j * w + .9, f * CH + .95, j * w + 2.1, f * CH + 2.2); W.panel(j * w, f * CH, w, holes=win); W.window(*win, state(lit, broken))
                else: W.panel(j * w, f * CH, w, mat='Panel')
        if not gone(b, floors - 1): W.bar(0, H, depth, H + .55, -.25, .05, 'Concrete', 3, .75)
    for i in range(bays):
        top = max((f + 1 for f in range(floors) if not gone(i, f)), default=0)
        X = x0 + i * CW
        if top == floors: B.quad((X, -depth / 2, base + H + .02), (X + CW, -depth / 2, base + H + .02), (X + CW, depth / 2, base + H + .02), (X, depth / 2, base + H + .02), 'Concrete', 3, .35)
        # The collapse: floors and party walls laid open, their edges broken, rebar hanging out.
        if top < floors or any(gone(k, floors - 1) for k in (i - 1, i + 1) if 0 <= k < bays):
            for f in range(top + 1):
                z = base + f * CH
                if f == top and top == floors: continue
                e = rnd.uniform(-.5, .2)
                B.box((X, -depth / 2 + .05 - (e if f == top else 0), z - .2), (X + CW, depth / 2 - .05 + (e if f == top else 0), z), 'Concrete', 3, rnd.uniform(.5, .85))
            for xx in (X, X + CW):
                for f in range(top):
                    z = base + f * CH
                    B.box((xx - .08, -depth / 2 + .1, z), (xx + .08, -1, z + CH - .2), 'Plaster', 1.8, rnd.uniform(.55, .95)); B.box((xx - .08, .6, z), (xx + .08, depth / 2 - .1, z + CH - .2), 'Plaster', 1.8, rnd.uniform(.5, .9))
            z = base + top * CH
            for _ in range(9 if top < floors else 0):
                x, y = X + rnd.uniform(0, CW), rnd.choice((-1, 1)) * (depth / 2 - .1); s = 1 if y > 0 else -1
                l = rnd.uniform(.5, 1.6)
                B.tube([(x, y, z - .1), (x + rnd.uniform(-.1, .1), y + s * l * .6, z - .05), (x + rnd.uniform(-.3, .3), y + s * l, z - rnd.uniform(.2, .9))], [.012] * 3, 'Rust', 4, tone=.6)
            # Stubs of outer wall left standing on the top floor.
            for W, ii in ((front, i), (back, bays - 1 - i)):
                if top and top < floors and rnd.random() < .7:
                    a = rnd.uniform(0, 1.4); W.bar(ii * CW + a, top * CH, ii * CW + a + rnd.uniform(.5, 1.6), top * CH + rnd.uniform(.4, 1.9), -.2, 0, 'Panel', 2.7, .8)
    # On the roof: vents, the stairhead, aerials.
    R = base + H
    for i in range(bays):
        if gone(i, floors - 1): continue
        x = x0 + (i + .5) * CW
        if i % 4 == 2: B.box((x - 1.4, -2, R), (x + 1.4, 2, R + 2.2), 'Plaster', 1.8, .7)
        elif i % 2: B.box((x - .4, 1, R), (x + .4, 2.6, R + 1.3), 'Brick', 1.5, .7)
        if rnd.random() < .6:
            y = rnd.uniform(-3, 3); h = rnd.uniform(2, 3.6); B.tube([(x, y, R), (x + .1, y, R + h)], [.025] * 2, 'Rust', 4)
            for k in range(4): B.tube([(x - .5 + k * .07, y, R + h - .15 - k * .22), (x + .5 - k * .07, y, R + h - .15 - k * .22)], [.012] * 2, 'Rust', 3)
    return B.done()

def lump(B, c, r, mat, tone, sq=1.):
    """A broken lump of concrete: a box, its corners knocked in."""
    m = Matrix.Translation(c) @ Matrix.Rotation(rnd.uniform(0, 6.3), 4, Vector((rnd.uniform(-1, 1), rnd.uniform(-1, 1), rnd.uniform(.2, 1))).normalized())
    s = Vector((r * rnd.uniform(.7, 1.4), r * rnd.uniform(.5, 1), r * rnd.uniform(.25, .6) * sq))
    P = [m @ Vector((x * s.x * rnd.uniform(.7, 1.1), y * s.y * rnd.uniform(.7, 1.1), z * s.z * rnd.uniform(.8, 1.1))) for x, y, z in ((-1, -1, -1), (1, -1, -1), (1, 1, -1), (-1, 1, -1), (-1, -1, 1), (1, -1, 1), (1, 1, 1), (-1, 1, 1))]
    for q in ((0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7), (4, 5, 6, 7), (3, 2, 1, 0)): B.quad(*[P[k] for k in q], mat, 2, tone * rnd.uniform(.8, 1.1))

def heap(B, cx, cy, rx, ry, h, n):
    for _ in range(n):
        a, d = rnd.uniform(0, 6.3), rnd.random() ** .7; z = h * (1 - d) ** 1.2
        lump(B, Vector((cx + math.cos(a) * d * rx, cy + math.sin(a) * d * ry, z * rnd.uniform(.5, 1))), rnd.uniform(.25, .95) * (1.15 - .5 * d), rnd.choice(('Concrete', 'Panel', 'Plaster', 'Concrete')), rnd.uniform(.55, 1))
    for _ in range(n // 7):
        a = rnd.uniform(0, 6.3); d = rnd.random() * .8; p = Vector((cx + math.cos(a) * d * rx, cy + math.sin(a) * d * ry, h * (1 - d) * .6))
        B.tube([p, p + Vector((rnd.uniform(-.4, .4), rnd.uniform(-.4, .4), .7)), p + Vector((rnd.uniform(-1, 1), rnd.uniform(-1, 1), rnd.uniform(.6, 1.5)))], [.014] * 3, 'Rust', 4, tone=.6)

def ruin(mats):
    cut = [5, 5, 5, 4, 3, 1, 1, 0, 2]
    o = block('Block_Ruin', 9, 5, mats, gone=lambda i, f: f >= cut[i], lit=0, broken=.86)
    B = Build('heap', mats); heap(B, 8.6, 0, 7.5, 9, 3.2, 230); heap(B, 1, -7.5, 6, 2.6, .9, 60)
    h = B.done(); active(o, [h]); bpy.ops.object.join(); return o

def works(mats):
    B = Build('Works', mats); n, w, D, H = 7, 5.4, 18, 7.5; L = n * w; x0 = -L / 2
    for (p, u, nn) in (((x0, -D / 2, 0), (1, 0, 0), (0, -1, 0)), ((-x0, D / 2, 0), (-1, 0, 0), (0, 1, 0))):
        W = Wall(B, p, u, nn)
        for i in range(n):
            a = i * w
            W.bar(a - .3, 0, a + .3, H, -.1, .25, 'Concrete', 3, .75)
            W.rect(a + .3, 0, a + w - .3, 1.3, 'Brick', 0, 1.5, (.5, .5, .8, .8), None, (a * .37, 0)); W.rect(a + .3, 6.3, a + w - .3, H, 'Brick', 0, 1.5, .75, None, (a * .37, 0))
            W.rect(a + .3, 1.3, a + w - .3, 6.3, 'Interior', -.7)
            for z0, z1 in ((1.3, 1.36), (6.24, 6.3)): B.quad(W.P(a + .3, z0 if z0 < 2 else z1, 0), W.P(a + w - .3, z0 if z0 < 2 else z1, 0), W.P(a + w - .3, z0 if z0 < 2 else z1, -.7), W.P(a + .3, z0 if z0 < 2 else z1, -.7), 'Concrete')
            c, r = 7, 6; pw, phh = (w - .6) / c, 5 / r
            for j in range(c):
                for k in range(r):
                    if rnd.random() > .42 + .1 * k / r: W.rect(a + .3 + j * pw, 1.3 + k * phh, a + .3 + (j + 1) * pw, 1.3 + (k + 1) * phh, 'WindowGlass' if rnd.random() < .85 else 'Rusty', -.1, 1, .7)
            for j in range(1, c): W.bar(a + .3 + j * pw - .02, 1.3, a + .3 + j * pw + .02, 6.3, -.13, -.07, 'Rust', 1, .7)
            for k in range(1, r): W.bar(a + .3, 1.3 + k * phh - .02, a + w - .3, 1.3 + k * phh + .02, -.13, -.07, 'Rust', 1, .7)
    for s in (-1, 1):
        W = Wall(B, (s * L / 2, -s * D / 2, 0), (0, s, 0), (s, 0, 0))
        W.rect(0, 0, D, H, 'Brick', 0, 1.5, (.55, .55, .85, .85)); W.rect(D / 2 - 2, 0, D / 2 + 2, 4.4, 'Rusty', .05, 2, .6)
    for i in range(n):  # the saw-tooth roof
        a, b = x0 + i * w, x0 + (i + 1) * w
        B.quad((a, -D / 2, H + 2), (b, -D / 2, H), (b, D / 2, H), (a, D / 2, H + 2), 'Rusty', 2, .5); B.quad((a, D / 2, H), (a, -D / 2, H), (a, -D / 2, H + 2), (a, D / 2, H + 2), 'WindowGlass')
        for y, o in ((-D / 2, 0), (D / 2, 1)):
            q = [(a, y, H), (b, y, H), (b, y, H + .001), (a, y, H + 2)]; B.quad(*(q if not o else [q[1], q[0], q[3], q[2]]), 'Brick', 1.5, .7)
    N = 20; rad = lambda z: 1.9 - z / 34 * .8
    zs = [0, 2, 8, 14, 20, 26, 32, 32.6, 34]
    B.tube([(L / 2 + 6, 3, z) for z in zs], [rad(z) + (.18 if z in (2 * 0, 32.6, 34) else 0) for z in zs], 'Brick', N, 1.5, .8)
    for z in (9, 17, 25): B.tube([(L / 2 + 6, 3, z), (L / 2 + 6, 3, z + .15)], [rad(z) + .04] * 2, 'Rust', N, 2, .6)
    heap(B, x0 - 4, -4, 3.5, 4, 1.3, 60)
    return B.done(smooth=30)

def water_tower(mats):
    B = Build('WaterTower', mats)
    prof = [(1.1, 0), (1.1, .5), (.62, .55), (.62, 10.5), (1.55, 12.3), (1.55, 17), (.2, 18.2), (.2, 18.8)]
    pts, rad = [], []
    for r, z in prof: pts.append((0, 0, z)); rad.append(r)
    B.tube(pts, rad, 'Rusty', 24, 2, .85)
    for x in (-.2, .2): B.tube([(x, -.8, .5), (x, -.8, 10.6), (x, -1.75, 12.4), (x, -1.75, 17.1)], [.025] * 4, 'Rust', 4)
    for k in range(52):
        z = .9 + k * .31; y = -.8 if z < 10.6 else -.8 - min(1, (z - 10.6) / 1.8) * .95
        B.tube([(-.2, y, z), (.2, y, z)], [.014] * 2, 'Rust', 3)
    for a in range(3): t = a * 2.094 + .5; B.tube([(math.cos(t) * 1.5, math.sin(t) * 1.5, 12.8), (math.cos(t) * 9, math.sin(t) * 9, 0)], [.02] * 2, 'Rust', 4)
    return B.done(smooth=40)

def bus_stop(mats):
    B = Build('BusStop', mats)
    B.box((-3, -1.6, 0), (3, 1.4, .18), 'Concrete', 3, .7)
    W = Wall(B, (-2.6, 1.0, .18), (1, 0, 0), (0, -1, 0)); W.rect(0, 0, 5.2, .35, 'Concrete', 0, 3, .6); W.rect(0, .35, 5.2, 2.75, 'Mosaic', 0, uv=[(0, 0), (1, 0), (1, 1), (0, 1)])
    B.box((-2.6, 1.0, .18), (2.6, 1.25, 2.95), 'Concrete', 3, .7, skip='S')
    for x in (-2.6, 2.4): B.box((x, -.6, .18), (x + .2, 1.0, 2.75), 'Concrete', 3, .8)
    # A folded concrete canopy, flung out over the road.
    n = 6
    for i in range(n):
        a, b = -3.3 + i * 1.1, -3.3 + (i + 1) * 1.1; z = lambda k, y: 2.8 + (.32 if k % 2 else 0) + (1.3 - y) * .16
        for up in (1, 0):
            d = .12 * up; q = [(a, -1.9, z(i, -1.9) + d), (b, -1.9, z(i + 1, -1.9) + d), (b, 1.5, z(i + 1, 1.5) + d), (a, 1.5, z(i, 1.5) + d)]
            B.quad(*(q if up else q[::-1]), 'Concrete', 3, .9 if up else .6)
        B.quad((a, -1.9, z(i, -1.9)), (b, -1.9, z(i + 1, -1.9)), (b, -1.9, z(i + 1, -1.9) + .12), (a, -1.9, z(i, -1.9) + .12), 'Concrete', 3, .8)
    B.box((-2.1, .45, .55), (2.1, .85, .62), 'Rusty', 1, .8); [B.box((x, .5, .18), (x + .12, .8, .55), 'Concrete', 2, .7) for x in (-1.8, 0, 1.7)]
    return B.done()

def bake_ao(objs, size):
    """Ambient occlusion of the buildings, into one atlas on a second UV map."""
    im = bpy.data.images.new('AO', size, size); im.colorspace_settings.name = 'Non-Color'
    for i, o in enumerate(objs):
        o.location = (i * 120, 0, 0); uv = o.data.uv_layers.new(name='AO'); o.data.uv_layers.active = uv
    bpy.ops.mesh.primitive_plane_add(size=1500); floor = bpy.context.object; floor.data.materials.append(bpy.data.materials.new('floor'))
    active(objs[0], objs[1:]); bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=math.radians(50), island_margin=.0004, area_weight=0, correct_aspect=False, scale_to_bounds=False)
    bpy.ops.uv.select_all(action='SELECT'); bpy.ops.uv.average_islands_scale(); bpy.ops.uv.pack_islands(margin=.0004, rotate=True, shape_method='AABB')
    bpy.ops.object.mode_set(mode='OBJECT')
    mats = {m for o in objs for m in o.data.materials}
    for m in mats: n = m.node_tree.nodes.new('ShaderNodeTexImage'); n.image = im; n.name = 'AO'; m.node_tree.nodes.active = n
    sc.cycles.samples = 4 if QUICK else 24
    w = bpy.data.worlds.new('w'); sc.world = w; w.light_settings.distance = 5
    active(objs[0], objs[1:]); sc.render.bake.margin = 3
    bpy.ops.object.bake(type='AO', uv_layer='AO')
    from PIL import Image, ImageFilter
    a = np.empty(size * size * 4, np.float32); im.pixels.foreach_get(a); a = a.reshape(size, size, 4)[::-1, :, 0]
    Image.fromarray((np.clip(a, 0, 1) * 255).astype(np.uint8)).filter(ImageFilter.MedianFilter(3)).convert('RGB').save(f'{WORK}/ao.png')
    ao = image(f'{WORK}/ao.png', True); g = occlusion_group()
    for m in mats:
        nt = m.node_tree; n = nt.nodes['AO']; n.image = ao; u = nt.nodes.new('ShaderNodeUVMap'); u.uv_map = 'AO'; nt.links.new(u.outputs[0], n.inputs[0])
        gn = nt.nodes.new('ShaderNodeGroup'); gn.node_tree = g; nt.links.new(n.outputs[0], gn.inputs[0])
    for o in objs: o.location = (0, 0, 0); o.data.uv_layers.active_index = 0; o.data.uv_layers[0].active_render = True
    bpy.data.objects.remove(floor)
    print('ao', a[a > 0].mean())

# ---------------------------------------------------------------- Roadside

def lamp():
    """A Soviet street lamp: a tapering concrete post, a bent arm, a cobra's head."""
    c = material('LampPost', **ph('dirty_concrete', vcol=True)); r = material('LampMetal', color=(.32, .34, .33), rough=.5, metal=.7, vcol=True); g = material('LampGlass', color=(.8, .8, .78), rough=.2, emit=(1, 1, 1))
    B = Build('Lamp', [c, r, g])
    B.tube([(0, 0, -.3), (0, 0, 2), (0, 0, 8)], [.17, .15, .1], 'LampPost', 8, 1.2, .85, cap=True)
    B.box((-.12, -.17, .9), (.12, -.12, 1.5), 'LampMetal', tone=.7)
    for z in (7.2, 7.75): B.tube([(0, 0, z), (0, 0, z + .07)], [.13, .13], 'LampMetal', 8, tone=.7)
    arm = [(0, 0, 7.3), (.12, 0, 7.9), (.45, 0, 8.45), (1.0, 0, 8.75), (1.7, 0, 8.86)]
    B.tube(arm, [.035] * 5, 'LampMetal', 8)
    n = 7; rows = [(1.6 + .95 * i / (n - 1), .16 * math.sin(math.pi * (.18 + .74 * i / (n - 1))) + .02, .1 * math.sin(math.pi * (.15 + .75 * i / (n - 1))) + .02) for i in range(n)]
    for (x0, w0, h0), (x1, w1, h1) in zip(rows, rows[1:]):
        for a, b in ((0, .25), (.25, .5), (.5, .75), (.75, 1)):
            p = lambda x, w, h, t: (x, -w * math.cos(math.pi * t), 8.86 + h * math.sin(math.pi * t))
            B.quad(p(x1, w1, h1, a), p(x1, w1, h1, b), p(x0, w0, h0, b), p(x0, w0, h0, a), 'LampMetal')
        lit = 1.85 < (x0 + x1) / 2 < 2.5
        B.quad((x0, w0, 8.86 - .035 * lit), (x1, w1, 8.86 - .035 * lit), (x1, -w1, 8.86 - .035 * lit), (x0, -w0, 8.86 - .035 * lit), 'LampGlass' if lit else 'LampMetal')
    return B.done(smooth=40)

def guardrail():
    """4 m of W-beam on steel posts; the pieces run on end to end."""
    B = Build('Guardrail', [material('Rail', **ph('rusty_metal_02', vcol=True, color=(.72, .74, .76))), material('RailPost', **ph('rusty_metal_04', vcol=True))])
    prof = [(.0, .42), (.045, .45), (.05, .50), (.0, .56), (.0, .60), (.05, .66), (.045, .71), (.0, .74)]
    for s in (1, -1):
        for (d0, z0), (d1, z1) in zip(prof, prof[1:]):
            q = [(-d0 - (s < 0) * -.004, -2, z0), (-d1 - (s < 0) * -.004, -2, z1), (-d1 - (s < 0) * -.004, 2, z1), (-d0 - (s < 0) * -.004, 2, z0)]
            uv = [(z0 * 1.4, 0), (z1 * 1.4, 0), (z1 * 1.4, 3), (z0 * 1.4, 3)]
            B.quad(*(q if s < 0 else q[::-1]), 'Rail', tone=.95 if s > 0 else .5, uv=uv if s < 0 else uv[::-1])
    for y in (-1, 1):
        B.box((.06, y - .05, -.2), (.16, y + .05, .72), 'RailPost', 1, .8); B.box((.0, y - .08, .53), (.08, y + .08, .63), 'RailPost', 1, .7)
    return B.done(smooth=50)

def tree(name, seed, bark):
    r = random.Random(seed); B = Build(name, [bark]); n = [0]
    def grow(p, d, l, rad, lev):
        k = 7 if lev == 0 else 4 if lev < 3 else 3; pts, rr = [p.copy()], [rad * (1.5 if lev == 0 else 1)]; end = rad * (.55 if lev < 4 else .3)
        for i in range(k):
            d = (d + Vector((r.gauss(0, .13), r.gauss(0, .13), r.gauss(.03 if lev else .02, .07))) * (1 + lev * .35)).normalized()
            p = p + d * l / k; pts.append(p.copy()); rr.append(rad + (end - rad) * (i + 1) / k)
            if lev < 4 and i >= (2 if lev == 0 else 1) and r.random() < (.75 if lev < 3 else .5):
                side = d.cross(Vector((r.gauss(0, 1), r.gauss(0, 1), r.gauss(0, 1)))).normalized()
                grow(p, (d * r.uniform(.35, .8) + side).normalized(), l * r.uniform(.4, .68), rr[-1] * r.uniform(.45, .68), lev + 1)
        B.tube(pts, rr, bark.name, (9, 7, 5, 3, 3)[lev], .8, .8)
        if lev < 4:
            for _ in range(2 if lev < 3 else 1):
                side = d.cross(Vector((r.gauss(0, 1), r.gauss(0, 1), r.gauss(0, 1)))).normalized()
                grow(p, (d + side * r.uniform(.3, .8)).normalized(), l * r.uniform(.45, .7), end * .8, lev + 1)
    grow(Vector((0, 0, -.2)), Vector((r.uniform(-.12, .12), r.uniform(-.12, .12), 1)).normalized(), r.uniform(4.2, 5.4), r.uniform(.17, .24), 0)
    o = B.done(smooth=80); print(name, tris(o)); return o

def tuft(name, seed, blades, h, spread):
    """A tuft of dry grass: bent blades, dark at the root and bleached at the tip."""
    r = random.Random(seed); B = Build(name, [bpy.data.materials.get('DryGrass') or material('DryGrass', color=(.9, .78, .5), rough=.9, vcol=True, double=True)])
    for _ in range(blades):
        a, d = r.uniform(0, 6.3), spread * r.random() ** .6; p = Vector((math.cos(a) * d, math.sin(a) * d, 0)); l = h * r.uniform(.5, 1.15)
        t = r.uniform(0, 6.3); lean = Vector((math.cos(t), math.sin(t), 0)); s = Vector((-lean.y, lean.x, 0)); k = r.uniform(.15, .75); w = r.uniform(.006, .013); g = r.uniform(.45, 1)
        q = [p + lean * l * k * u * u + Vector((0, 0, l * u * (1 - .25 * k * u))) for u in (0, .5, 1)]
        B.quad(q[0] - s * w, q[0] + s * w, q[1] + s * w * .8, q[1] - s * w * .8, 'DryGrass', tone=[.16 * g, .16 * g, .55 * g, .55 * g])
        B.quad(q[1] - s * w * .8, q[1] + s * w * .8, q[2] + s * .0012, q[2] - s * .0012, 'DryGrass', tone=[.55 * g, .55 * g, g, g])
    return B.done(merge=0)

def rubble(mats):
    B = Build('Rubble', mats); heap(B, 0, 0, 2.4, 2, 1.0, 55); return B.done()

def pole():
    return bring('modular_electricity_poles', pick=POLE_PICK, new='Pole', target=9000)

def pole_pick():
    """The model is a kit; its first finished pole is what stands within a metre of its tallest left-hand post."""
    global POLE_PICK
    before = set(bpy.data.objects); bpy.ops.import_scene.gltf(filepath=f'{PH}/models/modular_electricity_poles/modular_electricity_poles.gltf'); bpy.context.view_layer.update()
    got = [o for o in bpy.data.objects if o not in before]; ms = [o for o in got if o.type == 'MESH']
    c = {o.name: sum(((o.matrix_world @ Vector(v)) for v in o.bound_box), Vector()) / 8 for o in ms}
    z = {o.name: max((o.matrix_world @ Vector(v)).z for v in o.bound_box) for o in ms}
    x0 = min(c[o.name].x for o in ms if max(o.dimensions) > 4.5); names = {o.name.split('.')[0] + '|%.2f' % c[o.name].x for o in ms if abs(c[o.name].x - x0) < 1}
    print('pole parts', len(names), 'at', x0, 'top', max(z[n] for n in z if abs(c[n].x - x0) < 1))
    ids = {o.name for o in ms if abs(c[o.name].x - x0) < 1}
    for o in got: bpy.data.objects.remove(o)
    POLE_PICK = lambda n: n in ids

def firs():
    """Three spruces, rendered as cards: the sky's soft light in the picture, the app's light on the card."""
    names = []
    before = set(bpy.data.objects); bpy.ops.import_scene.gltf(filepath=f'{PH}/models/fir_sapling_medium/fir_sapling_medium.gltf'); bpy.context.view_layer.update()
    got = [o for o in bpy.data.objects if o not in before]; ms = sorted([o for o in got if o.type == 'MESH'], key=lambda o: -o.dimensions.z)[:3]
    for o in bpy.data.objects: o.hide_render = o not in ms
    w = sc.world or bpy.data.worlds.new('w'); sc.world = w; w.use_nodes = True
    next(n for n in w.node_tree.nodes if n.type == 'BACKGROUND').inputs[0].default_value = (1, 1, 1, 1)
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); sc.collection.objects.link(cam); sc.camera = cam; cam.data.type = 'ORTHO'; cam.rotation_euler = (math.pi / 2, 0, 0)
    sc.render.film_transparent = True; sc.view_settings.view_transform = 'Standard'; sc.cycles.samples = 24; sc.render.image_settings.file_format = 'PNG'; sc.render.image_settings.color_mode = 'RGBA'; sc.render.image_settings.color_depth = '8'
    sc.render.resolution_x, sc.render.resolution_y = 512, 1024
    from PIL import Image
    S = Image.new('RGBA', (1536, 1024)); dims = []
    for i, o in enumerate(ms):
        for x in ms: x.hide_render = x is not o
        P = [o.matrix_world @ Vector(c) for c in o.bound_box]; lo = Vector([min(p[k] for p in P) for k in range(3)]); hi = Vector([max(p[k] for p in P) for k in range(3)])
        H = max(hi.z - lo.z, 2 * (hi.x - lo.x)) * 1.01; cam.data.ortho_scale = H; cam.location = ((lo.x + hi.x) / 2, lo.y - 20, lo.z + H / 2); cam.data.clip_end = 100
        sc.render.filepath = f'{WORK}/fir{i}.png'; bpy.ops.render.render(write_still=True); S.paste(Image.open(sc.render.filepath), (i * 512, 0)); dims.append(H)
    # Bleed the colour outward under the clear parts, or mip-mapping fringes the needles white.
    a = np.asarray(S, np.float32) / 255; rgb, al = a[..., :3] * a[..., 3:], a[..., 3:].copy(); cur, ca = rgb, al
    from scipy.ndimage import uniform_filter
    out = a[..., :3].copy(); have = al[..., 0] > .5
    for k in (3, 9, 27, 81):
        num, den = uniform_filter(rgb, (k, k, 1)), uniform_filter(al, (k, k, 1)); fill = ~have & (den[..., 0] > 1e-3); out[fill] = (num / np.maximum(den, 1e-6))[fill]; have |= fill
    out[~have] = out[have].mean(0)
    Image.fromarray((np.concatenate([np.clip(out, 0, 1), al], 2) * 255).astype(np.uint8)).save(f'{WORK}/fir.png')
    for o in got + [cam]: bpy.data.objects.remove(o)
    m = material('Fir', f'{WORK}/fir.png', rough=.95, clip=True, double=True)
    res = []
    for i, H in enumerate(dims):
        B = Build(f'Fir_{"ABC"[i]}', [m]); w = H / 4
        for a in (0, math.pi / 2):
            c, s = math.cos(a) * w, math.sin(a) * w; B.quad((-c, -s, 0), (c, s, 0), (c, s, H), (-c, -s, H), 'Fir', uv=[(i / 3, 0), ((i + 1) / 3, 0), ((i + 1) / 3, 1), (i / 3, 1)])
        o = B.done(merge=0); res.append(o)
        # Lit as a round tree, not as two flat boards.
        me = o.data; me.normals_split_custom_set_from_vertices([Vector((v.co.x, v.co.y, (v.co.z / H - .25) * w * 2.4)).normalized() for v in me.vertices])
    for o in bpy.data.objects: o.hide_render = False
    return res

# ----------------------------------------------------------------- Horizon

def cooling_tower():
    c = material('TowerConcrete', **ph('concrete_layers_02', vcol=True, double=True)); B = Build('CoolingTower', [c]); N, M = 56, 22; H = 110
    R = lambda t: 42 * math.sqrt(1 + ((t - .74) / .52) ** 2 * .92) * .62
    ring = [[(R(j / M) * math.cos(i / N * 2 * math.pi), R(j / M) * math.sin(i / N * 2 * math.pi), 7 + (H - 7) * j / M) for i in range(N)] for j in range(M + 1)]
    r = random.Random(2); streak = [r.uniform(.6, 1) for _ in range(N)]; T = lambda i, j: (.62 + .3 * streak[i % N]) * (1 - .4 * (j / M) ** 5) * (.8 + .2 * j / M)
    for j in range(M):
        for i in range(N): k = (i + 1) % N; B.quad(ring[j][i], ring[j][k], ring[j + 1][k], ring[j + 1][i], 'TowerConcrete', uv=[(i / N * 14, j), ((i + 1) / N * 14, j), ((i + 1) / N * 14, j + 1), (i / N * 14, j + 1)], tone=[T(i, j), T(i + 1, j), T(i + 1, j + 1), T(i, j + 1)])
    for i in range(N): a = (i + .5) / N * 2 * math.pi; r0 = R(0); [B.tube([(r0 * 1.05 * math.cos(a), r0 * 1.05 * math.sin(a), 0), (r0 * math.cos(a + s), r0 * math.sin(a + s), 7.2)], [.5, .5], 'TowerConcrete', 4, tone=.6) for s in (-.05, .05)]
    return B.done(smooth=50)

def lattice(B, legs, zs, mat, r, tones, sides=3):
    """Legs through heights zs, X-braced on every face."""
    n = len(legs(0))
    for k, (a, b) in enumerate(zip(zs, zs[1:])):
        P, Q = legs(a), legs(b); m = mat[k % len(mat)]
        for i in range(n):
            j = (i + 1) % n
            B.tube([P[i], Q[i]], [r, r], m, 4, tone=tones); B.tube([P[i], Q[j]], [r * .5] * 2, m, sides, tone=tones); B.tube([P[j], Q[i]], [r * .5] * 2, m, sides, tone=tones); B.tube([Q[i], Q[j]], [r * .5] * 2, m, sides, tone=tones)

def mast():
    B = Build('Mast', [material('MastRed', color=(.5, .06, .04), rough=.6), material('MastWhite', color=(.7, .7, .68), rough=.6)]); H = 240; w = lambda z: 2.6 - 1.9 * z / H
    lattice(B, lambda z: [(w(z) * math.cos(a), w(z) * math.sin(a), z) for a in (.5, 2.594, 4.689)], [i * 6 for i in range(H // 6 + 1)], ['MastRed'] * 5 + ['MastWhite'] * 5, .22, 1)
    B.tube([(0, 0, H), (0, 0, H + 22)], [.3, .1], 'MastRed', 5)
    for z in (80, 160, 232):
        for a in range(3): t = .5 + a * 2.094; B.tube([(w(z) * math.cos(t), w(z) * math.sin(t), z), (90 * math.cos(t), 90 * math.sin(t), 0)], [.07] * 2, 'MastWhite', 3)
    for z, a in ((190, 1), (198, 3), (150, 5)): B.tube([(math.cos(a) * 1.2, math.sin(a) * 1.2, z), (math.cos(a) * 2.6, math.sin(a) * 2.6, z)], [1.5, 1.7], 'MastWhite', 12, cap=True)
    return B.done()

def pylon():
    B = Build('Pylon', [material('PylonSteel', color=(.26, .27, .27), rough=.55, metal=.6), material('Glass', color=(.25, .34, .3), rough=.2)]); w = lambda z: 2.7 - 2.1 * min(1, z / 17) if z < 17 else .6 - .25 * (z - 17) / 11
    lattice(B, lambda z: [(x * w(z), y * w(z), z) for x, y in ((-1, -1), (1, -1), (1, 1), (-1, 1))], [0, 4, 7.6, 10.8, 13.6, 16, 18, 20, 22, 24, 26, 28], ['PylonSteel'], .075, 1)
    for z, l in ((18, 4.4), (22, 5.8), (26, 4.0)):
        for s in (-1, 1):
            for y in (-.5, .5): B.tube([(s * .5, y, z), (s * l, 0, z + .15)], [.05] * 2, 'PylonSteel', 4)
            B.tube([(s * .5, 0, z + 1.3), (s * l, 0, z + .15)], [.05] * 2, 'PylonSteel', 4); B.tube([(s * l * .5, -.25, z), (s * l * .5, .25, z)], [.03] * 2, 'PylonSteel', 3)
            B.tube([(s * l, 0, z + .1), (s * l, 0, z - 1.1)], [.07] * 2, 'Glass', 6)
    return B.done()

def swatches():
    """Quads whose materials bring the ground's textures into the file."""
    T = f'{PH}/tex/'
    for n, k in (('Tex_Road', dict(base=f'{WORK}/road_base.png', nor=f'{WORK}/road_nor.png', arm=f'{WORK}/road_orm.png', metal=1)), ('Tex_Gravel', ph('gravel_ground_01')), ('Tex_Dirt', ph('withered_grass')), ('Tex_Grass', ph('sparse_grass'))):
        B = Build(n, [material(n, **k)]); B.quad((0, 0, 0), (1, 0, 0), (1, 1, 0), (0, 1, 0), n); B.done()

# -------------------------------------------------------------------- Main

drawn()
car()
mats = building_mats()
houses = [block('Block_A', 10, 5, mats), block('Block_B', 6, 9, mats, depth=13, lit=.18, broken=.32, balconies=(0, 3)), ruin(mats), works(mats), water_tower(mats), bus_stop(mats)]
rub = rubble(mats)
for o in houses + [rub]: print(o.name, tris(o))
bake_ao(houses, 1024 if QUICK else 2048)
lamp(); guardrail(); pole_pick(); pole()
for n, f, t in (('Barrier_A', 'concrete_road_barrier', 1600), ('Barrier_B', 'concrete_road_barrier_02', 1600), ('Barrel_A', 'Barrel_01', 1200), ('Barrel_B', 'barrel_03', 1200), ('Tyre', 'old_tyre', 900), ('Log', 'dead_tree_trunk_02', 2500), ('Stump', 'tree_stump_01', 1500), ('Boulder', 'namaqualand_boulder_02', 3000)):
    bring(f, new=n, target=t)
for a, k in zip('ABC', ('rock01', 'rock04', 'rock06')): bring('rock_moss_set_01', pick=lambda n: n.endswith(k), new=f'Rock_{a}', target=1400)
for a, k in zip('AB', 'ab'): bring('wild_rooibos_bush', pick=lambda n: n.endswith('_' + k), new=f'Bush_{a}', target=3000)
bark = material('Bark', **ph('bark_brown_02', vcol=True))
for i, s in enumerate((4, 9, 23)): tree(f'Tree_{"ABC"[i]}', s, bark)
tuft('Tuft_A', 1, 34, .55, .3); tuft('Tuft_B', 2, 26, .85, .22)
cooling_tower(); mast(); pylon(); swatches()
firs()

for o in bpy.data.objects:
    if o.type == 'MESH' and 'Col' in o.data.color_attributes: o.data.color_attributes.active_color = o.data.color_attributes['Col']
# White where nobody painted: the exporter writes the active colours of every mesh that has them.
bpy.ops.export_scene.gltf(filepath=f'{WORK}/trassa-raw.glb', export_format='GLB', export_image_format='AUTO', export_apply=False, export_yup=True, export_cameras=False, export_lights=False, export_animations=False,
                          export_vertex_color='ACTIVE', export_all_vertex_colors=False, export_active_vertex_color_when_no_material=True, export_tangents=False)
print('total', sum(tris(o) for o in bpy.data.objects if o.type == 'MESH'), 'triangles', os.path.getsize(f'{WORK}/trassa-raw.glb') / 1e6, 'MB')
bpy.ops.wm.save_as_mainfile(filepath=f'{WORK}/trassa.blend')
