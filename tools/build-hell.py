"""
Rig the Bonebound and key its walk, in Blender.

    python tools/build-hell.py <source dir> <work dir> [--quick]

<source dir> holds rusthowl.glb, hell-arena.glb and death-valley.glb.

Runs with Blender as a Python module (pip install bpy, Python 3.13). The
source is "RUSTHOWL // The Bonebound Renegade" by Atahan3D (CC-BY-4.0), a
static model in a T-pose split into eight pieces. This joins and welds it,
brings it to ~90k triangles (the normal map keeps the detail), stands it 2 m
tall with its feet at the origin, facing glTF +z, and gives it:

  a skeleton    Root, Hips, Spine, Spine1, Spine2, Neck, Head, and on each
                side Shoulder, Arm, ForeArm, Hand, UpLeg, Leg, Foot, Toe;
                joints found from the mesh (the centre of each limb's slice)
  skin weights  by distance to each bone, kept to its own limb, smoothed
  a walk        24 frames at 24 fps, two steps, looping: contact, down,
                passing, up on each side, with the hips bobbing and swaying,
                the pelvis turning into the step and the chest against it,
                heel strike and toe-off, arms swinging opposite the legs, the
                head steadying; the action is named Walk, in place (the app
                moves the world under it)

And the land (into <work dir>/hell-env.glb):

  Valley    "Death Valley - Terrain" by artfromheath (CC-BY-4.0), a scan,
            300 m across, ~140k triangles; the app darkens it to basalt and
            fills its low ground with lava
  Arena     "HELL ARENA" by 3DMAN (CC-BY-4.0): a lava pit ringed with horns,
            its finest level of detail, 40 m across
  Ribcage   a giant beast's ribs arching over the path, its spine along it
  Bridge    a slab of rock to carry the path over a lava channel

Writes <work dir>/bonebound.glb and hell-env.glb, which tools/prep-hell.mjs
packs with the Poly Haven props.
"""
import bpy  # first: it makes bmesh and mathutils importable
import bmesh
import math
import os
import sys
import numpy as np
from mathutils import Matrix, Quaternion, Vector

args = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else sys.argv[1:]
SRCDIR, WORK = os.path.abspath(args[0]), os.path.abspath(args[1])
SRC = f'{SRCDIR}/rusthowl.glb'
QUICK = '--quick' in args
os.makedirs(WORK, exist_ok=True)

bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
sc.render.fps = 24

def active(o, others=()):
    bpy.ops.object.select_all(action='DESELECT')
    for x in (o, *others): x.select_set(True)
    bpy.context.view_layer.objects.active = o

# ------------------------------------------------------------------ Mesh

bpy.ops.import_scene.gltf(filepath=SRC)
bpy.context.view_layer.update()
parts = [o for o in bpy.data.objects if o.type == 'MESH']
for o in parts:
    mw = o.matrix_world.copy(); o.parent = None; o.data = o.data.copy(); o.data.transform(mw); o.matrix_world = Matrix()
for o in [o for o in bpy.data.objects if o.type != 'MESH']: bpy.data.objects.remove(o)
body = parts[0]
active(body, parts[1:]); bpy.ops.object.join()
body.name = 'Bonebound'
bm = bmesh.new(); bm.from_mesh(body.data); bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5); bm.to_mesh(body.data); bm.free()
# Its four UV maps are copies of one; the exporter drops a normal map on the
# third, so every texture reads the first and the others go.
for m in body.data.materials:
    for n in m.node_tree.nodes:
        if n.type in ('UVMAP', 'NORMAL_MAP'): n.uv_map = 'UVMap'
while len(body.data.uv_layers) > 1: body.data.uv_layers.remove(body.data.uv_layers[-1])

# 2 m tall, feet on the ground.
co = np.empty(len(body.data.vertices) * 3, np.float32); body.data.vertices.foreach_get('co', co); co = co.reshape(-1, 3)
lo, hi = co.min(0), co.max(0)
S = 2.0 / (hi[2] - lo[2])
body.data.transform(Matrix.Scale(S, 4) @ Matrix.Translation((-(lo[0] + hi[0]) / 2, -(lo[1] + hi[1]) / 2, -lo[2])))
tris = sum(len(p.vertices) - 2 for p in body.data.polygons)
target = 30000 if QUICK else 90000
if tris > target:
    m = body.modifiers.new('dec', 'DECIMATE'); m.ratio = target / tris; m.use_collapse_triangulate = True
    active(body); bpy.ops.object.modifier_apply(modifier=m.name)
