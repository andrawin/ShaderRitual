/**
 * Pack Trassa's models for the web.
 *
 *     npm i --no-save @gltf-transform/core@4 @gltf-transform/extensions@4 @gltf-transform/functions@4 meshoptimizer@0.22 sharp
 *     node tools/prep-trassa.mjs <work dir>
 *
 * The last step of four (see README > Credits for the sources):
 *
 *   1. python tools/fetch-polyhaven.py <polyhaven dir>
 *   2. python tools/trassa-textures.py <polyhaven dir> <work dir>    the road, and public/skies
 *   3. python tools/build-trassa.py <polyhaven dir> <work dir>       the models, in Blender
 *   4. this: <work dir>/trassa-raw.glb to public/scenes/trassa-hd.glb,
 *      textures sized to how close the camera comes, in WebP; Meshopt geometry
 */
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, meshopt, prune, resample, simplifyPrimitive, weldPrimitive } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';

const work = process.argv[2];
await Promise.all([MeshoptEncoder.ready, MeshoptSimplifier.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
const doc = await io.read(`${work}/trassa-raw.glb`);
const root = doc.getRoot();

// Longest side by material; what is not listed goes to 512.
const SIZE = [
  [/^Tex_Road$/, 4096], [/^Tex_/, 1024], [/^Car(Paint|Trim|Under)$|Lens$/, 1024],
  [/^(Panel|Plaster|Concrete|Brick|Mosaic|WindowLit|TowerConcrete|WreckRust|Bark|Fir)$/, 1024],
  [/barrier/i, 1024],
];
const sizeOf = new Map();
const normals = new Set(), data = new Set(), keep = new Set();
for (const m of root.listMaterials()) {
  const s = SIZE.find(([re]) => re.test(m.getName()))?.[1] ?? 512;
  const add = (t, set) => { if (!t) return; sizeOf.set(t, Math.max(sizeOf.get(t) ?? 0, s)); set?.add(t); };
  add(m.getBaseColorTexture()); add(m.getEmissiveTexture());
  add(m.getNormalTexture(), normals); add(m.getMetallicRoughnessTexture(), data);
  const ao = m.getOcclusionTexture();
  if (ao && ao !== m.getMetallicRoughnessTexture()) { sizeOf.set(ao, 2048); keep.add(ao); }
}
await doc.transform(dedup(), prune());
let bytes = 0;
await Promise.all(root.listTextures().map(async (t) => {
  let max = sizeOf.get(t) ?? 512;
  if (max === 4096 && data.has(t)) max = 2048;
  let img = sharp(t.getImage(), { limitInputPixels: false });
  img = img.resize(max, max, { fit: 'inside', withoutEnlargement: true, kernel: 'lanczos3' });
  const q = normals.has(t) ? 84 : data.has(t) || keep.has(t) ? 78 : 82;
  t.setImage(new Uint8Array(await img.webp({ quality: q, effort: 5, smartSubsample: true }).toBuffer())).setMimeType('image/webp');
  bytes += t.getImage().byteLength;
}));
doc.createExtension(ALL_EXTENSIONS.find((e) => e.EXTENSION_NAME === 'EXT_texture_webp')).setRequired(true);
// The posts stand in every frame, sixteen at a time, and nobody comes near their insulators.
for (const m of root.listMeshes()) for (const p of m.listPrimitives()) {
  if (!/electricity_poles/.test(p.getMaterial()?.getName() ?? '')) continue;
  weldPrimitive(p);
  simplifyPrimitive(p, { simplifier: MeshoptSimplifier, ratio: 0.4, error: 0.01 });
}
// Finer than the default grid: the towers are 110 m tall and their windows centimetres deep.
await doc.transform(resample(), prune(), meshopt({ encoder: MeshoptEncoder, level: 'medium', quantizePosition: 16, quantizeTexcoord: 14 }));
await io.write('public/scenes/trassa-hd.glb', doc);
let tris = 0;
for (const m of root.listMeshes()) for (const p of m.listPrimitives()) tris += (p.getIndices()?.getCount() ?? 0) / 3;
console.log(`${Math.round(tris)} triangles, ${root.listTextures().length} textures (${(bytes / 1e6).toFixed(1)} MB); wrote public/scenes/trassa-hd.glb`);
for (const [n, s] of root.listTextures().map((t) => [t.listParents().map((p) => p.getName?.()).filter(Boolean)[0], t.getImage().byteLength]).sort((a, b) => b[1] - a[1]).slice(0, 8)) console.log('  ', n, (s / 1e6).toFixed(2), 'MB');
