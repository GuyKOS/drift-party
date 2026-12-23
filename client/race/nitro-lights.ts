import * as THREE from 'three';

// Normalized wheel face with a curved lip over the outer shoulder of the tyre.
function rimGeometry(club = false) {
  const g = new THREE.PlaneGeometry(1, 1, 64, 20);
  const { position, uv } = g.attributes;
  for (let i = 0; i < position.count; i++) {
    const a = uv.getX(i) * Math.PI * 2;
    const r = Math.min(1.018, uv.getY(i) * 1.2);
    // The Club hub protrudes well beyond the recessed tyre shoulder.
    const x = club ? 1.02 - .16 * Math.min(1, r * 5) - .21 * THREE.MathUtils.smoothstep(r, .63, .9)
      - 2 * Math.max(0, uv.getY(i) - .85) : 1.045 - Math.max(0, uv.getY(i) - .85) * 3;
    position.setXYZ(i, x, Math.cos(a) * r, Math.sin(a) * r);
  }
  return g;
}

export function nitroLights(uniforms: { power: THREE.IUniform<number>; surge: THREE.IUniform<number> }) {
  const geometry = rimGeometry();
  const clubGeometry = rimGeometry(true);
  const base = {
    transparent: true, depthWrite: false, toneMapped: false, side: THREE.DoubleSide,
    uniforms,
    vertexShader: `
      varying float facing;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec3 eye = isOrthographic ? vec3(0.,0.,1.) : normalize(-modelViewMatrix[3].xyz);
        facing = dot(normalize(normalMatrix[0]), eye);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
      }`,
  };
  const rim = new THREE.ShaderMaterial({
    ...base,
    fragmentShader: `
      varying float facing;
      varying vec2 vUv;
      uniform float power, surge;
      void main() {
        float r = vUv.y;
        float ring = exp(-pow(abs(r-.64)*15.,2.));
        float band = exp(-pow(abs(r-.885)*24.,2.));
        float spokes = .5 + .5*cos(31.41593*vUv.x);
        float disc = (1.-smoothstep(.46,.74,r))*(.37+.32*spokes);
        float hub = 1.-smoothstep(.06,.22,r);
        vec3 tint = mix(vec3(.24,.42,1.),vec3(.65,.16,1.), max(hub,smoothstep(.65,.87,r)));
        tint = mix(tint,vec3(.84,1.,1.),clamp(ring+.85*band+.58*disc,0.,1.));
        float alpha = min(1.,ring+band+disc+hub+.26)*(1.-smoothstep(.91,1.,r));
        gl_FragColor = vec4(tint,alpha*power*smoothstep(.06,.32,facing));
      }`,
  });
  rim.forceSinglePass = true;
  const lens = new THREE.ShaderMaterial({
    ...base, blending: THREE.AdditiveBlending,
    fragmentShader: `
      varying float facing;
      varying vec2 vUv;
      uniform float power, surge;
      void main() {
        vec2 p = abs(vUv*2.-1.);
        float core = exp(-dot(p,p)*12.);
        float flare = exp(-p.y*18.-p.x*3.);
        float halo = exp(-dot(p,p)*3.);
        gl_FragColor = vec4(mix(vec3(.08,.4,1.),vec3(.8,1.,1.),core),
          power*min(1.,core+flare+.55*halo)*(1.-smoothstep(.84,1.,max(p.x,p.y))));
      }`,
  });
  lens.forceSinglePass = true;
  const plane = new THREE.PlaneGeometry(.65,.22);
  const fixtures: THREE.Mesh[] = [];
  let owner: THREE.Group | undefined;
  return (body: THREE.Group) => {
    if (owner !== body) {
      for (const mesh of fixtures) mesh.removeFromParent();
      fixtures.length = 0;
      owner = body;
      const wheels: THREE.Object3D[] = [];
      body.traverse(node => { if (node.userData.rim) wheels.push(node); });
      for (const wheel of wheels) {
        const { radius, offset, club } = wheel.userData.rim;
        const mesh = new THREE.Mesh(club ? clubGeometry : geometry, rim);
        mesh.scale.set(offset, radius, radius);
        mesh.renderOrder = 6;
        wheel.add(mesh);
        fixtures.push(mesh);
      }
      for (const side of [-1,1]) {
        const lamp = new THREE.Mesh(plane, lens);
        lamp.position.set(side * (body.userData.lampX ?? .27),body.userData.lampY ?? .36,body.userData.lampZ ?? 1.23);
        lamp.rotation.z = side * .15;
        lamp.renderOrder = 6;
        (body.getObjectByName('exhaust-chassis') ?? body).add(lamp);
        fixtures.push(lamp);
      }
    }
    for (const mesh of fixtures) mesh.visible = uniforms.power.value > .015;
  };
}
