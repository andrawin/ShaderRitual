/*
 * Compress what tools/build-neon-city-hd.py built:
 *
 *   node tools/prep-neon-city.mjs <work>/neon-city-raw.glb public/scenes/neon-city-hd.glb
 *
 * Welded and Meshopt-compressed, not quantized: the walls' window grids are in
 * the UVs, in metres, and have to land on their edges.
 */
import { NodeIO, Logger } from '@gltf-transform/core';
import { EXTMeshoptCompression, ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { reorder, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';

const [src, dst] = process.argv.slice(2);
await MeshoptDecoder.ready;
await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
const doc = await io.read(src);
doc.setLogger(new Logger(Logger.Verbosity.WARN));
await doc.transform(weld(), reorder({ encoder: MeshoptEncoder }));
doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
await io.write(dst, doc);
