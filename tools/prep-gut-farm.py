"""
Build the Gut Farm scene: the server hall with the Leviathan carcass grown
onto it through the roller door, and a video screen on the first island.

    python tools/prep-gut-farm.py      (pip install bpy, or Blender --background --python)
    npx @gltf-transform/cli weld    public/scenes/gut-farm.glb public/scenes/gut-farm.glb
    npx @gltf-transform/cli simplify public/scenes/gut-farm.glb public/scenes/gut-farm.glb --ratio 0.5 --error 0.0005
    npx @gltf-transform/cli meshopt  public/scenes/gut-farm.glb public/scenes/gut-farm.glb

Reads tools/source/fazer-server-room.glb (the hall) and
tools/source/control-room.glb (Leviathan's carcass). Neither is committed, and
nor is the output: the hall is a game asset, so it stays on the machines that
use it.

What it does:
  - the carcass turns 135 degrees and moves so the end of its dead-end
    corridor sits in the hall's roller door (the south-east diagonal wall),
    its floor level with the hall's
  - the roller shutter rolls up, and any hall faces that would poke into
    the corridor or the carcass room are cut away
  - the poster with the game's logo comes down
  - a plane named BigScreen covers the black panel on the south face of the
    first server island, the wall the lobby and the carcass both look at;
    its UVs run 0..1 left to right, bottom to top, seen from the lobby
  - the hall goes to ruin with the carcass: its materials are renamed Hall_*
    (the scene shader grimes and bloodies those), a third of the ceiling is
    torn out in patches, and guts and bones from the carcass are dragged
    out across the hall floor (off the walk, which is planned first:
    tools/walk-survey.py and tools/walk-plan.py on a run with GUT_FARM_BARE=1)
  - textures over 1024 come down to 1024
"""
import bpy, bmesh, math, os, sys, json, struct, random
from mathutils import Matrix, Vector

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'tools', 'source')
OUT = os.environ.get('GUT_FARM_OUT') or os.path.join(ROOT, 'public', 'scenes', 'gut-farm.glb')

# The carcass: rotation about Z, then this offset (Blender axes, Z up).
ROT = math.radians(135)
OFFSET = Vector((15.73, -29.73, 3.36))
# The screen, mounted 20 cm off the island face (y = -8.288), clear of its pipes.
SCREEN = dict(x0=0.85, x1=4.12, z0=0.52, z1=3.0, y=-8.50)
# The ramp, in the carcass's axes: from the corridor's end down to the deck.
RAMP_X0, RAMP_X1, RAMP_W = 9.5, 6.0, 1.3


def drop_missing_textures(path):
    """Remove material slots that point at a texture with no image behind it."""
    b = open(path, 'rb').read()
    jl = struct.unpack('<I', b[12:16])[0]
    j = json.loads(b[20:20 + jl])
    rest = b[20 + jl:]
    bad = {i for i, t in enumerate(j.get('textures', []))
           if 'source' not in t and 'source' not in t.get('extensions', {}).get('EXT_texture_webp', {})}
    if not bad:
        return
    for m in j['materials']:
        pb = m.get('pbrMetallicRoughness', {})
        for d, k in ((pb, 'baseColorTexture'), (pb, 'metallicRoughnessTexture'), (m, 'normalTexture'),
                     (m, 'occlusionTexture'), (m, 'emissiveTexture')):
            if k in d and d[k]['index'] in bad:
                del d[k]
    js = json.dumps(j, separators=(',', ':')).encode()
    js += b' ' * ((4 - len(js) % 4) % 4)
    with open(path, 'wb') as f:
        f.write(struct.pack('<III', 0x46546C67, 2, 12 + 8 + len(js) + len(rest)))
        f.write(struct.pack('<II', len(js), 0x4E4F534A) + js + rest)


def in_carcass(p_local):
    """Inside the corridor or the room, in the carcass's own axes."""
    x, y, z = p_local
    if 9.3 <= x <= 17.6 and abs(y) <= 2.4 and -3.2 <= z <= 1.3:
        return True
    return -9.9 <= x <= 9.9 and abs(y) <= 9.9 and -4.6 <= z <= 3.3


