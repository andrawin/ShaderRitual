/**
 * Prepare the Mandeg scene: the brain and the VJ laser fans in one GLB.
 *
 *     npm i --no-save @gltf-transform/core@4 @gltf-transform/extensions@4 @gltf-transform/functions@4
 *     node tools/prep-mandeg.mjs
 *
 * Reads tools/source/rotten-brain.glb and tools/source/lasers-vj.glb (links in
 * README > Credits) and writes public/scenes/mandeg.glb:
 *
 *   brain   its specular-glossiness material is converted to metal-rough
 *           (three.js no longer reads specular-glossiness), keeping the
 *           diffuse and normal maps; the gloss map is dropped, as the shader
 *           lights the brain itself
 *   lasers  as they are, animation included, under a node named "Lasers"
 */
import { NodeIO } from '@gltf-transform/core';
import { KHRONOS_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, mergeDocuments, metalRough, prune, unpartition } from '@gltf-transform/functions';

const io = new NodeIO().registerExtensions(KHRONOS_EXTENSIONS);
const doc = await io.read('tools/source/rotten-brain.glb');
await doc.transform(metalRough());
for (const m of doc.getRoot().listMaterials()) {
  m.setMetallicRoughnessTexture(null);
  // The conversion moves gloss into specular and IOR; neither is used here.
  for (const ext of m.listExtensions()) ext.dispose();
}

// The brain's nodes, gathered under one named root.
const root = doc.getRoot();
const scene = root.listScenes()[0];
const brain = doc.createNode('Brain');
for (const n of scene.listChildren()) { scene.removeChild(n); brain.addChild(n); }
scene.addChild(brain);

// The lasers come in as a second scene; move them into the first.
const lasersDoc = await io.read('tools/source/lasers-vj.glb');
mergeDocuments(doc, lasersDoc);
const lasers = doc.createNode('Lasers');
for (const s of root.listScenes().slice(1)) {
  for (const n of s.listChildren()) { s.removeChild(n); lasers.addChild(n); }
  s.dispose();
}
scene.addChild(lasers);
root.setDefaultScene(scene);

await doc.transform(unpartition(), dedup(), prune());
await io.write('public/scenes/mandeg.glb', doc);
console.log('wrote public/scenes/mandeg.glb');
