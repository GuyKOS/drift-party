import * as THREE from 'three';

// Axle measurements in metres on the normalized garage meshes, before display scaling.
// [half track, longitudinal centre, rolling radius, tyre width]
const axles = [
  [],
  [[0.524, -0.50, 0.271, 0.278], [0.537, 0.74, 0.259, 0.259]],
  [[0, -0.702, 0.311, 0.185], [0, 0.792, 0.286, 0.187]],
  [[0.678, -0.688, 0.393, 0.486], [0.615, 0.702, 0.344, 0.38]],
  [], // 4: the 1913 kart rolls its own wheels (see drive1913 in garage.ts)
];

function texture(draw: (ctx: CanvasRenderingContext2D) => void) {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

const tread = new THREE.MeshStandardMaterial({
  roughness: 0.88,
  map: texture(c => {
    c.fillStyle = '#21212a';
    c.fillRect(0, 0, 512, 512);
    for (let i = -1; i < 16; i++) {
      const x = i * 32;
      for (const offset of [0, 5]) {
        c.strokeStyle = offset ? '#0a0b11' : '#454650';
        c.lineWidth = offset ? 5 : 3;
        c.beginPath();
        c.moveTo(x + offset, 0);
        c.lineTo(x + 13 + offset, 256);
        c.lineTo(x + offset, 512);
        c.stroke();
      }
    }
    c.fillStyle = '#888991';
    c.fillRect(65, 25, 8, 105);
    c.fillRect(321, 382, 8, 105);
  }),
});

function hub(accent: string) {
  return new THREE.MeshStandardMaterial({
    roughness: 0.52, metalness: 0.16,
    map: texture(c => {
      c.translate(256, 256);
      function disc(radius: number, color: string) {
        c.fillStyle = color;
        c.beginPath();
        c.arc(0, 0, radius, 0, Math.PI * 2);
        c.fill();
      }
      disc(365, '#16171d');
      disc(216, '#292930');
      disc(209, '#19191e');
      disc(169, '#d5d6db');
      disc(158, '#838894');
      disc(138, '#222630');
      for (let i = 0; i < 6; i++) {
        c.rotate(Math.PI / 3);
        c.fillStyle = '#c5c9cf';
        c.fillRect(-17, 28, 34, 120);
        c.fillStyle = '#f6f6fe';
        c.fillRect(-16, 28, 6, 120);
      }
      disc(66, '#575962');
      disc(56, accent);
      disc(23, '#262635');
      c.fillStyle = accent;
      c.fillRect(-13, -233, 26, 40);
    }),
  });
}

const rims = ['#ffce54', '#eb4537', '#61c7fc', '#ffad32'].map(hub);
const unit = new THREE.CylinderGeometry(1, 1, 1, 48).rotateZ(Math.PI / 2);

// The Flame Rider tyres share vertices with the body. Turn the tyre surface
// under the rolling shells too, fading out at the axle and fender seams.
const steeringLock = 0.38;
function steerMouldedTyres(body: THREE.Mesh) {
  const g = body.geometry;
  if (!g.morphAttributes.position) {
    const p = g.getAttribute('position');
    const [track, z, radius] = axles[1][1];
    g.morphTargetsRelative = true;
    g.morphAttributes.position = [-steeringLock, steeringLock].map(angle => {
      const delta = new THREE.Float32BufferAttribute(new Float32Array(p.count * 3), 3);
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), dx = x - Math.sign(x) * track, dz = p.getZ(i) - z;
        const distance = Math.hypot(p.getY(i) - radius, dz);
        const weight = THREE.MathUtils.smoothstep(Math.abs(x), 0.36, 0.43)
          * (1 - THREE.MathUtils.smoothstep(distance, radius, radius + 0.045));
        const s = Math.sin(angle * weight), c = Math.cos(angle * weight) - 1;
        delta.setXYZ(i, dx * c + dz * s, 0, dz * c - dx * s);
      }
      return delta;
    });
    g.computeBoundingSphere();
  }
  body.updateMorphTargets();
  return body;
}

/** Fused exports have no axle nodes. Fit rolling tyre and hub shells over the
 * moulded wheels so forks, body panels and their shared seams remain intact. */
export function rollingWheels(frame: THREE.Group, vehicle: number, body?: THREE.Mesh) {
  const tyres = vehicle === 1 && body ? steerMouldedTyres(body) : undefined;
  const wheels: THREE.Mesh[] = [];
  for (const [track, z, radius, width] of axles[vehicle]) {
    for (const x of track ? [-track, track] : [0]) {
      const mesh = new THREE.Mesh(unit, [tread, rims[vehicle], rims[vehicle]]);
      mesh.name = z > 0 ? 'front-wheel' : 'rear-wheel';
      mesh.rotation.order = 'YXZ';
      mesh.position.set(x, radius, z);
      mesh.scale.set(width, radius, radius);
      mesh.userData.rim = { radius: 1, offset: Math.sign(x) * .5 };
      mesh.castShadow = true;
      frame.add(mesh);
      wheels.push(mesh);
    }
  }
  return (dt: number, speed: number, steer: number) => {
    if (tyres) {
      tyres.morphTargetInfluences![0] = Math.max(0, steer);
      tyres.morphTargetInfluences![1] = Math.max(0, -steer);
    }
    for (const wheel of wheels) {
      if (wheel.position.z > 0) wheel.rotation.y = -steer * steeringLock;
      const radius = wheel.scale.y * frame.scale.y;
      wheel.rotation.x = (wheel.rotation.x + speed * dt / radius) % (2 * Math.PI);
    }
  };
}
