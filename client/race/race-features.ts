import * as T from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { challenges, gateLane } from '../../shared/gates';
import { tunnels, ARCADE, CIRCUIT, CITY, DESK, heightAt, sampleAt, type Track } from '../../shared/track';
import type { Kart } from '../../shared/kart';

// Reuse the kit's masonry relief while varying pigments per street address.
const facades = [0x92afe0,0xf2a17d,0x82c5bd,0xc4aae6,0x94a7d1,0xffd59f,0x71a2cc];
function address(m:T.Matrix4) {
  const x=Math.round(m.elements[12]), z=Math.round(m.elements[14]);
  return Math.abs((x*73) ^ (z*151)) % facades.length;
}
function nightMaterial(mat:T.MeshStandardMaterial, id:number) {
  const glass=mat.name.includes('Glass');
  const wall=/Brick|MetalConcrete|InteriorWall|Concrete/.test(mat.name);
  if(wall) {
    mat.onBeforeCompile=shader=>{
      shader.fragmentShader=shader.fragmentShader.replace('#include <map_fragment>', `
        #include <map_fragment>
        float relief = dot(diffuseColor.rgb, vec3(.299,.587,.114));
        diffuseColor.rgb = vec3(relief * 2.15 + .035);
      `);
    };
  } else if(glass) {
    // Align light changes with the window bays and floor spacing of each export.
    const bay = ['floor((position.x + 3.) / 4.)','floor((position.x + 1.) / 2.)','floor((position.x + 1.) / 2.) + floor(position.z / 2.)'][id];
    const level = ['floor((position.y - 4.) / 3.)','floor((position.y - 3.5) / 3.)','floor((position.y - 4.3) / 3.)'][id];
    mat.customProgramCacheKey = () => 'circuit-glass-' + id;
    mat.color.setHex(0x192b49);
    mat.onBeforeCompile=shader=>{
      shader.vertexShader='varying vec3 roomPosition;\n'+shader.vertexShader.replace('#include <project_vertex>', `
        #include <project_vertex>
        roomPosition = vec3(${bay}, ${level}, 0.) + vec3(instanceMatrix[3].x, 0., instanceMatrix[3].z);
      `);
      shader.fragmentShader='varying vec3 roomPosition;\n'+shader.fragmentShader.replace('#include <emissivemap_fragment>', `
        #include <emissivemap_fragment>
        vec3 room = floor(roomPosition + .5);
        float lamp = fract(sin(dot(room,vec3(12.9898,78.233,15.731)))*43758.5453);
        totalEmissiveRadiance = lamp < .37 ? vec3(.009,.023,.055)
          : mix(vec3(.98,.52,.19), vec3(.32,.67,1.),step(.8,lamp)) * (.52+.78*lamp);
      `);
    };
  } else if(mat.name.includes('Trim')) mat.color.setHex(0xb2c4df);
  return wall;
}