print('triangles', tris, '->', sum(len(p.vertices) - 2 for p in body.data.polygons))
body.data.polygons.foreach_set('use_smooth', [True] * len(body.data.polygons))

co = np.empty(len(body.data.vertices) * 3, np.float32); body.data.vertices.foreach_get('co', co); co = co.reshape(-1, 3)
H = co[:, 2].max()
z = lambda f: f * H  # heights as a fraction of the 2 m

# ----------------------------------------------------------- Joints (rest)

def centre(axis, at, side, lim=(-9, 9), band=.02):
    """The middle of the limb's slice at `at` along `axis` (0 x, 2 z), on one side."""
    sel = np.abs(co[:, axis] - at) < band
    if side: sel &= (co[:, 0] * side > .04)
    other = 2 if axis == 0 else 0
    sel &= (co[:, other] > lim[0]) & (co[:, other] < lim[1])
    p = co[sel]
    return Vector(np.median(p, 0)) if len(p) > 20 else None

J = {}
mid = lambda f: Vector((0, float(np.median(co[np.abs(co[:, 2] - z(f)) < .02][:, 1])), z(f)))
for n, f in (('Hips', .56), ('Spine', .615), ('Spine1', .69), ('Spine2', .755), ('Neck', .855), ('Head', .895), ('HeadTop', 1.0)):
    J[n] = mid(f) if n != 'HeadTop' else Vector((0, J['Head'].y, H))
for s, X in (('L', 1), ('R', -1)):
    # Arms out along x: the centre of each slice across the arm.
    sh = Vector((X * .05 * H, J['Spine2'].y, z(.81)))
    arm = [centre(0, X * f * H, X, (z(.7), z(.9))) for f in (.11, .29, .41, .47)]
    J[f'Shoulder.{s}'] = sh
    J[f'Arm.{s}'], J[f'ForeArm.{s}'], J[f'Hand.{s}'], J[f'HandEnd.{s}'] = arm
    # Legs down along z: the centre of each slice through the leg.
    leg = [centre(2, z(f), X, (-.5, .5)) for f in (.52, .29, .07, .015)]
    J[f'UpLeg.{s}'], J[f'Leg.{s}'], J[f'Foot.{s}'] = leg[0], leg[1], leg[2]
    # The ball of the foot and the toe tip, forward (-y) at the sole.
    sole = co[(co[:, 2] < z(.03)) & (co[:, 0] * X > .04)]
    J[f'Toe.{s}'] = Vector((float(np.median(sole[:, 0])), float(np.percentile(sole[:, 1], 18)), z(.015)))
    J[f'ToeEnd.{s}'] = Vector((J[f'Toe.{s}'].x, float(sole[:, 1].min()), z(.01)))
# Symmetric: the chain on the left leg and the pockets pull the medians about.
for k in [k for k in J if k.endswith('.L')]:
    a, b = J[k], J[k[:-1] + 'R']
    x, y, zz = (abs(a.x) + abs(b.x)) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2
    J[k], J[k[:-1] + 'R'] = Vector((x, y, zz)), Vector((-x, y, zz))
# The hip joints sit a little in from the trouser legs' middle, and the trunk
# runs down the middle of the body, not the jacket's.
for s_ in 'LR':
    J[f'UpLeg.{s_}'].x = math.copysign(.11, J[f'UpLeg.{s_}'].x); J[f'UpLeg.{s_}'].y = 0
for n, y in (('Hips', 0), ('Spine', .03), ('Spine1', .05), ('Spine2', .06), ('Neck', .05), ('Head', .04), ('HeadTop', .04)): J[n].y = y
for k, v in J.items(): print(f'  {k:12s} {v.x:+.3f} {v.y:+.3f} {v.z:.3f}')