def scatter(T):
    """Copies of the carcass's low gut piles and smaller bones, on open floor
    in the hall that keeps clear of the walk."""
    walk = json.load(open(os.path.join(ROOT, 'tools', 'gut-farm-walk.json')))
    floor = [p for p in walk['pts'] if p[3] > 0.9 and p[2] < 2.2]
    path = [Vector((p[0], -p[2], p[1])) for p in json.load(open(os.path.join(ROOT, 'tools', 'gut-farm-path.json')))]
    Tinv = T.inverted()
    def in_hall(v):
        # The hall's side of the roller-door wall, away from the carcass.
        return (Tinv @ v).x > 18.5 or v.y > -12
    rnd = random.Random(97)
    rnd.shuffle(floor)
    guts = [o for o in bpy.data.objects if o.type == 'MESH' and any(
        s.material and s.material.name.startswith('MegalodonGuts') for s in o.material_slots)]
    guts = [o for o in guts if o.dimensions.z < 2.6 and len(o.data.polygons) >= 21]
    bones = [o for o in bpy.data.objects if o.type == 'MESH' and any(
        s.material and s.material.name.startswith('Bone_01') for s in o.material_slots) and len(o.data.polygons) <= 108]
    want = [(g, 0.7, 1.1) for g in guts] * 3 + [(b, 0.45, 0.6) for b in bones] * 2
    rnd.shuffle(want)
    placed = []
    for p in floor:
        if not want:
            break
        v = Vector((p[0], p[1], p[2] - 1.6))
        if not in_hall(v) or min((v - q).length for q in path) < 1.6 or any((v - q).length < 3.0 for q in placed):
            continue
        src, s0, s1 = want.pop()
        o = src.copy()
        bpy.context.scene.collection.objects.link(o)
        bb = [src.matrix_world @ Vector(c) for c in src.bound_box]
        ctr = sum(bb, Vector()) / 8
        ctr.z = min(c.z for c in bb)
        sc = rnd.uniform(s0, s1)
        o.matrix_world = (Matrix.Translation(v) @ Matrix.Rotation(rnd.uniform(0, 6.283), 4, 'Z')
                          @ Matrix.Scale(sc, 4) @ Matrix.Translation(-ctr) @ src.matrix_world)
        placed.append(v)
    print(f'[gut-farm] dragged {len(placed)} pieces into the hall', flush=True)


