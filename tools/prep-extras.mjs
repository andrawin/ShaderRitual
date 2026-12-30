/**
 * Pack the extra Poly Haven props and material sets that enrich a scene, as a
 * second file it loads beside its own (so the scene's main file is never
 * re-encoded).
 *
 *     npm i --no-save @gltf-transform/core@4 @gltf-transform/extensions@4 @gltf-transform/functions@4 meshoptimizer@0.22 sharp
 *     node tools/prep-extras.mjs <scene> [<scene>...]
 *
 * Writes public/scenes/<scene>-extra.glb: every prop under a root "M:<id>"
 * (simplified to `ratio` of its triangles, as the scenes instance them by the
 * dozen), every material set on a small quad under "T:<id>". All Poly Haven,
 * CC0; cached in tools/source/polyhaven/. Needs api.polyhaven.com and
 * dl.polyhaven.org.
 */
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, meshopt, mergeDocuments, prune, simplify, textureCompress, unpartition, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/** Per scene: props [id, ratio], material sets [id, resolution], and pieces taken from another scene's file. */
const SCENES = {
  // The verges and the land: weeds, nettles, shrubs, ferns, dandelions, dry
  // branches, mossy rocks; leaf litter, mud, rocky ground, moss.
  trassa: {
    models: [['nettle_plant', 0.25], ['shrub_03', 0.4], ['weed_plant_02', 0.4], ['dry_branches_medium_01', 0.4], ['fern_02', 1], ['dandelion_01', 0.2], ['rock_moss_set_02', 0.3]],
    materials: [['forest_leaves_02', '1k'], ['brown_mud_leaves_01', '1k'], ['rocky_terrain_02', '1k'], ['mossy_rock', '1k']],
  },
  // The courtyard in winter: Trassa's bare trees (snowed on in the app), benches,
  // boxes, bags, crates; wind-blown snow and trampled paths.
  mikrorayon: {
    models: [['painted_wooden_bench', 1], ['cardboard_box_01', 0.5], ['trashbag', 1], ['wooden_crate_01', 0.6], ['metal_jerrycan', 0.6]],
    materials: [['snow_03', '1k']],
    from: [['public/scenes/trassa-hd.glb', ['Tree_A', 'Tree_B', 'Tree_C']]],
  },
};

const CACHE = 'tools/source/polyhaven';
await MeshoptEncoder.ready;
await MeshoptDecoder.ready;
await MeshoptSimplifier.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });

/** Only the named roots of another scene's file, the rest dropped. */
async function pieces(path, names) {
  const doc = await io.read(path);
  const scene = doc.getRoot().listScenes()[0];
  for (const n of scene.listChildren()) if (!names.includes(n.getName())) { scene.removeChild(n); n.dispose(); }
  await doc.transform(prune({ keepAttributes: true }), textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [1024, 1024], quality: 82 }));
  return doc;
}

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
  const dir = `${CACHE}/${id}`;
  const main = await download(g.url, `${dir}/${g.url.split('/').pop()}`);
  for (const [rel, f] of Object.entries(g.include || {})) await download(f.url, `${dir}/${rel}`);
  return main;
}

/** A file's contents under one root; as a swatch, each mesh a small quad keeping its material. */
async function part(path, name, { ratio = 1, swatch = false, tex = 1024 }) {
  const doc = await io.read(path);
  const scene = doc.getRoot().listScenes()[0];
  const root = doc.createNode(name);
  for (const n of scene.listChildren()) { scene.removeChild(n); root.addChild(n); }
  scene.addChild(root);
  if (swatch) {
    const buf = doc.getRoot().listBuffers()[0];
    for (const mesh of doc.getRoot().listMeshes()) for (const prim of mesh.listPrimitives()) {
      for (const sem of prim.listSemantics()) prim.setAttribute(sem, null);
      prim.setAttribute('POSITION', doc.createAccessor().setType('VEC3').setBuffer(buf).setArray(new Float32Array([-1, 0, -1, 1, 0, -1, 1, 0, 1, -1, 0, 1])));
      prim.setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setBuffer(buf).setArray(new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0])));
      prim.setAttribute('TEXCOORD_0', doc.createAccessor().setType('VEC2').setBuffer(buf).setArray(new Float32Array([0, 0, 1, 0, 1, 1, 0, 1])));
      prim.setIndices(doc.createAccessor().setType('SCALAR').setBuffer(buf).setArray(new Uint16Array([0, 2, 1, 0, 3, 2])));
    }
  } else if (ratio < 1) {
    await doc.transform(weld(), simplify({ simplifier: MeshoptSimplifier, ratio, error: 0.004 }));
  }
  await doc.transform(prune({ keepAttributes: true }), textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [tex, tex], quality: 82 }));
  return doc;
}

const tris = (n) => { let t = 0; n.traverse((x) => { for (const p of x.getMesh()?.listPrimitives() ?? []) t += (p.getIndices()?.getCount() ?? p.getAttribute('POSITION').getCount()) / 3; }); return Math.round(t); };

for (const scene of process.argv.slice(2)) {
  const spec = SCENES[scene];
  if (!spec) throw new Error(`no extras for ${scene}`);
  const docs = [];
  for (const [id, ratio] of spec.models) docs.push(await part(await gltfOf(id, '1k'), `M:${id}`, { ratio }));
  for (const [id, res] of spec.materials) docs.push(await part(await gltfOf(id, res), `T:${id}`, { swatch: true, tex: res === '2k' ? 2048 : 1024 }));
  for (const [path, names] of spec.from ?? []) docs.push(await pieces(path, names));
  const out = docs[0];
  for (const d of docs.slice(1)) {
    mergeDocuments(out, d);
    const main = out.getRoot().listScenes()[0];
    for (const s of out.getRoot().listScenes().slice(1)) { for (const n of s.listChildren()) { s.removeChild(n); main.addChild(n); } s.dispose(); }
  }
  await out.transform(unpartition(), dedup(), prune({ keepAttributes: true }), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
  await io.write(`public/scenes/${scene}-extra.glb`, out);
  console.log(`wrote public/scenes/${scene}-extra.glb:`, out.getRoot().listScenes()[0].listChildren().map((n) => `${n.getName()} ${tris(n)}`).join(', '));
}
