// Is there a wall between two points? Used to muffle voices (and copied voices) heard through
// the cabin walls, doors, floor or roof. A straight line test against the collision boxes,
// cheap enough to run for every player a few times a second.
//
// Only panel-like boxes count (walls, doors, floors): nailed boards are thin in two directions
// and sound goes round them, as it does round trunks and rocks.
import { segmentBlocked } from '../collision.js';

export function isPanel(c) {
  if (!c.half) return false; // a round post or a lump
  const h = [c.half.x, c.half.y, c.half.z].sort((a, b) => b - a);
  return h[0] > 0.4 && h[1] > 0.4;
}

/** True if a wall-like collider lies on the straight line from `from` to `to`. */
export function wallBetween(world, from, to) {
  return segmentBlocked(world, from, to, isPanel);
}
