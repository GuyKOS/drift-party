import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import * as T from 'three';

// Hub Y/Z, tilt and steering lock, in the normalized vehicle frame.
export const controls = [
  [.671,.291,.65,.56], [.85,.241,.44,.59], [1.282,.405,Math.PI/2,.17], [.916,.265,.39,.34],
  // 4: the 1913 kart. Its driver is posed and rigged exactly as in the Crimson (the arms are baked for that wheel),
  // and the kart's own steering wheel is moved to this hub, tilt and size instead (see load1913 in garage.ts).
  [.671,.291,.65,.56],
];
const smooth = T.MathUtils.smoothstep;
const V = T.Vector3;

// End the posed sleeve inside the cuff. The glove moves as a rigid part
// of the hand, so its fingertips stay wrapped around the rim at full lock.
export function fitCuffs(g:T.BufferGeometry, reach:Float32Array){
  const idx=g.getIndex()!, kept:number[]=[];
  for(let i=0;i<idx.count;i+=3){
    const a=idx.getX(i),b=idx.getX(i+1),c=idx.getX(i+2);
    if(Math.min(reach[a],reach[b],reach[c])<.91)kept.push(a,b,c);
  }
  g.setIndex(kept);
  skinArms(g,reach);
}

const leather=new T.MeshStandardMaterial({color:0x161826,roughness:.61});
const white=new T.MeshStandardMaterial({color:0xfffafa,roughness:.84,vertexColors:true});
const rims=new Map<number,T.TorusGeometry>();
const gloveParts=[-1,1].map(side=>{
  const parts:T.BufferGeometry[]=[];
  function pad(x:number,y:number,z:number,w:number,h:number,d:number,roll=0,color=0xfffaf4){
    const part=new T.SphereGeometry(1,16,10);
    part.scale(w,h,d);
    part.rotateZ(side*roll);
    part.translate(side*x,y,z);
    const rgb=new T.Color(color);
    const colors=new T.Float32BufferAttribute(new Float32Array(part.attributes.position.count*3),3);
    for(let i=0;i<colors.count;i++){
      const n=part.attributes.normal;
      const seam=1-.38*Math.pow(Math.abs(n.getY(i)),3);
      const shade=seam*(.78+.12*n.getY(i)+.08*n.getZ(i));
      colors.setXYZ(i,rgb.r*shade,rgb.g*shade,rgb.b*(shade+.045));
    }
    part.setAttribute('color',colors);
    parts.push(part);
  }
  pad(.002,-.033,-.083,.074,.072,.046,0,0xd0d8ec);
  pad(.005,-.028,-.073,.073,.074,.046);
  pad(.029,0,-.023,.067,.085,.071);
  // Rounded knuckles, curled fingers and an opposing thumb.
  for(let i=0;i<4;i++){
    const level=.052-i*.035;
    pad(.045,level,.019,.046,.023,.05,-.08);
    pad(.009,level-.003,.054,.063-i*.003,.021,.027,-.09);
  }
  pad(-.044,.041,-.003,.032,.06,.04,-.46);
  pad(-.058,.061,.028,.027,.042,.026,-.55);
  return mergeGeometries(parts);
});

// Geometry and bind weights are shared. Each racer gets independent bones.
export function skinArms(g:T.BufferGeometry, reach:Float32Array){
  const p=g.getAttribute('position');
  const indices=new T.Uint16BufferAttribute(new Uint16Array(p.count*4),4);
  const weights=new T.Float32BufferAttribute(new Float32Array(p.count*4),4);
  for(let i=0;i<p.count;i++){
    const first=p.getX(i)<0?1:4;
    const a=reach[i], upper=smooth(a,0,.38), lower=smooth(a,.26,.7), palm=smooth(a,.64,.91);
    indices.setXYZW(i,0,first,first+1,first+2);
    weights.setXYZW(i,1-upper,upper-lower,lower-palm,palm);
  }
  g.setAttribute('skinIndex',indices);
  g.setAttribute('skinWeight',weights);
}