def build():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=os.path.join(SRC, 'fazer-server-room.glb'))
    hall = [o for o in bpy.data.objects if o.type == 'MESH']

    for o in list(bpy.data.objects):
        if o.name.startswith('TEX_Poster_FreddyLogo'):
            bpy.data.objects.remove(o)
    hall = [o for o in bpy.data.objects if o.type == 'MESH']

    # Roll the shutter up into its top 20%.
    for o in hall:
        if o.name.startswith('MOD_PartyDoor_Gate02'):
            mw = o.matrix_world
            inv = mw.inverted()
            for v in o.data.vertices:
                w = mw @ v.co
                w.z = 5.45 - (5.45 - w.z) * 0.2
                v.co = inv @ w

    bare = bool(os.environ.get('GUT_FARM_BARE'))
    for m in {s.material for o in hall for s in o.material_slots if s.material}:
        m.name = 'Hall_' + m.name

    # Tear out the ceiling in patches (3 m cells, a third of them).
    if not bare:
        holes = 0
        for o in hall:
            if not o.name.startswith('SM_Ceiling_Group'):
                continue
            mw = o.matrix_world
            bm = bmesh.new()
            bm.from_mesh(o.data)
            def gone(f):
                c = mw @ f.calc_center_median()
                k = (math.floor(c.x / 3.0) * 73856093) ^ (math.floor(c.y / 3.0) * 19349663)
                return random.Random(k).random() < 0.33
            doomed = [f for f in bm.faces if gone(f)]
            holes += len(doomed)
            bmesh.ops.delete(bm, geom=doomed, context='FACES')
            bm.to_mesh(o.data)
            bm.free()
        print(f'[gut-farm] tore out {holes} ceiling faces', flush=True)

    # Cut the hall where the carcass will be.
    T = Matrix.Translation(OFFSET) @ Matrix.Rotation(ROT, 4, 'Z')
    Tinv = T.inverted()
    cut = 0
    for o in hall:
        if o.name.startswith('MOD_PartyDoor'):
            continue
        mw = o.matrix_world
        bm = bmesh.new()
        bm.from_mesh(o.data)
        doomed = [f for f in bm.faces if in_carcass(Tinv @ (mw @ f.calc_center_median()))]
        if doomed:
            cut += len(doomed)
            bmesh.ops.delete(bm, geom=doomed, context='FACES')
            bm.to_mesh(o.data)
        bm.free()
    print(f'[gut-farm] cut {cut} hall faces', flush=True)

    # The carcass.
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=os.path.join(SRC, 'control-room.glb'))
    for o in bpy.data.objects:
        if o not in before and o.parent is None:
            o.matrix_world = T @ o.matrix_world

    # A ramp from the corridor (1.1 m up) down onto the carcass deck.
    deck = next((m for m in bpy.data.materials if m.name.startswith('ShipDeckplate')), None)
    rv = [RAMP_X0, RAMP_X1]
    me = bpy.data.meshes.new('Ramp')
    vs = [(RAMP_X0, -RAMP_W, -3.0), (RAMP_X1, -RAMP_W, -4.08), (RAMP_X1, RAMP_W, -4.08), (RAMP_X0, RAMP_W, -3.0),
          (RAMP_X0, -RAMP_W, -4.08), (RAMP_X0, RAMP_W, -4.08)]
    me.from_pydata(vs, [], [(0, 3, 2, 1), (0, 1, 4), (3, 5, 2), (0, 4, 5, 3)])
    uv = me.uv_layers.new(name='UVMap')
    for poly in me.polygons:
        for li in poly.loop_indices:
            co = vs[me.loops[li].vertex_index]
            uv.data[li].uv = (co[0] * 0.25, co[1] * 0.25 + co[2] * 0.25)
    me.update()
    for poly in me.polygons:
        if poly.index == 0 and poly.normal.z < 0:
            me.flip_normals()
            break
    if deck:
        me.materials.append(deck)
    ramp = bpy.data.objects.new('Ramp', me)
    bpy.context.scene.collection.objects.link(ramp)
    ramp.matrix_world = T

    # Guts and bones dragged out into the hall.
    if not bare:
        scatter(T)

    # The screen.
    s = SCREEN
    me = bpy.data.meshes.new('BigScreen')
    verts = [(s['x0'], s['y'], s['z0']), (s['x1'], s['y'], s['z0']), (s['x1'], s['y'], s['z1']), (s['x0'], s['y'], s['z1'])]
    me.from_pydata(verts, [], [(0, 1, 2, 3)])
    uv = me.uv_layers.new(name='UVMap')
    for li, (u, v) in zip(range(4), [(0, 0), (1, 0), (1, 1), (0, 1)]):
        uv.data[li].uv = (u, v)
    me.update()
    # Facing the lobby (-Y).
    if me.polygons[0].normal.y > 0:
        me.flip_normals()
    mat = bpy.data.materials.new('BigScreen')
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get('Principled BSDF')
    bsdf.inputs['Base Color'].default_value = (0, 0, 0, 1)
    me.materials.append(mat)
    scr = bpy.data.objects.new('BigScreen', me)
    bpy.context.scene.collection.objects.link(scr)

    for img in bpy.data.images:
        w, h = img.size
        if max(w, h) > 1024:
            f = 1024 / max(w, h)
            img.scale(max(1, int(w * f)), max(1, int(h * f)))

    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=OUT, export_format='GLB', export_apply=True,
        export_image_format='WEBP', export_image_quality=80,
        export_cameras=False, export_lights=False, export_animations=False, export_yup=True,
    )
    drop_missing_textures(OUT)
    print(f'[gut-farm] {os.path.getsize(OUT) / 1e6:.1f} MB', flush=True)


if __name__ == '__main__':
    build()
