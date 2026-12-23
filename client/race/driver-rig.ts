import { Group, Mesh, MeshStandardMaterial, Object3D, Quaternion, Vector3 } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { drivers } from '../../shared/looks';
import { clone } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

// Club1913RS, FangRS, AzureOpen and CrimsonRS share cockpit dimensions and Z-up wheel bones.
export const usesSportRig = (vehicle: number) => vehicle === 4 || vehicle === 5 || vehicle === 8 || vehicle === 9;
export const SPORT_SCALE = .625 * .95;
export const SPORT_LIFT = .032;

const sportControls = [SPORT_LIFT + .939 * SPORT_SCALE, .205 * SPORT_SCALE, 28 * Math.PI / 180, .52];
const sportSeat: [number, number] = [SPORT_LIFT + .659 * SPORT_SCALE, -.208 * SPORT_SCALE];
// Steering hub height, depth, tilt and lock in chassis space.
export const controls: Record<number, number[]> = {
  0: [.671,.291,.65,.56],
  4: sportControls,
  5: sportControls,
  6: [.558,.229,.65,.56],
  8: sportControls, 9: sportControls,
};

// Cushion height under the hips and the centre of the seated pelvis.
const seats: Record<number, [number, number]> = {
  8: sportSeat, 9: sportSeat,
  0: [.263,-.133], 4: sportSeat, 5: sportSeat, 6: [.272,-.144],
};
export const figures: Object3D[] = [];

export async function loadDrivers(loader: GLTFLoader) {

  await Promise.all(drivers.map(async (name, i) => {
    const { scene } = await loader.loadAsync(new URL(`../assets/garage/${name}.glb`, import.meta.url).href);
    scene.traverse(node => { if ((node as Mesh).isMesh) node.castShadow = true; });
    figures[i] = scene;
  }));
}

// Radius at the centre of each rim, measured in the tilted steering plane.
const rimRadius: Record<number, number> = { 0: .202, 4: .15, 5: .15, 6: .188, 8: .15, 9: .15 };
const leather = new MeshStandardMaterial({ color: 0xffffff, roughness: .72 });
// Share one geometry across both hands and every racer.
const gloveShape = mergeGeometries([
  new RoundedBoxGeometry(.136, .118, .128, 2, .045),
  new RoundedBoxGeometry(.052, .076, .088, 2, .025).rotateZ(-.42).translate(-.055, -.022, .006),
  new RoundedBoxGeometry(.109, .098, .057, 2, .021).translate(.014, -.038, -.059),
]);

