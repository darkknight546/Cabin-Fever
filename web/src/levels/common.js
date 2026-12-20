// Shared helpers for building levels: PS1 materials, boxes that both draw and collide,
// canvas textures (grid, text).
import * as THREE from 'three';
import * as PS1 from '../ps1.js';
import { BoxCollider } from '../collision.js';

const loader = new THREE.TextureLoader();
const texCache = new Map();
export function tex(name, repeatX = 1, repeatY = repeatX) {
  const key = `${name}:${repeatX}:${repeatY}`;
  if (!texCache.has(key)) {
    const t = PS1.texture(loader.load(`assets/textures/${name}.png`));
    t.repeat.set(repeatX, repeatY);
    texCache.set(key, t);
  }
  return texCache.get(key);
}

export function gridTexture(lineColor = '#b9b9c0', bg = '#ffffff') {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  g.fillStyle = bg; g.fillRect(0, 0, 64, 64);
  g.fillStyle = lineColor;
  g.fillRect(0, 0, 64, 2); g.fillRect(0, 0, 2, 64);
  const t = PS1.texture(new THREE.CanvasTexture(c));
  return t;
}

/** A level: a group of meshes plus the colliders that go with them. */
export class Level {
  constructor(world, scene) {
    this.world = world;
    this.group = new THREE.Group();
    this.colliders = [];
    scene.add(this.group);
  }

  addCollider(c) { this.world.add(c); this.colliders.push(c); return c; }
  removeCollider(c) {
    this.world.remove(c);
    const i = this.colliders.indexOf(c);
    if (i >= 0) this.colliders.splice(i, 1);
  }

  /**
   * A box mesh that also collides.
   * @param {object} o {pos:[x,y,z], size:[w,h,d], mat, rotY, collide=true, owner, parent, seg}
   */
  box(o) {
    const [w, h, d] = o.size;
    const seg = o.seg ?? Math.max(1, Math.round(Math.max(w, h, d) / 1.5)); // vertices for the wobble
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1, seg, seg, seg), o.mat);
    mesh.scale.set(w, h, d);
    mesh.position.set(...o.pos);
    if (o.rotY) mesh.rotation.y = o.rotY;
    if (o.rotX) mesh.rotation.x = o.rotX;
    (o.parent || this.group).add(mesh);
    if (o.collide !== false) {
      mesh.userData.collider = this.addCollider(new BoxCollider(new THREE.Vector3(), new THREE.Vector3(), null, o.owner || null).syncFromMesh(mesh));
    }
    return mesh;
  }

  dispose(scene) {
    for (const c of this.colliders) this.world.remove(c);
    this.colliders.length = 0;
    scene.remove(this.group);
    this.group.traverse(o => { if (o.geometry) o.geometry.dispose(); });
  }
}

/** A flat panel of text drawn on a canvas. Call .set(lines) to redraw. */
export function textPanel(width, height, { px = 256, bg = 'rgba(10,12,16,0.82)', fg = '#e8e6df', font = 'bold 28px system-ui, sans-serif' } = {}) {
  const c = document.createElement('canvas');
  c.width = px; c.height = Math.round(px * height / width);
  const g = c.getContext('2d');
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false, fog: false });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height), mat);
  let last = '';
  mesh.set = (lines, opts = {}) => {
    const key = JSON.stringify([lines, opts]);
    if (key === last) return;
    last = key;
    g.clearRect(0, 0, c.width, c.height);
    if (bg) { g.fillStyle = opts.bg || bg; g.fillRect(0, 0, c.width, c.height); }
    g.fillStyle = opts.fg || fg;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const arr = Array.isArray(lines) ? lines : [lines];
    const lh = c.height / (arr.length + 0.5);
    arr.forEach((line, i) => {
      const big = typeof line === 'object';
      const text = big ? line.text : line;
      g.font = big ? line.font : (opts.font || font);
      g.fillText(text, c.width / 2, lh * (i + 0.75), c.width - 16);
    });
    t.needsUpdate = true;
  };
  return mesh;
}
