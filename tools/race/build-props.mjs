// Bundles the race track's giant desk props into client/assets/desk-props.glb, one root node per model (named after the file),
// each centred on its footprint with its base on y = 0. From the Quaternius Fantasy Props MegaKit (Standard, CC0).
// Normal and ORM maps are dropped (flat-shaded low poly reads fine without them); base colours are 1024px JPEG.
//   mkdir gt && cd gt && npm i @gltf-transform/core@4 @gltf-transform/functions@4 @gltf-transform/extensions@4 sharp meshoptimizer
//   node d:/work/game-2/tools/race/build-props.mjs "<Fantasy Props MegaKit root>" d:/work/game-2/client/assets/desk-props.glb
// It prints each model's size (x y z, metres) for placing it.
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';

const require = createRequire(path.join(process.cwd(), 'x.js'));
const load = name => import(pathToFileURL(require.resolve(name)).href);
const { NodeIO, getBounds } = await load('@gltf-transform/core');
const { mergeDocuments, dedup, prune, weld, unpartition, textureCompress, meshopt } = await load('@gltf-transform/functions');
const { MeshoptEncoder } = await load('meshoptimizer');
const { ALL_EXTENSIONS } = await load('@gltf-transform/extensions');
const sharp = (await load('sharp')).default;

const [kit, out] = process.argv.slice(2);
export const PROPS = [
  // Books: the big landmarks round the track.
  'Book_Stack_1', 'Book_Stack_2', 'BookGroup_Medium_1', 'BookGroup_Medium_2', 'BookGroup_Medium_3', 'Book_5', 'Book_7', 'BookStand',
  // Light and clutter on the desk.
  'Candle_1', 'Candle_2', 'CandleStick', 'CandleStick_Triple', 'Mug', 'Chalice', 'Bottle_1', 'Potion_1', 'Potion_2', 'Potion_4',
  'SmallBottles_1', 'Scroll_1', 'Scroll_2', 'Coin_Pile', 'Coin_Pile_2', 'Key_Gold', 'Cauldron', 'Pot_1', 'Vase_2',
]

await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
const docs = [];
for (const name of PROPS) {
  const doc = await io.read(path.join(kit, 'Exports', 'glTF', name + '.gltf'));
  for (const material of doc.getRoot().listMaterials()) {
    material.setNormalTexture(null).setOcclusionTexture(null).setMetallicRoughnessTexture(null).setMetallicFactor(0).setRoughnessFactor(0.85);
  }
  await doc.transform(weld());
  const [scene] = doc.getRoot().listScenes();
  const b = getBounds(scene);
  console.log(name.padEnd(20), b.max.map((v, i) => (v - b.min[i]).toFixed(2)).join(' x '));
  const holder = doc.createNode(name);
  const centre = doc.createNode(name + '_centre').setTranslation([-(b.min[0] + b.max[0]) / 2, -b.min[1], -(b.min[2] + b.max[2]) / 2]);
  holder.addChild(centre);
  for (const node of scene.listChildren()) { scene.removeChild(node); centre.addChild(node); }
  scene.addChild(holder);
  docs.push(doc);
}
const [target, ...rest] = docs;
const [main] = target.getRoot().listScenes();
for (const doc of rest) {
  const map = mergeDocuments(target, doc);
  for (const scene of doc.getRoot().listScenes()) {
    const merged = map.get(scene);
    for (const node of merged.listChildren()) { merged.removeChild(node); main.addChild(node); }
    merged.dispose();
  }
}
await target.transform(dedup(), prune(), unpartition(),
  textureCompress({ encoder: sharp, slots: /baseColor/, targetFormat: 'jpeg', resize: [1024, 1024], quality: 85 }),
  meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
fs.mkdirSync(path.dirname(out), { recursive: true });
await io.write(out, target);
console.log(path.basename(out), (fs.statSync(out).size / 1024).toFixed(0) + ' KB');
