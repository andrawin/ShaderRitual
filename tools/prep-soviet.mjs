/**
 * Prepare the Mikrorayon and Monument scenes from Poly Haven (CC0) and the Lada.
 *
 *     npm i --no-save @gltf-transform/core@4 @gltf-transform/extensions@4 @gltf-transform/functions@4 meshoptimizer@0.22 sharp
 *     node tools/prep-soviet.mjs [<work dir>] [scene...]
 *
 * With <work dir>, also merges the architecture built by tools/build-soviet.py
 * (soviet-<scene>-raw.glb: the panel blocks, the bus stop, the monument...),
 * whose roots keep their names.
 *
 * Downloads (and caches in tools/source/polyhaven/) the Poly Haven props and
 * material sets listed below, in glTF at 1k (props) or 2k (materials for the
 * big surfaces), and the night skies as 1k HDR. Writes, per scene, one GLB
 * under public/scenes/ with every prop under a root named "M:<id>", every
 * material on a swatch named "T:<id>", and the Lada (tools/source/
 * old-car-vaz-2107.glb, "Old Car - VAZ 2107" by Arkady Gribachev, CC-BY-4.0)
 * under "Car"; and the skies as public/scenes/hdri/<id>_1k.hdr.
 *
 * Needs api.polyhaven.com and dl.polyhaven.org.
 */
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, meshopt, mergeDocuments, prune, textureCompress, unpartition } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';
import sharp from 'sharp';
import { existsSync, mkdirSync, writeFileSync, copyFileSync } from 'node:fs';
import { dirname } from 'node:path';

// From the modular kits, only whole pieces: two assembled poles (with their
// transformers and insulators), and a fence panel and post.
const POLES = { id: 'modular_electricity_poles', groups: { 'M:pole_a': /^preset_01_/, 'M:pole_b': /^preset_02_/ } };
const FENCE = { id: 'modular_chainlink_fence', groups: { 'M:fence': /^modular_chainlink_fence_double$/, 'M:fence_post': /^modular_chainlink_fence_post$/ } };

// What the goths wear: wool for the coats, velvet, and leather (tinted black).
const CLOTH = [['poly_wool_herringbone', '1k'], ['velour_velvet', '1k'], ['leather_white', '1k']];

const SCENES = {
  mikrorayon: {
    models: ['barrel_stove', 'metal_trash_can', POLES, 'concrete_road_barrier', 'old_tyre', 'covered_car', 'Television_01',
      'boombox', 'fire_hydrant', 'industrial_wall_lamp', FENCE],
    materials: ['concrete_slab_wall_02', 'asphalt_snow', 'snow_02', 'floor_tiles_09', 'concrete_wall_008', ...CLOTH],
    hdri: 'night_bridge',
  },
  // Tropis (tools/build-tropis.py; it models the palms): plants, the warung's chairs and
  // crates, its gas and pots, street lamps, poles, the rubbish, a rat.
  tropis: {
    raw: 'tropis-raw.glb', car: false,
    models: ['pachira_aquatica_01', 'fern_02', 'plastic_monobloc_chair_01',
      'plastic_crate_01', 'small_lpg_tank', 'pot_enamel_01', 'vintage_oil_lamp', 'street_lamp_01', 'street_lamp_02', POLES, 'water_manhole_cover', 'trashbag',
      'street_rat', 'WetFloorSign_01', 'metal_trash_can', 'wooden_crate_01'],
    materials: ['asphalt_02', ['floor_tiles_09', '1k'], ['concrete_floor_worn_001', '1k']],
    hdri: 'dresden_station_night',
  },
  monument: {
    models: ['marble_bust_01', 'concrete_road_barrier_02', 'metal_trash_can', 'industrial_wall_lamp', 'Barrel_01', 'boombox', POLES],
    materials: ['granite_tile_04', 'concrete_tile_facade', 'concrete_panels', 'concrete_wall_006', ...CLOTH],
    hdri: 'modern_buildings_night',
  },
};

const CACHE = 'tools/source/polyhaven';
const WORK = process.argv[2];
// Prune keeps vertex attributes no texture reads: the windows' second UV map
// (their place on the facade) is read by the app's own shader.
async function json(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r.json();
}
async function download(url, path) {
  if (existsSync(path)) return path;
  mkdirSync(dirname(path), { recursive: true });
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  writeFileSync(path, Buffer.from(await r.arrayBuffer()));
  return path;
}
/** A Poly Haven asset's glTF, with its .bin and textures, cached on disk. */
async function gltfOf(id, res) {
  const files = await json(`https://api.polyhaven.com/files/${id}`);
  const g = files.gltf?.[res]?.gltf ?? files.gltf?.['1k']?.gltf;
  if (!g) throw new Error(`no glTF for ${id}`);
  const dir = `${CACHE}/${id}`;
  const main = await download(g.url, `${dir}/${g.url.split('/').pop()}`);
  for (const [rel, f] of Object.entries(g.include || {})) await download(f.url, `${dir}/${rel}`);
  return main;
}

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });

/**
 * Read a file and put everything in it under one named root; or, with
 * groups, only the top-level pieces each group's pattern picks, under the
 * group's name. With swatch, each mesh becomes a small quad keeping its
 * material (Poly Haven's material previews are 100k-triangle spheres).
 */
async function part(path, name, tex, groups, swatch) {
  const doc = await io.read(path);
  const scene = doc.getRoot().listScenes()[0];
  const top = scene.listChildren();
  if (name === null) {
    // The Blender build: its roots already carry the app's names.
  } else if (groups) {
    for (const [g, re] of Object.entries(groups)) {
      const root = doc.createNode(g);
      for (const n of top) if (re.test(n.getName())) { scene.removeChild(n); root.addChild(n); }
      scene.addChild(root);
    }
    for (const n of top) if (n.getParentNode() === null && scene.listChildren().includes(n)) { scene.removeChild(n); n.dispose(); }
  } else {
    const root = doc.createNode(name);
    for (const n of top) { scene.removeChild(n); root.addChild(n); }
    scene.addChild(root);
  }
  if (swatch) {
    const buf = doc.getRoot().listBuffers()[0];
    for (const mesh of doc.getRoot().listMeshes()) for (const prim of mesh.listPrimitives()) {
      for (const sem of prim.listSemantics()) prim.setAttribute(sem, null);
      prim.setAttribute('POSITION', doc.createAccessor().setType('VEC3').setBuffer(buf).setArray(new Float32Array([-1, 0, -1, 1, 0, -1, 1, 0, 1, -1, 0, 1])));
      prim.setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setBuffer(buf).setArray(new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0])));
      prim.setAttribute('TEXCOORD_0', doc.createAccessor().setType('VEC2').setBuffer(buf).setArray(new Float32Array([0, 0, 1, 0, 1, 1, 0, 1])));
      prim.setIndices(doc.createAccessor().setType('SCALAR').setBuffer(buf).setArray(new Uint16Array([0, 2, 1, 0, 3, 2])));
    }
  }
  // Baked occlusion keeps its size (the atlases are 2048); everything else to tex.
  await doc.transform(prune({ keepAttributes: true }),
    textureCompress({ encoder: sharp, targetFormat: 'webp', slots: /^occlusion/, quality: 80 }),
    textureCompress({ encoder: sharp, targetFormat: 'webp', slots: /^(?!occlusion)/, resize: [tex, tex], quality: 82 }));
  return doc;
}

// Any names after the work dir: only those scenes.
const ONLY = process.argv.slice(3);
for (const [scene, spec] of Object.entries(SCENES)) {
  if (ONLY.length && !ONLY.includes(scene)) continue;
  const parts = [];
  for (const m of spec.models) {
    const id = typeof m === 'string' ? m : m.id;
    parts.push([await gltfOf(id, '1k'), `M:${id}`, 1024, m.groups, false]);
  }
  for (const m of spec.materials) {
    const [id, res] = Array.isArray(m) ? m : [m, '2k'];
    parts.push([await gltfOf(id, res), `T:${id}`, res === '1k' ? 1024 : 2048, null, true]);
  }
  if (ONLY.length && !ONLY.includes(scene)) continue;
  if (spec.car !== false) parts.push(['tools/source/old-car-vaz-2107.glb', 'Car', 1024, null, false]);
  // The architecture, from tools/build-soviet.py (or the scene's own build), if its work dir is given.
  const raw = WORK && `${WORK}/${spec.raw ?? `soviet-${scene}-raw.glb`}`;
  if (raw && existsSync(raw)) parts.push([raw, null, 1024, null, false]);
  else if (WORK) throw new Error(`no ${raw}: run tools/build-soviet.py first`);
  let out = null;
  for (const [path, name, tex, groups, swatch] of parts) {
    const doc = await part(path, name, tex, groups, swatch);
    if (!out) { out = doc; continue; }
    mergeDocuments(out, doc);
    const main = out.getRoot().listScenes()[0];
    for (const s of out.getRoot().listScenes().slice(1)) {
      for (const n of s.listChildren()) { s.removeChild(n); main.addChild(n); }
      s.dispose();
    }
  }
  await out.transform(unpartition(), dedup(), prune({ keepAttributes: true }), meshopt({ encoder: MeshoptEncoder, level: 'medium', quantizeTexcoord: 14 }));
  await io.write(`public/scenes/${scene}.glb`, out);
  // The sky, for lighting and reflections.
  const files = await json(`https://api.polyhaven.com/files/${spec.hdri}`);
  const hdr = await download(files.hdri['1k'].hdr.url, `${CACHE}/${spec.hdri}_1k.hdr`);
  mkdirSync('public/scenes/hdri', { recursive: true });
  copyFileSync(hdr, `public/scenes/hdri/${spec.hdri}_1k.hdr`);
  console.log(`wrote public/scenes/${scene}.glb and hdri/${spec.hdri}_1k.hdr`);
}
