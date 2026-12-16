// Run in the extracted glTF folder with Node, @gltf-transform/core, @gltf-transform/functions,
// sharp and meshoptimizer installed. Pass the output directory as the first argument.
import {NodeIO} from '@gltf-transform/core';
import {prune, dedup, weld, simplify} from '@gltf-transform/functions';
import {MeshoptSimplifier} from 'meshoptimizer';
import sharp from 'sharp';
import {join} from 'node:path';
const io = new NodeIO();
await MeshoptSimplifier.ready;
for (const [id,source] of Object.entries({large:'Building_Large_2',medium:'Building_Medium_2_001',small:'Building_Small_1',planter:'Prop_Planter_Single',bollard:'Prop_Bollard',cover:'Prop_ManholeCover'})){
 const doc=await io.read(source+'.gltf'),root=doc.getRoot();
 for(const m of root.listMaterials()){
   m.setNormalTexture(null).setMetallicRoughnessTexture(null).setOcclusionTexture(null).setEmissiveTexture(null).setMetallicFactor(0).setRoughnessFactor(.8);
   if(/Glass/.test(m.getName())) m.setAlphaMode('OPAQUE').setBaseColorFactor([.045,.085,.16,1]);
   if(/FakeInterior/.test(m.getName())) m.setBaseColorTexture(null).setBaseColorFactor([.23,.15,.095,1]);
 }
 for(const mesh of root.listMeshes())for(const p of mesh.listPrimitives()){
   p.setAttribute('TANGENT',null).setAttribute('TEXCOORD_1',null);
 }
 await doc.transform(prune(),dedup(),weld(),simplify({simplifier:MeshoptSimplifier,ratio:.35,error:.003}),prune());
 for(const t of root.listTextures()){
   const image=await sharp(t.getImage()).resize({width:512,withoutEnlargement:true}).jpeg({quality:82}).toBuffer();
   t.setImage(image).setMimeType('image/jpeg').setURI('');
 }
 await io.write(join(process.argv[2],id+'.glb'),doc);
}
await sharp('T_Concrete_Asphalt_BaseColor.png').resize(512).jpeg({quality:85}).toFile(join(process.argv[2],'asphalt.jpg'));
