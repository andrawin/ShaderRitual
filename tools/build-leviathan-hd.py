"""
Leviathan's carcass, remodelled over the low-poly original, and its racks measured:

    node tools/decode-glb.mjs public/scenes/leviathan.glb <work>/plain.glb
    python tools/build-leviathan-hd.py <work dir>          (Blender's Python, or pip bpy)
    node tools/prep-leviathan.mjs <work>/leviathan-raw.glb public/scenes/leviathan-hd.glb

  bones, guts, and the flesh overhead   welded, subdivided, and given relief
  new                                   a heart hung from the spine by its vessels,
                                        gut in loops between the ribs and in heaps on
                                        the deck, sinew hanging
  server racks                          taken out; where each stood, and which way it
                                        faced, goes along as extras ("racks"), and the
                                        scene puts new ones there
  lens flare, light rays                taken out

Everything else is passed through. Axes in the comments are Blender's (z up).
"""
import json
import math
import os
import random
import sys

import bpy  # first: pip's bpy is what makes bmesh importable
import bmesh
import numpy as np
from mathutils import Matrix, Vector, noise

WORK = [a for a in sys.argv[1:] if not a.startswith('-') and not a.endswith('.py')][-1]
random.seed(5)
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=f'{WORK}/plain.glb')
S = bpy.context.scene
# The walk (scene-leviathan.ts), x and y on the deck: nothing new may lie on it.
PATH = [(-7.02, 6.88), (-5.68, 7.29), (-3.98, 7.31), (-2.55, 7.61), (-1.29, 8.09), (.34, 8.19), (1.97, 8.09), (3.22, 7.61), (4.66, 7.31), (6.15, 7.3), (5.71, 6.4), (6.07, 5.22), (6.36, 3.73), (6.38, 1.98), (6.67, .5), (7.04, -.69), (6.67, -1.89), (6.38, -3.37), (6.38, -5.12), (6.56, -6.49), (4.64, -6.91), (2.92, -6.91), (1.31, -6.99), (.45, -7.08), (.33, -6.01), (-.07, -4.67), (-1.4, -4.26), (-3.11, -4.25), (-4.73, -4.36), (-5.6, -5.23), (-6, -6.38), (-6.56, -4.25), (-6.56, -2.47), (-6.65, -.79), (-7.12, .5), (-7.41, 1.98), (-7.42, 3.75), (-7.41, 5.51)]
clear = lambda x, y: min(math.hypot(x - a, y - b) for a, b in PATH)
DECK = -4.09


def mat_of(o): return o.data.materials[0].name if o.type == 'MESH' and o.data.materials and o.data.materials[0] else ''


# --- Racks: a matrix taking a cabinet (1 wide, 1 tall from its base, 1 deep, facing +z, y up) to where it stood.
racks, gone = [], []
Y = Matrix(((1, 0, 0, 0), (0, 0, 1, 0), (0, -1, 0, 0), (0, 0, 0, 1)))  # Blender to glTF
for o in list(S.objects):
    m = mat_of(o)
    if m in ('LensFlare', 'M_LightRays001'): gone.append(o); continue
    name = o.parent.name if o.parent else o.name
    if name.startswith('DataCenter_Cables_02b') and o.type == 'MESH' and (o.matrix_world @ Vector(o.bound_box[0])).z < 1 and (o.matrix_world @ Vector(o.bound_box[6])).z < 1: gone.append(o); continue  # ends in the air
    if 'ServerRack' not in name or o.type != 'MESH': continue
    me, W = o.data, o.matrix_world
    P = np.array([v.co for v in me.vertices])
    lo, hi = Vector(P.min(0)), Vector(P.max(0))
    # Its three axes in the world, as half a box each; the steepest is up.
    ax = [W.to_3x3() @ Vector([(hi - lo)[a] if b == a else 0 for b in range(3)]) for a in range(3)]
    up = max(range(3), key=lambda a: ax[a].length)
    ax[up] = ax[up] if ax[up].z > -0.2 else -ax[up]
    racks.append({'c': W @ ((lo + hi) / 2), 'y': ax.pop(up), 'h': ax, 'k': name.split('_')[1][:3] if '_' in name else '01A', 'b': int('Blink' in m)})
    gone.append(o)
