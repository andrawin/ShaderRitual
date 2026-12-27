/**
 * Pack Reaktor's operators (the gun-headed scientists) for the web.
 *
 *     npm i --no-save @gltf-transform/core@4 @gltf-transform/extensions@4 @gltf-transform/functions@4 meshoptimizer@0.22 sharp
 *     node tools/prep-operators.mjs <work dir>
 *
 * After tools/build-operators.py: <work dir>/operators-raw.glb to
 * public/scenes/operators.glb, which Reaktor loads. Base colour at 2048 (the
 * cameras come close), the other maps at 1024, WebP; Meshopt geometry.
 */
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, meshopt, prune, textureCompress } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';
import sharp from 'sharp';

const WORK = process.argv[2];
if (!WORK) throw new Error('usage: node tools/prep-operators.mjs <work dir>');
await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
const doc = await io.read(`${WORK}/operators-raw.glb`);
await doc.transform(
  dedup(), prune({ keepAttributes: true }),
  textureCompress({ encoder: sharp, targetFormat: 'webp', slots: /^baseColor/, resize: [2048, 2048], quality: 84 }),
  textureCompress({ encoder: sharp, targetFormat: 'webp', slots: /^(?!baseColor)/, resize: [1024, 1024], quality: 82 }),
  meshopt({ encoder: MeshoptEncoder, level: 'medium' }),
);
await io.write('public/scenes/operators.glb', doc);
const r = doc.getRoot();
let tris = 0;
for (const m of r.listMeshes()) for (const p of m.listPrimitives()) tris += (p.getIndices()?.getCount() ?? 0) / 3;
console.log(`wrote public/scenes/operators.glb: ${Math.round(tris)} triangles; roots ${r.listScenes()[0].listChildren().map((n) => n.getName()).join(', ')}; clips ${r.listAnimations().map((a) => a.getName()).join(', ')}`);