BONES = [  # name, head, tail, parent
    ('Root', Vector((0, 0, 0)), Vector((0, .3, 0)), None),
    ('Hips', J['Hips'], J['Spine'], 'Root'),
    ('Spine', J['Spine'], J['Spine1'], 'Hips'),
    ('Spine1', J['Spine1'], J['Spine2'], 'Spine'),
    ('Spine2', J['Spine2'], J['Neck'], 'Spine1'),
    ('Neck', J['Neck'], J['Head'], 'Spine2'),
    ('Head', J['Head'], J['HeadTop'], 'Neck'),
]
for s in 'LR':
    BONES += [
        (f'Shoulder.{s}', J[f'Shoulder.{s}'], J[f'Arm.{s}'], 'Spine2'),
        (f'Arm.{s}', J[f'Arm.{s}'], J[f'ForeArm.{s}'], f'Shoulder.{s}'),
        (f'ForeArm.{s}', J[f'ForeArm.{s}'], J[f'Hand.{s}'], f'Arm.{s}'),
        (f'Hand.{s}', J[f'Hand.{s}'], J[f'HandEnd.{s}'], f'ForeArm.{s}'),
        (f'UpLeg.{s}', J[f'UpLeg.{s}'], J[f'Leg.{s}'], 'Hips'),
        (f'Leg.{s}', J[f'Leg.{s}'], J[f'Foot.{s}'], f'UpLeg.{s}'),
        (f'Foot.{s}', J[f'Foot.{s}'], J[f'Toe.{s}'], f'Leg.{s}'),
        (f'Toe.{s}', J[f'Toe.{s}'], J[f'ToeEnd.{s}'], f'Foot.{s}'),
    ]

arm_data = bpy.data.armatures.new('Rig')
rig = bpy.data.objects.new('Rig', arm_data); sc.collection.objects.link(rig)
active(rig); bpy.ops.object.mode_set(mode='EDIT')
for n, h, t, p in BONES:
    b = arm_data.edit_bones.new(n); b.head, b.tail = h, t
    if p: b.parent = arm_data.edit_bones[p]; b.use_connect = False
bpy.ops.object.mode_set(mode='OBJECT')

# ---------------------------------------------------------------- Weights

def seg_dist(P, a, b):
    ab = b - a; t = np.clip(((P - a) @ ab) / max(ab @ ab, 1e-9), 0, 1)
    return np.linalg.norm(P - (a + t[:, None] * ab), axis=1)

names = [n for n, *_ in BONES if n != 'Root']
D = np.stack([seg_dist(co, np.array(dict((n, h) for n, h, t, p in BONES)[n]), np.array(dict((n, t) for n, h, t, p in BONES)[n])) for n in names], 1)
x, zz = co[:, 0], co[:, 2]
allow = np.ones_like(D, bool)
hipz, shz = J['Hips'].z, J['Shoulder.L'].z
for i, n in enumerate(names):
    side = 1 if n.endswith('.L') else -1 if n.endswith('.R') else 0
    if any(n.startswith(k) for k in ('UpLeg', 'Leg', 'Foot', 'Toe')):
        allow[:, i] = (x * side > -.01) & (zz < hipz + .06)
    elif any(n.startswith(k) for k in ('Arm', 'ForeArm', 'Hand')):
        allow[:, i] = (x * side > .14) & (zz > shz - .3)
    elif n.startswith('Shoulder'):
        allow[:, i] = (x * side > .02) & (zz > shz - .35)
    else:  # the trunk and head keep off the arms and the lower legs
        allow[:, i] = (np.abs(x) < .3) & (zz > hipz - .25)
W = np.where(allow, 1.0 / np.maximum(D, .015) ** 4, 0)
W[W.sum(1) == 0, names.index('Hips')] = 1
W /= W.sum(1, keepdims=True)
# Smoothed along the mesh's edges, so the joints bend rather than fold;
# the masks still hold (a leg never pulls the other leg).
E = np.empty(len(body.data.edges) * 2, np.int64); body.data.edges.foreach_get('vertices', E); E = E.reshape(-1, 2)
deg = np.bincount(E.ravel(), minlength=len(co)).astype(np.float32)[:, None]
for _ in range(4 if QUICK else 10):
    acc = np.zeros_like(W); np.add.at(acc, E[:, 0], W[E[:, 1]]); np.add.at(acc, E[:, 1], W[E[:, 0]])
    W = np.where(allow, .5 * W + .5 * acc / np.maximum(deg, 1), 0)
    W /= np.maximum(W.sum(1, keepdims=True), 1e-9)
