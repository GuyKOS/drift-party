import * as T from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { sampleAt, type Track } from '../../shared/track';
import { KART } from '../../shared/kart';

function paint(w:number,h:number,draw:(c:CanvasRenderingContext2D)=>void) {
  const canvas=document.createElement('canvas');
  canvas.width=w; canvas.height=h;
  draw(canvas.getContext('2d')!);
  const map=new T.CanvasTexture(canvas);
  map.colorSpace=T.SRGBColorSpace;
  map.anisotropy=4;
  return map;
}

export async function buildCityWorld(track: Track) {
  const scene=new T.Scene();
  const topView=new URLSearchParams(location.search).has('overview');
  let seed=53;
  const rnd=()=> (seed=(seed*16807)%2147483647)/2147483647;
  const loader=new GLTFLoader();
  const models=await Promise.all(['large','medium','small','planter','bollard','cover'].map(async name=>
    (await loader.loadAsync(new URL(`../assets/downtown/${name}.glb`,import.meta.url).href)).scene));
  const asphalt=await new T.TextureLoader().loadAsync(new URL('../assets/downtown/asphalt.jpg',import.meta.url).href);
  asphalt.colorSpace=T.SRGBColorSpace;
  asphalt.wrapS=asphalt.wrapT=T.RepeatWrapping;
  asphalt.anisotropy=8;
  scene.fog=new T.FogExp2(0xffc4ac,.0076);
  const sky=new T.Mesh(new T.SphereGeometry(560,36,24),new T.MeshBasicMaterial({
    side:T.BackSide,fog:false,map:paint(8,512,c=>{
      const g=c.createLinearGradient(0,0,0,512);
      g.addColorStop(0,'#2c4ca7');g.addColorStop(.38,'#768ae1');g.addColorStop(.465,'#ffa79d');g.addColorStop(.5,'#ffdcaa');g.addColorStop(1,'#ffc992');
      c.fillStyle=g;c.fillRect(0,0,8,512);
    })
  }));
  scene.add(sky,new T.HemisphereLight(0xfff4ff,0xc5b1d3,1.65));
  const sun=new T.DirectionalLight(0xffdeb0,2.35);
  sun.position.set(-105,155,-62);
  sun.castShadow=true;
  sun.shadow.mapSize.set(2048,2048);
  Object.assign(sun.shadow.camera,{left:-150,right:150,top:150,bottom:-150,far:420});
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.normalBias=.055;sun.shadow.bias=-.00025;
  scene.add(sun);
  const unit=new T.BoxGeometry(),trunk=new T.CylinderGeometry(.38,.5,1,8),leaf=new T.IcosahedronGeometry(.55,1);
  const batches=new Map<T.BufferGeometry,Map<T.Material,T.Matrix4[]>>();
  const paints=new Map<number,T.Material>();
  const solid=(color:number)=>{
    if(!paints.has(color)) paints.set(color,new T.MeshStandardMaterial({color}));
    return paints.get(color)!;
  };
  const light=(color:number)=>new T.MeshBasicMaterial({color});
  const gold=light(0xffca42),white=light(0xfff3d2),aqua=light(0x42ffff);
  function add(g:T.BufferGeometry,m:T.Material,matrix:T.Matrix4) {
    if(!batches.has(g)) batches.set(g,new Map());
    const list=batches.get(g)!;
    if(!list.has(m)) list.set(m,[]);
    list.get(m)!.push(matrix);
  }
  const pose=new T.Object3D();
  function box(x:number,y:number,z:number,w:number,h:number,d:number,mat:number|T.Material,angle=0,g:T.BufferGeometry=unit){
    pose.position.set(x,y,z);pose.rotation.y=angle;pose.scale.set(w,h,d);pose.updateMatrix();
    add(g,typeof mat==='number'?solid(mat):mat,pose.matrix.clone());
  }
  const bounds=models.map(model=>{
    model.updateMatrixWorld(true);
    const b=new T.Box3().setFromObject(model);
    return {center:b.getCenter(new T.Vector3()),size:b.getSize(new T.Vector3()),base:b.min.y};
  });
  function place(id:number,x:number,y:number,z:number,width:number,angle=0,stretch=1) {
    const {center,size,base}=bounds[id];
    const scale=width/Math.max(size.x,size.z);
    pose.position.set(x,y,z);pose.rotation.y=angle;pose.scale.set(scale,scale*stretch,scale);pose.updateMatrix();
    const transform=pose.matrix.clone().multiply(new T.Matrix4().makeTranslation(-center.x,-base,-center.z));
    models[id].traverse(o=>{
      if(o instanceof T.Mesh) add(o.geometry,o.material,transform.clone().multiply(o.matrixWorld));
    });
  }
  box(0,-.25,0,600,.35,600,0x938797);
  const road=new T.MeshStandardMaterial({map:asphalt,color:0xc4ccdf,side:T.DoubleSide});
  function strip(left:number,right:number,y:number,mat:T.Material) {
    const geo=new T.BufferGeometry(),pos:number[]=[],uv:number[]=[],idx:number[]=[];
    for(let i=0;i<=track.samples.length;i++){
      const p=track.samples[i%track.samples.length];
      for(const d of [left,right]){pos.push(p.x-p.tz*d,y,p.z+p.tx*d);uv.push(d/6,i/6)}
      const j=i*2;
      if(i) {
        if(left<right) idx.push(j-2,j,j-1,j,j+1,j-1);
        else idx.push(j-2,j-1,j,j,j-1,j+1);
      }
    }
    geo.setAttribute('position',new T.Float32BufferAttribute(pos,3));
    geo.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
    geo.setIndex(idx);geo.computeVertexNormals();
    const mesh=new T.Mesh(geo,mat);mesh.receiveShadow=true;scene.add(mesh);
  }
  strip(-7.6,7.6,0,road);
  const walk=new T.MeshStandardMaterial({color:0xaba2a1,side:T.DoubleSide});
  for(const sign of [-1,1]){
    strip(sign*7.5,sign*11.7,.065,walk);
    strip(sign*6.89,sign*7.06,.019,white);
  }
  const at=(s:number,d:number)=>{
    const p=sampleAt(track,s);
    return {x:p.x-p.tz*d,z:p.z+p.tx*d,a:Math.atan2(p.tx,p.tz)};
  };
  const arrow=(right:boolean)=>new T.MeshBasicMaterial({map:paint(512,128,c=>{
    c.fillStyle='#151834';c.fillRect(0,0,512,128);
    if(!right){c.translate(512,0);c.scale(-1,1)}
    c.strokeStyle='#ffca22';c.lineWidth=26;
    for(let i=0;i<5;i++){c.beginPath();c.moveTo(i*102+18,10);c.lineTo(i*102+75,64);c.lineTo(i*102+18,118);c.stroke()}
  })});
  const arrows=[arrow(false),arrow(true)];
  const plane=new T.PlaneGeometry();
  function signboard(s:number,d:number,y:number,w:number,h:number,mat:T.Material,tilt=0){
    const p=at(s,d);
    const mesh=new T.Mesh(plane,mat);mesh.scale.set(w,h,1);mesh.position.set(p.x,y,p.z);
    mesh.rotation.y=p.a+Math.PI+tilt;scene.add(mesh);
  }
  for(let s=0;s<track.length;s++){
    const p=at(s,0);
    if(s%7===3)box(p.x,.016,p.z,.16,.012,3,white,p.a);
    if(s%95===30){const q=at(s,3);place(5,q.x,.015,q.z,1.15)}
    for(const side of [-1,1]){
      const q=at(s,side*7.65);
      box(q.x,.32,q.z,.4,.66,1.75,Math.floor(s/4)%2?0xe44339:0xf4e4ce,q.a);
      if(s%5===0)box(q.x,.68,q.z,.36,.08,.56,white,q.a);
      if(s%24===8){
        const l=at(s,side*9.2);
        box(l.x,2.95,l.z,.14,5.8,.14,0x25324e);
        box(l.x,5.9,l.z,1.2,.15,.68,white,l.a);
        box(l.x,6.03,l.z,1.28,.13,.77,0x26314b,l.a);
        place(4,l.x,.07,l.z,.42);
      }
      if(s%32===2){
        const b=at(s,side*10);
        place(3,b.x,.07,b.z,2.3,b.a);
        box(b.x,2,b.z,.52,3.9,.52,0x633535,0,trunk);
        box(b.x,4,b.z,3.7,4.7,3.7,[0x298876,0xd95329,0xe99c25][Math.floor(rnd()*3)],b.a,leaf);
      }
    }
    if(s%16===0){
      const q=at(s+12,0);
      const bend=Math.sin(q.a-p.a);
      if(Math.abs(bend)>.32){
        const side=Math.sign(bend);
        const post=at(s+6,side*8.7);
        box(post.x,.52,post.z,.14,1.03,.14,0x333347);
        signboard(s+6,side*8.7,1.58,4.6,1.18,arrows[side>0?0:1],-side*.96);
      }
    }
  }
  const pad=new T.MeshBasicMaterial({map:paint(256,512,c=>{
    c.fillStyle='#00a6c7';c.fillRect(0,0,256,512);
    c.strokeStyle='#c8ffff';c.lineWidth=30;
    for(let i=0;i<4;i++){c.beginPath();c.moveTo(8,i*128+112);c.lineTo(128,i*128+34);c.lineTo(248,i*128+112);c.stroke()}
  })});
  for(const b of track.boosts){
    const p=at(b.s,b.lateral);
    const mesh=new T.Mesh(plane,pad);
    mesh.scale.set(KART.padHalfWidth*2,KART.padHalfLength*2,1);
    mesh.position.set(p.x,.045,p.z);mesh.rotation.order='YXZ';mesh.rotation.set(-Math.PI/2,p.a+Math.PI,0);
    scene.add(mesh);
  }
  for(const s of [72,197,332,480]){
    for(let i=-6;i<=6;i++){const p=at(s,i);box(p.x,.012,p.z,.52,.012,3.1,0xded9cc,p.a)}
  }
  const banner=new T.MeshBasicMaterial({map:paint(1024,128,c=>{
    c.fillStyle='#151933';c.fillRect(0,0,1024,128);
    c.textAlign='center';c.font='italic 950 86px Arial';c.fillStyle='#ffcf38';c.fillText('DOWNTOWN',368,95);
    c.fillStyle='#6bfffb';c.fillText('RUSH',818,95);
    for(const x of [0,960])for(let i=0;i<8;i++){c.fillStyle='#fff';c.fillRect(x+(i%2)*32,i*16,32,16)}
  })});
  signboard(0,0,6.15,16.4,2.05,banner);
  for(const side of [-1,1]){
    const p=at(0,side*7.94);box(p.x,3.5,p.z,.52,7,.52,0x242945);box(p.x,3.2,p.z-.29,.2,5,.1,aqua);
  }
  for(let i=-12;i<12;i++)for(let j=0;j<2;j++){
    const p=at(0,(i+.5)*.6);box(p.x,.025,p.z+j*.6,.6,.018,.6,(i+j)%2?white:solid(0x151526),p.a);
  }
  // Keep the entire rectangular lot outside the pavement, including inside bends.
  for(let x=-150;x<=150;x+=25)for(let z=-125;z<=125;z+=25){
    if(track.samples.some(p=>Math.hypot(Math.max(0,Math.abs(p.x-x)-11.6),Math.max(0,Math.abs(p.z-z)-11.6))<11.8))continue;
    if(topView && (Math.abs(x)>110||Math.abs(z)>90))continue;
    const near=track.samples.reduce((a,b)=>Math.hypot(b.x-x,b.z-z)<Math.hypot(a.x-x,a.z-z)?b:a);
    const facing=Math.round(Math.atan2(near.x-x,near.z-z)/(Math.PI/2))*Math.PI/2;
    const id=Math.floor(rnd()*3);
    place(id,x,-.06,z,21.5+rnd()*1.5,facing,.86+rnd()*.48);
  }
  // Small landscaped islands fit between bends where a full building would clip the road.
  const islands: [number,number][]=[];
  for(let i=0;i<1100;i++){
    const x=rnd()*255-127,z=rnd()*208-104;
    let distance=Infinity;
    for(const p of track.samples) distance=Math.min(distance,Math.hypot(x-p.x,z-p.z));
    if(distance<15.6 || distance>19.1 || islands.some(([a,b])=>Math.hypot(x-a,z-b)<8))continue;
    islands.push([x,z]);
    const h=rnd()*3+4;
    box(x,.08,z,7,.28,7,0xa9a09c,0,trunk);
    box(x,.24,z,6.6,.1,6.6,0x529566,0,trunk);
    box(x,h*.43,z,.7,h*.86,.7,0x613b32,0,trunk);
    for(let n=0;n<3;n++){
      const a=n*2.09;
      box(x+Math.cos(a),h-.6*n,z+Math.sin(a),3.6,4.4,3.6,[0x488854,0x79ae57,0x257466][n],a,leaf);
    }
  }
  for(const [fraction,text,color] of [[.17,'MARKET ST','#ff794b'],[.45,'PARK AVE','#42f6cb'],[.72,'MIDTOWN','#f7cc44']] as const){
    const s=Math.round(track.length*fraction);
    const mat=new T.MeshBasicMaterial({map:paint(768,144,c=>{
      c.fillStyle='#142044';c.fillRect(0,0,768,144);
      c.fillStyle=color;c.fillRect(0,0,768,9);c.fillRect(0,135,768,9);
      c.font='italic 900 88px Arial';c.textAlign='center';c.fillText(text,384,103);
    })});
    signboard(s,0,6.2,12,2.25,mat);
    const middle=at(s,0);
    box(middle.x+Math.sin(middle.a)*.18,6.22,middle.z+Math.cos(middle.a)*.18,16.5,.32,.31,0x222842,middle.a);
    for(const side of [-1,1]){
      const q=at(s,side*8.05);
      box(q.x,3.1,q.z,.35,6.3,.35,0x283045,q.a);
    }
  }
  if(!topView)for(let i=0;i<96;i++){
    const angle=i*2.4,r=185+rnd()*40,h=40+rnd()*87;
    const x=r*Math.sin(angle),z=r*Math.cos(angle);
    box(x,h/2,z,18,h,18,0x454664);
    box(x,h,z,18,.7,18,i%2?gold:aqua);
  }
  for(const [geo,groups] of batches)for(const [mat,matrices] of groups){
    const mesh=new T.InstancedMesh(geo,mat,matrices.length);
    matrices.forEach((m,i)=>mesh.setMatrixAt(i,m));
    mesh.receiveShadow=true;mesh.castShadow=!(mat instanceof T.MeshBasicMaterial);
    scene.add(mesh);
  }
  return {scene,update(){}};
}
