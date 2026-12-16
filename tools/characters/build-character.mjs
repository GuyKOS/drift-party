// Makes a game-ready character from a Meshy AI export (rigged, Mixamo-style skeleton, animations in place):
// about 15k triangles instead of 100k, a 1024px JPEG base colour, no normal/metallic maps, compressed geometry.
//   mkdir gt && cd gt && npm i @gltf-transform/core@4 @gltf-transform/functions@4 @gltf-transform/extensions@4 sharp meshoptimizer
//   node d:/work/game-2/tools/characters/build-character.mjs <in.glb> d:/work/game-2/client/assets/characters/<name>.glb [ratio]
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';

const require = createRequire(path.join(process.cwd(), 'x.js'));
const load = name => import(pathToFileURL(require.resolve(name)).href);
const { NodeIO } = await load('@gltf-transform/core');
const { dedup, prune, weld, simplify, resample, textureCompress, meshopt } = await load('@gltf-transform/functions');
const { MeshoptEncoder, MeshoptSimplifier } = await load('meshoptimizer');
const { ALL_EXTENSIONS } = await load('@gltf-transform/extensions');
const sharp = (await load('sharp')).default;

const [input, out, ratio = '0.15'] = process.argv.slice(2);
await Promise.all([MeshoptEncoder.ready, MeshoptSimplifier.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
const doc = await io.read(input);
for (const material of doc.getRoot().listMaterials()) {
  // Without its metallic map a metallic factor of 1 would turn it dark grey: make it plain painted cloth/armour.
  material.setNormalTexture(null).setMetallicRoughnessTexture(null).setOcclusionTexture(null).setMetallicFactor(0).setRoughnessFactor(0.75);
}
const count = () => doc.getRoot().listMeshes().reduce((n, m) => n + m.listPrimitives().reduce((k, p) => k + (p.getIndices()?.getCount() ?? 0) / 3, 0), 0);
const before = count();
await doc.transform(
  weld(),
  simplify({ simplifier: MeshoptSimplifier, ratio: Number(ratio), error: 0.002 }),
  resample(),
  dedup(),
  prune(),
  textureCompress({ encoder: sharp, slots: /baseColor/, targetFormat: 'jpeg', resize: [1024, 1024], quality: 88 }),
  meshopt({ encoder: MeshoptEncoder, level: 'medium' }),
);
fs.mkdirSync(path.dirname(out), { recursive: true });
await io.write(out, doc);
console.log(path.basename(out), Math.round(before) + ' -> ' + Math.round(count()) + ' triangles,', (fs.statSync(out).size / 1024).toFixed(0) + ' KB,',
  'animations:', doc.getRoot().listAnimations().map(a => a.getName()).join(', '));
