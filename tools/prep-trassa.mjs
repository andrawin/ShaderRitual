/**
 * Prepare the Trassa scene: a car, a road and two abandoned buildings in one GLB.
 *
 *     npm i --no-save @gltf-transform/core@4 @gltf-transform/extensions@4 @gltf-transform/functions@4 meshoptimizer@0.22 sharp
 *     node tools/prep-trassa.mjs
 *
 * Reads the Sketchfab downloads in tools/source/ (links in README > Credits):
 *
 *   old-car-vaz-2107.glb        the car: 20k triangles as it is; its 15
 *                               textures (62 MB) down to 1024
 *   american-road-tunnel.glb    the road and tunnel: 9k triangles; its 25
 *                               textures (112 MB) down to 1024
 *   riga-building.glb           a photoscan, 1.5M triangles, simplified to a
 *                               tenth; 9 textures down to 2048
 *   abandoned-building.glb      a photoscan, 1M triangles, to a sixth; its
 *                               one huge texture down to 4096
 *   road-props.glb              a row of containers under a roof, as it is
 *   post-apocalyptic-buildings.glb  six ruined buildings, 1M triangles:
 *                               two outsides kept (224k); maps to 1024
 *
 * and writes public/scenes/trassa.glb, each model under a named root (Car,
 * Road, Riga, Building, Props, Ruins), textures in WebP,
 * geometry Meshopt-compressed.
 */
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, meshopt, mergeDocuments, prune, simplify, textureCompress, unpartition, weld } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
await MeshoptSimplifier.ready;

const PARTS = [
  { name: 'Car', file: 'old-car-vaz-2107.glb', ratio: 1, tex: 1024 },
  { name: 'Road', file: 'american-road-tunnel.glb', ratio: 1, tex: 1024 },
  { name: 'Riga', file: 'riga-building.glb', ratio: 0.1, tex: 2048 },
  { name: 'Building', file: 'abandoned-building.glb', ratio: 0.17, tex: 4096 },
  { name: 'Props', file: 'road-props.glb', ratio: 1, tex: 1024 },
  // Two of its six buildings, outsides only: the rest (and every inside) would
  // add 900k triangles nobody sees from the road.
  { name: 'Ruins', file: 'post-apocalyptic-buildings.glb', ratio: 1, tex: 1024, keep: /^Building #(3|4) outer$/ },
];

let out = null;
for (const part of PARTS) {
  const doc = await io.read(`tools/source/${part.file}`);
  if (part.keep) {
    const rootNode = doc.getRoot().listNodes().find((n) => n.getName() === 'RootNode');
    for (const c of rootNode.listChildren()) if (!part.keep.test(c.getName())) c.dispose();
    await doc.transform(prune());
  }
  const steps = [];
  if (part.ratio < 1) steps.push(weld(), simplify({ simplifier: MeshoptSimplifier, ratio: part.ratio, error: part.error ?? 0.004 }));
  steps.push(textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [part.tex, part.tex], quality: 80 }));
  await doc.transform(...steps);
  let t = 0;
  for (const m of doc.getRoot().listMeshes()) for (const p of m.listPrimitives()) t += (p.getIndices()?.getCount() ?? 0) / 3;
  console.log(`${part.name}: ${Math.round(t)} triangles`);
  // Everything in the file under one named root.
  const scene = doc.getRoot().listScenes()[0];
  const root = doc.createNode(part.name);
  for (const n of scene.listChildren()) { scene.removeChild(n); root.addChild(n); }
  scene.addChild(root);
  if (!out) { out = doc; continue; }
  mergeDocuments(out, doc);
  const main = out.getRoot().listScenes()[0];
  for (const s of out.getRoot().listScenes().slice(1)) {
    for (const n of s.listChildren()) { s.removeChild(n); main.addChild(n); }
    s.dispose();
  }
  console.log(`${part.name}: merged`);
}
await out.transform(unpartition(), dedup(), prune(), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
await io.write('public/scenes/trassa.glb', out);
let tris = 0;
for (const m of out.getRoot().listMeshes()) for (const p of m.listPrimitives()) tris += (p.getIndices()?.getCount() ?? 0) / 3;
console.log(`${Math.round(tris)} triangles; wrote public/scenes/trassa.glb`);
