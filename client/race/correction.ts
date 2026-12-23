import type { Kart } from '../../shared/kart';

export const correction = () => ({ x: 0, y: 0, z: 0, heading: 0, slip: 0 });
type Offset = ReturnType<typeof correction>;

// Shift both interpolation endpoints by the same amount, even between render frames.
export function reconcile(previous: Kart, before: Kart, current: Kart, offset: Offset) {
  const dx = before.x - current.x, dy = before.y - current.y, dz = before.z - current.z;
  const dh = before.heading - current.heading, ds = before.slip - current.slip;
  // Large relocations (joining a race in progress) should not fly across the track.
  if (Math.hypot(offset.x + dx, offset.z + dz) > 12) {
    Object.assign(offset, correction());
    Object.assign(previous, current);
    return;
  }
  offset.x += dx;
  offset.y += dy;
  offset.z += dz;
  offset.heading += Math.atan2(Math.sin(dh), Math.cos(dh));
  offset.slip += ds;
  previous.x -= dx;
  previous.y -= dy;
  previous.z -= dz;
  previous.heading -= dh;
  previous.slip -= ds;
  previous.s += current.s - before.s;
}

// Only the rendered pose changes. Limit the extra motion from delayed packets.
export function easePose(pose: Kart, offset: Offset, dt: number) {
  const fade = Math.exp(-10 * dt);
  const distance = Math.hypot(offset.x, offset.y, offset.z);
  const move = distance ? Math.max(fade, 1 - 15 * dt / distance) : fade;
  pose.x += (offset.x *= move);
  pose.y += (offset.y *= move);
  pose.z += (offset.z *= move);
  pose.heading += (offset.heading *= fade);
  pose.slip += (offset.slip *= fade);
}
