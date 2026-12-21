// Shared helpers for building levels: PS1 materials, boxes that both draw and collide,
// canvas textures (grid, text).
import * as THREE from 'three';
import * as PS1 from '../ps1.js';
import { BoxCollider } from '../collision.js';

const loader = new THREE.TextureLoader();
const texCache = new Map();
/**
 * A PS1 texture from assets/textures/<name>.png, repeated repeatX x repeatY. If the file is
 * missing (e.g. a texture the art thread hasn't delivered yet), `fallback` (another texture
 * name) is shown instead, so scenes can name their final textures before they exist.
 */
export function tex(name, repeatX = 1, repeatY = repeatX, fallback = null, opts = {}) {
  const key = `${name}:${repeatX}:${repeatY}:${opts.anisotropy || 0}`;
  if (!texCache.has(key)) {
    const t = PS1.texture(loader.load(`assets/textures/${name}.png`, undefined, undefined, () => {
      if (!fallback) return;
      if (fallback.startsWith('#')) { t.image = solid(fallback); t.needsUpdate = true; return; }
      loader.load(`assets/textures/${fallback}.png`, (f) => { t.image = f.image; t.needsUpdate = true; });
    }), opts);
    t.repeat.set(repeatX, repeatY);
    texCache.set(key, t);
  }
  return texCache.get(key);
}

function solid(color) {
  const c = document.createElement('canvas');
  c.width = c.height = 4;
  const g = c.getContext('2d');
  g.fillStyle = color; g.fillRect(0, 0, 4, 4);
  return c;
}

/**
 * A lit panel painted on a canvas (signs, notes, posters): draw(g, width, height) paints it.
 * Unlike textPanel it's lit by the scene, so a sign by the fire glows warm and fades into the dark.
 */
export function paintedPanel(width, height, draw, { px = 512, side = THREE.FrontSide } = {}) {
  const c = document.createElement('canvas');
  c.width = px; c.height = Math.round(px * height / width);
  draw(c.getContext('2d'), c.width, c.height);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  // Subdivided so the PS1 texture warp can't bend the writing much.
  const geo = new THREE.PlaneGeometry(width, height, Math.max(1, Math.ceil(width / 0.2)), Math.max(1, Math.ceil(height / 0.2)));
  return new THREE.Mesh(geo, PS1.material({ map: t, side }));
}

/** Wrap text to a width on a canvas; returns the lines. */
export function wrapText(g, text, maxWidth) {
  const words = text.split(' '), lines = [];
  let line = '';
  for (const w of words) {
    const test = line ? line + ' ' + w : w;
    if (g.measureText(test).width > maxWidth && line) { lines.push(line); line = w; } else line = test;
  }
  if (line) lines.push(line);
  return lines;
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
