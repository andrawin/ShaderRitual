/**
 * Pack Tropis's Sketchfab models for the web.
 *
 *     npm i --no-save @gltf-transform/core@4 @gltf-transform/extensions@4 @gltf-transform/functions@4 meshoptimizer@0.22 sharp
 *     node tools/prep-tropis-kit.mjs
 *
 * From tools/source/tropis/ (not in the repository; see README > Credits for
 * where each comes from) to public/scenes/tropis-kit.glb, one root each:
 *
 *   Torino    "Torino 2022" by FrankFkN, a BRT bus (its spec-gloss materials
 *             made metal-rough, which three.js reads)
 *   Avanza    "Toyota Avanza" by Nieve5677, simplified
 *   Lumpia    "Gerobak Lumpia" by billionlioe
 *   Skyline   "Asian Themed Low Poly Night City Buildings" by 99.Miles
 *   Jakarta   from "Jakarta, Java, Indonesia" by jack.simmons (buildings from
 *             OpenStreetMap): only the towers, the triangles of buildings
 *             reaching above 35 m, in one mesh of positions, in metres; the
 *             Esri basemap under it is left out.
 *
 * Each root's contents are scaled to metres and stood on the ground with
 * their middle at the origin, so the app can place them.
 */
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, mergeDocuments, meshopt, metalRough, prune, simplify, textureCompress, unpartition, weld } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';

const SRC = 'tools/source/tropis';
await MeshoptEncoder.ready;
await MeshoptSimplifier.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });

/** World-space box of a document's scene. */
function bounds(doc) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const n of doc.getRoot().getDefaultScene().listChildren()) n.traverse((x) => {
    const m = x.getMesh();
    if (!m) return;
    const w = x.getWorldMatrix();
    for (const p of m.listPrimitives()) {
      const a = p.getAttribute('POSITION'), v = [0, 0, 0];
      for (let i = 0; i < a.getCount(); i++) {
        a.getElement(i, v);
        const q = [0, 1, 2].map((k) => w[k] * v[0] + w[4 + k] * v[1] + w[8 + k] * v[2] + w[12 + k]);
        for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], q[k]); hi[k] = Math.max(hi[k], q[k]); }
      }
    }
  });
  return { lo, hi };
}

/** One model under a root `name`, scaled so its height (or length) is `size` m, on the ground, centred. */
async function part(file, name, { height, length, simplifyTo, tex = 1024 } = {}) {
  const doc = await io.read(`${SRC}/${file}`);
  await doc.transform(metalRough());
  if (simplifyTo) await doc.transform(weld(), simplify({ simplifier: MeshoptSimplifier, ratio: simplifyTo, error: 0.002 }));
  const scene = doc.getRoot().getDefaultScene();
  const top = scene.listChildren();
  const inner = doc.createNode(`${name}_fit`), root = doc.createNode(name);
  for (const n of top) { scene.removeChild(n); inner.addChild(n); }
  root.addChild(inner);
  scene.addChild(root);
  const { lo, hi } = bounds(doc);
  const s = height ? height / (hi[1] - lo[1]) : length / Math.max(hi[0] - lo[0], hi[2] - lo[2]);
  inner.setScale([s, s, s]).setTranslation([-(lo[0] + hi[0]) / 2 * s, -lo[1] * s, -(lo[2] + hi[2]) / 2 * s]);
  await doc.transform(prune({ keepAttributes: true }), dedup(),
    textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [tex, tex], quality: 82 }));
  return doc;
}

/** The OSM towers: triangles of buildings above `minH`, in world metres, as one mesh. */
async function towers(file, minH) {
  const doc = await io.read(`${SRC}/${file}`);
  const out = [];
  let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const n of doc.getRoot().getDefaultScene().listChildren()) n.traverse((x) => {
    const m = x.getMesh();
    if (!m || /ESRI/i.test(x.getName()) || /ESRI/i.test(x.getParentNode()?.getName() ?? '')) return;
    const w = x.getWorldMatrix();
    for (const p of m.listPrimitives()) {
      if (/rast/i.test(p.getMaterial()?.getName() ?? '')) continue;
      const a = p.getAttribute('POSITION'), idx = p.getIndices(), v = [0, 0, 0];
      const W = (i) => { a.getElement(i, v); return [0, 1, 2].map((k) => w[k] * v[0] + w[4 + k] * v[1] + w[8 + k] * v[2] + w[12 + k]); };
      const count = idx ? idx.getCount() : a.getCount();
      for (let t = 0; t < count; t += 3) {
        const tri = [0, 1, 2].map((k) => W(idx ? idx.getScalar(t + k) : t + k));
        if (Math.max(tri[0][1], tri[1][1], tri[2][1]) < minH) continue;
        for (const q of tri) { out.push(...q); for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], q[k]); hi[k] = Math.max(hi[k], q[k]); } }
      }
    }
  });
  // Centred on the city's middle, the ground at 0.
  const cx = (lo[0] + hi[0]) / 2, cz = (lo[2] + hi[2]) / 2;
  for (let i = 0; i < out.length; i += 3) { out[i] -= cx; out[i + 2] -= cz; }
  const d = new Document();
  const buf = d.createBuffer();
  const prim = d.createPrimitive().setAttribute('POSITION', d.createAccessor().setType('VEC3').setBuffer(buf).setArray(new Float32Array(out)))
    .setMaterial(d.createMaterial('JakartaTowers').setBaseColorFactor([0.3, 0.3, 0.3, 1]));
  const node = d.createNode('Jakarta').setMesh(d.createMesh('Jakarta').addPrimitive(prim));
  d.createScene().addChild(node);
  console.log(`Jakarta towers: ${out.length / 9} triangles over ${(hi[0] - lo[0]).toFixed(0)} x ${(hi[2] - lo[2]).toFixed(0)} m, up to ${hi[1].toFixed(0)} m`);
  await d.transform(weld());
  return d;
}

const docs = [
  await part('torino_2022.glb', 'Torino', { length: 12.2, simplifyTo: 0.3, tex: 1024 }),
  await part('toyota_avanza.glb', 'Avanza', { length: 4.19, simplifyTo: 0.2 }),
  await part('gerobak_lumpia.glb', 'Lumpia', { height: 2.05, tex: 1024 }),
  await part('asian_night_city.glb', 'Skyline', { height: 300, tex: 1024 }),
  await towers('jakarta_java_indonesia.glb', 35),
];
const out = docs[0];
for (const d of docs.slice(1)) {
  mergeDocuments(out, d);
  const main = out.getRoot().listScenes()[0];
  for (const s of out.getRoot().listScenes().slice(1)) { for (const n of s.listChildren()) { s.removeChild(n); main.addChild(n); } s.dispose(); }
}
await out.transform(unpartition(), dedup(), prune({ keepAttributes: true }), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
await io.write('public/scenes/tropis-kit.glb', out);
const tris = (n) => { let t = 0; n.traverse((x) => { for (const p of x.getMesh()?.listPrimitives() ?? []) t += (p.getIndices()?.getCount() ?? p.getAttribute('POSITION').getCount()) / 3; }); return Math.round(t); };
console.log('wrote public/scenes/tropis-kit.glb:', out.getRoot().getDefaultScene().listChildren().map((n) => `${n.getName()} ${tris(n)}`).join(', '));