// The front of each kit building faces local +Z. Each block shares its meshes and textures.
async function districts(scene:T.Scene, track:Track, tint:number) {
  const fixtures:T.Vector3[]=[];
  if(track===CITY) return fixtures;
  const loader=new GLTFLoader();
  const blocks=await Promise.all(['small','medium','large'].map(async name=>
    (await loader.loadAsync(new URL(`../assets/downtown/${name}.glb`,import.meta.url).href)).scene));
  const circuit=track===CIRCUIT, desk=track===DESK, arcade=track===ARCADE;
  const width=circuit?16:arcade?19:desk?22:17;
  const step=width+3;
  const cx=desk?28:0, cz=desk?-58:0;
  const rx=circuit?191:desk?181:arcade?119:136;
  const rz=circuit?112:desk?104:arcade?110:106;
  const floor=desk?-.05:circuit?0:arcade?-1.12:-1.2;
  const lots:T.Matrix4[][]=[[],[],[]];
  const cap=new T.BoxGeometry(1,1,1);
  const trim=new T.MeshBasicMaterial({color:circuit?0x343951:tint});
  const rims:T.Matrix4[]=[];
  const boxes=blocks.map(b=>new T.Box3().setFromObject(b));
  let index=0;
  function lot(x:number,z:number,angle:number,span=width,inside=false){
    const i=index++;
    if(!inside && (i%6===3 || track.samples.some(p=>Math.hypot(x-p.x,z-p.z)<track.barrier+width*.72+3)))return;
    const id=[0,1,2,0,2,1,0][i%7];
    const bounds=boxes[id], center=bounds.getCenter(new T.Vector3()),size=bounds.getSize(new T.Vector3());
    const scale=span/Math.max(size.x,size.z);
    const sy=scale*(.92+.14*(i%4))*(arcade?1.4:circuit?1.12+(i%3)*.18:1);
    const origin=new T.Matrix4().makeRotationY(angle).setPosition(x,floor,z);
    lots[id].push(origin.clone().scale(new T.Vector3(scale,sy,scale))
      .multiply(new T.Matrix4().makeTranslation(-center.x,-bounds.min.y,-center.z)));
    rims.push(origin.multiply(new T.Matrix4().makeTranslation(0,size.y*sy,0))
      .scale(new T.Vector3(size.x*scale,.28,size.z*scale)));
  }
  if(!circuit) for(const d of [-1,1]){
    for(let x=-rx+step;x<=rx-step;x+=step)lot(cx+x,cz+d*rz,d<0?0:Math.PI);
    for(let z=-rz;z<=rz;z+=step)lot(cx+d*rx,cz+z,-d*Math.PI/2);
  }
  if(circuit) {
    const paving:T.Matrix4[]=[], posts:T.Matrix4[]=[], lamps:T.Matrix4[]=[], bands:T.Matrix4[]=[];
    const matrix=(x:number,y:number,z:number,w:number,h:number,d:number,a=0)=>
      new T.Matrix4().makeRotationY(a).setPosition(x,y,z).scale(new T.Vector3(w,h,d));
    // Fit smaller corner shops on narrow lots; keep sidewalks clear of both bridge levels.
    const covered=tunnels.flatMap(([a,b])=>track.samples.slice(a-5,b+5));
    for(let x=-279;x<=279;x+=18)for(let z=-180;z<=180;z+=18){
      // Reserve the riverbanks, observation wheel and tunnel portals.
      if((x> -8 && x<65) || (Math.abs(x-108)<31 && Math.abs(z+44)<14))continue;
      if(covered.some(p=>Math.hypot(x-p.x,z-p.z)<26))continue;
      let nearest=track.samples[0],distance=Infinity;
      for(const p of track.samples){
        const d=(p.x-x)**2+(p.z-z)**2;
        if(d<distance){distance=d;nearest=p;}
      }
      const span=[15.8,12,9].find(w=>track.samples.every(p=>
        Math.hypot(Math.max(0,Math.abs(p.x-x)-w/2),Math.max(0,Math.abs(p.z-z)-w/2))>11.6));
      if(!span)continue;
      const angle=Math.round(Math.atan2(nearest.x-x,nearest.z-z)/(Math.PI/2))*Math.PI/2;
      lot(x,z,angle,span,true);
      paving.push(matrix(x,.045,z,span+1.8,.17,span+1.8));
    }
    const pavement = new T.MeshStandardMaterial({color:0x888699});
    // Follow the outside of the rails with a continuous raised pavement.
    for(const side of [-1,1]){
      const edges:number[]=[], indices:number[]=[];
      for(let i=0;i<=track.samples.length;i++){
        const p=track.samples[i%track.samples.length];
        for(const d of [8.12,10.8])edges.push(p.x-side*d*p.tz,.045,p.z+side*d*p.tx);
        const j=i*2;
        if(i && !p.y && !track.samples[i-1].y){
          if(side>0)indices.push(j-2,j,j-1,j,j+1,j-1);
          else indices.push(j-2,j-1,j,j-1,j+1,j);
        }
      }
      const path=new T.BufferGeometry();
      path.setAttribute('position',new T.Float32BufferAttribute(edges,3));
      path.setIndex(indices);path.computeVertexNormals();
      scene.add(new T.Mesh(path,pavement));
    }
    for(let s=0;s<track.length;s+=16){
      const p=sampleAt(track,s);
      if(tunnels.some(([a,b])=>s>=a-3 && s<=b+3))continue;
      const a=Math.atan2(p.tx,p.tz);
      for(const side of [-1,1]){
        const x=p.x-p.tz*side*9.8,z=p.z+p.tx*side*9.8;
        if(track.samples.some(q=>Math.hypot(q.x-x,q.z-z)<9.2))continue;
        posts.push(matrix(x,p.y+2.85,z,.14,5.8,.14));
        posts.push(matrix(x+p.tz*side*.7,p.y+5.75,z-p.tx*side*.7,1.65,.18,.35,a));
        lamps.push(matrix(x+p.tz*side*1.05,p.y+5.62,z-p.tx*side*1.05,.84,.12,.32,a));
        bands.push(matrix(x,p.y+1.45,z,.18,.7,.18));
      }
    }
    function batch(items:T.Matrix4[],material:T.Material){
      const mesh=new T.InstancedMesh(cap,material,items.length);
      items.forEach((m,i)=>mesh.setMatrixAt(i,m));
      scene.add(mesh);
    }
    batch(paving,pavement);
    batch(posts,new T.MeshStandardMaterial({color:0x202039}));
    lamps.forEach(m=>fixtures.push(new T.Vector3().setFromMatrixPosition(m)));
    batch(lamps,new T.MeshBasicMaterial({color:0xffefbb,toneMapped:false}));
    // One billboard batch for all sodium lamp halos.
    const halo=new T.InstancedMesh(new T.PlaneGeometry(5,5),new T.ShaderMaterial({
      transparent:true,depthWrite:false,blending:T.AdditiveBlending,
      vertexShader:`
        varying vec2 v;
        void main(){
          v=uv-.5;
          vec4 center=modelViewMatrix*instanceMatrix*vec4(0.,0.,0.,1.);
          center.xy+=position.xy;
          gl_Position=projectionMatrix*center;
        }`,
      fragmentShader:`
        varying vec2 v;
        void main(){
          float r=dot(v,v);
          float intensity=.75*exp(-r*280.)+.25*exp(-r*24.);
          gl_FragColor=vec4(1.,.72,.38,intensity);
        }`
    }),lamps.length);
    lamps.forEach((m,i)=>halo.setMatrixAt(i,m));
    scene.add(halo);
    batch(bands,new T.MeshBasicMaterial({color:0x5cf4ff}));
  }
  const roof=new T.InstancedMesh(cap,trim,rims.length);
  rims.forEach((m,i)=>roof.setMatrixAt(i,m));scene.add(roof);
  blocks.forEach((block,id)=>{
    block.updateMatrixWorld(true);
    block.traverse(child=>{
      if(!(child instanceof T.Mesh))return;
      const mat=child.material as T.MeshStandardMaterial;
      if(mat.name.includes('Glass')) {
        mat.emissive.setHex(circuit?[0xffac56,0x83caff,0xffd59d][id]:desk?0xffb648:tint);
        mat.emissiveIntensity=arcade?.75:circuit?.22:.37;
      }
      const painted=circuit && nightMaterial(mat,id);
      // Cull distant blocks independently on the longer circuit.
      const groups=new Map<number,T.Matrix4[]>();
      for(const m of lots[id]){
        const key=circuit ? Math.floor(m.elements[12]/80)*10+Math.floor(m.elements[14]/80) : 0;
        if(!groups.has(key)) groups.set(key,[]);
        groups.get(key)!.push(m);
      }
      for(const items of groups.values()){
        const mesh=new T.InstancedMesh(child.geometry,mat,items.length);
        items.forEach((m,i)=>mesh.setMatrixAt(i,m.clone().multiply(child.matrixWorld)));
        if(painted)items.forEach((m,i)=>mesh.setColorAt(i,new T.Color(facades[address(m)])));
        scene.add(mesh);
      }
    });
  });
  return fixtures;
}