# Each faces the walk, unless another stands in front of it or the wall does.
out = []
for r in racks:
    c, best = r['c'], None
    for a in (0, 1):
        for sg in (1, -1):
            z = r['h'][a] * sg
            q = c + z.normalized() * 1.15
            shut = max(abs(q.x), abs(q.y)) > 9.3 or any(o is not r and abs(o['c'].z - c.z) < 1 and (o['c'] - q).to_2d().length < 0.65 for o in racks)
            score = clear(q.x, q.y) + 100 * shut
            if best is None or score < best[0]: best = (score, a, sg)
    z = r['h'][best[1]] * best[2]
    y = r['y']
    x = y.cross(z).normalized() * r['h'][1 - best[1]].length
    M = Y @ Matrix((( *x, 0), (*y, 0), (*z, 0), (*(c - y / 2), 1))).transposed()
    out.append({'m': [round(M[i][k], 4) for k in range(4) for i in range(4)], 'k': r['k'], 'b': r['b']})
racks = out
for o in gone: bpy.data.objects.remove(o)
print(len(racks), 'racks,', sum(r['b'] for r in racks), 'live')


def relief(o, level, amount, scale, ridge=0.0):
    """Weld, subdivide, and push along the normals by noise in world space."""
    bm = bmesh.new()
    bm.from_mesh(o.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=(Vector(o.dimensions).length or 1) * 1e-4 / max(o.matrix_world.to_scale()))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces) if all(e.is_manifold for e in bm.edges) else None
    bm.to_mesh(o.data); bm.free()
    md = o.modifiers.new('s', 'SUBSURF'); md.levels = md.render_levels = level; md.boundary_smooth = 'PRESERVE_CORNERS'
    bpy.context.view_layer.objects.active = o
    with bpy.context.temp_override(object=o, active_object=o, selected_objects=[o]): bpy.ops.object.modifier_apply(modifier='s')
    W, N = o.matrix_world, o.matrix_world.to_3x3().inverted().transposed()
    inv, me = W.inverted(), o.data
    co = []
    for v in me.vertices:
        p, n = W @ v.co, (N @ v.normal).normalized()
        d = noise.fractal(p * scale, 1.0, 2.1, 4) * amount
        if ridge: d += (abs(noise.noise(p * scale * 2.3 + Vector((7, 3, 1)))) - 0.25) * ridge
        co.append(inv @ (p + n * d))
    for v, c in zip(me.vertices, co): v.co = c
    for f in me.polygons: f.use_smooth = True
    if me.has_custom_normals: 
        with bpy.context.temp_override(object=o, active_object=o, selected_objects=[o]): bpy.ops.mesh.customdata_custom_splitnormals_clear()
    me.update()


# Instances share meshes: make each its own before pushing it about in world space.
for o in S.objects:
    m = mat_of(o)
    if m.startswith(('Bone', 'MegalodonGuts', 'CircuitGuts')):
        o.data = o.data.copy()
        if m.startswith('Bone'): relief(o, 2, 0.10, 0.9, 0.10)
        elif m.startswith('Megalodon'): relief(o, 3, 0.22, 0.9, 0.22)
        else: relief(o, 2, 0.5, 0.45, 0.35)
    elif m == 'ServerEquipment_01A':
        o.data = o.data.copy()  # the cables: rounder
        relief(o, 1, 0, 1)


def material(name):
    m = bpy.data.materials.new(name); m.use_nodes = True
    return m


GUT, SINEW, HEART = material('Flesh_Gut'), material('Flesh_Sinew'), material('Flesh_Heart')


def tube(points, radius, mat, name, sides=10, lumps=0.0, taper=False, closed=False):
    """A tube through points (Catmull-Rom), swelling and pinching along the way."""
    P = [Vector(p) for p in points]
    path = []
    for i in range(len(P) - 1):
        a, b, c, d = P[max(i - 1, 0)], P[i], P[i + 1], P[min(i + 2, len(P) - 1)]
        n = max(2, int((c - b).length / max(radius * 0.9, 0.11)))
        for k in range(n):
            t = k / n
            path.append(0.5 * ((2 * b) + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (-a + 3 * b - 3 * c + d) * t ** 3))
    path.append(P[-1])
    V, F, N = [], [], None
    for i, p in enumerate(path):
        T = (path[min(i + 1, len(path) - 1)] - path[max(i - 1, 0)]).normalized()
        if N is None: N = T.orthogonal().normalized()
        N = (N - T * N.dot(T)).normalized()
        B, f = T.cross(N), i / (len(path) - 1)
        r = radius * (1 + lumps * (0.6 * math.sin(i * 1.15 + radius * 50) + noise.noise(p * 2.0) * 0.9))
        if taper: r *= 1 - 0.85 * f
        if i in (0, len(path) - 1) and not taper: r *= 0.5
        for k in range(sides):
            an = k / sides * math.tau
            V.append(p + (N * math.cos(an) + B * math.sin(an)) * r)
    for i in range(len(path) - 1):
        for k in range(sides):
            a, b = i * sides + k, i * sides + (k + 1) % sides
            F.append((a, b, b + sides, a + sides))
    me = bpy.data.meshes.new(name); me.from_pydata(V, [], F); me.materials.append(mat)
    for f in me.polygons: f.use_smooth = True
    o = bpy.data.objects.new(name, me); S.collection.objects.link(o)
    return o


