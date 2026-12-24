// The fish out of the lake: things you can pick up, put down and store like any other.
//
// There are STOCK of them, the same ones the whole time. All but the ones somebody has caught are out of
// sight, in the lake. So every game in a room has the same list of things (level.items), and a catch is only
// one of them coming out of the water as one kind or another.
//
// Where a fish can be put (a freezer, the tray of a pulley) is up to those places: they join level.fish.places
// and are asked, whenever somebody lets go of a fish, whether they take it (see Places below).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as PS1 from '../ps1.js';
import { Grabbable } from './items.js';

export const STOCK = 16;   // fish there can be out of the lake at one time
export const LOOKS = 16;   // how many ways there are to be one kind: a bit bigger or smaller, darker or paler

/**
 * The kinds there are. size: [how thick, how high, how long] in metres, nose to tail along Z. flat: it lies on
 * its belly (a ray), all the others lie on their side.
 */
export const KINDS = [
  { id: 'mourner', name: 'the Mourner', size: [0.13, 0.22, 0.54] },
  { id: 'gullet', name: 'the Gullet', size: [0.15, 0.24, 0.6] },
  { id: 'veil', name: 'the Veil', size: [0.44, 0.08, 0.76], flat: true },
  { id: 'wick', name: 'the Wick', size: [0.2, 0.26, 0.4] },
  { id: 'choir', name: 'the Choir', size: [0.1, 0.13, 0.8] },
  { id: 'vessel', name: 'the Vessel', size: [0.14, 0.2, 0.36] },
];

const _q = new THREE.Quaternion(), _t = new THREE.Quaternion();
const UP = new THREE.Vector3(0, 1, 0), ON_SIDE = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2);

let mat = null;
/** A plain fish of this size, till the real one has been drawn. */
function standIn([w, h, l]) {
  mat ||= PS1.material({ color: 0x8a9a86 });
  const body = new THREE.SphereGeometry(0.5, 8, 6).scale(w, h, l * 0.78).translate(0, 0, -l * 0.11);
  const tail = new THREE.ConeGeometry(0.5, 1, 4).rotateX(-Math.PI / 2).scale(w * 0.2, h * 0.8, l * 0.24).translate(0, 0, l * 0.38);
  return new THREE.Mesh(mergeGeometries([body, tail]), mat);
}

export class Fish extends Grabbable {
  constructor(parent) {
    const g = new THREE.Group();
    super(g, 'fish', [[[0, 0, 0], [0.05, 0.05, 0.1]]]);
    g.visible = false;
    parent.add(g);
    this.species = -1;   // which of KINDS it is, or -1 while it's still in the lake
    this.look = -1;      // that and which way of being one, in one number (what the others are told)
    this.scale = 1;      // how big it is for one of those
    this.place = null;   // what it has been put in or on (see Places), or null
    this.landed = 0;     // when it came out of the lake: the how-manieth one it was
    this.body = null;
  }

  /** Is it out of the lake? */
  get caught() { return this.species >= 0; }

  /** Out of the water it comes, as this kind of fish (or back into it: -1). */
  become(look) {
    if (look === this.look) return;
    this.look = look;
    this.species = look < 0 ? -1 : Math.floor(look / LOOKS) % KINDS.length;
    if (this.body) this.object.remove(this.body);
    this.body = null;
    if (!this.caught) return;
    const { size, flat } = KINDS[this.species], [w, h, l] = size, scale = this.scale = 0.86 + 0.14 * ((look % LOOKS) / (LOOKS - 1));
    this.body = standIn(size);
    this.body.scale.setScalar(scale);
    this.object.add(this.body);
    this.boxes = [[[0, 0, 0], [w * scale / 2, h * scale / 2, l * scale / 2]]];
    this.feel = [-0.4, 0, 0.4].map((z) => [0, 0, z * l * scale]);
    this.side.set(flat ? 0 : 1, flat ? 1 : 0, 0);
    this.restHeight = (flat ? h : w) * scale / 2;
  }

  /** Lay it down here the way it lies, its nose towards `yaw` (0: -Z). on: what's under its middle. */
  layAt(on, yaw = 0) {
    const o = this.object;
    o.quaternion.setFromAxisAngle(UP, yaw);
    if (!KINDS[this.species]?.flat) o.quaternion.multiply(ON_SIDE);
    o.position.copy(on);
    o.position.y += this.restHeight;
    this.velocity.set(0, 0, 0);
    this.resting = true;
  }
}

/**
 * All of them: level.fish.
 *
 * Places. Anything in level.fish.places is an object with
 *   take(fish, mine)  somebody has just let go of this one. Is it at a free spot of yours? Then put it there
 *                (fish.layAt, or its object's position and quaternion, and resting = true) and return true.
 *                It's asked on the host's game, and on that of whoever let go of it (mine: it was in your own
 *                hands. On a keyboard it hangs in front of your face, so standing near is near enough).
 *   keeps        true: a fish in here is still there in the morning
 * and fish.place says where one is until somebody picks it up again. The host may move one that's in a place
 * about as it likes: everyone sees it go.
 */
export class FishStock {
  constructor(level) {
    this.level = level;
    this.all = Array.from({ length: STOCK }, () => new Fish(level.group));
    this.places = [];
    this.count = 0;
  }

  /**
   * One comes out of the lake (the host's game). Which kind; or null if there are too many about already, and
   * somebody has a use for every one of them. (Of those just lying about, the oldest is gone then.)
   */
  land(species, look = Math.floor(Math.random() * LOOKS)) {
    if (this.all.every((f) => f.caught)) {
      const [old] = this.all.filter((f) => !f.heldBy && !f.place).sort((a, b) => a.landed - b.landed);
      if (old) this.eat(old);
    }
    const fish = this.all.find((f) => !f.caught);
    if (!fish) return null;
    fish.landed = ++this.count;
    fish.become(species * LOOKS + look % LOOKS);
    fish.object.visible = true;
    fish.velocity.set(0, 0, 0);
    fish.resting = true;
    fish.place = null;
    return fish;
  }

  /** Nothing is left of it: eaten, or rotted away, or gone back where it came from (the host's game). */
  eat(fish) {
    if (!fish.caught) return;
    const { player } = this.level.ctx;
    for (const h of player.hands) if (h.held === fish) h.held = null;
    if (player.desktopHeld === fish) player.desktopHeld = null;
    fish.heldBy = fish.place = null;
    fish.object.visible = false;
    fish.become(-1);
  }

  /** Somebody has let go of it: is there a place that takes it? If not, it drops. */
  putDown(fish, mine = true) {
    fish.place = this.places.find((p) => p.take(fish, mine)) ?? null;
    return !!fish.place;
  }

  /** Every frame, whoever's game it is. */
  update() {
    for (const f of this.all) if (f.heldBy) f.place = null;
  }

  /** A new day: what isn't in a place that keeps it has gone off. */
  morning() {
    for (const f of this.all) if (f.caught && !f.heldBy && !f.place?.keeps) this.eat(f);
  }

  /** What the others have to know: the look of each one that's been caught. */
  get looks() {
    const list = this.all.map((f) => f.look);
    while (list.length && list[list.length - 1] < 0) list.pop();
    return list;
  }
  set looks(list) { this.all.forEach((f, i) => f.become(Number.isInteger(list[i]) && list[i] >= 0 && list[i] < KINDS.length * LOOKS ? list[i] : -1)); }
}
