// A campfire: flickering flames (an animated flipbook on a few camera-facing sprites), rising
// embers, a little smoke, a warm light that breathes, and a flare when something is thrown in.
// Everything here is cheap: 3 flame sprites, one Points cloud, 5 smoke sprites, one light.
import * as THREE from 'three';
import * as PS1 from '../ps1.js';

const FRAMES = 4; // the flipbook is FRAMES x FRAMES

/** Stand-in flame flipbook drawn on a canvas, used until (or unless) the art thread's camp/Flame.png loads. */
function canvasFlipbook() {
  const size = 64, c = document.createElement('canvas');
  c.width = c.height = size * FRAMES;
  const g = c.getContext('2d');
  g.fillStyle = '#000'; g.fillRect(0, 0, c.width, c.height);
  let s = 7;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for (let f = 0; f < FRAMES * FRAMES; f++) {
    const ox = (f % FRAMES) * size, oy = Math.floor(f / FRAMES) * size;
    // A few overlapping tongues, each a soft teardrop, white-yellow core to deep orange.
    for (let k = 0; k < 4; k++) {
      const w = size * (0.22 + rnd() * 0.16), h = size * (0.5 + rnd() * 0.4);
      const x = ox + size / 2 + (rnd() - 0.5) * size * 0.3, y = oy + size * 0.98;
      const grad = g.createRadialGradient(x, y - h * 0.25, 1, x, y - h * 0.35, h * 0.75);
      grad.addColorStop(0, 'rgba(255,240,190,0.95)');
      grad.addColorStop(0.35, 'rgba(255,170,60,0.75)');
      grad.addColorStop(0.75, 'rgba(200,60,10,0.35)');
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = grad;
      g.beginPath();
      g.moveTo(x - w / 2, y);
      g.quadraticCurveTo(x - w * 0.6, y - h * 0.55, x + (rnd() - 0.5) * w * 0.6, y - h);
      g.quadraticCurveTo(x + w * 0.6, y - h * 0.55, x + w / 2, y);
      g.closePath();
      g.globalCompositeOperation = 'lighter';
      g.fill();
      g.globalCompositeOperation = 'source-over';
    }
  }
  return new THREE.CanvasTexture(c);
}

