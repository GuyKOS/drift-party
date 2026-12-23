import { nitroLights } from './nitro-lights';
import * as THREE from 'three';
import type { Kart } from '../../shared/kart';

// Sample the rear axle in world space so each trail follows the last turn.
export function nitroTrails(scene: THREE.Scene) {
  const count = 48;
  const history = Array.from({ length: count }, () => ({
    centre: new THREE.Vector3(), right: new THREE.Vector3(), age: Infinity,
  }));
  const uniforms = { power: { value: 0 }, surge: { value: 0 } };
  const aura = kartAura(uniforms);
  const lights = nitroLights(uniforms);
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
    uniforms,
    vertexShader: `
      varying vec2 ribbon;
      void main() {
        ribbon = uv;
        gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: `
      uniform float power, surge;
      varying vec2 ribbon;
      void main() {
        float x = abs(2. * ribbon.x - 1.);
        float age = ribbon.y;
        float core = 1. - smoothstep(.04, .19, x);
        float glow = exp(-5. * x * x);
        float fade = (1. - smoothstep(.04, 1., age)) * smoothstep(0., .11, age + .03);
        vec3 tint = mix(vec3(.04,.82,1.), vec3(.58,.19,1.), smoothstep(.04,.62,age));
        vec3 colour = mix(tint, vec3(.92,1.,1.), core * (1. - age));
        gl_FragColor = vec4(colour, power * fade * (core * .45 + glow * (.62 + surge * .26)));
      }`,
  });
  material.forceSinglePass = true;
  const ribbons = [-1, 1].map(side => {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1, 1, count - 1), material);
    mesh.frustumCulled = mesh.visible = false;
    (mesh.geometry.attributes.position as THREE.BufferAttribute).setUsage(THREE.DynamicDrawUsage);
    (mesh.geometry.attributes.uv as THREE.BufferAttribute).setUsage(THREE.DynamicDrawUsage);
    scene.add(mesh);
    return { side, mesh };
  });
  let target: THREE.Group | undefined, age = 0, power = 0;
  const point = new THREE.Vector3();
  return (body: THREE.Group, kart: Kart, dt: number, enabled: boolean, reduced: boolean) => {
    if (body !== target || !enabled || (power > 0 && history[0].centre.distanceToSquared(body.position) > 36)) {
      for (const sample of history) sample.age = Infinity;
      target = body;
      power = age = 0;
    }
    const active = enabled && kart.boost > 0 && kart.speed > 0;
    if (active && age === 0) for (const h of history) h.age = Infinity;
    age = active ? age + dt : 0;
    power = THREE.MathUtils.damp(power, active ? 1 : 0, active ? 36 : 16, dt);
    uniforms.power.value = power;
    const surge = uniforms.surge.value = active ? Math.exp(-age * 7) : 0;
    lights(body);
    aura(body, kart.air, dt, reduced);
    for (const { mesh } of ribbons) mesh.visible = power > .015;
    if (power <= .015) { power = 0; return; }

    const [halfWidth, rear] = body.userData.rear;
    const sample = history.pop()!;
    for (const old of history) old.age += dt;
    history.unshift(sample);
    sample.age = 0;
    sample.centre.set(0, body.userData.trailHeight ?? .37, -rear - .22);
    sample.right.set(1, 0, 0);
    const chassis = body.getObjectByName('exhaust-chassis');
    if (chassis) {
      sample.centre.applyQuaternion(chassis.quaternion);
      sample.right.applyQuaternion(chassis.quaternion);
    }
    sample.centre.applyQuaternion(body.quaternion).add(body.position);
    sample.right.applyQuaternion(body.quaternion);
    const lifetime = reduced ? .084 : .115;
    for (const { mesh, side } of ribbons) {
      const { position, uv } = mesh.geometry.attributes;
      let last = history[0];
      for (let j = 0; j < count; j++) {
        const h = history[j];
        const t = Math.min(1, h.age / lifetime);
        // Stop at the lifetime boundary even when a frame spans the entire fade.
        const fraction = h.age > lifetime && last.age < lifetime ? (lifetime - last.age) / (h.age - last.age) : 0;
        if (h.age <= lifetime) last = h;
        const width = (.26 + surge * .14) * (1 - .6 * t);
        for (let edge = 0; edge < 2; edge++) {
          const offset = side * Math.max(.52, halfWidth) + (2 * edge - 1) * width;
          point.copy(last.centre);
          if (fraction > 0) point.lerp(h.centre, fraction);
          point.addScaledVector(last.right, offset);
          position.setXYZ(j * 2 + edge, point.x, point.y, point.z);
          uv.setXY(j * 2 + edge, edge, t);
        }
        if (t >= 1 || j === count - 1) {
          mesh.geometry.setDrawRange(0, j * 6);
          break;
        }
      }
      position.needsUpdate = uv.needsUpdate = true;
    }
  };
}

// Local light stays with the chassis while the rear trails stay in world space.
function kartAura(uniforms: { power: THREE.IUniform<number>; surge: THREE.IUniform<number> }) {
  const group = new THREE.Group();
  group.name = 'nitro-aura';
  const light = new THREE.Mesh(new THREE.PlaneGeometry(3.9, 4.2), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
    uniforms,
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: `
      varying vec2 vUv;
      uniform float power, surge;
      void main() {
        vec2 p = abs(vUv * 2. - 1.);
        float d = length(max(p - vec2(.29, .34), 0.));
        float glow = exp(-10. * d * d) * (1. - smoothstep(.48, .65, d));
        vec3 tint = mix(vec3(.025,.72,1.), vec3(.44,.08,1.), smoothstep(.04,.46,d));
        gl_FragColor = vec4(tint, glow * power * (.78 + .22 * surge));
      }`,
  }));
  light.rotation.x = -Math.PI / 2;
  light.position.y = .085;
  group.add(light);

  // Low, feathered side wakes separate from the bright rear trails.
  const air = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
    uniforms: { ...uniforms, time: { value: 0 }, flank: { value: 1 } },
    vertexShader: `
      uniform float flank, surge;
      varying vec2 flow;
      void main() {
        flow = uv;
        float t = uv.y;
        float x = flank + t * (1.08 + .15 * surge) + (uv.x - .5) * (.18 + .89 * t);
        float y = .32 - .13 * t + .09 * sin(t * 3.14159);
        vec3 local = vec3(x, y, .47 - t * (2.95 + .35 * surge));
        gl_Position = projectionMatrix * modelViewMatrix * vec4(local, 1.);
      }`,
    fragmentShader: `
      uniform float time, power, surge;
      varying vec2 flow;
      float wisp(float centre, float width, float phase, float rate) {
        float t = flow.y;
        float d = (flow.x - centre - .024 * sin(5. * t + phase)) / width;
        float pulse = .5 + .5 * cos(9. * t - time * rate + phase);
        return (.65 * exp(-d*d) + .35 * exp(-.13*d*d)) * (.22 + .78 * pulse * pulse);
      }
      void main() {
        float t = flow.y;
        float mist = wisp(.23,.042,2.1,1.14) + wisp(.46,.073,.1,.94)
                   + wisp(.66,.031,4.6,1.26) + wisp(.81,.047,1.3,1.04);
        float fade = smoothstep(0.,.19,t) * (1. - smoothstep(.38,1.,t));
        float edge = smoothstep(0.,.14,min(flow.x,1.-flow.x));
        gl_FragColor = vec4(.86,.94,1., power * fade * edge * (.52 + .21 * surge) * mist);
      }`,
  });
  air.forceSinglePass = true;
  const surface = new THREE.PlaneGeometry(1, 1, 1, 20);
  light.renderOrder = 4;
  for (const side of [-1, 1]) {
    const wake = new THREE.Mesh(surface, air);
    wake.scale.x = side;
    wake.frustumCulled = false;
    wake.renderOrder = 5;
    group.add(wake);
  }
  return (body: THREE.Group, airborne: boolean, dt: number, reduced: boolean) => {
    if (group.parent !== body) body.add(group);
    group.visible = uniforms.power.value > .015;
    if (!group.visible) return;
    light.visible = !airborne;
    air.uniforms.flank.value = Math.max(.72, body.userData.rear[0]) + .16;
    if (!reduced) air.uniforms.time.value += dt * 17;
  };
}
