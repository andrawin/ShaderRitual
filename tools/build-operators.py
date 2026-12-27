"""
Make Reaktor's operators in Blender: scientists with machine guns for heads.

    python tools/fetch-polyhaven.py <polyhaven dir> --soviet
    python tools/build-operators.py <polyhaven dir> <work dir> [--quick]
    node tools/prep-operators.mjs <work dir>

Runs with Blender as a Python module (pip install bpy, Python 3.13). An
original character, made here from nothing but code and Poly Haven materials
(CC0): a body grown from a skeleton with Blender's Skin modifier and
smoothed; a teal shirt under an open white lab coat (lapels, collar,
pockets, buttons) whose sleeves the arms wear; dark trousers; black rubber
gloves; black leather shoes. In place of the head, on the neck, a machine
gun - three of them, to vary the crew:

    Gun_A  a flat pan magazine on top, a slotted barrel jacket
    Gun_B  a round drum hanging under it, a short perforated jacket
    Gun_C  a heavy water-cooled barrel, a carrying handle, a belt box

each with an empty at its muzzle (Muzzle_A..C) for the flashes.

A skeleton (Root, Hips, Spine, Chest, Neck, Head, and on each side Shoulder,
Arm, ForeArm, Hand, UpLeg, Leg, Foot), the body skinned to it by Blender's
automatic weights, the coat by the body's weights, the guns to the Head.
Three actions: Idle (working at a console: leaning in, hands on the panel,
typing, the gun glancing from the screen to the board), and Sway and Nod for
the app to lay over it on the beat. Writes <work dir>/operators-raw.glb.
"""
import bpy  # first: it makes bmesh and mathutils importable
import bmesh
import math
import os
import sys
import numpy as np
from mathutils import Matrix, Vector

args = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else sys.argv[1:]
PH, WORK = (os.path.abspath(a) for a in args[:2])
QUICK = '--quick' in args
os.makedirs(WORK, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
sc.render.fps = 24

def active(o, others=()):
    bpy.ops.object.select_all(action='DESELECT')
    for x in (o, *others): x.select_set(True)
    bpy.context.view_layer.objects.active = o

def material(name, tex=None, color=(1, 1, 1), rough=.6, metal=0., scale=1.):
    m = bpy.data.materials.new(name); m.use_nodes = True
    nt = m.node_tree; b = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
    b.inputs['Roughness'].default_value = rough; b.inputs['Metallic'].default_value = metal
    if tex:
        t = f'{PH}/tex/{tex}'
        def img(p, data):
            n = nt.nodes.new('ShaderNodeTexImage'); n.image = bpy.data.images.load(p); n.image.colorspace_settings.name = 'Non-Color' if data else 'sRGB'
            if scale != 1:
                mp = nt.nodes.new('ShaderNodeMapping'); mp.inputs['Scale'].default_value = (scale, scale, scale)
                tc = nt.nodes.new('ShaderNodeTexCoord'); nt.links.new(tc.outputs['UV'], mp.inputs[0]); nt.links.new(mp.outputs[0], n.inputs[0])
            return n
        d = img(f'{t}_Diffuse_1k.jpg', False)
        if tuple(color) != (1, 1, 1):
            mx = nt.nodes.new('ShaderNodeMix'); mx.data_type = 'RGBA'; mx.blend_type = 'MULTIPLY'; mx.inputs[0].default_value = 1
            nt.links.new(d.outputs[0], mx.inputs[6]); mx.inputs[7].default_value = (*color, 1); nt.links.new(mx.outputs[2], b.inputs['Base Color'])
        else:
            nt.links.new(d.outputs[0], b.inputs['Base Color'])
        nr = img(f'{t}_nor_gl_1k.jpg', True); nm = nt.nodes.new('ShaderNodeNormalMap'); nt.links.new(nr.outputs[0], nm.inputs[1]); nt.links.new(nm.outputs[0], b.inputs['Normal'])
        a = img(f'{t}_arm_1k.jpg', True); sp = nt.nodes.new('ShaderNodeSeparateColor'); nt.links.new(a.outputs[0], sp.inputs[0]); nt.links.new(sp.outputs[1], b.inputs['Roughness'])
    else:
        b.inputs['Base Color'].default_value = (*color, 1)
    return m

M = {
    'Coat': material('Coat', 'cotton_jersey', (.92, .92, .9), scale=3),
    'Shirt': material('Shirt', 'cotton_jersey', (.18, .55, .52), scale=3),
    'Trousers': material('Trousers', 'denim_fabric_05', (.35, .34, .33), scale=2),
    'Glove': material('Glove', color=(.012, .012, .012), rough=.32),
    'Shoe': material('Shoe', 'leather_white', (.03, .025, .022), scale=2),
    'Gunmetal': material('Gunmetal', color=(.1, .105, .11), rough=.38, metal=.85),
    'Blued': material('Blued', color=(.03, .035, .04), rough=.28, metal=.9),
    'Wood': material('Wood', 'ash_veneer', (.55, .3, .16), scale=2),
    'Brass': material('Brass', color=(.6, .42, .16), rough=.3, metal=1),
    'Button': material('Button', color=(.85, .85, .82), rough=.2),
}

# ------------------------------------------------------------------- Body
#
# Blender axes: z up, the character faces -y, its left is +x. Heights in m.

J = {
    'pelvis': (0, 0, .98), 'spine': (0, .005, 1.13), 'chest': (0, .01, 1.3), 'neck': (0, .015, 1.47), 'neckTop': (0, .02, 1.55),
}
for s, X in (('L', 1), ('R', -1)):
    J |= {
        f'shoulder{s}': (X * .19, .01, 1.43), f'elbow{s}': (X * .25, .02, 1.15), f'wrist{s}': (X * .285, 0, .9), f'hand{s}': (X * .3, -.01, .83),
        f'hip{s}': (X * .1, 0, .96), f'knee{s}': (X * .105, -.01, .53), f'ankle{s}': (X * .11, .01, .095), f'toe{s}': (X * .115, -.13, .035), f'heel{s}': (X * .11, .045, .03),
    }
    for k, (dx, dy, dz) in enumerate(((.005, -.035, -.11), (.012, -.012, -.12), (.012, .012, -.115), (.006, .03, -.1))):
        J[f'fing{k}{s}'] = (X * (.3 + dx), -.01 + dy, .83 + dz)
    J[f'thumb{s}'] = (X * .28, -.05, .78)
RAD = {'pelvis': (.155, .11), 'spine': (.14, .1), 'chest': (.165, .11), 'neck': (.052, .052), 'neckTop': (.05, .05)}
for s in 'LR':
    RAD |= {f'shoulder{s}': (.06, .06), f'elbow{s}': (.045, .045), f'wrist{s}': (.033, .03), f'hand{s}': (.042, .02),
            f'hip{s}': (.085, .085), f'knee{s}': (.058, .058), f'ankle{s}': (.042, .042), f'toe{s}': (.035, .025), f'heel{s}': (.04, .035), f'thumb{s}': (.012, .012)}
    for k in range(4): RAD[f'fing{k}{s}'] = (.011, .011)
EDGES = [('pelvis', 'spine'), ('spine', 'chest'), ('chest', 'neck'), ('neck', 'neckTop')]
for s in 'LR':
    EDGES += [('chest', f'shoulder{s}'), (f'shoulder{s}', f'elbow{s}'), (f'elbow{s}', f'wrist{s}'), (f'wrist{s}', f'hand{s}'), (f'hand{s}', f'thumb{s}'),
              ('pelvis', f'hip{s}'), (f'hip{s}', f'knee{s}'), (f'knee{s}', f'ankle{s}'), (f'ankle{s}', f'toe{s}'), (f'ankle{s}', f'heel{s}')]
    EDGES += [(f'hand{s}', f'fing{k}{s}') for k in range(4)]

names = list(J)
me = bpy.data.meshes.new('skel'); me.from_pydata([J[n] for n in names], [(names.index(a), names.index(b)) for a, b in EDGES], [])
body = bpy.data.objects.new('OpBody', me); sc.collection.objects.link(body)
sk = body.modifiers.new('skin', 'SKIN'); sk.use_smooth_shade = True; sk.branch_smoothing = .6
for i, n in enumerate(names):
    v = me.skin_vertices[0].data[i]; v.radius = RAD[n]; v.use_root = (n == 'pelvis')
ss = body.modifiers.new('sub', 'SUBSURF'); ss.levels = ss.render_levels = 1 if QUICK else 2
active(body); bpy.ops.object.modifier_apply(modifier='skin'); bpy.ops.object.modifier_apply(modifier='sub')

# Each face to its garment, by the nearest piece of the skeleton.
def seg_d(P, a, b):
    a, b = np.array(a), np.array(b); ab = b - a; t = np.clip(((P - a) @ ab) / (ab @ ab), 0, 1)
    return np.linalg.norm(P - (a + t[:, None] * ab), axis=1)
segs = [(a, b) for a, b in EDGES]
def garment(a, b):
    if any(k in a + b for k in ('fing', 'thumb', 'hand')) or ('wrist' in a and 'hand' in b): return 'Glove'
    if any(k in a + b for k in ('toe', 'heel')) or ('ankle' in b and 'knee' in a and False): return 'Shoe'
    if 'shoulder' in b or 'elbow' in a + b or ('wrist' in b): return 'Coat'
    if 'hip' in b or 'knee' in a + b or 'ankle' in b: return 'Trousers'
    if 'neck' in a + b: return 'Shirt'
    return 'Shirt'
for m in ('Coat', 'Shirt', 'Trousers', 'Glove', 'Shoe'): me.materials.append(M[m])
order = ['Coat', 'Shirt', 'Trousers', 'Glove', 'Shoe']
C = np.array([p.center for p in me.polygons])
D = np.stack([seg_d(C, J[a], J[b]) for a, b in segs], 1)
near = D.argmin(1)
mi = [order.index(garment(*segs[k])) for k in near]
# Below the ankle, shoes, whatever was nearest.
mi = [order.index('Shoe') if C[i, 2] < .12 else m for i, m in enumerate(mi)]
me.polygons.foreach_set('material_index', mi)
me.uv_layers.new(name='UVMap')
active(body); bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.uv.smart_project(angle_limit=math.radians(60), island_margin=.002); bpy.ops.object.mode_set(mode='OBJECT')

# ------------------------------------------------------------------- Coat
#
# A shell round the body from under the arms to the knee, open at the front,
# flaring; lapels and a collar; pockets; buttons up the left edge.

def lathe(name, rings, open_at, mat, thick=.012):
    """rings: (z, rx, ry); the opening's half-angle at each ring in open_at."""
    bm = bmesh.new(); K = 56; rows = []
    for (z, rx, ry), op in zip(rings, open_at):
        row = []
        a0, a1 = -math.pi / 2 + op, -math.pi / 2 + 2 * math.pi - op
        for k in range(K + 1):
            a = a0 + (a1 - a0) * k / K
            row.append(bm.verts.new((rx * math.cos(a), ry * math.sin(a), z)))
        rows.append(row)
    for r0, r1 in zip(rows, rows[1:]):
        for k in range(K): bm.faces.new((r0[k], r0[k + 1], r1[k + 1], r1[k]))
    m2 = bpy.data.meshes.new(name); bm.to_mesh(m2); bm.free()
    o = bpy.data.objects.new(name, m2); sc.collection.objects.link(o)
    m2.materials.append(M[mat])
    so = o.modifiers.new('s', 'SOLIDIFY'); so.thickness = thick; so.offset = 1
    sub = o.modifiers.new('sub', 'SUBSURF'); sub.levels = 1
    active(o); bpy.ops.object.modifier_apply(modifier='s'); bpy.ops.object.modifier_apply(modifier='sub')
    m2.polygons.foreach_set('use_smooth', [True] * len(m2.polygons))
    m2.uv_layers.new(name='UVMap')
    active(o); bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.uv.smart_project(angle_limit=math.radians(60), island_margin=.002); bpy.ops.object.mode_set(mode='OBJECT')
    return o

rings = [(1.41, .2, .135), (1.32, .205, .14), (1.2, .2, .14), (1.06, .195, .135), (.95, .21, .145), (.8, .235, .16), (.64, .255, .175), (.56, .26, .18)]
opens = [.22, .26, .3, .33, .38, .45, .52, .56]
coat = lathe('OpCoat', rings, opens, 'Coat')
# Lapels: flaps folded back from the collar to the chest.
bm = bmesh.new()
for X in (1, -1):
    pts = [(X * .055, -.1, 1.45), (X * .11, -.125, 1.4), (X * .1, -.14, 1.27), (X * .06, -.145, 1.2), (X * .035, -.13, 1.42)]
    vs = [bm.verts.new(p) for p in pts]; bm.faces.new(vs if X > 0 else vs[::-1])
# The collar: a band round the neck's base.
ring = []
for k in range(24):
    a = k / 24 * 2 * math.pi
    ring.append((bm.verts.new((.075 * math.cos(a), .02 + .07 * math.sin(a), 1.42)), bm.verts.new((.08 * math.cos(a), .02 + .075 * math.sin(a), 1.49))))
for k in range(24):
    a, b = ring[k], ring[(k + 1) % 24]
    if -1.8 < math.atan2(math.sin(k / 24 * 2 * math.pi), math.cos(k / 24 * 2 * math.pi)) < -1.3: continue  # open at the throat
    bm.faces.new((a[0], b[0], b[1], a[1]))
m3 = bpy.data.meshes.new('OpCollar'); bm.to_mesh(m3); bm.free()
collar = bpy.data.objects.new('OpCollar', m3); sc.collection.objects.link(collar); m3.materials.append(M['Coat'])
so = collar.modifiers.new('s', 'SOLIDIFY'); so.thickness = .008; active(collar); bpy.ops.object.modifier_apply(modifier='s')
m3.uv_layers.new(name='UVMap')
# Pockets and buttons on the coat's surface.
def on_coat(a, z, out=.004):
    # The ring radii at z, interpolated; the point at angle a, pushed out.
    zs = [r[0] for r in rings][::-1]; rxs = [r[1] for r in rings][::-1]; rys = [r[2] for r in rings][::-1]
    rx, ry = np.interp(z, zs, rxs), np.interp(z, zs, rys)
    return Vector((math.cos(a) * (rx + .012 + out), math.sin(a) * (ry + .012 + out), z))
bm = bmesh.new()
def plate(c, w, h, a):
    t = Vector((-math.sin(a), math.cos(a), 0)); u = Vector((0, 0, 1)); n = Vector((math.cos(a), math.sin(a), 0))
    vs = [bm.verts.new(c + t * x * w / 2 + u * y * h / 2) for x, y in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
    f = bm.faces.new(vs); f.normal_update()
    if f.normal.dot(n) < 0: f.normal_flip()
for X in (1, -1):
    a = -math.pi / 2 + X * .95
    plate(on_coat(a, .86), .17, .15, a)  # hip pockets
plate(on_coat(-math.pi / 2 + .6, 1.3), .1, .09, -math.pi / 2 + .6)  # breast pocket, left
m4 = bpy.data.meshes.new('OpPockets'); bm.to_mesh(m4); bm.free()
pockets = bpy.data.objects.new('OpPockets', m4); sc.collection.objects.link(pockets); m4.materials.append(M['Coat'])
so = pockets.modifiers.new('s', 'SOLIDIFY'); so.thickness = .005; active(pockets); bpy.ops.object.modifier_apply(modifier='s'); m4.uv_layers.new(name='UVMap')
for z in (1.18, 1.05, .92, .79):
    a = -math.pi / 2 + np.interp(z, [r[0] for r in rings][::-1], opens[::-1]) + .03
    bpy.ops.mesh.primitive_uv_sphere_add(radius=.009, segments=10, ring_count=6, location=on_coat(a, z, .006))
    b = bpy.context.object; b.scale.y = .5; b.data.materials.append(M['Button']); b.name = 'OpButton'
    b.data.uv_layers.new(name='UVMap')
buttons = [o for o in bpy.data.objects if o.name.startswith('OpButton')]
active(coat, [collar, pockets] + buttons); bpy.ops.object.transform_apply(location=True, rotation=True, scale=True); bpy.ops.object.join()
coat = bpy.context.object; coat.name = 'OpCoat'

# -------------------------------------------------------------------- Guns

def cyl(name, mat, r, depth, loc, rot=(math.pi / 2, 0, 0), verts=20):
    bpy.ops.mesh.primitive_cylinder_add(radius=r, depth=depth, vertices=verts, location=loc, rotation=rot)
    o = bpy.context.object; o.data.materials.append(M[mat]); o.name = name
    return o

def box(name, mat, lo, hi):
    c = [(a + b) / 2 for a, b in zip(lo, hi)]; s = [(b - a) / 2 for a, b in zip(lo, hi)]
    bpy.ops.mesh.primitive_cube_add(size=2, location=c); o = bpy.context.object; o.scale = s; o.data.materials.append(M[mat]); o.name = name
    return o

def gun(kind):
    """A machine gun on the neck, its muzzle forward (-y). Origin at the neck top."""
    z0 = J['neckTop'][2] + .06
    parts = [cyl('mount', 'Blued', .055, .06, (0, .02, z0 - .03), rot=(0, 0, 0))]
    parts.append(box('receiver', 'Gunmetal', (-.045, -.13, z0), (.045, .14, z0 + .1)))
    parts.append(box('cover', 'Blued', (-.04, -.12, z0 + .1), (.04, .1, z0 + .118)))
    parts.append(box('grip', 'Wood', (-.022, .06, z0 - .1), (.022, .11, z0)))
    parts.append(box('trigger', 'Blued', (-.03, .0, z0 - .03), (.03, .07, z0)))
    if kind == 'A':  # a slotted jacket and a pan on top
        parts.append(cyl('jacket', 'Gunmetal', .032, .36, (0, -.31, z0 + .05)))
        for k in range(8): parts.append(box('slot', 'Blued', (-.034, -.17 - k * .042, z0 + .03), (.034, -.15 - k * .042, z0 + .07)))
        parts.append(cyl('barrel', 'Blued', .013, .14, (0, -.53, z0 + .05)))
        parts.append(cyl('hider', 'Blued', .022, .05, (0, -.62, z0 + .05), verts=12))
        parts.append(cyl('pan', 'Gunmetal', .12, .04, (0, -.01, z0 + .15), rot=(0, 0, 0), verts=40))
        parts.append(cyl('pantop', 'Blued', .05, .02, (0, -.01, z0 + .18), rot=(0, 0, 0), verts=24))
        for k in range(12):
            a = k / 12 * 2 * math.pi; o = box('rib', 'Blued', (-.004, -.11, -.006), (.004, -.05, .006)); o.location = (0, -.01, z0 + .171); o.rotation_euler.z = a; parts.append(o)
        muzzle = (0, -.65, z0 + .05)
    elif kind == 'B':  # a short perforated jacket and a drum below
        parts.append(cyl('jacket', 'Gunmetal', .03, .26, (0, -.26, z0 + .05)))
        for k in range(5):
            for side in (-1, 1): parts.append(cyl('hole', 'Blued', .009, .012, (side * .03, -.18 - k * .045, z0 + .05), rot=(0, math.pi / 2, 0), verts=10))
        parts.append(cyl('barrel', 'Blued', .012, .1, (0, -.43, z0 + .05)))
        parts.append(box('brake', 'Blued', (-.02, -.5, z0 + .03), (.02, -.46, z0 + .07)))
        parts.append(cyl('drum', 'Gunmetal', .1, .06, (0, -.06, z0 - .1), rot=(0, math.pi / 2, 0), verts=40))
        parts.append(cyl('drumcap', 'Blued', .04, .065, (0, -.06, z0 - .1), rot=(0, math.pi / 2, 0), verts=20))
        muzzle = (0, -.5, z0 + .05)
    else:  # water-cooled: the big jacket, a handle, a belt box at the side
        parts.append(cyl('jacket', 'Gunmetal', .058, .42, (0, -.34, z0 + .05), verts=28))
        for k in range(7): parts.append(cyl('rib', 'Blued', .061, .01, (0, -.16 - k * .06, z0 + .05), verts=28))
        parts.append(cyl('cap', 'Brass', .035, .03, (0, -.565, z0 + .05)))
        parts.append(cyl('barrel', 'Blued', .013, .08, (0, -.61, z0 + .05)))
        for x in (-.03, .03): parts.append(box('handle', 'Blued', (x - .006, -.06, z0 + .1), (x + .006, -.04, z0 + .17)))
        parts.append(box('handlebar', 'Wood', (-.04, -.07, z0 + .16), (.04, -.03, z0 + .19)))
        parts.append(box('beltbox', 'Wood', (.05, -.08, z0 - .06), (.15, .06, z0 + .07)))
        parts.append(box('belt', 'Brass', (.045, -.06, z0 + .03), (.06, .02, z0 + .06)))
        muzzle = (0, -.66, z0 + .05)
    parts.append(box('sight', 'Blued', (-.006, .08, z0 + .118), (.006, .1, z0 + .15)))
    o = parts[0]; active(o, parts[1:]); bpy.ops.object.join(); o = bpy.context.object; o.name = f'Gun_{kind}'
    for p in o.data.polygons: p.use_smooth = False
    o.data.uv_layers.new(name='UVMap')
    active(o); bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.uv.smart_project(angle_limit=math.radians(60), island_margin=.003); bpy.ops.object.mode_set(mode='OBJECT')
    e = bpy.data.objects.new(f'Muzzle_{kind}', None); sc.collection.objects.link(e); e.location = muzzle
    return o, e

guns = [gun(k) for k in 'ABC']

# --------------------------------------------------------------------- Rig

BONES = [('Root', (0, 0, 0), (0, .25, 0), None), ('Hips', J['pelvis'], J['spine'], 'Root'), ('Spine', J['spine'], J['chest'], 'Hips'),
         ('Chest', J['chest'], J['neck'], 'Spine'), ('Neck', J['neck'], J['neckTop'], 'Chest'), ('Head', J['neckTop'], (0, .02, 1.75), 'Neck')]
for s in 'LR':
    BONES += [(f'Shoulder.{s}', J['chest'], J[f'shoulder{s}'], 'Chest'), (f'Arm.{s}', J[f'shoulder{s}'], J[f'elbow{s}'], f'Shoulder.{s}'),
              (f'ForeArm.{s}', J[f'elbow{s}'], J[f'wrist{s}'], f'Arm.{s}'), (f'Hand.{s}', J[f'wrist{s}'], J[f'fing1{s}'], f'ForeArm.{s}'),
              (f'UpLeg.{s}', J[f'hip{s}'], J[f'knee{s}'], 'Hips'), (f'Leg.{s}', J[f'knee{s}'], J[f'ankle{s}'], f'UpLeg.{s}'), (f'Foot.{s}', J[f'ankle{s}'], J[f'toe{s}'], f'Leg.{s}')]
arm = bpy.data.armatures.new('OpRig'); rig = bpy.data.objects.new('Operator', arm); sc.collection.objects.link(rig)
active(rig); bpy.ops.object.mode_set(mode='EDIT')
for n, h, t, p in BONES:
    b = arm.edit_bones.new(n); b.head, b.tail = Vector(h), Vector(t)
    if p: b.parent = arm.edit_bones[p]; b.use_connect = False
bpy.ops.object.mode_set(mode='OBJECT')
arm.bones['Root'].use_deform = False
# The body by heat; the coat from the body's weights.
active(rig); body.select_set(True); bpy.context.view_layer.objects.active = rig
bpy.ops.object.select_all(action='DESELECT'); body.select_set(True); rig.select_set(True); bpy.context.view_layer.objects.active = rig
bpy.ops.object.parent_set(type='ARMATURE_AUTO')
dt = coat.modifiers.new('dt', 'DATA_TRANSFER'); dt.object = body; dt.use_vert_data = True; dt.data_types_verts = {'VGROUP_WEIGHTS'}
dt.vert_mapping = 'POLYINTERP_NEAREST'; dt.layers_vgroup_select_src = 'ALL'; dt.layers_vgroup_select_dst = 'NAME'
active(coat); bpy.ops.object.datalayout_transfer(modifier='dt'); bpy.ops.object.modifier_apply(modifier='dt')
# The coat hangs from the trunk and the hips, never from the arms (or its
# sides would fly up with them); its skirt a little from the thighs.
trunk = ('Hips', 'Spine', 'Chest', 'Neck', 'UpLeg.L', 'UpLeg.R')
gi = {g.index: g.name for g in coat.vertex_groups}
for v in coat.data.vertices:
    w = {gi[g.group]: g.weight for g in v.groups if gi[g.group] in trunk and g.weight > 1e-4}
    if v.co.z < .9:  # the skirt: hips over the thighs, more so lower down
        k = min(1, (.9 - v.co.z) / .35) * .5
        side = 'UpLeg.L' if v.co.x > 0 else 'UpLeg.R'
        w = {'Hips': 1 - k, side: k}
    if not w: w = {'Chest': 1.0} if v.co.z > 1.2 else {'Spine': 1.0} if v.co.z > 1.0 else {'Hips': 1.0}
    tot = sum(w.values())
    for g in list(v.groups): coat.vertex_groups[gi[g.group]].remove([v.index])
    for n, x in w.items(): coat.vertex_groups[n].add([v.index], x / tot, 'REPLACE')
coat.parent = rig; am = coat.modifiers.new('Armature', 'ARMATURE'); am.object = rig
# The guns ride the Head bone, kept where they are: a bone's child is
# placed from the bone's tail, in the bone's own axes.
hb = rig.data.bones['Head']
inv = (rig.matrix_world @ hb.matrix_local @ Matrix.Translation((0, hb.length, 0))).inverted()
for g, e in guns:
    for o in (g, e):
        mw = o.matrix_world.copy()
        o.parent = rig; o.parent_type = 'BONE'; o.parent_bone = 'Head'
        o.matrix_parent_inverse = inv
        o.matrix_world = mw
for pb in rig.pose.bones: pb.rotation_mode = 'QUATERNION'

# ----------------------------------------------------------------- Actions

def Rx(d): return Matrix.Rotation(math.radians(d), 3, 'X')
def Ry(d): return Matrix.Rotation(math.radians(d), 3, 'Y')
def Rz(d): return Matrix.Rotation(math.radians(d), 3, 'Z')
pitch = lambda d: Rx(-d); roll = lambda d: Ry(d); yaw = lambda d: Rz(d)
rest = {b.name: b.matrix_local.copy() for b in rig.data.bones}
order = [n for n, *_ in BONES]; parent = {n: p for n, h, t, p in BONES}

def apply(P):
    Dw, Hw = {}, {}
    for n in order:
        R, loc = P.get(n, (Matrix.Identity(3), None)); p = parent[n]; h = rest[n].to_translation()
        if p is None: D = R; head = h + (loc or Vector())
        else: D = R @ Dw[p]; head = Hw[p] + Dw[p] @ (h - rest[p].to_translation())
        Dw[n], Hw[n] = D, head
        Mx = (D @ rest[n].to_3x3()).to_4x4(); Mx.translation = head
        rig.pose.bones[n].matrix = Mx
        bpy.context.view_layer.update()

def work(t):
    """At the console: leaning in, hands on the panel, typing; the gun glancing between the screen and the board."""
    b = math.sin(t * 4 * math.pi)
    tl = math.sin(t * 2 * math.pi * 6) * .5 + math.sin(t * 2 * math.pi * 9 + 1) * .5
    tr = math.sin(t * 2 * math.pi * 7 + 2) * .5 + math.sin(t * 2 * math.pi * 5) * .5
    look = .5 + .5 * math.sin(t * 2 * math.pi + .5)
    P = {
        'Hips': (pitch(4), None), 'Spine': (pitch(6), None), 'Chest': (pitch(7 + b * .8), None),
        # For the head (a bone pointing up, a gun on it) a forward pitch raises
        # the muzzle: so negative, to look down at the console, up to the board.
        'Neck': (pitch(-4 - look * 4) @ yaw(math.sin(t * 2 * math.pi) * 9), None),
        'Head': (pitch(-10 - look * 8) @ yaw(math.sin(t * 2 * math.pi + .7) * 7), None),
        'UpLeg.L': (pitch(-3), None), 'UpLeg.R': (pitch(-3), None), 'Leg.L': (pitch(5), None), 'Leg.R': (pitch(5), None),
    }
    for s, X, ty in (('L', 1, tl), ('R', -1, tr)):
        P[f'Shoulder.{s}'] = (pitch(4), None)
        # Reaching down and forward onto the console's slope, a little inward.
        P[f'Arm.{s}'] = (yaw(X * -10) @ pitch(26 + ty * 1.5), None)
        P[f'ForeArm.{s}'] = (pitch(20 + ty * 4), None)
        P[f'Hand.{s}'] = (pitch(4 + ty * 6), None)
    return P

def sway(t):
    r = math.sin(t * 2 * math.pi)
    return {'Hips': (roll(r * 3), None), 'Spine': (roll(-r * 2), None), 'Chest': (roll(-r * 2), None), 'Head': (roll(r * 5), None)}

def nod(t):
    ph = (t * 2) % 1; d = math.exp(-ph * 7); d = 1 - (1 - d) ** 2
    return {'Chest': (pitch(d * 3), None), 'Neck': (pitch(-d * 7), None), 'Head': (pitch(-d * 13 + 3), None)}  # the muzzle dips on the beat

active(rig); bpy.ops.object.mode_set(mode='POSE')
rig.animation_data_create()
for name, fn, n, keys in (('Idle', work, 96, 48), ('Sway', sway, 48, 12), ('Nod', nod, 24, 12)):
    act = bpy.data.actions.new(name); rig.animation_data.action = act
    for i in range(keys + 1):
        f = 1 + i * n // keys; sc.frame_set(f); apply(fn(i / keys))
        for pb in rig.pose.bones:
            pb.keyframe_insert('rotation_quaternion', frame=f, group=pb.name); pb.keyframe_insert('location', frame=f, group=pb.name)
    act.use_fake_user = True
bpy.ops.object.mode_set(mode='OBJECT')
rig.animation_data.action = None
for a in ('Idle', 'Sway', 'Nod'):
    t = rig.animation_data.nla_tracks.new(); t.name = a; t.strips.new(a, 1, bpy.data.actions[a])

bpy.ops.object.select_all(action='DESELECT')
rig.select_set(True)
for c in rig.children_recursive: c.select_set(True)
bpy.ops.export_scene.gltf(filepath=f'{WORK}/operators-raw.glb', export_format='GLB', use_selection=True, export_yup=True, export_animations=True,
                          export_animation_mode='NLA_TRACKS', export_force_sampling=True, export_def_bones=False, export_skins=True, export_image_format='AUTO', export_tangents=False)
tri = sum(len(p.vertices) - 2 for o in [body, coat] + [g for g, _ in guns] for p in o.data.polygons)
print('wrote', f'{WORK}/operators-raw.glb', tri, 'triangles', round(os.path.getsize(f'{WORK}/operators-raw.glb') / 1e6, 1), 'MB')