export function rigDriver(source:T.Mesh, vehicle:number, driver:number){
  const mesh=new T.SkinnedMesh(source.geometry,source.material);
  mesh.castShadow=true;
  for(const child of source.children.slice())mesh.add(child);
  const root=new T.Bone();
  root.name='Seat';
  mesh.add(root);
  const bones=[root];
  const [y,z,tilt]=controls[vehicle];
  const hub=new V(0,y,z),axis=new V(0,-Math.sin(tilt),Math.cos(tilt));
  const spin=new T.Quaternion();
  const radius=[.21,.22,0,.155,.21][vehicle];
  if(!rims.has(vehicle))rims.set(vehicle,new T.TorusGeometry(radius,vehicle===3?.026:.037,14,56));
  const rim=new T.Mesh(rims.get(vehicle),leather);
  rim.visible=vehicle!==4; // the 1913 kart has a steering wheel of its own
  rim.rotation.x=tilt;
  rim.position.copy(hub);
  mesh.add(rim);
  const arms=[-1,1].map(side=>{
    const upper=new T.Bone(),lower=new T.Bone(),hand=new T.Bone();
    const prefix=side>0?'Left':'Right';
    upper.name=prefix+'UpperArm';
    lower.name=prefix+'Forearm';
    hand.name=prefix+'Hand';
    bones.push(upper,lower,hand);
    root.add(upper); upper.add(lower); lower.add(hand);
    const shoulder=new V(side*.19,[.71,.92,1.32,1.07,.71][vehicle],-.14);
    const elbow=new V(side*[.24,.25,.345,.235,.24][vehicle],y-.071,.046);
    const palm=vehicle===2?new V(side*.469,1.262,.314):new V(side*[.21,.22,0,.155,.21][vehicle],y,z);
    if(vehicle===2 && driver===1){
      shoulder.set(side*.17,1.31,-.16);
      elbow.set(side*.395,1.235,.061);
      palm.x=side*.455;
    }
    const glove=new T.Mesh(gloveParts[side>0?1:0],white);
    glove.rotation.x=tilt;
    if(vehicle===3)glove.scale.setScalar(1.12);
    glove.castShadow=true;
    hand.add(glove);
    const bicep=elbow.clone().sub(shoulder),forearm=palm.clone().sub(elbow);
    upper.position.copy(shoulder); lower.position.copy(bicep); hand.position.copy(forearm);
    const a=bicep.length(),b=forearm.length();
    bicep.normalize();forearm.normalize();
    const target=new V(),joint=new V(),dir=new V(),pole=new V(),q=new T.Quaternion();
    return ()=>{
      target.copy(palm).sub(hub).applyQuaternion(spin).add(hub);
      dir.subVectors(target,shoulder);
      const distance=dir.length();
      dir.normalize();
      // Two-link IK with an outward elbow pole. Allow a small reach extension
      // for baked sleeves when the outside arm straightens at full lock.
      const along=Math.min(distance,(distance*distance+a*a-b*b)/(2*distance));
      pole.subVectors(elbow,shoulder);
      pole.addScaledVector(dir,-pole.dot(dir)).normalize();
      joint.copy(shoulder).addScaledVector(dir,along).addScaledVector(pole,Math.sqrt(Math.max(0,a*a-along*along)));
      lower.position.subVectors(joint,shoulder);
      upper.quaternion.setFromUnitVectors(bicep,dir.copy(lower.position).normalize());
      lower.position.applyQuaternion(q.copy(upper.quaternion).invert());
      hand.position.subVectors(target,joint);
      lower.quaternion.setFromUnitVectors(forearm,dir.copy(hand.position).normalize());
      hand.quaternion.copy(lower.quaternion).invert().multiply(spin);
      hand.position.applyQuaternion(q.copy(lower.quaternion).invert());
      lower.quaternion.premultiply(q.copy(upper.quaternion).invert());
    };
  });
  mesh.bind(new T.Skeleton(bones));
  return {mesh,turn(angle:number){
    spin.setFromAxisAngle(axis,angle);
    for(const solve of arms)solve();
  }};
}
