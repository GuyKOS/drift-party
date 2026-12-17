import * as THREE from 'three';
import { KART, type Kart } from '../../shared/kart';
import type { KartModel } from './kart-model';

/** Twin tyre trails stay on the road, while exhaust light follows the chassis. */
export function drivingEffects(scene: THREE.Scene, models: KartModel[]) {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const brush = canvas.getContext('2d')!;
  const fade = brush.createRadialGradient(32, 32, 0, 32, 32, 32);
  fade.addColorStop(0, '#fff');
  fade.addColorStop(0.32, '#ffffffee');
  fade.addColorStop(0.68, '#ffffff75');
  fade.addColorStop(1, '#ffffff00');
  brush.fillStyle = fade;
  brush.fillRect(0, 0, 64, 64);
  const map = new THREE.CanvasTexture(canvas);
  // Expand a ribbon perpendicular to the projected exhaust axis, so even
  // the low chase camera sees a broad flame instead of the end of a cone.
  const flame = new THREE.PlaneGeometry(1, 1, 1, 32);
  flame.translate(0, 0.5, 0);
  // Offset the two nozzles without duplicating materials or uniforms.
  const rightFlame = flame.clone();
  for (const g of [flame, rightFlame]) {
    const phases = new Float32Array(g.attributes.position.count);
    g.setAttribute('phase', new THREE.BufferAttribute(phases.fill(g === flame ? 0 : 2.3), 1));
  }
  let clock = 0;
  const trails = models.map(({ group }) => {
    const jets = new THREE.Group();
    const glow = new THREE.SpriteMaterial({
      map, color: 0x36caff, blending: THREE.AdditiveBlending, transparent: true,
      depthWrite: false, toneMapped: false,
    });
    const jetScale = group.userData.jetScale ?? 1;
    const fire = new THREE.ShaderMaterial({
      blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
      uniforms: { time: { value: 0 }, intensity: { value: 0 }, jetScale: { value: jetScale } },
      vertexShader: `
        uniform float intensity, jetScale;
        uniform float time;
        attribute float phase;
        varying float nozzle;
        varying vec2 vUv;
        void main() {
          vUv = uv;
          nozzle = phase;
          vec4 origin = modelViewMatrix * vec4(0., 0., 0., 1.);
          vec3 axis = mat3(modelViewMatrix) * vec3(0., 0., -1.);
          vec2 tangent = axis.xy - origin.xy * axis.z / origin.z;
          vec2 across = normalize(vec2(-tangent.y, tangent.x) + vec2(0.0001, 0.));
          vec4 tip = origin + vec4(axis * uv.y * intensity, 0.);
          // Travel outward along the ribbon. Zero deflection at the pipe.
          float y = uv.y;
          float wave = 0.025 * sin(8.5 * y - 17.0 * time + phase)
                     + 0.014 * sin(16.0 * y - 26.0 * time + phase * 1.7);
          float bend = y * y * wave * intensity;
          tip.xy += across * (position.x * 0.82 * jetScale + bend);
          tip.y += y * y * 0.014 * sin(10.0 * y - 19.0 * time + phase) * intensity;
          gl_Position = projectionMatrix * tip;
        }
      `,
      fragmentShader: `
        varying float nozzle;
        uniform float time;
        uniform float intensity;
        varying vec2 vUv;
        void main() {
          float y = vUv.y;
          float x = (vUv.x - 0.5) * 2.;
          // Broad white-hot column with a blue-violet fringe.
          float flow = 22.0 * y - 25.0 * time + nozzle;
          float noise = sin(flow + x * 3.) + 0.48 * sin(flow * 1.69 - x * 7.);
          float width = 0.29 + 0.07 * smoothstep(0., 0.35, y)
                      + 0.025 * noise - 0.28 * smoothstep(0.38, 1., y);
          float r = abs(x + y * 0.016 * noise) / width;
          float endFade = 1. - smoothstep(0.54, 1., y + noise * 0.045);
          float core = 1. - smoothstep(0.46, 0.86, r);
          float blue = 1. - smoothstep(0.71, 1.13, r);
          float aura = exp(-1.25 * r * r);
          vec3 color = vec3(.24, .035, 1.) * aura * 1.22
                     + vec3(.02, .74, 1.) * blue
                     + vec3(0.9, 0.94, 0.93) * core;
          gl_FragColor = vec4(color, intensity * endFade * smoothstep(0., 0.075, y));
        }
      `,
    });
    const flames = new THREE.Group();
    jets.add(flames);
    const core = glow.clone();
    core.color.setHex(0xdfffff);
    const [side, height, back] = group.userData.exhaust;
    const angle = group.userData.pipeAngle ?? 0;
    for (const x of side ? [-side, side] : [0]) {
      const plume = new THREE.Mesh(x > 0 ? rightFlame : flame, fire);
      plume.position.set(x, height, back);
      plume.rotation.x = angle * 0.32;
      plume.rotation.y = -Math.sign(x) * (group.userData.pipeSpread ?? 0.042);
      plume.renderOrder = 1;
      flames.add(plume);
      for (const material of [glow, core]) {
        const jet = new THREE.Sprite(material);
        jet.scale.setScalar((material === glow ? 0.57 : 0.26) * jetScale);
        jet.renderOrder = 2;
        jet.position.set(x, height + Math.sin(angle) * 0.045, back - 0.045);
        jets.add(jet);
      }
    }
    jets.visible = false;
    (group.getObjectByName('exhaust-chassis') ?? group).add(jets);
    const [width, rear] = group.userData.rear;
    return { jetScale, sides: width ? [-width, width] : [0], rear, jets, glow, core, fire, flames, boostAge: 0, last: new THREE.Vector3(), heading: 0, active: false, sliding: false, carry: 0, airborne: false, fall: 0, landing: 0, previousSpeed: 0 };
  });

  // Tileable noise for the rolling edges of tyre smoke, separate from jet glow.
  const grains = new Uint8Array(64 * 64);
  for (let j = 0; j < grains.length; j++) grains[j] = Math.floor(Math.random() * 256);
  const noise = new THREE.DataTexture(grains, 64, 64, THREE.RedFormat);
  noise.wrapS = noise.wrapT = THREE.RepeatWrapping;
  noise.magFilter = noise.minFilter = THREE.LinearFilter;
  noise.needsUpdate = true;

  // Batch the whole field into one draw call. Each puff is a camera-facing quad.
  const count = 1536;
  const positions = new Float32Array(count * 3);
  const motion = new Float32Array(count * 3);
  const density = new Float32Array(count);
  const ages = new Float32Array(count).fill(1);
  const geometry = new THREE.InstancedBufferGeometry();
  const plane = new THREE.PlaneGeometry(1, 1);
  geometry.setIndex(plane.index);
  geometry.setAttribute('position', plane.attributes.position);
  geometry.setAttribute('uv', plane.attributes.uv);
  geometry.setAttribute('origin', new THREE.InstancedBufferAttribute(positions, 3));
  geometry.setAttribute('motion', new THREE.InstancedBufferAttribute(motion, 3));
  geometry.setAttribute('drifting', new THREE.InstancedBufferAttribute(density, 1));
  geometry.setAttribute('age', new THREE.InstancedBufferAttribute(ages, 1));
  geometry.instanceCount = count;
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, uniforms: { noiseMap: { value: noise } },
    vertexShader: `
      attribute vec3 origin;
      attribute vec3 motion;
      attribute float age;
      attribute float drifting;
      varying vec2 vUv;
      varying vec4 mist;
      void main() {
        vUv = uv;
        float seed = fract(dot(origin.xz,vec2(.791,.363)));
        float t = min(age,1.);
        float f = 1. - exp(-3.2*t);
        vec3 center = origin + motion * f;
        center.y += t * (.12 + drifting * (.35 + seed*.44));
        vec4 p = modelViewMatrix * vec4(center,1.);
        float size = (.6+.8*drifting + (1.25+1.3*drifting)*f)*(.8+.42*seed);
        p.xy += position.xy * size * vec2(1.25,.48+.32*drifting);
        mist = vec4(drifting,t,seed,smoothstep(.65,3.,-p.z));
        gl_Position = age >= 1. ? vec4(2.,2.,2.,1.) : projectionMatrix * p;
      }`,
    fragmentShader: `
      uniform sampler2D noiseMap;
      varying vec2 vUv;
      varying vec4 mist;
      void main() {
        vec2 q = (vUv-.5)*2.;
        float t = mist.y;
        vec2 flow = vec2(.042,-.036)*t;
        vec2 uv = q*.048 + mist.z + flow;
        float n = texture2D(noiseMap,uv).r*.52
                + texture2D(noiseMap,uv*2.33-flow).r*.31
                + texture2D(noiseMap,uv*5.21+flow).r*.17;
        float edge = 1.-smoothstep(.06,1.,length(q)+(.5-n)*.42);
        float fade = smoothstep(-.01,.036,t)*(1.-smoothstep(.08,1.,t));
        float alpha = edge * fade * (.28+n) * mist.w * .31*mist.x;
        vec3 color = mix(vec3(.34,.38,.47),vec3(.78,.81,.89),n);
        gl_FragColor=vec4(color,alpha);

      }`,
  });
  // The close camera sees only the first metre behind the tyres. Keep a
  // continuous turbulent wake at the contact patches between particle samples.
  const wakeMaterial = new THREE.ShaderMaterial({
    transparent:true,depthWrite:false,side:THREE.DoubleSide,
    uniforms:{noiseMap:{value:noise},time:{value:0},amount:{value:0}},
    vertexShader:`
      varying vec2 v;
      void main(){
        v=uv;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader:`
      varying vec2 v;
      uniform sampler2D noiseMap;
      uniform float time,amount;
      void main(){
        float t=v.y;
        vec2 p=vec2(v.x*.084,t*.145-time);
        float n=.6*texture2D(noiseMap,p).r+.4*texture2D(noiseMap,p*2.4+vec2(t*.1,0.)).r;
        float edge=abs(v.x-.5+.16*(n-.5));
        float shape=1.-smoothstep(.04,.42,edge);
        float opacity=shape*smoothstep(0.,.12,t)*(1.-smoothstep(.22,1.,t));
        gl_FragColor=vec4(mix(vec3(.48,.51,.58),vec3(.83,.84,.88),n),amount*opacity*(.26+.95*n));
      }`
  });
  const wakes=trails[0].sides.map(side=>{
    const surface=new THREE.PlaneGeometry(1,1,1,10);
    const points=surface.getAttribute('position');
    for(let i=0;i<points.count;i++){
      const t=surface.getAttribute('uv').getY(i);
      const offset=Math.sign(side)*(.12+1.05*t);
      points.setXYZ(i,side+offset+points.getX(i)*(.42+1.28*t),.05+.46*t,-trails[0].rear-.12-2.65*t);
    }
    surface.computeBoundingSphere();
    const wake=new THREE.Mesh(surface,wakeMaterial);
    wake.visible=false;
    models[0].group.add(wake);
    return wake;
  });
  const cloud = new THREE.Mesh(geometry, material);
  cloud.frustumCulled = false;
  scene.add(cloud);
  let next = 0;
  const here = new THREE.Vector3(), at = new THREE.Vector3();
  // One instanced draw for all wall strikes. The pause doubles as the spark clock.
  const sparks = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial({
    toneMapped: false, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
  }), models.length * 24);
  sparks.frustumCulled = false;
  const streak = new THREE.Object3D();
  const hot = new THREE.Color(0xfff6bb), amber = new THREE.Color(0xff8a20);
  for (let i = 0; i < sparks.count; i++) sparks.setColorAt(i, i % 3 ? amber : hot);
  scene.add(sparks);
  function strikes(karts: Kart[]) {
    sparks.count = 0;
    for (const k of karts) {
      if (!k.impact) continue;
      const age = KART.wallPause - k.impact;
      const size = 0.5 + k.force;
      const n = reduced.matches ? 5 : Math.ceil(16 * size);
      for (let j = 0; j < n; j++) {
        const angle = j * 2.4;
        const side = Math.sin(angle) * 7 * size;
        const back = (2 + (j * 7 % 9)) * size;
        const vx = -k.hitX * back + k.hitZ * side;
        const vz = -k.hitZ * back - k.hitX * side;
        const vy = 2 + Math.cos(angle) * 4 + 3 * size;
        const x = k.x + k.hitX * 0.94 + age * vx;
        const y = k.y + 0.55 + age * (vy - 14 * age);
        const z = k.z + k.hitZ * 0.94 + age * vz;
        streak.position.set(x, y, z);
        streak.lookAt(x + vx, y + vy - 28 * age, z + vz);
        const width = size * k.impact / KART.wallPause;
        streak.scale.set(0.055 * width, 0.055 * width, (0.24 + j % 4 * 0.11) * width);
        streak.updateMatrix();
        sparks.setMatrixAt(sparks.count++, streak.matrix);
      }
    }
    sparks.visible = sparks.count > 0;
    if (sparks.visible) sparks.instanceMatrix.needsUpdate = true;
  }
  // Wheel paths use independent segments so a jump never draws a line across the gap.
  const capacity=1536;
  const marks=new THREE.InstancedBufferGeometry();
  marks.setIndex(plane.index);
  marks.setAttribute('position',plane.attributes.position);
  const ends=new Float32Array(capacity*3), starts=new Float32Array(capacity*3);
  const born=new Float32Array(capacity).fill(-10);
  marks.setAttribute('fromWheel',new THREE.InstancedBufferAttribute(starts,3));
  marks.setAttribute('toWheel',new THREE.InstancedBufferAttribute(ends,3));
  marks.setAttribute('born',new THREE.InstancedBufferAttribute(born,1));
  marks.instanceCount=capacity;
  const rubber=new THREE.ShaderMaterial({
    uniforms:{now:{value:0}},transparent:true,depthWrite:false,side:THREE.DoubleSide,
    vertexShader:`
      attribute vec3 fromWheel,toWheel;
      attribute float born;
      uniform float now;
      varying vec2 mask;
      void main(){
        vec3 path=toWheel-fromWheel;
        vec2 axis=path.xz/max(.001,length(path.xz));
        vec3 p=fromWheel+path*(position.y+.5);
        p.xz+=vec2(axis.y,-axis.x)*position.x*.22;
        mask=vec2(position.x,1.-smoothstep(.35,2.8,now-born));
        gl_Position=mask.y<=0.?vec4(2.,2.,2.,1.):projectionMatrix*modelViewMatrix*vec4(p,1.);
      }`,
    fragmentShader:`
      varying vec2 mask;
      void main(){
        float edge=1.-smoothstep(.25,.5,abs(mask.x));
        gl_FragColor=vec4(.025,.023,.04,.56*edge*mask.y);
      }`
  });
  const tread=new THREE.Mesh(marks,rubber);
  tread.frustumCulled=false;
  scene.add(tread);
  let cursor=0;
  function clear() {
    born.fill(-10);
    marks.attributes.born.needsUpdate=true;
    tread.visible=false;
    wakes.forEach(w=>w.visible=false);
    sparks.visible = false;
    ages.fill(1);
    cloud.visible = false;
    for (const t of trails) {
      t.active = t.sliding = t.jets.visible = false;
      t.airborne = false; t.fall = t.landing = t.previousSpeed = 0;
      t.boostAge = t.carry = t.glow.opacity = t.core.opacity = 0;
    }
  }
  function update(karts: Kart[], dt: number, braking: boolean) {
    strikes(karts);
    if (!reduced.matches) clock += dt;
    const previousCursor=cursor;
    rubber.uniforms.now.value+=dt;
    let live = false;
    for (let i = 0; i < count; i++) {
      if (ages[i] >= 1) continue;
      ages[i] += dt / (reduced.matches ? 0.31 : .38 + density[i] * .56);
      live = true;
    }
    karts.forEach((k, i) => {
      const t = trails[i];
      const boost = k.boost > 0;
      t.glow.opacity = THREE.MathUtils.damp(t.glow.opacity, boost ? 1 : 0, boost ? 34 : 19, dt);
      t.core.opacity = t.glow.opacity;
      t.fire.uniforms.time.value = clock + i;
      t.fire.uniforms.intensity.value = t.glow.opacity;
      t.boostAge = boost ? t.boostAge + dt : 0;
      // A short ignition surge gives way to a sustained jet as speed builds.
      const surge = boost ? 0.72 * Math.exp(-7 * Math.max(0, t.boostAge - 0.09)) : 0;
      const length = 1.41 + Math.min(0.24, Math.abs(k.speed) * 0.006) + surge;
      for (const jet of t.flames.children) {
        const phase = clock * 18 + i + (jet.position.x > 0 ? 2.3 : 0);
        const jetLength = reduced.matches ? 1.35 + surge * .6
          : length + 0.09 * Math.sin(phase) + 0.045 * Math.sin(phase * 1.61);
        jet.scale.z = jetLength * (1 + .35 * (t.jetScale - 1));
      }
      t.jets.visible = t.glow.opacity > 0.02;
      const speed = Math.abs(k.speed);
      const yaw = models[i].group.rotation.y;
      const landed = t.airborne && !k.air;
      const hit = landed ? Math.min(1,t.fall/12) : 0;
      t.landing = landed ? hit : Math.max(0,t.landing - dt*3.6);
      t.airborne = k.air;
      t.fall = k.air ? Math.max(t.fall,-k.vy) : 0;
      const decel = (t.previousSpeed-speed)/Math.max(dt,.001);
      t.previousSpeed = speed;
      const brake = speed>6 && (i===0 ? braking && k.speed>0 : decel>21 && !k.impact);
      const sliding = !!k.drift || brake;
      const slip = Math.min(1,Math.max(0,(Math.abs(k.steer)*speed-12)/22));
      // Keep a low trail at each contact patch even at cruising speed.
      const rolling = THREE.MathUtils.smoothstep(speed,.4,3);
      const pace = THREE.MathUtils.smoothstep(speed,0,32);
      if(i===0){
        wakeMaterial.uniforms.time.value+=dt*(.12+.65*pace);
        wakeMaterial.uniforms.amount.value=rolling*(.25+.19*pace);
        for(const wake of wakes) wake.visible=!reduced.matches && !k.air && speed>.6 && k.speed>0;
      }
      const roadDust = rolling * (.36 + .14*pace + .05*slip + (boost ? .05 : 0));
      const strength = k.drift ? .81 : brake ? .64 : roadDust * (i===0 ? 1 : .44);
      const emit = !k.air && ((speed>5 && sliding) || (!reduced.matches && (speed>.6 || landed)));
      if(!emit){ t.active=t.sliding=false; t.carry=0; return; }
      here.set(k.x,k.y+.12,k.z);
      const distance=t.last.distanceTo(here);
      const start=!t.active || landed || distance>7;
      const spacing=(reduced.matches ? .62 : sliding ? .34 : .16+.08*pace)*(i===0 ? 1 : 1.65);
      const turn=yaw-t.heading;
      const delta=Math.atan2(Math.sin(turn),Math.cos(turn));
      if(!start && speed>5 && sliding && t.sliding && distance>.005 && !k.impact){
        const rear=t.rear;
        for(const side of t.sides){
          const j=cursor++%capacity;
          for(const a of [starts,ends]){
            const pos=a===starts?t.last:here;
            const angle=a===starts?t.heading:yaw;
            const fx=Math.sin(angle),fz=Math.cos(angle);
            a[j*3]=pos.x-fx*rear-fz*side;
            a[j*3+1]=pos.y-.06-THREE.MathUtils.clamp(k.vy/k.speed,-.4,.4)*rear;
            a[j*3+2]=pos.z-fz*rear+fx*side;
          }
          born[j]=rubber.uniforms.now.value;
        }
      }
      if(start) t.carry=0;
      else t.carry%=spacing;
      const span=start?0:distance;
      for(let d=start?0:spacing-t.carry;d<=span;d+=spacing){
        const f=span>0?d/span:1;
        at.lerpVectors(t.last,here,f);
        const angle=t.heading+delta*f;
        const fx=Math.sin(angle),fz=Math.cos(angle);
        for(const side of t.sides){
          const burst=landed&&!reduced.matches ? Math.ceil(hit*9) : 0;
          for(let b=0;b<=burst;b++){
            const j=next++%count;
            const out=Math.sign(side)|| (j%2?1:-1);
            const scatter=(Math.random()-.5)*.21;
            const rear=t.rear+.09+Math.random()*.16;
            positions[3*j]=at.x-fx*rear-fz*(side+scatter);
            positions[3*j+1]=at.y;
            positions[3*j+2]=at.z-fz*rear+fx*(side+scatter);
            const lateral=out*(b ? .65+Math.random()*1.3:.44+Math.random()*.65)+k.slip*.8;
            const wake=b ? (Math.random()-.5)*speed*.075
              : sliding ? Math.random()*.03*speed : -(.12+Math.random()*.23)*rolling;
            motion[3*j]=-fz*lateral+fx*wake;
            motion[3*j+1]=Math.random()*.13;
            motion[3*j+2]=fx*lateral+fz*wake;
            density[j]=(b ? .72*hit : strength)*(.8+.2*Math.random());
            ages[j]=(1-f)*dt/(.38+.56*density[j]);
            live=true;
          }
        }
      }
      t.carry=(t.carry+span)%spacing;
      t.active=true;
      t.sliding=sliding;
      t.last.copy(here);
      t.heading=yaw;
    });
    if(cursor!==previousCursor){
      for(const key of ['born','fromWheel','toWheel']) marks.attributes[key].needsUpdate=true;
    }
    tread.visible=cursor>0 && rubber.uniforms.now.value-born[(cursor-1)%capacity]<2.8;
    cloud.visible = live;
    if (live) {
      geometry.attributes.motion.needsUpdate = true;
      geometry.attributes.drifting.needsUpdate = true;
      geometry.attributes.origin.needsUpdate = true;
      geometry.attributes.age.needsUpdate = true;
    }
  }
  clear();
  return { clear, update, reduced, landing: (index:number)=>trails[index].landing };
}
