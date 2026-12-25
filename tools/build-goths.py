"""
Rig the six characters who stand about in Mikrorayon and Monument, in Blender.

    python tools/build-goths.py <source dir> <work dir> [--quick]

Runs with Blender as a Python module (pip install bpy, Python 3.13). The
sources are six posed (not T-posed) characters by Atahan3D, CC-BY-4.0, in
<source dir> as <id>.glb (see README > Credits). Each is joined and welded,
brought to ~45k triangles (the normal maps keep the detail), stood at its
height with its feet on the origin, facing glTF +z, and given a spine:

    <P>_Root, <P>_Hips, <P>_Spine, <P>_Chest, <P>_Neck, <P>_Head

(P a short prefix per character, so the six skeletons keep their names in
one file; the app strips it). They hold weapons, a guitar, a cloak, so the
limbs keep their pose; the weights blend up the body by height, the head's
kept to the head. Three actions, keyed on the first and played on all of
them (same bones, same rest orientation; the app drops the bone positions):

    Idle   4 s: breathing, a slow shift of weight, the head looking about
    Sway   one bar at 120 BPM: hips and chest rolling side to side
    Nod    two beats: the head going down hard on each, the chest after it

The app runs Sway and Nod on the music's beat, blended by the Goths level.
Writes <work dir>/goths-raw.glb, which tools/prep-goths.mjs packs into
public/scenes/goths.glb.
"""
import bpy  # first: it makes bmesh and mathutils importable
import bmesh
import math
import os
import sys
import numpy as np
from mathutils import Matrix, Vector

args = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else sys.argv[1:]
SRC, WORK = os.path.abspath(args[0]), os.path.abspath(args[1])
QUICK = '--quick' in args
os.makedirs(WORK, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
sc.render.fps = 24

# id, prefix, height (m, as posed), joint heights as fractions of it
# (hips, spine, chest, neck, head), and the head's half-width (fraction).
CHARS = [
    ('kryptane', 'Kr', 1.86, (.52, .61, .71, .83, .87), .09),
    ('vexa', 'Vx', 1.76, (.52, .61, .71, .83, .87), .08),
    ('shadow-wraith', 'Sw', 1.82, (.52, .61, .71, .83, .87), .09),
    ('nocturne-hunter', 'Nh', 1.98, (.47, .55, .64, .75, .79), .14),  # the hat
    ('riffmaw', 'Rm', 1.88, (.52, .61, .71, .83, .87), .1),
    ('kazvoren', 'Kz', 1.22, (.36, .48, .62, .8, .85), .12),  # crouched
]

def active(o, others=()):
    bpy.ops.object.select_all(action='DESELECT')
    for x in (o, *others): x.select_set(True)
    bpy.context.view_layer.objects.active = o

def bring(path, name):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    got = [o for o in bpy.data.objects if o not in before]
    bpy.context.view_layer.update()
    ms = [o for o in got if o.type == 'MESH']
    for o in ms:
        mw = o.matrix_world.copy(); o.parent = None; o.data = o.data.copy(); o.data.transform(mw); o.matrix_world = Matrix()
    for o in got:
        if o not in ms: bpy.data.objects.remove(o)
    o = ms[0]
    if len(ms) > 1: active(o, ms[1:]); bpy.ops.object.join()
    o.name = name
    bm = bmesh.new(); bm.from_mesh(o.data); bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5); bm.to_mesh(o.data); bm.free()
    # Sketchfab's extra UV maps are copies of the first; the exporter can drop
    # a texture on a later one, so when they are the same, keep only one.
    uvs = o.data.uv_layers
    if len(uvs) > 1:
        a0 = np.empty(len(uvs[0].data) * 2, np.float32); uvs[0].data.foreach_get('uv', a0)
        same = True
        for u in list(uvs)[1:]:
            a = np.empty(len(u.data) * 2, np.float32); u.data.foreach_get('uv', a)
            same &= bool(np.abs(a - a0).max() < 1e-6)
        if same:
            for m in o.data.materials:
                for n in m.node_tree.nodes:
                    if n.type in ('UVMAP', 'NORMAL_MAP'): n.uv_map = uvs[0].name
            while len(uvs) > 1: uvs.remove(uvs[-1])
    return o

def verts(o):
    a = np.empty(len(o.data.vertices) * 3, np.float32); o.data.vertices.foreach_get('co', a); return a.reshape(-1, 3)

def Rx(d): return Matrix.Rotation(math.radians(d), 3, 'X')
def Ry(d): return Matrix.Rotation(math.radians(d), 3, 'Y')
def Rz(d): return Matrix.Rotation(math.radians(d), 3, 'Z')
# The character faces -y. pitch: forward positive; roll: leaning to its right; yaw: turning to its left.
pitch = lambda d: Rx(-d)
roll = lambda d: Ry(d)
yaw = lambda d: Rz(d)

