/**
 * Pack Reaktor's control room for the web.
 *
 *     npm i --no-save @gltf-transform/core@4 @gltf-transform/extensions@4 @gltf-transform/functions@4 meshoptimizer@0.22 sharp
 *     node tools/prep-control.mjs <work dir>
 *
 * After tools/build-control.py: <work dir>/control-raw.glb to
 * public/scenes/reaktor.glb. Textures in WebP (the occlusion atlases keep
 * their size, the rest to 1024); Meshopt geometry. Vertex attributes no
 * texture reads are kept: the display elements' second UV map says where
 * each one is on its panel.
 */
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, meshopt, prune, textureCompress } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';
import sharp from 'sharp';

const WORK = process.argv[2];
if (!WORK) throw new Error('usage: node tools/prep-control.mjs <work dir>');
await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
const doc = await io.read(`${WORK}/control-raw.glb`);
await doc.transform(
  dedup(), prune({ keepAttributes: true }),
  textureCompress({ encoder: sharp, targetFormat: 'webp', slots: /^occlusion/, quality: 80 }),
  textureCompress({ encoder: sharp, targetFormat: 'webp', slots: /^(?!occlusion)/, resize: [1024, 1024], quality: 84 }),
  meshopt({ encoder: MeshoptEncoder, level: 'medium', quantizeTexcoord: 14 }),
);
await io.write('public/scenes/reaktor.glb', doc);
let tris = 0;
for (const m of doc.getRoot().listMeshes()) for (const p of m.listPrimitives()) tris += (p.getIndices()?.getCount() ?? 0) / 3;
console.log(`wrote public/scenes/reaktor.glb: ${Math.round(tris)} triangles; ${doc.getRoot().listScenes()[0].listChildren().map((n) => n.getName()).join(', ')}`);