k = np.argsort(-W, 1)[:, :4]
keep = np.zeros_like(W, bool); np.put_along_axis(keep, k, True, 1)
W = np.where(keep, W, 0); W /= np.maximum(W.sum(1, keepdims=True), 1e-9)
for i, n in enumerate(names):
    g = body.vertex_groups.new(name=n)
    idx = np.nonzero(W[:, i] > .002)[0]
    for v in idx: g.add([int(v)], float(W[v, i]), 'REPLACE')
mod = body.modifiers.new('Armature', 'ARMATURE'); mod.object = rig
body.parent = rig

# ------------------------------------------------------------------- Walk
#
# Each pose gives, per bone, a rotation about the world axes applied after
# its parent's (so an angle means the same thing whatever the parent did),
# about the bone's head as moved by its parent. Angles in degrees:
#   pitch  forward is positive (a leg swings forward, a knee bends back
#          with a positive knee value, a toe comes up with a positive lift);
#          a foot's pitch is its angle to the ground (0 flat, + toe up)
#   yaw    turning to the character's left
#   roll   leaning to the character's right
# The character faces -y; its left is +x.

def Rx(d): return Matrix.Rotation(math.radians(d), 3, 'X')
def Ry(d): return Matrix.Rotation(math.radians(d), 3, 'Y')
def Rz(d): return Matrix.Rotation(math.radians(d), 3, 'Z')
pitch = lambda d: Rx(-d)        # forward: the tip of a down-pointing bone goes to -y
yaw = lambda d: Rz(d)
roll = lambda d: Ry(d)

ARM_DOWN = 77  # T-pose to hanging

def walk_pose(lead, ph):
    """
    The pose at phase ph of a step led by `lead` ('L' or 'R'):
    0 contact, 1 down, 2 passing, 3 up. The other side mirrors.
    """
    s = 1 if lead == 'L' else -1  # which way the pelvis turns and sways
    f, b = lead, 'R' if lead == 'L' else 'L'  # front leg, back leg
    # Leg angles per key: (thigh pitch, knee, foot lift, toe lift) for the
    # front (stance-to-be) leg and the back (swing-to-be) leg.
    FRONT = [(26, 4, 14, 0), (16, 22, 0, 0), (0, 6, 0, 0), (-16, 4, -18, 18)]
    BACK = [(-22, 8, -24, 24), (-14, 44, -10, 6), (18, 62, -6, 0), (30, 22, 4, 0)]
    HIP_Z = [0, -.055, .0, .03]
    HIP_X = [0, .022, .03, .018]  # over the stance leg
    tf, kf, ff, xf = FRONT[ph]; tb, kb, fb, xb = BACK[ph]
    swing = [1, .85, 0, -.6][ph]  # arm swing amount: arms opposite the legs
    P = {
        'Root': (Matrix.Identity(3), Vector((s * HIP_X[ph], 0, HIP_Z[ph]))),
        'Hips': (yaw(s * [7, 5, 0, -4][ph]) @ roll(s * [0, -4, -2, 0][ph]), None),
        'Spine': (yaw(-s * [2.5, 2, 0, -1.5][ph]) @ pitch(3), None),
        'Spine1': (yaw(-s * [2.5, 2, 0, -1.5][ph]) @ roll(-s * [0, 1.5, 1, 0][ph]) @ pitch(2), None),
        'Spine2': (yaw(-s * [3, 2.5, 0, -2][ph]) @ pitch(2), None),
        'Neck': (yaw(s * [3, 2, 0, -1][ph]) @ pitch(-3 + [0, 2, 0, -1][ph]), None),
        'Head': (yaw(s * [2, 1.5, 0, -.5][ph]) @ pitch(-2 + [0, -2, 0, 1][ph]), None),
        f'UpLeg.{f}': (pitch(tf), None), f'Leg.{f}': (pitch(-kf), None), f'Foot.{f}': (pitch(ff), None), f'Toe.{f}': (pitch(xf), None),
        f'UpLeg.{b}': (pitch(tb), None), f'Leg.{b}': (pitch(-kb), None), f'Foot.{b}': (pitch(fb), None), f'Toe.{b}': (pitch(xb), None),
    }
    for side, k in ((f, -1), (b, 1)):  # the arm on the front leg's side swings back
        X = 1 if side == 'L' else -1
        a = k * 24 * swing
        P[f'Shoulder.{side}'] = (roll(X * -4) @ pitch(a * .15), None)
        P[f'Arm.{side}'] = (pitch(a) @ roll(X * ARM_DOWN) , None)
        P[f'ForeArm.{side}'] = (pitch(14 + max(0, a) * .8), None)
        P[f'Hand.{side}'] = (pitch(6) @ roll(X * 6), None)
    return P

