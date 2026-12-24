// A thin column of smoke or steam: a few soft puffs that rise, drift off, spread and thin out, always
// turned to whoever's looking. The light it's in is the light it's seen by, so in the dark there's hardly any.
import * as THREE from 'three';
import * as PS1 from '../ps1.js';
import { dotTexture } from './fire.js';

const PUFFS = 7;
const CORNERS = [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]];
const _right = new THREE.Vector3(), _up = new THREE.Vector3(), _to = new THREE.Vector3(), _p = new THREE.Vector3();
let puff = null;

export class Smoke {
  /**
   * @param parent  what it's in
   * @param at      where it comes from (world)
   * @param o       {color, size: metres across once it has spread, rise: metres a second, drift: [x, z] metres a second, thick: 0 to 1}
   */
  constructor(parent, at, { color = 0x808080, size = 0.5, rise = 0.7, drift = [0.2, 0], thick = 0.5, lasts = 3.4 } = {}) {
    Object.assign(this, { at, size, rise, drift, thick, lasts });
    this.amount = 0;  // how much of it there is just now, 0 to 1
    const g = this.geometry = new THREE.BufferGeometry(), n = PUFFS * 4, index = [];
    for (let i = 0; i < PUFFS; i++) index.push(...[0, 1, 2, 0, 2, 3].map((k) => k + i * 4));
    this.place = new Float32Array(n * 3);
    this.tint = new Float32Array(n * 4).fill(1);
    g.setAttribute('position', new THREE.BufferAttribute(this.place, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(this.tint, 4).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(Array.from({ length: n }, () => [0, 1, 0]).flat(), 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(Array.from({ length: PUFFS }, () => CORNERS.map(([x, y]) => [x + 0.5, y + 0.5])).flat(2), 2));
    g.setIndex(index);
    g.boundingSphere = new THREE.Sphere(at.clone().setY(at.y + rise * lasts / 2), rise * lasts / 2 + size * 2);
    puff ||= dotTexture('rgba(255,255,255,1)', 'rgba(255,255,255,0)');
    this.mesh = new THREE.Mesh(g, PS1.material({ map: puff, color, vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, snapScale: 0, warpScale: 0 }));
    this.mesh.renderOrder = 2;
    this.mesh.visible = false;
    parent.add(this.mesh);
    this.puffs = Array.from({ length: PUFFS }, (_, i) => ({ t: i / PUFFS, turn: i * 2.4 }));
  }

  /** amount: how much of it there should be, 0 to 1. */
  update(dt, eye, amount) {
    this.amount += (amount - this.amount) * Math.min(1, dt * 1.2);
    this.mesh.visible = this.amount > 0.02;
    if (!this.mesh.visible) return;
    this.puffs.forEach((p, i) => {
      if ((p.t += dt / this.lasts) > 1) { p.t -= 1; p.turn += 2.1; }
      const u = p.t, wander = 0.12 * this.size * u;
      _p.set(this.drift[0] * u * u * this.lasts + wander * Math.sin(p.turn + u * 5), this.rise * u * this.lasts * (1 - 0.25 * u), this.drift[1] * u * u * this.lasts + wander * Math.cos(p.turn + u * 4)).add(this.at);
      _to.subVectors(eye, _p).normalize();
      _right.set(_to.z, 0, -_to.x).normalize();
      _up.crossVectors(_to, _right);
      const wide = this.size * (0.22 + 0.78 * u), c = Math.cos(p.turn + u), s = Math.sin(p.turn + u);
      const shown = this.thick * this.amount * Math.min(1, u * 9) * (1 - u) ** 1.3;
      CORNERS.forEach(([x, y], k) => {
        const j = i * 4 + k, a = (x * c - y * s) * wide, b = (x * s + y * c) * wide;
        this.place.set([_p.x + _right.x * a + _up.x * b, _p.y + _right.y * a + _up.y * b, _p.z + _right.z * a + _up.z * b], j * 3);
        this.tint[j * 4 + 3] = shown;
      });
    });
    this.geometry.attributes.position.needsUpdate = this.geometry.attributes.color.needsUpdate = true;
  }
}