export function rigDriver(driver: number, vehicle: number) {
  const rider = new Group();
  const figure = clone(figures[driver]);
  rider.add(figure);
  const [y,z,tilt] = controls[vehicle];
  const [seat, depth] = seats[vehicle];
  // Extending the legs rotates the underside of the suit up relative to the hip bone.
  const clearance = .058;
  // Keep the helmet near grid height on the higher seat, scaling about the contact patch.
  const size = usesSportRig(vehicle) ? .83 : 1;
  figure.scale.setScalar(size);
  figure.position.set(0, seat + (clearance - .76) * size, depth + .14 * size);
  // Extend the legs into the low kart footwells instead of hanging through the floor.
  for (const side of ['L','R']) {
    const thigh = figure.getObjectByName('Thigh_' + side)!;
    thigh.quaternion.premultiply(new Quaternion().setFromAxisAngle(new Vector3(1,0,0), -.69));
  }
  rider.updateMatrixWorld(true);
  const chest = figure.getObjectByName('Chest')!;
  const chestRest = chest.position.clone();
  const shift = new Vector3();
  const head = figure.getObjectByName('Head')!;
  const neck = figure.getObjectByName('Neck')!;
  const neckRest = neck.quaternion.clone();
  const neckY = neck.position.y;
  const base = head.quaternion.clone();
  const axis = new Vector3(0,-Math.sin(tilt),Math.cos(tilt));
  const hands = ['L','R'].map(side => {
    const hand = figure.getObjectByName('Hand_' + side)!;
    const arm = hand.parent!, upper = arm.parent!;
    const shoulder = upper.getWorldPosition(new Vector3());
    const elbow = arm.getWorldPosition(new Vector3());
    const wrist = hand.getWorldPosition(new Vector3());
    const restShoulder = shoulder.clone();
    const a = shoulder.distanceTo(elbow), b = elbow.distanceTo(wrist);
    const upperRest = upper.getWorldQuaternion(new Quaternion());
    const lowerRest = arm.getWorldQuaternion(new Quaternion());
    const parentInverse = upper.parent!.getWorldQuaternion(new Quaternion()).invert();
    const upperDir = elbow.clone().sub(shoulder).normalize();
    const lowerDir = wrist.clone().sub(elbow).normalize();
    const pivot = new Group();
    rider.add(pivot);
    pivot.attach(hand);
    pivot.position.set(0,y,z);
    const sign = side === 'L' ? 1 : -1;
    // The original finger bones remain bound to the skin inside the closed glove.
    hand.scale.setScalar(.001);
    const grip = new Mesh(gloveShape, leather);
    grip.scale.set(sign * size, size, size);
    grip.castShadow = true;
    const wheelTilt = new Quaternion().setFromAxisAngle(new Vector3(1,0,0), tilt);
    const x = .09 * size;
    const height = Math.sqrt(rimRadius[vehicle] ** 2 - x ** 2);
    grip.position.set(sign * x, height, 0).applyQuaternion(wheelTilt);
    grip.quaternion.copy(wheelTilt);
    grip.rotateZ(-sign * .42);
    pivot.add(grip);
    hand.position.copy(grip.position).add(new Vector3(sign * .032, -.018, -.078).multiplyScalar(size));
    const upperScale = upper.scale.clone();

    // Solve the two arm segments in chassis space. The elbow bends down and out.
    const reach = new Vector3(), pole = new Vector3(), joint = new Vector3();
    const upperPose = new Quaternion(), lowerPose = new Quaternion();
    return (angle: number) => {
      pivot.setRotationFromAxisAngle(axis, angle);
      wrist.copy(hand.position).applyQuaternion(pivot.quaternion).add(pivot.position);
      shoulder.copy(restShoulder).addScaledVector(shift, size);
      reach.subVectors(wrist, shoulder);
      // Keep the sleeve connected to the cuff at the far side of a turn.
      const distance = reach.length();
      const stretch = Math.max(1, distance / ((a + b) * .985));
      upper.scale.copy(upperScale).multiplyScalar(stretch);
      const length = a * stretch;
      reach.normalize();
      const along = (length*length - (b*stretch)**2 + distance*distance) / (2*distance);
      pole.set(sign * .55,-1,-.35);
      pole.addScaledVector(reach,-pole.dot(reach)).normalize();
      joint.copy(reach).multiplyScalar(along).addScaledVector(pole, Math.sqrt(Math.max(0,length*length-along*along)));
      upperPose.setFromUnitVectors(upperDir, joint.normalize()).multiply(upperRest);
      joint.multiplyScalar(length).add(shoulder);
      lowerPose.setFromUnitVectors(lowerDir, reach.subVectors(wrist,joint).normalize()).multiply(lowerRest);
      upper.quaternion.copy(parentInverse).multiply(upperPose);
      arm.quaternion.copy(upperPose).invert().multiply(lowerPose);
    };
  });
  for (const move of hands) move(0);
  return { rider, turn(angle: number, lean: number, tuck: number, kick: number) {
    shift.set(0, .045 * kick, -.048 * kick);
    chest.position.copy(chestRest).add(shift);
    neck.position.y = neckY + Math.max(0, kick) * .022;
    neck.quaternion.copy(neckRest);
    neck.rotateX(-.19 * kick);
    head.quaternion.copy(base);
    head.rotateZ(lean * .14);
    head.rotateX(tuck * .09 - .34 * kick);
    for (const move of hands) move(angle);
  }};
}