rigs = []
for cid, P, height, fr, hw in CHARS:
    body = bring(f'{SRC}/{cid}.glb', f'G:{cid}')
    co = verts(body); lo, hi = co.min(0), co.max(0)
    s = height / (hi[2] - lo[2])
    body.data.transform(Matrix.Scale(s, 4) @ Matrix.Translation((-(lo[0] + hi[0]) / 2, -(lo[1] + hi[1]) / 2, -lo[2])))
    tris = sum(len(p.vertices) - 2 for p in body.data.polygons)
    target = 15000 if QUICK else 45000
    if tris > target:
        m = body.modifiers.new('dec', 'DECIMATE'); m.ratio = target / tris; m.use_collapse_triangulate = True
        active(body); bpy.ops.object.modifier_apply(modifier=m.name)
    body.data.polygons.foreach_set('use_smooth', [True] * len(body.data.polygons))
    print(cid, tris, '->', sum(len(p.vertices) - 2 for p in body.data.polygons))
    co = verts(body)
    H = co[:, 2].max()
    # The spine follows the body's middle (front to back) at each height.
    def mid(f):
        sl = co[(np.abs(co[:, 2] - f * H) < .03) & (np.abs(co[:, 0]) < .12)]
        return Vector((0, float(np.median(sl[:, 1])) if len(sl) > 20 else 0, f * H))
    J = [Vector((0, 0, 0))] + [mid(f) for f in fr] + [Vector((0, mid(fr[-1]).y, H))]
    names = ['Root', 'Hips', 'Spine', 'Chest', 'Neck', 'Head']
    body.name = f'{cid}_body'  # first, so the rig gets the plain name
    arm = bpy.data.armatures.new(f'{P}_rig')
    rig = bpy.data.objects.new(f'G:{cid}', arm); sc.collection.objects.link(rig)
    active(rig); bpy.ops.object.mode_set(mode='EDIT')
    prev = None
    for i, n in enumerate(names):
        b = arm.edit_bones.new(f'{P}_{n}')
        b.head = J[i] if i else Vector((0, 0, 0)); b.tail = J[i + 1] if i else Vector((0, 0, J[1].z * .5))
        if i == 1: b.head = J[1]; b.tail = J[2]
        if prev: b.parent = prev; b.use_connect = False
        prev = b
    bpy.ops.object.mode_set(mode='OBJECT')
    # Weights: a hat function of height around each joint, so the bend is
    # spread up the body; the head and neck kept to the middle.
    z = co[:, 2]; x = co[:, 0]
    hz = [J[i].z for i in range(1, 6)]  # hips, spine, chest, neck, head
    W = np.zeros((len(co), 6), np.float32)
    W[:, 0] = np.clip((hz[0] * .55 - z) / (hz[0] * .55), 0, 1)  # the feet stay with the root
    knots = [0.0] + hz
    for i in range(1, 6):
        a, b = knots[i - 1], knots[i]
        c = knots[i + 1] if i + 1 < len(knots) else H + 1
        up = np.clip((z - a) / max(b - a, 1e-3), 0, 1) if i > 1 else np.clip((z - hz[0] * .55) / max(b - hz[0] * .55, 1e-3), 0, 1)
        down = np.clip((c - z) / max(c - b, 1e-3), 0, 1)
        W[:, i] = np.minimum(up, down)
    W[z >= hz[-1], 5] = 1  # everything above the head joint is the head
    centred = np.abs(x) < hw * H
    for i in (4, 5):  # off the middle, neck and head give way to the chest
        W[~centred, 3] += W[~centred, i]; W[~centred, i] = 0
    W /= np.maximum(W.sum(1, keepdims=True), 1e-6)
    for i, n in enumerate(names):
        g = body.vertex_groups.new(name=f'{P}_{n}')
        for v in np.nonzero(W[:, i] > .002)[0]: g.add([int(v)], float(W[v, i]), 'REPLACE')
    mod = body.modifiers.new('Armature', 'ARMATURE'); mod.object = rig
    body.parent = rig
    for pb in rig.pose.bones: pb.rotation_mode = 'QUATERNION'
    rigs.append((rig, P))

# ---------------------------------------------------------------- Actions
#
# Keyed on the first rig as world-axis deltas, parents first (as in
# build-hell.py), then sampled by the exporter.

rig0, P0 = rigs[0]
rest = {pb.name: rig0.data.bones[pb.name].matrix_local.copy() for pb in rig0.pose.bones}
order = [f'{P0}_{n}' for n in ('Root', 'Hips', 'Spine', 'Chest', 'Neck', 'Head')]

