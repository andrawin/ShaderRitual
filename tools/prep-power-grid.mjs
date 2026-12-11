/**
 * Prepare the Power Grid scene: the "Power Grid Facility" photoscan, slimmed for the web.
 *
 *     npm i --no-save @gltf-transform/core@4 @gltf-transform/extensions@4 @gltf-transform/functions@4 meshoptimizer@0.22 sharp
 *     node tools/prep-power-grid.mjs [ratio]
 *
 * Reads tools/source/power-grid.glb (the Sketchfab download; link in
 * README > Credits) — 2 million triangles in 26 tiles and two 10 MB photo
 * textures — and writes public/scenes/power-grid.glb: welded, simplified to
 * `ratio` of the triangles (a quarter by default) where the error stays
 * under a millimetre or so at the scan's scale, textures at 4096 in WebP,
 * and the geometry quantised and Meshopt-compressed.
 */
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, meshopt, prune, simplify, textureCompress, weld } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';

const RATIO = parseFloat(process.argv[2] || '0.25');
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
const doc = await io.read('tools/source/power-grid.glb');
await MeshoptSimplifier.ready;
await doc.transform(
  weld(),
  simplify({ simplifier: MeshoptSimplifier, ratio: RATIO, error: 0.002 }),
  textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [4096, 4096], quality: 82 }),
  dedup(),
  prune(),
  meshopt({ encoder: MeshoptEncoder, level: 'medium' }),
);
await io.write('public/scenes/power-grid.glb', doc);
let tris = 0;
for (const m of doc.getRoot().listMeshes()) for (const p of m.listPrimitives()) tris += (p.getIndices()?.getCount() ?? 0) / 3;
console.log(`${Math.round(tris)} triangles; wrote public/scenes/power-grid.glb`);
