/**
 * Pack the Bonebound's walk through hell for the web.
 *
 *     npm i --no-save @gltf-transform/core@4 @gltf-transform/extensions@4 @gltf-transform/functions@4 meshoptimizer@0.22 sharp
 *     node tools/prep-hell.mjs <work dir>
 *
 * The last of two steps (see README > Credits for the sources):
 *
 *   1. python tools/build-hell.py tools/source <work dir>   the rigged, walking
 *      Bonebound (bonebound.glb) and the land (hell-env.glb), in Blender
 *   2. this: those, plus Poly Haven props and ground materials (CC0, fetched
 *      and cached in tools/source/polyhaven/), into public/scenes/hell.glb;
 *      textures in WebP, sized to how close the camera comes; Meshopt.
 *
 * Roots keep the names the app looks for: Rig (with the Bonebound and its
 * Walk), Valley, Arena, Ribcage, Bridge; "M:<id>" for each prop, "T:<id>" for
 * each material swatch. Needs api.polyhaven.com and dl.polyhaven.org.
 */
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, meshopt, mergeDocuments, prune, simplify, textureCompress, unpartition, weld } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const WORK = process.argv[2];
if (!WORK) throw new Error('usage: node tools/prep-hell.mjs <work dir>');

// Props, and the triangles each may keep (the cliffs are scans, heavy).
const MODELS = [
  ['large_iron_gate', 30000], ['rock_face_01', 12000], ['rock_face_02', 12000], ['namaqualand_cliff_02', 16000],
  ['moon_rock_01', 3000], ['moon_rock_03', 3000], ['moon_rock_05', 3000], ['boulder_01', 4000],
  ['dead_tree_trunk', 6000], ['dead_tree_trunk_02', 6000], ['caged_hanging_light', 6000],
  ['ornate_war_hammer', 4000], ['ornate_medieval_mace', 4000],
];
// Ground: burnt earth for the path, cracked red earth around, dark rock.
const MATERIALS = [['burned_ground_01', '2k'], ['cracked_red_ground', '2k'], ['dark_rock', '1k']];

const CACHE = 'tools/source/polyhaven';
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
async function gltfOf(id, res) {
  const files = await json(`https://api.polyhaven.com/files/${id}`);
  const g = files.gltf?.[res]?.gltf ?? files.gltf?.['1k']?.gltf;
  if (!g) throw new Error(`no glTF for ${id}`);
  const main = await download(g.url, `${CACHE}/${id}/${g.url.split('/').pop()}`);
  for (const [rel, f] of Object.entries(g.include || {})) await download(f.url, `${CACHE}/${id}/${rel}`);
  return main;
}

await Promise.all([MeshoptEncoder.ready, MeshoptSimplifier.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });

/**
 * Read a part: under one root named `name` (or as built, when null), its
 * triangles cut to `tris`, its textures to `tex`. With swatch, its meshes
 * become a quad that only carries the material.
 */
async function part(path, { name = null, tex = 1024, tris = 0, swatch = false, occlusion = 0 }) {
  const doc = await io.read(path);
  const scene = doc.getRoot().listScenes()[0];
  if (name) {
    const root = doc.createNode(name);
    for (const n of scene.listChildren()) { scene.removeChild(n); root.addChild(n); }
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
  if (tris) {
    let n = 0;
    for (const m of doc.getRoot().listMeshes()) for (const p of m.listPrimitives()) n += (p.getIndices()?.getCount() ?? 0) / 3;
    if (n > tris) await doc.transform(weld(), simplify({ simplifier: MeshoptSimplifier, ratio: tris / n, error: 0.02 }));
  }
  await doc.transform(prune({ keepAttributes: true }),
    textureCompress({ encoder: sharp, targetFormat: 'webp', slots: /^occlusion/, resize: [occlusion || tex, occlusion || tex], quality: 80 }),
    textureCompress({ encoder: sharp, targetFormat: 'webp', slots: /^(?!occlusion)/, resize: [tex, tex], quality: 82 }));
  return doc;
}

const parts = [
  [`${WORK}/bonebound.glb`, { tex: 2048 }],
  [`${WORK}/hell-env.glb`, { tex: 2048 }],
];
for (const [id, tris] of MODELS) parts.push([await gltfOf(id, '1k'), { name: `M:${id}`, tex: 1024, tris }]);
for (const [id, res] of MATERIALS) parts.push([await gltfOf(id, res), { name: `T:${id}`, tex: res === '1k' ? 1024 : 2048, swatch: true }]);

let out = null;
for (const [path, opts] of parts) {
  const doc = await part(path, opts);
  if (!out) { out = doc; continue; }
  mergeDocuments(out, doc);
  const main = out.getRoot().listScenes()[0];
  for (const s of out.getRoot().listScenes().slice(1)) {
    for (const n of s.listChildren()) { s.removeChild(n); main.addChild(n); }
    s.dispose();
  }
}
await out.transform(unpartition(), dedup(), prune({ keepAttributes: true }), meshopt({ encoder: MeshoptEncoder, level: 'medium', quantizeTexcoord: 14 }));
await io.write('public/scenes/hell.glb', out);
let tris = 0;
for (const m of out.getRoot().listMeshes()) for (const p of m.listPrimitives()) tris += (p.getIndices()?.getCount() ?? 0) / 3;
console.log(`wrote public/scenes/hell.glb: ${Math.round(tris)} triangles, ${out.getRoot().listAnimations().map((a) => a.getName()).join(', ')}`);