def apply(P):
    Dw, Hw = {}, {}
    for i, n in enumerate(order):
        R, loc = P.get(n[len(P0) + 1:], (Matrix.Identity(3), None))
        h = rest[n].to_translation()
        if i == 0: D = R; head = h + (loc or Vector())
        else:
            p = order[i - 1]; D = R @ Dw[p]; head = Hw[p] + Dw[p] @ (h - rest[p].to_translation())
        Dw[n], Hw[n] = D, head
        M = (D @ rest[n].to_3x3()).to_4x4(); M.translation = head
        rig0.pose.bones[n].matrix = M
        bpy.context.view_layer.update()

def key(action, frames):
    rig0.animation_data_create(); rig0.animation_data.action = action
    for f, pose in frames:
        sc.frame_set(f); apply(pose)
        for pb in rig0.pose.bones:
            pb.keyframe_insert('rotation_quaternion', frame=f, group=pb.name)
            pb.keyframe_insert('location', frame=f, group=pb.name)
    action.use_fake_user = True

def idle(t):
    """t in 0..1 over 4 s: two breaths, a weight shift, a look about."""
    b = math.sin(t * 4 * math.pi)  # breathing
    w = math.sin(t * 2 * math.pi)  # weight from foot to foot
    return {
        'Root': (Matrix.Identity(3), Vector((w * .012, 0, 0))),
        'Hips': (roll(w * 1.5), None),
        'Spine': (roll(-w * 1.0) @ pitch(b * .6), None),
        'Chest': (pitch(b * 1.2), None),
        'Neck': (yaw(math.sin(t * 2 * math.pi + 1) * 6) @ pitch(-b * .5), None),
        'Head': (yaw(math.sin(t * 2 * math.pi + 1.6) * 6) @ roll(w * 2), None),
    }

def sway(t):
    """t over one bar: rolling to one side on beats 1-2, the other on 3-4."""
    r = math.sin(t * 2 * math.pi)
    bob = abs(math.sin(t * 4 * math.pi))
    return {
        'Root': (Matrix.Identity(3), Vector((r * .03, 0, -bob * .025))),
        'Hips': (roll(r * 4) @ yaw(r * 3), None),
        'Spine': (roll(-r * 3), None),
        'Chest': (roll(-r * 4) @ pitch(3), None),
        'Neck': (roll(r * 3), None),
        'Head': (roll(r * 6) @ pitch(4 + bob * 4), None),
    }

def nod(t):
    """t over two beats: on each beat the head goes down hard, then comes up."""
    ph = (t * 2) % 1
    d = math.exp(-ph * 7) if ph > 0 else 1  # sharp down at the beat, easing up
    d = 1 - (1 - d) ** 2
    return {
        'Root': (Matrix.Identity(3), Vector((0, 0, -d * .03))),
        'Hips': (pitch(d * 2), None),
        'Spine': (pitch(d * 3), None),
        'Chest': (pitch(d * 6), None),
        'Neck': (pitch(d * 10), None),
        'Head': (pitch(d * 16 - 4), None),
    }

active(rig0); bpy.ops.object.mode_set(mode='POSE')
for name, fn, n in (('Idle', idle, 96), ('Sway', sway, 48), ('Nod', nod, 24)):
    act = bpy.data.actions.new(name)
    key(act, [(1 + i * (n // 12 if name != 'Nod' else 2), fn(i * (n // 12 if name != 'Nod' else 2) / n)) for i in range((12 if name != 'Nod' else 12) + 1)])
bpy.ops.object.mode_set(mode='OBJECT')
rig0.animation_data.action = bpy.data.actions['Idle']
# Every rig its own NLA track of the three, so the exporter writes them once each.
tr = rig0.animation_data.nla_tracks
for a in ('Idle', 'Sway', 'Nod'):
    t = tr.new(); t.name = a; t.strips.new(a, 1, bpy.data.actions[a])
rig0.animation_data.action = None

bpy.ops.object.select_all(action='DESELECT')
for r, _ in rigs:
    r.select_set(True)
    for c in r.children: c.select_set(True)
bpy.ops.export_scene.gltf(filepath=f'{WORK}/goths-raw.glb', export_format='GLB', use_selection=True, export_yup=True, export_animations=True,
                          export_animation_mode='NLA_TRACKS', export_force_sampling=True, export_optimize_animation_size=False, export_def_bones=False,
                          export_skins=True, export_image_format='AUTO', export_tangents=False)
print('wrote', f'{WORK}/goths-raw.glb', round(os.path.getsize(f'{WORK}/goths-raw.glb') / 1e6, 1), 'MB')
