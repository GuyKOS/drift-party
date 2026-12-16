// Makes a game-ready kart from a Meshy AI export: base colour as a 1024px JPEG, a 512px normal map,
// compressed geometry. The model is small (about 4k triangles), so it is not simplified.
//   mkdir gt && cd gt && npm i @gltf-transform/core@4 @gltf-transform/functions@4 @gltf-transform/extensions@4 sharp meshoptimizer
//   node d:/work/game-3/tools/race/build-kart.mjs <in.glb> d:/work/game-3/client/assets/kart.glb
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';

const require = createRequire(path.join(process.cwd(), 'x.js'));
const load = name => import(pathToFileURL(require.resolve(name)).href);
const { NodeIO } = await load('@gltf-transform/core');
const { simplify, dedup, prune, weld, textureCompress, meshopt } = await load('@gltf-transform/functions');
const { MeshoptEncoder, MeshoptSimplifier } = await load('meshoptimizer');
const { ALL_EXTENSIONS } = await load('@gltf-transform/extensions');
const sharp = (await load('sharp')).default;

const [input, out, limit] = process.argv.slice(2);
await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
const doc = await io.read(input);
for (const material of doc.getRoot().listMaterials()) {
  // Without its metallic map a metallic factor of 1 would look dark grey: make it glossy paint.
  material.setMetallicRoughnessTexture(null).setOcclusionTexture(null).setMetallicFactor(0.15).setRoughnessFactor(0.45);
}
if (limit) {
  await MeshoptSimplifier.ready;
  const triangles = doc.getRoot().listMeshes()[0].listPrimitives()[0].getIndices().getCount() / 3;
  if (triangles > Number(limit)) {
    await doc.transform(simplify({ simplifier: MeshoptSimplifier, ratio: Number(limit) / triangles, error: 0.01 }));
  }
}
await doc.transform(
  weld(),
  dedup(),
  prune(),
  textureCompress({ encoder: sharp, slots: /baseColor/, targetFormat: 'jpeg', resize: [1024, 1024], quality: 88 }),
  textureCompress({ encoder: sharp, slots: /normal/, targetFormat: 'jpeg', resize: [512, 512], quality: 90 }),
  meshopt({ encoder: MeshoptEncoder, level: 'medium' }),
);
fs.mkdirSync(path.dirname(out), { recursive: true });
await io.write(out, doc);
console.log(path.basename(out), (fs.statSync(out).size / 1024).toFixed(0) + ' KB');
