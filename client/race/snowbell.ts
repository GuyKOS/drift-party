import * as T from 'three';
import { SNOW, sampleAt } from '../../shared/track';
import type { Kart } from '../../shared/kart';

// The village is static and batched by shape. Only the snow and nearby lights move.
export async function snowbell(scene:T.Scene) {
  let seed=2512;
  const random=()=> (seed=seed*16807%2147483647)/2147483647;
  const box=new T.BoxGeometry(), sphere=new T.IcosahedronGeometry(.5,1);
  const cone=new T.ConeGeometry(.5,1,10), pole=new T.CylinderGeometry(.5,.5,1,10);
  const ice=0xf6fcff, red=0xe52041, green=0x008764, gold=0xffbc39;
  const colors=[0xff3862,0xffda65,0x58fadd,0xff8845,0xd7abff];
  const batches=new Map<T.BufferGeometry,{matrix:T.Matrix4;color:number;lit:boolean}[]>();
  const pose=new T.Object3D();
  function put(g:T.BufferGeometry,color:number,x:number,y:number,z:number,w:number,h:number,d:number,lit=false,yaw=0,roll=0){
    pose.position.set(x,y,z);
    pose.rotation.set(0,yaw,roll,'YXZ');
    pose.scale.set(w,h,d);pose.updateMatrix();
    if(!batches.has(g))batches.set(g,[]);
    batches.get(g)!.push({matrix:pose.matrix.clone(),color,lit});
  }
  const starPath=new T.Shape();
  for(let i=0;i<10;i++){
    const a=i*Math.PI/5,r=i%2?.23:.55;
    const x=Math.sin(a)*r,y=Math.cos(a)*r;
    if(i)starPath.lineTo(x,y);else starPath.moveTo(x,y);
  }
  starPath.closePath();
  const star=new T.ExtrudeGeometry(starPath,{depth:.14,bevelEnabled:false});
  const triangle=new T.Shape();
  triangle.moveTo(-6,0);
  triangle.lineTo(0,2.65);
  triangle.lineTo(6,0);
  triangle.closePath();
  const gable=new T.ExtrudeGeometry(triangle,{depth:10,bevelEnabled:false});
  gable.translate(0,0,-5);
  const lamps:T.Vector3[]=[];
  const clear=(x:number,z:number,r:number)=>SNOW.samples.every(p=>(x-p.x)**2+(z-p.z)**2>(11+r)**2);
  function present(x:number,z:number,w:number,color:number) {
    put(box,color,x,.44*w,z,w,w*.88,w);
    put(box,color,x,.88*w,z,w*1.07,.18*w,w*1.07);
    put(box,gold,x,.5*w,z,w*.17,w,w*1.09);
    put(box,gold,x,.5*w,z,w*1.09,w,w*.17);
    for(const side of [-1,1])put(sphere,gold,x+w*.14*side,w*1.05,z,w*.38,w*.18,w*.2,false,0,side*.42);
  }
  // Quaternius Ultimate Textured Building Pack (CC0), material OBJ variants.
  // Positions quantized to 1/2000 model unit, triangles grouped by material.
  type Building={name:string,v:number[],faces:Record<string,number[]>};
  let models:Building[]=[];
  try{
    const response=await fetch(new URL('./quaternius.json',import.meta.url));
    if(!response.ok)throw new Error(String(response.status));
    models=await response.json();
  }catch(error){
    console.warn('Snowbell using cabins only',error);
  }
  const walls=[0xc24739,0x268179,0x586aa1,0xd48b40,0x94334c];
  const buildings=models.map(({v,faces},i)=>{
    const palette:Record<string,number>={
      Main:walls[i],Bricks:0x995343,RoofBricks:ice,White:ice,Light:0xffe2ac,
      Wood:0x965432,DarkWood:0x593027,Dark:0x343455,Glass:0xffca75,Windows:0xffdc93
    };
    return [false,true].map(lit=>{
      const positions:number[]=[],rgb:number[]=[];
      for(const [key,indices] of Object.entries(faces)){
        if((key==='Glass'||key==='Windows')!==lit)continue;
        const color=new T.Color(palette[key]??0x302437);
        for(const k of indices){
          positions.push(v[k*3]/2000,v[k*3+1]/2000,v[k*3+2]/2000);
          rgb.push(color.r,color.g,color.b);
        }
      }
      const geo=new T.BufferGeometry();
      geo.setAttribute('position',new T.Float32BufferAttribute(positions,3));
      geo.setAttribute('color',new T.Float32BufferAttribute(rgb,3));
      geo.computeVertexNormals();
      return geo;
    });
  });
  // Alternating branch tips and recessed folds keep the silhouette irregular.
  function bough(snow:boolean){
    const vertices:number[]=[];
    const rim=(i:number)=>{
      const a=i*Math.PI/8,tip=i%2===0;
      const radius=(tip?.5:.33)*(1+.066*Math.sin(3*a))*(snow?.85:1);
      return [radius*Math.sin(a), (tip?-.5:-.27)+(snow?.17+.06*Math.cos(5*a):0),radius*Math.cos(a)];
    };
    for(let i=0;i<16;i++){
      const a=rim(i),b=rim(i+1);
      vertices.push(...a,...b,0,snow?.59:.5,0);
      if(!snow)vertices.push(...b,...a,0,-.29,0);
    }
    const g=new T.BufferGeometry();
    g.setAttribute('position',new T.Float32BufferAttribute(vertices,3));
    g.computeVertexNormals();
    return g;
  }
  const needles=bough(false),frost=bough(true);
  function tree(x:number,z:number,h:number,festive:boolean) {
    put(pole,0x71352a,x,h*.16,z,h*.09,h*.32,h*.09);
    for(let j=0;j<4;j++){
      const y=h*(.34+j*.164),w=h*(.57-j*.088);
      const yaw=x+z+j*.37;
      put(needles,[0x054235,0x07614c,0x13785b,0x269977][j],x,y,z,w,h*.38,w,false,yaw);
      put(frost,ice,x,y,z,w,h*.38,w,false,yaw);
      if(festive){
        const n=8;
        for(let k=0;k<n;k++){
          const a=k*2*Math.PI/n+yaw;
          const size=Math.min(1,h*.044);
          put(sphere,colors[(j+k)%5],x+Math.sin(a)*w*.445,y-h*.158,z+Math.cos(a)*w*.445,size,size,size,true);
        }
      }
    }
    if(festive)for(const a of [0,Math.PI/2])put(star,0xffd342,x,h*1.075,z,h*.153,h*.153,h*.12,true,a);
  }
  function house(x:number,z:number,a:number,c:number) {
    const part=(g:T.BufferGeometry,col:number,u:number,y:number,v:number,w:number,h:number,d:number,lit=false,roll=0)=>
      put(g,col,x+u*Math.cos(a)+v*Math.sin(a),y,z+v*Math.cos(a)-u*Math.sin(a),w,h,d,lit,a,roll);
    part(box,c,0,4,0,12,8,10);
    part(gable,c,0,8,0,1,1,1);
    part(box,0x633333,0,2,5.12,2.3,4,.32);
    part(box,0xffd574,0,3.1,5.31,1.4,1,.1,true);
    part(box,0x723839,3.9,10,-2,1.6,5.7,1.65);
    part(box,ice,3.9,12.9,-2,2,.5,2);
    for(const side of [-1,1]){
      part(box,0x522e37,side*3.25,8.95,0,7.9,.65,12,false,-side*.44);
      part(box,ice,side*3.25,9.46,0,8,.67,12.1,false,-side*.44);
      for(const y of [2.8,6]){
        part(box,0xffc26a,side*3.85,y,5.06,2.55,1.95,.14,true);
        part(box,0x512733,side*3.85,y,5.17,.15,2,.12);
        part(box,0x512733,side*3.85,y,5.17,2.6,.14,.12);
        for(const v of [-2.4,2.4])part(box,0xffcf7d,side*6.04,y,v,.1,1.9,2.6,true);
      }
      for(let k=0;k<9;k++)part(sphere,colors[k%5],side*k*.8,10.21-k*.37,6,.42,.42,.42,true);
    }
    part(star,gold,0,7.7,5.25,2,2,2,true);
  }
  // Reserve the infield and eastern loop for landmark trees.
  const landmarks=[[0,-66,42],[160,-22,31],[-131,46,24],[-128,134,18]];
  for(const [x,z,h] of landmarks){
    tree(x,z,h,true);
    for(let k=0;k<8;k++){
      const a=k*Math.PI/4;
      const u=x+Math.cos(a)*h*.31,v=z+Math.sin(a)*h*.31;
      if(clear(u,v,3))present(u,v,2.2+random()*2.3,[red,green,0x6749c8][k%3]);
    }
  }
  const occupied=landmarks.map(([x,z,h])=>({x,z,r:h*.32}));
  for(let i=0;i<2300;i++){
    const x=random()*552-276,z=random()*408-204;
    const cabin=i<235, h=6+random()*13, r=cabin?9:h*.32;
    if(!clear(x,z,r)||occupied.some(b=>(b.x-x)**2+(b.z-z)**2<(b.r+r+1)**2))continue;
    occupied.push({x,z,r});
    if(cabin){
      const p=SNOW.samples.reduce((best,q)=>(q.x-x)**2+(q.z-z)**2<(best.x-x)**2+(best.z-z)**2?q:best);
      const yaw=Math.atan2(p.x-x,p.z-z);
      if(buildings.length && i%3!==0){
        const id=i%buildings.length,scale=id===3?3.1:4.6;
        buildings[id].forEach((g,k)=>put(g,0xffffff,x,0,z,scale,scale,scale,k===1,yaw));
      }else house(x,z,yaw,[0xa42137,0x236356,0x894636,0x335584][i%4]);
    }else if(i%6===0)present(x,z,2+random()*3,i%4?red:green);
    else tree(x,z,h,i%4===0);
  }
  for(let i=0;i<72;i++){
    const a=2*Math.PI*i/72,h=45+random()*70;
    const x=365*Math.sin(a),z=290*Math.cos(a);
    put(cone,0x6286ad,x,h*.3,z,113,h,110);
    put(cone,ice,x,h*.625,z,41,h*.36,40);
  }
  // Peppermint pillars, strings of bulbs and a star above the driving line.
  for(const s of [0,222,516,800,1028,1336,1546,1835,2092,2272]){
    const p=sampleAt(SNOW,s),a=Math.atan2(p.tx,p.tz);
    for(const side of [-1,1]){
      const x=p.x-p.tz*9.6*side,z=p.z+p.tx*9.6*side;
      for(let j=0;j<16;j++)put(pole,j%2?red:ice,x,p.y+.31+j*.62,z,.98,.63,.98);
      put(sphere,gold,x,p.y+10,z,1.55,1.55,1.55,true);
    }
    for(let j=-15;j<=15;j++){
      const x=p.x-p.tz*j*.62,z=p.z+p.tx*j*.62,y=p.y+8.18+j*j*.0075;
      put(sphere,0x096040,x,y,z,1.04,1.04,1.04);
      put(sphere,colors[(j+15)%5],x,y-.46,z,.46,.46,.46,true);
    }
    put(star,gold,p.x,p.y+8.8,p.z,3,3,2,true,a);
    lamps.push(new T.Vector3(p.x,p.y+7,p.z));
  }
  for(let s=6;s<SNOW.length;s+=6){
    const p=sampleAt(SNOW,s);
    for(const side of [-1,1]){
      const x=p.x-p.tz*side*8,z=p.z+p.tx*side*8;
      put(sphere,colors[Math.floor(s/6)%5],x,p.y+1.14,z,.36,.36,.36,true);
    }
  }
  for(const [geometry,items] of batches)for(const lit of [false,true]){
    const list=items.filter(item=>item.lit===lit);
    if(!list.length)continue;
    const mat=lit?new T.MeshBasicMaterial({toneMapped:false}):new T.MeshStandardMaterial({roughness:.84});
    mat.vertexColors=geometry.hasAttribute("color");
    const mesh=new T.InstancedMesh(geometry,mat,list.length);
    list.forEach((item,i)=>{mesh.setMatrixAt(i,item.matrix);mesh.setColorAt(i,new T.Color(item.color))});
    mesh.castShadow=!lit;mesh.receiveShadow=!lit;scene.add(mesh);
  }
  const light=new T.PointLight(0xffb453,310,28);
  scene.add(light);
  const overview=new URLSearchParams(location.search).has('overview');
  const flakes=new T.BufferGeometry();
  const vertices=new Float32Array(1800*3);
  for(let i=0;i<vertices.length;i+=3){
    vertices[i]=random()*94;vertices[i+1]=random()*38;vertices[i+2]=random()*94;
  }
  flakes.setAttribute('position',new T.BufferAttribute(vertices,3));
  const snow=new T.ShaderMaterial({
    transparent:true,depthWrite:false,
    uniforms:{time:{value:0}},
    vertexShader:`
      uniform float time;
      varying float opacity;
      void main(){
        vec3 p=position;
        p.y=mod(p.y-time*(1.6+fract(p.x)*1.5),38.);
        p.x+=sin(time*.86+p.z)*.75+time*.65;
        p.xz=mod(p.xz-cameraPosition.xz+47.,94.)-47.+cameraPosition.xz;
        vec4 eye=viewMatrix*vec4(p,1.);
        gl_Position=projectionMatrix*eye;
        gl_PointSize=clamp(33./max(1.,-eye.z),1.,4.);
        opacity=smoothstep(1.,5.,-eye.z)*(1.-smoothstep(33.,47.,-eye.z));
      }`,
    fragmentShader:`
      varying float opacity;
      void main(){gl_FragColor=vec4(.93,.98,1.,.83*opacity*(1.-smoothstep(.13,.5,length(gl_PointCoord-.5))));}
    `
  });
  const points=new T.Points(flakes,snow);points.frustumCulled=false;
  if(!overview&&!matchMedia('(prefers-reduced-motion: reduce)').matches) scene.add(points);
  const here=new T.Vector3();
  return (time:number,k:Kart)=>{
    snow.uniforms.time.value=time;
    here.set(k.x,k.y,k.z);
    const closest=lamps.reduce((a,b)=>here.distanceToSquared(a)<here.distanceToSquared(b)?a:b);
    light.position.copy(closest);
  };
}