export function dotTexture(inner, outer) {
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(16, 16, 0, 16, 16, 16);
  grad.addColorStop(0, inner); grad.addColorStop(1, outer);
  g.fillStyle = grad; g.fillRect(0, 0, 32, 32);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const loader = new THREE.TextureLoader();

export class Campfire {
  /**
   * @param {THREE.Object3D} parent
   * @param {THREE.Vector3} position  centre of the fire pit, on the ground
   */
  constructor(parent, position, { scale = 1, light = true } = {}) {
    this.position = position.clone();
    this.group = new THREE.Group();
    this.group.position.copy(position);
    parent.add(this.group);
    this.scale = scale;
    this.time = Math.random() * 10;
    this.boost = 0;       // 0..1, a flare after something is thrown in
    this.dim = 0;         // 0..1, smothered

    // Flames: the art thread's flipbook if it's there, else the canvas one.
    const book = PS1.texture(canvasFlipbook());
    book.magFilter = THREE.LinearFilter; book.minFilter = THREE.LinearFilter; book.generateMipmaps = false;
    loader.load('assets/textures/camp/Flame.png', (t) => {
      book.image = t.image; book.needsUpdate = true;
    }, undefined, () => {});
    this.flames = [];
    const layout = [[0, 0.95, 0, 0.9], [-0.15, 0.68, 0.06, 0.55], [0.16, 0.72, -0.07, 0.6]];
    layout.forEach(([x, h, z, a], i) => {
      const map = book.clone();
      map.repeat.set(1 / FRAMES, 1 / FRAMES);
      const m = new THREE.SpriteMaterial({ map, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, color: new THREE.Color(0.78, 0.6, 0.45), fog: false });
      const s = new THREE.Sprite(m);
      s.center.set(0.5, 0.04); // stands on the embers
      s.position.set(x * scale, 0.06, z * scale);
      this.group.add(s);
      this.flames.push({ sprite: s, map, base: h * scale, width: h * 0.62 * scale, alpha: a, frame: i * 5, rate: 11 + i * 2.5 });
    });

    // Glowing coal bed.
    const coals = new THREE.Mesh(new THREE.CircleGeometry(0.42 * scale, 12).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ map: dotTexture('rgba(255,150,60,1)', 'rgba(60,8,0,0)'), blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, fog: false }));
    coals.position.y = 0.07;
    this.group.add(coals);
    this.coals = coals;

    // Embers.
    const N = 56;
    this.embers = { n: N, pos: new Float32Array(N * 3), col: new Float32Array(N * 3), vel: new Float32Array(N * 3), life: new Float32Array(N), max: new Float32Array(N) };
    for (let i = 0; i < N; i++) this._spawnEmber(i, Math.random());
    const eg = new THREE.BufferGeometry();
    eg.setAttribute('position', new THREE.BufferAttribute(this.embers.pos, 3));
    eg.setAttribute('color', new THREE.BufferAttribute(this.embers.col, 3));
    this.emberPoints = new THREE.Points(eg, new THREE.PointsMaterial({
      size: 0.045 * scale, map: dotTexture('rgba(255,255,255,1)', 'rgba(255,255,255,0)'), vertexColors: true,
      blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, fog: false,
    }));
    this.emberPoints.frustumCulled = false;
    this.group.add(this.emberPoints);

    // Smoke.
    this.smoke = [];
    const puff = dotTexture('rgba(150,150,150,0.55)', 'rgba(120,120,120,0)');
    for (let i = 0; i < 5; i++) {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: puff, transparent: true, depthWrite: false, opacity: 0, color: 0x8a8a8a }));
      this.group.add(s);
      this.smoke.push({ sprite: s, t: i / 5 });
    }

    // Light.
    if (light) {
      this.light = new THREE.PointLight(0xff8338, 2.6, 15 * scale, 1.5);
      this.light.position.set(0, 0.7 * scale, 0);
      this.group.add(this.light);
      this.baseLight = 2.6;
      // A weaker one above the flames: the main light sits inside the teepee, so without this
      // the outsides of the logs and stones would be black.
      this.topLight = new THREE.PointLight(0xff9a52, 0.8, 5 * scale, 1.8);
      this.topLight.position.set(0, 1.25 * scale, 0);
      this.group.add(this.topLight);
    }
  }

  get worldPosition() { return this.position; }

  _spawnEmber(i, age = 0) {
    const e = this.embers, k = i * 3, s = this.scale;
    const a = Math.random() * Math.PI * 2, r = Math.random() * 0.25 * s;
    e.pos[k] = Math.cos(a) * r; e.pos[k + 1] = 0.15 * s + Math.random() * 0.2 * s; e.pos[k + 2] = Math.sin(a) * r;
    e.vel[k] = (Math.random() - 0.5) * 0.3; e.vel[k + 1] = (0.6 + Math.random() * 0.9) * s; e.vel[k + 2] = (Math.random() - 0.5) * 0.3;
    e.max[i] = 1.2 + Math.random() * 1.8;
    e.life[i] = e.max[i] * age;
  }

  /** Something was thrown in: the fire roars up for a few seconds. */
  flare(amount = 1) {
    this.boost = Math.min(1.5, this.boost + amount);
    for (let i = 0; i < this.embers.n; i += 2) this._spawnEmber(i, 0); // a burst of sparks
    for (let i = 0; i < this.embers.n; i++) this.embers.vel[i * 3 + 1] *= 1.6;
  }

  update(dt) {
    this.time += dt;
    this.boost = Math.max(0, this.boost - dt * 0.35);
    const t = this.time, b = this.boost, life = 1 - this.dim;
    const flick = 0.82 + Math.sin(t * 7.3) * 0.06 + Math.sin(t * 13.1 + 1.3) * 0.05 + Math.sin(t * 23.7) * 0.03 + (Math.random() - 0.5) * 0.06;

    for (const f of this.flames) {
      f.frame += dt * f.rate * (1 + b * 0.6);
      const n = Math.floor(f.frame) % (FRAMES * FRAMES);
      f.map.offset.set((n % FRAMES) / FRAMES, 1 - (Math.floor(n / FRAMES) + 1) / FRAMES);
      const h = f.base * (0.9 + flick * 0.15) * (1 + b * 0.9) * life;
      f.sprite.scale.set(f.width * (1 + b * 0.5) * life, h, 1);
      f.sprite.material.opacity = f.alpha * life;
    }
    this.coals.material.opacity = (0.75 + flick * 0.2 + b * 0.3) * (0.3 + life * 0.7);

    if (this.light) {
      this.light.intensity = this.baseLight * flick * (1 + b * 1.8) * (0.25 + life * 0.75);
      this.light.position.set(Math.sin(t * 5.1) * 0.04, 0.7 * this.scale + Math.sin(t * 3.7) * 0.05, Math.cos(t * 4.3) * 0.04);
      this.topLight.intensity = 0.8 * (0.6 + flick * 0.4) * (1 + b) * (0.25 + life * 0.75);
    }

    // Embers rise, wander and fade from orange to nothing.
    const e = this.embers;
    for (let i = 0; i < e.n; i++) {
      e.life[i] += dt;
      if (e.life[i] >= e.max[i]) { this._spawnEmber(i); continue; }
      const k = i * 3, u = e.life[i] / e.max[i];
      e.vel[k] += (Math.random() - 0.5) * dt * 1.2; e.vel[k + 2] += (Math.random() - 0.5) * dt * 1.2;
      e.pos[k] += e.vel[k] * dt; e.pos[k + 1] += e.vel[k + 1] * dt * (1 - u * 0.5); e.pos[k + 2] += e.vel[k + 2] * dt;
      const glow = (1 - u) * (u < 0.1 ? u * 10 : 1) * life;
      e.col[k] = glow; e.col[k + 1] = glow * (0.45 + Math.random() * 0.15); e.col[k + 2] = glow * 0.12;
    }
    this.emberPoints.geometry.attributes.position.needsUpdate = true;
    this.emberPoints.geometry.attributes.color.needsUpdate = true;

    // Smoke puffs drift up and spread.
    for (const p of this.smoke) {
      p.t += dt * 0.11;
      if (p.t > 1) p.t -= 1;
      const s = p.sprite, u = p.t;
      s.position.set(Math.sin(u * 5 + p.t) * 0.25, (0.9 + u * 3.2) * this.scale, Math.cos(u * 4) * 0.2);
      const size = (0.5 + u * 1.6) * this.scale;
      s.scale.set(size, size, 1);
      s.material.opacity = Math.sin(u * Math.PI) * 0.22 * (0.4 + life * 0.6);
    }
  }

  dispose() {
    this.group.parent?.remove(this.group);
    this.group.traverse((o) => { o.geometry?.dispose(); o.material?.dispose?.(); });
  }
}
