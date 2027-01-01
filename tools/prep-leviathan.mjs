/**
 * Compress what tools/build-leviathan-hd.py built:
 *
 *   node tools/prep-leviathan.mjs <work>/leviathan-raw.glb public/scenes/leviathan-hd.glb
 */
import { NodeIO, Logger } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { meshopt, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';

const [src, dst] = process.argv.slice(2);
await MeshoptDecoder.ready;
await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
const doc = await io.read(src);
doc.setLogger(new Logger(Logger.Verbosity.WARN));
await doc.transform(weld(), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
await io.write(dst, doc);
