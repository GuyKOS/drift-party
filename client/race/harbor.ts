import * as T from 'three';
import { CIRCUIT as track, sampleAt, tunnels } from '../../shared/track';

export function harbor(scene:T.Scene) {
  let seed=842;
  const random=()=> (seed=seed*16807%2147483647)/2147483647;
  const dome=new T.Mesh(new T.SphereGeometry(570,48,24),new T.ShaderMaterial({
    side:T.BackSide,depthWrite:false,
    vertexShader:`varying vec3 ray;
      void main(){ray=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader:`varying vec3 ray;
      void main(){
        vec3 d=normalize(ray);
        vec3 sky=mix(vec3(.20,.16,.36),vec3(.018,.033,.11),smoothstep(-.04,.42,d.y));
        float moon=distance(d,normalize(vec3(.9,.43,-.45)));
        sky+=vec3(.78,.88,1.)*(1.-smoothstep(.032,.034,moon)+.26*exp(-12.*moon));
        gl_FragColor=vec4(sky,1.);
      }`
  }));
  dome.renderOrder=-10;
  scene.add(dome);
  const unit=new T.BoxGeometry();
  const batches=new Map<T.BufferGeometry,Map<number,T.Matrix4[]>>();
  function object(g:T.BufferGeometry,color:number,x:number,y:number,z:number,w:number,h:number,d:number,a=0) {
    if(!batches.has(g)) batches.set(g,new Map());
    const colors=batches.get(g)!;
    if(!colors.has(color)) colors.set(color,[]);
    colors.get(color)!.push(new T.Matrix4().makeRotationY(a).setPosition(x,y,z).scale(new T.Vector3(w,h,d)));
  }
  function sign(s:number,title:string,color:string) {
    const p=sampleAt(track,s);
    const canvas=document.createElement('canvas');canvas.width=768;canvas.height=128;
    const c=canvas.getContext('2d')!;
    c.fillStyle='#142740';c.fillRect(0,0,768,128);
    c.fillStyle=color;c.fillRect(0,117,768,11);
    c.font='italic 900 78px Arial';c.textAlign='center';c.fillText(title,384,85);
    const map=new T.CanvasTexture(canvas);map.colorSpace=T.SRGBColorSpace;
    const m=new T.Mesh(new T.PlaneGeometry(12,2),new T.MeshBasicMaterial({map}));
    m.rotation.y=Math.atan2(p.tx,p.tz)+Math.PI;m.position.set(p.x,7.5,p.z);scene.add(m);
  }
  // A continuous inner arch and a concrete outer shell above each covered road.
  for(const [i,[from,to]] of tunnels.entries()){
    const lamp=i?0xffbb58:0x52fcff;
    const profile=[[-10,0],[-10,4],[-9,6.6],[-6,8.8],[-3,9.8],[3,9.8],[6,8.8],[9,6.6],[10,4],[10,0]];
    function shell(points:number[][],color:number) {
      const pos:number[]=[],index:number[]=[];
      for(let s=from;s<=to;s++){
        const p=sampleAt(track,s);
        points.forEach(([x,y],j)=>{
          const k=pos.length/3,l=k-points.length;
          pos.push(p.x-p.tz*x,y,p.z+p.tx*x);
          if(j && s>from)index.push(l-1,l,k-1,k-1,l,k);
        });
      }
      const g=new T.BufferGeometry();
      g.setAttribute('position',new T.Float32BufferAttribute(pos,3));g.setIndex(index);g.computeVertexNormals();
      const mesh=new T.Mesh(g,new T.MeshStandardMaterial({color,side:T.DoubleSide}));
      mesh.castShadow=true;mesh.receiveShadow=true;scene.add(mesh);
    }
    shell(profile,0x26344d);
    shell([[-14,0],[-12,9],[-7,13],[0,14],[7,13],[12,9],[14,0]],0x71839b);
    for(const s of [from,to]){
      const p=sampleAt(track,s),a=Math.atan2(p.tx,p.tz);
      const arch=new T.Shape();
      profile.forEach(([x,y],j)=>j?arch.lineTo(x,y):arch.moveTo(x,y));
      for(const [x,y] of [[14,0],[12,9],[7,13],[0,14],[-7,13],[-12,9],[-14,0]])arch.lineTo(x,y);
      const wall=new T.Mesh(new T.ShapeGeometry(arch),new T.MeshStandardMaterial({color:0x858b94,side:T.DoubleSide}));
      wall.rotation.y=a;wall.position.set(p.x,0,p.z);scene.add(wall);
    }
    sign(from-1,i?'SUNSET PASS':'AQUA TUNNEL',i?'#ffce60':'#77ffff');
    for(let s=from;s<=to;s+=5){
      const p=sampleAt(track,s),a=Math.atan2(p.tx,p.tz);
      object(unit,lamp,p.x,9.58,p.z,5.5,.16,.46,a);
      for(const d of [-1,1]){
        const x=p.x-p.tz*d*9.8,z=p.z+p.tx*d*9.8;
        object(unit,lamp,x,2.25,z,.16,.18,5.65,a);
        object(unit,0x506582,x,2,z,.25,4,.34,a);
      }
    }
  }
  // The river sits below the deck. Its banks stop short of the race surface.
  const riverX=(z:number)=>29+Math.sin(z*.037)*4+Math.sin(z*.08)*1.5;
  function riverBand(left:number,right:number,color:number) {
    const positions:number[]=[],indices:number[]=[];
    for(let z=-400;z<=400;z+=2){
      const half=18+Math.cos(z*.048)*2;
      const k=positions.length/3;
      for(const edge of [left,right])positions.push(riverX(z)+half*edge,-.013,z);
      if(k)indices.push(k-2,k,k-1,k-1,k,k+1);
    }
    const g=new T.BufferGeometry();
    g.setAttribute('position',new T.Float32BufferAttribute(positions,3));g.setIndex(indices);
    scene.add(new T.Mesh(g,new T.MeshBasicMaterial({color,side:T.DoubleSide})));
  }
  riverBand(-1,1,0x113354);
  riverBand(-1.13,-1,0x485578);
  riverBand(1,1.13,0x485578);
  for(let i=0;i<240;i++){
    const z=random()*400-200,x=riverX(z)-13+random()*26;
    object(unit,0x538999,x,-.008,z,.15,.006,random()*4+1);
  }
  // Broken reflections of warm windows and cool quay lights along the banks.
  for(let i=0;i<54;i++){
    const z=-180+i*6.8;
    const color=[0xffb96e,0x63cfff,0xeb7ca4][i%3];
    for(let j=0;j<10;j++){
      const x=riverX(z)+(i%2?1:-1)*(15-j*.86);
      object(unit,color,x,-.004,z+random()*.6,.35,.003,(1.25+random())*(1-j*.08));
    }
  }
  // Three small boats moored along the quay.
  for(const z of [-80,-38,62]){
    object(unit,0xe84938,24,.6,z,4,1.3,10);
    object(unit,0xfff8e5,24,2,z,3.4,1.7,5);
    object(unit,0x325473,24,2.5,z,3.5,.65,4.4);
    object(unit,0xffda4d,24,3,z,3.7,.37,5);
  }
  // Glass towers behind the lower brick blocks frame the waterfront.
  const skyline:T.Matrix4[]=[];
  const glass=document.createElement('canvas');
  glass.width=128;glass.height=256;
  const ctx=glass.getContext('2d')!;
  const sky=ctx.createLinearGradient(0,0,0,256);
  sky.addColorStop(0,'#293665');sky.addColorStop(1,'#101427');
  ctx.fillStyle=sky;ctx.fillRect(0,0,128,256);
  for(let y=0;y<256;y+=8)for(let x=0;x<128;x+=8){
    ctx.fillStyle=random()<.63?'#11182ec9':random()<.55?'#ffd494':'#91bcff';
    ctx.fillRect(x,y,5,4);
  }
  const map=new T.CanvasTexture(glass);map.colorSpace=T.SRGBColorSpace;
  const tower=(x:number,z:number)=>{
    if(Math.abs(x-29)<40)return;
    const h=32+random()*62;
    skyline.push(new T.Matrix4().makeScale(21,h,21).setPosition(x,h/2,z));
    object(unit,0x3e506b,x,h,z,21.4,.8,21.4);
    object(unit,0x62788b,x,h+1.5,z,12,3,13);
  };
  for(const side of [-1,1]){
    for(let x=-288;x<=288;x+=24)tower(x,side*216);
    for(let z=-192;z<=192;z+=24)tower(side*312,z);
  }
  const towers=new T.InstancedMesh(unit,new T.MeshBasicMaterial({map}),skyline.length);
  skyline.forEach((m,i)=>towers.setMatrixAt(i,m));scene.add(towers);
  // A rotating observation wheel with cabins that stay upright.
  const wheel=new T.Group();wheel.position.set(108,24,-44);scene.add(wheel);
  const rim=new T.Mesh(new T.TorusGeometry(20,.47,8,72),new T.MeshBasicMaterial({color:0xff408c,toneMapped:false}));
  wheel.add(rim);
  const hub=new T.Mesh(new T.CylinderGeometry(3,3,4,32),new T.MeshStandardMaterial({color:0xffb920}));
  hub.rotation.x=Math.PI/2;wheel.add(hub);
  const cabins:T.Mesh[]=[];
  for(let i=0;i<12;i++){
    const a=i*Math.PI/6;
    const spoke=new T.Mesh(unit,new T.MeshBasicMaterial({color:0x81eaff}));
    spoke.scale.set(.25,20,.25);spoke.rotation.z=a;
    spoke.position.set(-10*Math.sin(a),10*Math.cos(a),0);wheel.add(spoke);
    const car=new T.Mesh(unit,new T.MeshBasicMaterial({color:[0xff4a42,0x089cec,0xffc334][i%3]}));
    car.scale.set(3.2,2.7,3.2);car.position.copy(spoke.position).multiplyScalar(2);
    wheel.add(car);cabins.push(car);
  }
  for(const side of [-1,1]){
    const leg=new T.Mesh(unit,new T.MeshStandardMaterial({color:0x285791}));
    leg.scale.set(1.4,26,1.4);leg.rotation.z=side*.35;
    leg.position.set(108+side*4.5,12,-46);scene.add(leg);
  }
  for(const [g,colors] of batches)for(const [color,list] of colors){
    const mat=[0x52fcff,0xffbb58,0x538999,0x325473,0xffb96e,0x63cfff,0xeb7ca4].includes(color)?new T.MeshBasicMaterial({color}):new T.MeshStandardMaterial({color});
    const mesh=new T.InstancedMesh(g,mat,list.length);
    list.forEach((m,i)=>mesh.setMatrixAt(i,m));scene.add(mesh);
  }
  return (time:number)=>{
    wheel.rotation.z=time*.14;
    for(const cabin of cabins)cabin.rotation.z=-wheel.rotation.z;
  };
}