bpy.context.view_layer.update()
dg = bpy.context.evaluated_depsgraph_get()


def ray(x, y, z, dz, far=40):
    hit, p, n, i, o, m = S.ray_cast(dg, Vector((x, y, z)), Vector((0, 0, dz)), distance=far)
    return p if hit else None


# --- Gut, looped from rib to rib.
loops = []
for k in range(15):
    a = Vector((random.uniform(-9, 9), random.uniform(-8.5, 8.5), 3.4)); an = random.uniform(0, math.tau); l = random.uniform(2.2, 5)
    b = a + Vector((math.cos(an) * l, math.sin(an) * l, 0))
    if abs(b.x) > 9 or abs(b.y) > 9: continue
    pa, pb = ray(a.x, a.y, 3.4, 1), ray(b.x, b.y, 3.4, 1)
    if pa is None or pb is None or max(pa.z, pb.z) > 11.5: continue
    pa.z += 0.2; pb.z += 0.2
    low = max(1.9, min(pa.z, pb.z) - random.uniform(1.0, 2.6))
    pts = [pa]
    for t in (0.12, 0.3, 0.5, 0.7, 0.88):
        p = pa.lerp(pb, t); s = 1 - (2 * t - 1) ** 2
        p.z = p.z * (1 - s) + low * s
        pts.append(p + Vector((random.uniform(-.25, .25), random.uniform(-.25, .25), random.uniform(-.15, .15))))
    pts.append(pb)
    loops.append(tube(pts, random.uniform(0.11, 0.2), GUT, f'Gut_{k}', lumps=0.28))
# --- And heaped on the deck, where the guts already lie.
for k, (cx, cy, r) in enumerate([(8.4, -8.1, 1.1), (8.6, 8.6, 1.0), (-8.5, 8.4, 1.0), (-0.9, -8.8, 1.0), (3.4, 5.6, 0.8), (-1.0, 5.4, 1.0), (-8.7, -7.4, 0.6)]):
    for j in range(3):
        an, pts = random.uniform(0, 6.28), []
        rr = r * random.uniform(0.3, 0.9)
        for i in range(26):
            an += random.uniform(0.35, 0.85); rr = min(r, max(0.15, rr + random.uniform(-.35, .35)))
            x, y = cx + math.cos(an) * rr, cy + math.sin(an) * rr
            if clear(x, y) < 0.75: continue
            p = ray(x, y, -2.0, -1, 2.4)
            z = (p.z if p else DECK) + 0.10 + j * 0.12 + random.uniform(0, .05)
            pts.append((x, y, min(z, -2.5)))
        if len(pts) > 5: tube(pts, random.uniform(0.09, 0.14), GUT, f'Heap_{k}_{j}', lumps=0.25)
# --- Sinew, hanging.
n = 0
for k in range(150):
    x, y = random.uniform(-9.2, 9.2), random.uniform(-9.2, 9.2)
    p = ray(x, y, 3.2, 1)
    if p is None or p.z > 11.5: continue
    l = random.uniform(0.7, 3.4) * (1 if random.random() < 0.8 else 1.6)
    end = max(p.z - l, 0.9 + random.random())
    pts = [(x, y, p.z + 0.15), (x + random.uniform(-.08, .08), y + random.uniform(-.08, .08), p.z - (p.z - end) * 0.35), (x + random.uniform(-.14, .14), y + random.uniform(-.14, .14), p.z - (p.z - end) * 0.7), (x + random.uniform(-.1, .1), y, end)]
    tube(pts, random.uniform(0.018, 0.06), SINEW, f'Sinew_{k}', sides=5, lumps=0.3, taper=True); n += 1
print(len(loops), 'loops,', n, 'sinews')