rest = {pb.name: (rig.data.bones[pb.name].matrix_local.copy()) for pb in rig.pose.bones}
order = [n for n, *_ in BONES]
parent = {n: p for n, h, t, p in BONES}
for pb in rig.pose.bones: pb.rotation_mode = 'QUATERNION'

def apply(P):
    """Set every pose bone from world-axis deltas, parents first."""
    Dw, Hw = {}, {}
    for n in order:
        R, loc = P.get(n, (Matrix.Identity(3), None))
        p = parent[n]
        h = rest[n].to_translation()
        if p is None:
            D = R; head = h + (loc or Vector())
        else:
            # The feet are set in the world, not on the shin: a foot at pitch
            # 0 lies flat on the ground whatever the leg above it is doing.
            D = R if n.startswith('Foot') else R @ Dw[p]
            head = Hw[p] + Dw[p] @ (h - rest[p].to_translation())
        Dw[n], Hw[n] = D, head
        M = (D @ rest[n].to_3x3()).to_4x4(); M.translation = head
        rig.pose.bones[n].matrix = M
        bpy.context.view_layer.update()

# Contact, down, passing, up with the left leg leading, then the right.
KEYS = [(1, 'L', 0), (4, 'L', 1), (7, 'L', 2), (10, 'L', 3), (13, 'R', 0), (16, 'R', 1), (19, 'R', 2), (22, 'R', 3), (25, 'L', 0)]
rig.animation_data_create()
act = bpy.data.actions.new('Walk'); rig.animation_data.action = act
active(rig); bpy.ops.object.mode_set(mode='POSE')
for frame, lead, ph in KEYS:
    sc.frame_set(frame)
    apply(walk_pose(lead, ph))
    for pb in rig.pose.bones:
        pb.keyframe_insert('rotation_quaternion', frame=frame, group=pb.name)
        pb.keyframe_insert('location', frame=frame, group=pb.name)
bpy.ops.object.mode_set(mode='OBJECT')
sc.frame_start, sc.frame_end = 1, 24
for fc in (act.fcurves if hasattr(act, 'fcurves') else []):
    for kp in fc.keyframe_points: kp.interpolation = 'BEZIER'; kp.handle_left_type = kp.handle_right_type = 'AUTO_CLAMPED'
    fc.modifiers.new('CYCLES')
# A rest pose to keep: arms down, standing (frame 0 is not exported).

bpy.ops.object.select_all(action='DESELECT'); rig.select_set(True); body.select_set(True)
bpy.ops.export_scene.gltf(filepath=f'{WORK}/bonebound.glb', export_format='GLB', use_selection=True, export_yup=True, export_animations=True,
                          export_animation_mode='ACTIONS', export_frame_range=False, export_force_sampling=True, export_optimize_animation_size=False,
                          export_def_bones=False, export_skins=True, export_image_format='AUTO', export_tangents=False)
print('wrote', f'{WORK}/bonebound.glb', round(os.path.getsize(f'{WORK}/bonebound.glb') / 1e6, 1), 'MB')

# ------------------------------------------------------------------- Land