export async function raceFeatures(scene:T.Scene,track:Track) {
  const c=challenges.get(track);
  const fixtures=await districts(scene,track,c?.color ?? 0x6af5ff);
  if(!c){
    // Reuse four lights around the camera subject instead of one light per fixture.
    for(const [start,end] of tunnels)for(let s=start;s<=end;s+=10){
      const p=sampleAt(track,s);
      fixtures.push(new T.Vector3(p.x,9.35,p.z));
    }
    const pool=Array.from({length:4},()=>new T.PointLight(0xffdfa0,0,19));
    scene.add(...pool);
    const distances=new Float32Array(fixtures.length);
    return (_time:number,me:Kart)=>{
      fixtures.forEach((p,i)=>distances[i]=(p.x-me.x)**2+(p.y-me.y)**2+(p.z-me.z)**2);
      for(const light of pool){
        let best=-1;
        for(let i=0;i<distances.length;i++)if(distances[i]<361 && (best<0 || distances[i]<distances[best]))best=i;
        if(best<0){light.intensity=0;continue;}
        const p=fixtures[best];
        light.position.copy(p);
        light.color.setHex(p.y===9.35 ? (p.x>0 ? 0x61eaff:0xffb850) : 0xffdfa0);
        light.intensity=135*(1-T.MathUtils.smoothstep(distances[best],135,361));
        distances[best]=Infinity;
      }
    };
  }
  const color=new T.Color(c.color);
  const ink=new T.MeshBasicMaterial({color});
  const glow=new T.MeshBasicMaterial({color,transparent:true,opacity:.21,depthWrite:false,blending:T.AdditiveBlending});
  const canvas=document.createElement('canvas');
  canvas.width=512;canvas.height=104;
  const ctx=canvas.getContext('2d')!;
  ctx.fillStyle='#11172f';ctx.fillRect(0,0,512,104);
  ctx.fillStyle='#'+color.getHexString();ctx.fillRect(0,94,512,10);
  ctx.font='italic 900 70px Arial';ctx.textAlign='center';ctx.fillText(c.label,256,73);
  const map=new T.CanvasTexture(canvas);map.colorSpace=T.SRGBColorSpace;
  const plaque=new T.MeshBasicMaterial({map,side:T.DoubleSide});
  const rings=c.gates.map(g=>{
    const p=sampleAt(track,g.s);
    const group=new T.Group();
    group.rotation.y=Math.atan2(p.tx,p.tz)+Math.PI;
    const air=c.mode==='jump';
    const y=air?2.95:heightAt(track,g.s)+.04;
    const radius=g.radius;
    for(const [width,mat] of [[.09,ink],[.23,glow]] as const) {
      group.add(new T.Mesh(new T.TorusGeometry(radius,width,8,48,air?2*Math.PI:Math.PI),mat));
    }
    if(!air)group.scale.y=3.8/radius;
    const sign=new T.Mesh(new T.PlaneGeometry(3.3,.68/group.scale.y),plaque);
    sign.position.y=radius+.3/group.scale.y;
    group.add(sign);scene.add(group);
    return {group,g,p,y};
  });
  const toast=document.createElement('div');
  toast.id='gate-reward';
  toast.style.color='#'+color.getHexString();
  toast.hidden=true;
  document.getElementById('hud')!.append(toast);
  return (time:number,me:Kart)=>{
    glow.opacity=.19+.095*Math.sin(time*5);
    for(const {g,p,group,y} of rings){
      const lane=gateLane(c,g,time);
      group.position.set(p.x-p.tz*lane,y,p.z+p.tx*lane);
      const distance=(g.s-me.s+track.length)%track.length;
      group.visible=distance<135 && distance>.8;
    }
    const age=time-me.rewardAt;
    toast.hidden=age<0 || age>1.3 || me.finished!==null;
    if(!toast.hidden){
      const reward=c.mode==='chain'?'COMBO x'+me.streak+'  + TURBO':c.mode==='jump'?'AIR BOOST':
        c.mode==='moving'?'PULSE +50%':c.label+' / TURBO READY';
      if(toast.textContent!==reward)toast.textContent=reward;
      toast.style.opacity=String(Math.min(1,(1.3-age)*3));
    }
  };
}
