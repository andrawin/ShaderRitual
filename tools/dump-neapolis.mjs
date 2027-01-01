/**
 * The Neapolis scan as plain arrays, for tools/build-neapolis-hd.py (Python has no
 * Meshopt decoder):
 *
 *     node tools/dump-neapolis.mjs public/scenes/neapolis.glb <work dir>
 *
 * Needs @gltf-transform/core, @gltf-transform/extensions and meshoptimizer.
 * Writes, for each part of the ruin, p<k>.f32 (world positions), i<k>.u32
 * (triangles), u<k>.f32 (UVs) and t<k>.webp; flight.json; and synths.json, the
 * box each synth fills.
 */
import fs from 'node:fs';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';

const [src, out] = process.argv.slice(2);
await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
const doc = await io.read(src);
fs.mkdirSync(out, { recursive: true });
const synths = {};
let k = 0;
for (const n of doc.getRoot().listNodes()) {
  const sr = n.getExtras()?.sr;
  if (sr) fs.writeFileSync(`${out}/flight.json`, sr);
  if (!n.getMesh()) continue;
  let synth = '';
  for (let p = n; p; p = p.getParentNode()) if (/^(HERO|extra)_/.test(p.getName())) synth = p.getName();
  const m = n.getWorldMatrix();
  for (const pr of n.getMesh().listPrimitives()) {
    const a = pr.getAttribute('POSITION'), c = a.getCount(), F = new Float32Array(c * 3), v = [];
    for (let i = 0; i < c; i++) { a.getElement(i, v); for (let j = 0; j < 3; j++) F[i * 3 + j] = m[j] * v[0] + m[4 + j] * v[1] + m[8 + j] * v[2] + m[12 + j]; }
    if (synth) {
      const b = (synths[synth] ??= [1e9, 1e9, 1e9, -1e9, -1e9, -1e9]);
      for (let i = 0; i < F.length; i++) { b[i % 3] = Math.min(b[i % 3], F[i]); b[3 + (i % 3)] = Math.max(b[3 + (i % 3)], F[i]); }
      continue;
    }
    const uv = pr.getAttribute('TEXCOORD_0'), U = new Float32Array(c * 2);
    for (let i = 0; i < c; i++) { uv.getElement(i, v); U[i * 2] = v[0]; U[i * 2 + 1] = v[1]; }
    fs.writeFileSync(`${out}/p${k}.f32`, F);
    fs.writeFileSync(`${out}/i${k}.u32`, new Uint32Array(pr.getIndices().getArray()));
    fs.writeFileSync(`${out}/u${k}.f32`, U);
    fs.writeFileSync(`${out}/t${k}.webp`, pr.getMaterial().getBaseColorTexture().getImage());
    k++;
  }
}
fs.writeFileSync(`${out}/synths.json`, JSON.stringify(synths));
console.log(`${k} parts, ${Object.keys(synths).length} synths`);
