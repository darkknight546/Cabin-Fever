// Every mesh is a drawing job of its own, however little of it there is to see, and a headset only gets through
// so many a frame. So what you couldn't make out from where you are isn't drawn: what's lost in the fog or in the
// mist on the lake, specks far off, and what's in the house once you're well away from it.
//
// Not by way of `visible`, which the game itself switches on and off: what's left out is on no render layer.
import * as THREE from 'three';
import * as PS1 from '../ps1.js';

const EVERY = 10;         // frames between two looks round...
const JUMP = 1.5;         // ...but if you're suddenly this many metres further on, right away
const SPECK = 0.003;      // too small to see: less than this many metres from its middle out, for every metre that it's away
const SPARK = 0.0006;     // and if it shines by itself
const SHOWS = 0.008;      // as much of a thing as has to come through the mist
const AWAY = 25;          // metres from the house that nothing in it can be made out any more, through a door or a window
const FURNITURE = 3;      // what's bigger than this, from its middle out, is the house itself

const _c = new THREE.Vector3(), _n = new THREE.Vector3();

export class Unseen {
  /**
   * root: everything under it is looked at. house: how far it goes from the middle of the world, [x, z], as measured
   * inside. lake: the group with everything on the lake, which there's a lantern to show, through a good deal of mist.
   */
  constructor(root, house, lake = null) {
    this.root = root;
    this.house = house;
    this.lake = lake;
    this.out = new Set();   // what's left out just now
    this.wait = 0;
    this.from = null;       // where you were at the last look
  }

  /** Just before each frame is drawn. eye: where your head is; fogFar: nothing shows through the fog from there on. */
  draw(eye, fogFar) {
    if (this.wait-- > 0 && this.from.distanceToSquared(eye) < JUMP * JUMP) return;
    this.wait = EVERY;
    if (!this.from) this.root.updateMatrixWorld(); // (nothing has been drawn yet)
    (this.from ||= new THREE.Vector3()).copy(eye);
    const [x, z] = this.house;
    this.inside = Math.abs(eye.x) < x && Math.abs(eye.z) < z;
    this.away = Math.hypot(Math.max(0, Math.abs(eye.x) - x), Math.max(0, Math.abs(eye.z) - z)) > AWAY;
    this._look(this.root, eye, fogFar);
  }

  _look(o, eye, fogFar) {
    if (!o.visible || o.isBone) return;
    if (o === this.lake) fogFar = Infinity;
    // (The woods see to their own. What has a skin moves about in it.)
    if (o.isMesh && !o.isInstancedMesh && !o.isSkinnedMesh && o.frustumCulled && (o.layers.mask === 1 || this.out.has(o))) {
      const seen = this._seen(o, eye, fogFar);
      if (seen === this.out.has(o)) {
        o.layers.mask = seen ? 1 : 0;
        if (seen) this.out.delete(o); else this.out.add(o);
      }
    }
    for (const c of o.children) this._look(c, eye, fogFar);
  }

  _seen(o, eye, fogFar) {
    const g = o.geometry;
    if (!g.boundingSphere) g.computeBoundingSphere();
    const r = g.boundingSphere.radius * o.matrixWorld.getMaxScaleOnAxis(), at = _c.copy(g.boundingSphere.center).applyMatrix4(o.matrixWorld);
    const far = at.distanceTo(eye), shines = o.material.fog === false || o.material.isMeshBasicMaterial;
    if (r < far * (shines ? SPARK : SPECK)) return false;
    if (r < FURNITURE && Math.abs(at.x) < this.house[0] && Math.abs(at.z) < this.house[1] && (this.away || (at.y + r < 0 && !this.inside))) return false;
    if (far <= r || o.material.fog === false || fogFar === Infinity) return true;
    return far - r < fogFar && PS1.throughMist(eye, _n.copy(eye).lerp(at, (far - r) / far)) > SHOWS;
  }
}