def bring(path, keep=lambda o: True, name='Part'):
    """A file's meshes, those `keep` picks, joined and flattened to world space."""
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    got = [o for o in bpy.data.objects if o not in before]
    bpy.context.view_layer.update()
    ms = [o for o in got if o.type == 'MESH' and keep(o)]
    for o in ms:
        mw = o.matrix_world.copy(); o.parent = None; o.data = o.data.copy(); o.data.transform(mw); o.matrix_world = Matrix()
    for o in got:
        if o not in ms: bpy.data.objects.remove(o)
    o = ms[0]
    if len(ms) > 1: active(o, ms[1:]); bpy.ops.object.join()
    o.name = name
    return o

def footprint(o, width=None, height=None):
    """Centre it on the ground, scaled to a width (x) or a height (z)."""
    a = np.empty(len(o.data.vertices) * 3, np.float32); o.data.vertices.foreach_get('co', a); a = a.reshape(-1, 3)
    lo, hi = a.min(0), a.max(0)
    s = width / (hi[0] - lo[0]) if width else height / (hi[2] - lo[2])
    o.data.transform(Matrix.Scale(s, 4) @ Matrix.Translation((-(lo[0] + hi[0]) / 2, -(lo[1] + hi[1]) / 2, -lo[2])))

def decimate(o, target):
    t = sum(len(p.vertices) - 2 for p in o.data.polygons)
    if t > target:
        m = o.modifiers.new('dec', 'DECIMATE'); m.ratio = target / t; m.use_collapse_triangulate = True
        active(o); bpy.ops.object.modifier_apply(modifier=m.name)
    print(o.name, t, '->', sum(len(p.vertices) - 2 for p in o.data.polygons))

def mat(name, color, rough=.8, metal=0., emit=None):
    m = bpy.data.materials.new(name); m.use_nodes = True
    b = next(n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    b.inputs['Base Color'].default_value = (*color, 1); b.inputs['Roughness'].default_value = rough; b.inputs['Metallic'].default_value = metal
    if emit: b.inputs['Emission Color'].default_value = (*emit, 1); b.inputs['Emission Strength'].default_value = 1
    return m

def tube(bm, pts, radii, sides=10):
    """A tapering tube through points, into a bmesh; capped at both ends."""
    pts = [Vector(p) for p in pts]; rings = []
    ref = Vector((0, 0, 1)) if abs((pts[-1] - pts[0]).normalized().z) < .9 else Vector((1, 0, 0))
    for i, p in enumerate(pts):
        d = (pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]).normalized()
        sd = d.cross(ref).normalized(); u = sd.cross(d); ref = u
        rings.append([bm.verts.new(p + (sd * math.cos(a) + u * math.sin(a)) * radii[i]) for a in (j / sides * 2 * math.pi for j in range(sides))])
    for i in range(len(rings) - 1):
        for j in range(sides):
            k = (j + 1) % sides
            bm.faces.new((rings[i][j], rings[i][k], rings[i + 1][k], rings[i + 1][j]))
    bm.faces.new(rings[0][::-1]); bm.faces.new(rings[-1])

rng = np.random.default_rng(13)

