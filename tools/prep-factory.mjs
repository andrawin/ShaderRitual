/**
 * Prepare the Derelict scene: the "Factory - 20mm" point cloud, thinned for the web.
 *
 *     npm i --no-save @gltf-transform/core@4 @gltf-transform/extensions@4 @gltf-transform/functions@4 meshoptimizer@0.22
 *     node tools/prep-factory.mjs [cell-in-metres]
 *
 * Reads tools/source/factory-20mm.glb (the Sketchfab download; link in
 * README > Credits) — 3.4 million points in 338 pieces, each point stored as
 * float position, normal and RGBA colour (40 bytes) — and writes
 * public/scenes/factory.glb: one point cloud in world space, thinned to one
 * point per cell of a grid (3.5 cm by default; the scan's own spacing is
 * 2 cm), colours as bytes, positions and normals quantised and the whole
 * thing Meshopt-compressed.
 */
import { Document, NodeIO, Primitive } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { meshopt, quantize } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';

const CELL = parseFloat(process.argv[2] || '0.035');
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
const src = await io.read('tools/source/factory-20mm.glb');

// Gather every point in world space.
const pos = [], nrm = [], col = [];
for (const scene of src.getRoot().listScenes()) {
  scene.traverse((node) => {
    const mesh = node.getMesh();
    if (!mesh) return;
    const m = node.getWorldMatrix();
    for (const prim of mesh.listPrimitives()) {
      const P = prim.getAttribute('POSITION'), N = prim.getAttribute('NORMAL'), C = prim.getAttribute('COLOR_0');
      const p = [0, 0, 0], n = [0, 0, 0], c = [0, 0, 0, 1];
      for (let i = 0; i < P.getCount(); i++) {
        P.getElement(i, p);
        pos.push(m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12], m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13], m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14]);
        if (N) { N.getElement(i, n); nrm.push(m[0] * n[0] + m[4] * n[1] + m[8] * n[2], m[1] * n[0] + m[5] * n[1] + m[9] * n[2], m[2] * n[0] + m[6] * n[1] + m[10] * n[2]); }
        else nrm.push(0, 1, 0);
        if (C) C.getElement(i, c);
        col.push(c[0], c[1], c[2]);
      }
    }
  });
}
const total = pos.length / 3;

// One point per grid cell: the first the scan put there.
let min = [Infinity, Infinity, Infinity];
for (let i = 0; i < total; i++) for (let k = 0; k < 3; k++) min[k] = Math.min(min[k], pos[i * 3 + k]);
const seen = new Set();
const keep = [];
for (let i = 0; i < total; i++) {
  const x = Math.floor((pos[i * 3] - min[0]) / CELL), y = Math.floor((pos[i * 3 + 1] - min[1]) / CELL), z = Math.floor((pos[i * 3 + 2] - min[2]) / CELL);
  const key = x + y * 4096 + z * 4096 * 4096;
  if (seen.has(key)) continue;
  seen.add(key);
  keep.push(i);
}
const n = keep.length;
const P = new Float32Array(n * 3), N = new Float32Array(n * 3), C = new Uint8Array(n * 4);
keep.forEach((i, j) => {
  for (let k = 0; k < 3; k++) P[j * 3 + k] = pos[i * 3 + k];
  const l = Math.hypot(nrm[i * 3], nrm[i * 3 + 1], nrm[i * 3 + 2]) || 1;
  for (let k = 0; k < 3; k++) N[j * 3 + k] = nrm[i * 3 + k] / l;
  // Scan colours are linear floats; stored as sRGB-encoded bytes, which keep
  // the dark tones in 8 bits. glTF would read COLOR_0 as linear, but only the
  // Derelict shader reads this file, and it decodes them.
  for (let k = 0; k < 3; k++) {
    const v = Math.min(1, Math.max(0, col[i * 3 + k]));
    C[j * 4 + k] = Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055));
  }
  C[j * 4 + 3] = 255;
});

const doc = new Document();
const buffer = doc.createBuffer();
const prim = doc.createPrimitive().setMode(Primitive.Mode.POINTS)
  .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(P).setBuffer(buffer))
  .setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(N).setBuffer(buffer))
  .setAttribute('COLOR_0', doc.createAccessor().setType('VEC4').setArray(C).setNormalized(true).setBuffer(buffer))
  .setMaterial(doc.createMaterial('points'));
const node = doc.createNode('Factory').setMesh(doc.createMesh('factory').addPrimitive(prim));
doc.createScene('scene').addChild(node);
await doc.transform(quantize({ quantizePosition: 16, quantizeNormal: 8 }), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
await io.write('public/scenes/factory.glb', doc);
console.log(`${total} points -> ${n} (one per ${CELL * 100} cm cell); wrote public/scenes/factory.glb`);