# --- The heart.
C = Vector((0.5, -5.0, 5.1))
me = bpy.data.meshes.new('Heart')
bm = bmesh.new()
bmesh.ops.create_icosphere(bm, subdivisions=5, radius=1)
for v in bm.verts:
    p = v.co.copy()
    # An egg, leaning, its point down to one side; the two atria on its shoulders.
    d = 1.0 + 0.10 * p.z
    q = Vector((p.x * (1.0 + 0.28 * p.z), p.y * 0.82 * (1.0 + 0.25 * p.z), p.z * (1.25 if p.z < 0 else 0.85))) * d
    q.x -= 0.34 * max(0, -p.z) ** 1.6
    for c, r, h in ((Vector((0.72, 0.1, 0.62)).normalized(), 0.55, 0.38), (Vector((-0.66, 0.25, 0.66)).normalized(), 0.5, 0.34), (Vector((0.1, 0.7, 0.4)).normalized(), 0.6, 0.15)):
        q += p * h * math.exp(-((p - c).length / r) ** 2 * 1.6)
    # The groove between the chambers, and muscle running round it.
    g = p.x * 0.75 + p.y * 0.35 + 0.18 * p.z - 0.12
    q -= p * 0.11 * math.exp(-(g / 0.075) ** 2) * (1 if p.z < 0.45 else 0.3)
    q += p * (0.035 * noise.fractal(p * 2.6, 1.0, 2.0, 4) + 0.018 * math.sin((p.x * 3 + p.z * 8 + noise.noise(p * 2) * 2.5) * 3.0))
    # Vessels lying on it.
    ve = abs(noise.noise(p * 2.1 + Vector((3.1, 0, 5)))) + 0.6 * abs(noise.noise(p * 4.7))
    q += p * 0.05 * math.exp(-(ve / 0.055) ** 2)
    v.co = q
bm.to_mesh(me); bm.free()
for f in me.polygons: f.use_smooth = True
me.materials.append(HEART)
heart = bpy.data.objects.new('Heart', me)
heart.location = C; heart.scale = (1.05, 1.05, 1.05)
S.collection.objects.link(heart)
for k, (sx, sy, ex, ey, r) in enumerate([(0.1, 0.1, 1.2, 1.4, .3), (-0.35, 0.1, -2.2, 1.0, .24), (0.55, -0.1, 2.9, -1.3, .22), (0.0, -0.3, -0.9, -2.4, .18), (-0.55, -0.2, -3.0, -0.6, .13), (0.7, 0.3, 3.2, 1.9, .12)]):
    a = C + Vector((sx, sy, 0.55))
    top = ray(C.x + ex, C.y + ey, 7.0, 1)
    b = top if top and top.z < 12 else Vector((C.x + ex, C.y + ey, 10.2))
    b.z += 0.3
    mid = a.lerp(b, 0.45) + Vector((-ex * 0.18, -ey * 0.18, 0.5))
    tube([a, a + Vector((sx * 0.3, sy * 0.3, 0.75)), mid, b], r, GUT, f'Vessel_{k}', sides=14, lumps=0.08)

# Joined by kind: fewer draws.
for mat, stem in ((GUT, 'Gut'), (SINEW, 'Sinew')):
    os_ = [o for o in S.objects if mat_of(o) == mat.name]
    with bpy.context.temp_override(object=os_[0], active_object=os_[0], selected_objects=os_, selected_editable_objects=os_): bpy.ops.object.join()
# Hard things keep hard edges, and lose the facets of their curves.
for o in S.objects:
    if o.type == 'MESH' and not mat_of(o).startswith(('Bone', 'MegalodonGuts', 'CircuitGuts', 'Flesh')):
        bm = bmesh.new(); bm.from_mesh(o.data)
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5 * max(max(abs(c) for c in v.co) for v in bm.verts))
        for e in bm.edges: e.smooth = len(e.link_faces) == 2 and e.calc_face_angle(3.2) < math.radians(38)
        for f in bm.faces: f.smooth = True
        bm.to_mesh(o.data); bm.free()
        if o.data.has_custom_normals:
            with bpy.context.temp_override(object=o, active_object=o, selected_objects=[o]): bpy.ops.mesh.customdata_custom_splitnormals_clear()
# One piece per material: far fewer draws. (Bones and guts stay apart: they are
# most of the triangles, and worth culling.)
for o in S.objects:
    if o.type == 'MESH': o.data = o.data.copy() if o.data.users > 1 else o.data
for name in {mat_of(o) for o in S.objects} - {'', 'Flesh_Heart', 'Bone_01_Bloody', 'MegalodonGuts_01'}:
    os_ = [o for o in S.objects if mat_of(o) == name]
    if len(os_) > 1:
        with bpy.context.temp_override(object=os_[0], active_object=os_[0], selected_objects=os_, selected_editable_objects=os_): bpy.ops.object.join()
mark = bpy.data.objects.new('Racks', None); mark['racks'] = json.dumps(racks); S.collection.objects.link(mark)
count = {}
for o in S.objects:
    if o.type == 'MESH': count[mat_of(o)] = count.get(mat_of(o), 0) + sum(len(f.vertices) - 2 for f in o.data.polygons)
print(count)
print('triangles', sum(sum(len(f.vertices) - 2 for f in o.data.polygons) for o in S.objects if o.type == 'MESH'))
bpy.ops.export_scene.gltf(filepath=f'{WORK}/leviathan-raw.glb', export_extras=True, export_apply=True, export_yup=True)