def ribcage():
    """
    A beast's skeleton the path runs through: a spine of vertebrae with
    spines along the top, 13 pairs of ribs arching to the ground, 42 m long.
    Bone material, its colour varied per bone (vertex colours).
    """
    bm = bmesh.new(); L = 42; n = 13
    spine = [(0, -L / 2 + i * L / 40, 15.5 + 2.2 * math.sin(i / 40 * math.pi) - .03 * (i - 20) ** 2 / 4) for i in range(41)]
    for i in range(0, 40, 2):
        c = Vector(spine[i]); r = 1.05 - .35 * abs(i - 20) / 20
        tube(bm, [c + Vector((0, -.45, 0)), c + Vector((0, .45, 0))], [r, r * .9], 12)
        tube(bm, [c, c + Vector((0, .2, 2.4 * r)), c + Vector((0, .5, 3.4 * r))], [.38 * r, .2 * r, .03], 6)
        for sx in (-1, 1): tube(bm, [c, c + Vector((sx * 1.6 * r, .1, -.3))], [.3 * r, .08], 6)
    for k in range(n):
        y = -L / 2 + 4 + k * (L - 8) / (n - 1)
        top = Vector(spine[int((y + L / 2) / L * 40)])
        w = 9.5 - 2.5 * abs(k - n / 2) / n * 2 + rng.uniform(-.4, .4)
        for sx in (-1, 1):
            pts, rad = [], []
            for t in np.linspace(0, 1, 16):
                a = t * math.pi * .62
                x = sx * (1.0 + math.sin(a) * w * .78 + t ** 3 * .8)
                zz = top.z - .4 - (1 - math.cos(a)) * top.z * .78 - t ** 2.2 * top.z * .3
                yy = y + t * 1.6 + math.sin(t * 3) * .3
                pts.append((x, yy, max(-.6, zz))); rad.append(.55 * (1 - t * .55) + .06)
            tube(bm, pts, rad, 10)
    me = bpy.data.meshes.new('Ribcage'); bm.to_mesh(me); bm.free()
    o = bpy.data.objects.new('Ribcage', me); sc.collection.objects.link(o)
    me.materials.append(mat('Bone', (.62, .56, .47), .62))
    c = me.color_attributes.new('Col', 'FLOAT_COLOR', 'CORNER')
    cc = np.ones((len(me.loops), 4), np.float32)
    lz = np.array([me.vertices[l.vertex_index].co.z for l in me.loops])
    cc[:, :3] = (.55 + .45 * np.clip(lz / 14, 0, 1))[:, None] * rng.uniform(.85, 1, (len(me.loops), 1))  # grimed low, cleaner high
    c.data.foreach_set('color', cc.ravel())
    me.polygons.foreach_set('use_smooth', [True] * len(me.polygons))
    uv = me.uv_layers.new(name='UVMap')
    return o

def bridge():
    """A rough slab of rock 7 m wide, 16 m long, arched a little, for the path over a lava channel."""
    bpy.ops.mesh.primitive_grid_add(x_subdivisions=40, y_subdivisions=80, size=1)
    o = bpy.context.object; o.name = 'Bridge'
    o.data.transform(Matrix.Diagonal((7, 16, 1, 1)))
    sol = o.modifiers.new('s', 'SOLIDIFY'); sol.thickness = 2.2; sol.offset = -1
    active(o); bpy.ops.object.modifier_apply(modifier=sol.name)
    v = np.empty(len(o.data.vertices) * 3, np.float32); o.data.vertices.foreach_get('co', v); v = v.reshape(-1, 3)
    from mathutils import noise
    for i, p in enumerate(v):
        n = noise.fractal(Vector((p[0] * .35, p[1] * .35, p[2] * .35)), .6, 2.2, 5)
        top = p[2] > -.1
        p[2] += (.25 * n if top else .9 * n - .4 * (1 - abs(p[1]) / 8)) + .9 * math.cos(p[1] / 8 * math.pi / 2)
        p[0] *= 1 + (.15 * n if not top else .05 * n)
    o.data.vertices.foreach_set('co', v.ravel()); o.data.update()
    o.data.materials.append(mat('BridgeRock', (.16, .13, .12), .85))
    o.data.polygons.foreach_set('use_smooth', [True] * len(o.data.polygons))
    return o

valley = bring(f'{SRCDIR}/death-valley.glb', name='Valley'); footprint(valley, width=300); decimate(valley, 40000 if QUICK else 140000)
valley.data.polygons.foreach_set('use_smooth', [True] * len(valley.data.polygons))
tri = lambda o: sum(len(p.vertices) - 2 for p in o.data.polygons)
arena = bring(f'{SRCDIR}/hell-arena.glb', keep=lambda o: tri(o) > 5000, name='Arena'); footprint(arena, width=40)
land = [valley, arena, ribcage(), bridge()]
bpy.ops.object.select_all(action='DESELECT')
for o in land: o.select_set(True)
bpy.ops.export_scene.gltf(filepath=f'{WORK}/hell-env.glb', export_format='GLB', use_selection=True, export_yup=True, export_animations=False, export_image_format='AUTO',
                          export_tangents=False, export_vertex_color='ACTIVE', export_active_vertex_color_when_no_material=True)
print('wrote', f'{WORK}/hell-env.glb', round(os.path.getsize(f'{WORK}/hell-env.glb') / 1e6, 1), 'MB')
