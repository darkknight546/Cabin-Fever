// Shared helpers for building levels: PS1 materials, boxes that both draw and collide,
// canvas textures (grid, text).
import * as THREE from 'three';
import * as PS1 from '../ps1.js';
import { BoxCollider, PostCollider, Skin, SkinCollider } from '../collision.js';

const _pos = new THREE.Vector3();
const _rot = new THREE.Quaternion();
const _size = new THREE.Vector3();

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
 * glow: how much of its own light it gives off (0 to 1), so writing can still be made out when it's dim.
 */
export function paintedPanel(width, height, draw, { px = 512, side = THREE.FrontSide, glow = 0 } = {}) {
  const c = document.createElement('canvas');
  c.width = px; c.height = Math.round(px * height / width);
  draw(c.getContext('2d'), c.width, c.height);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  // Subdivided so the PS1 texture warp can't bend the writing much.
  const geo = new THREE.PlaneGeometry(width, height, Math.max(1, Math.ceil(width / 0.2)), Math.max(1, Math.ceil(height / 0.2)));
  return new THREE.Mesh(geo, PS1.material({ map: t, side, front: 1, ...(glow && { emissive: 0xffffff, emissiveMap: t, emissiveIntensity: glow }) }));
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
    this.colliders = new Set();
    this.bounds = 70; // metres from the middle you could ever get to; further out you've fallen off the world
    scene.add(this.group);
  }

  addCollider(c) { this.world.add(c); this.colliders.add(c); return c; }
  removeCollider(c) {
    this.world.remove(c);
    this.colliders.delete(c);
  }

  // Hitboxes for scenery that's merged into one mesh (see build.js): the same numbers that place a
  // part make it solid. `thin` things (a railing, a chair leg) don't block anyone's view.

  /** A solid box, size [w, h, d], placed by a matrix (from xform, without scale). */
  solidBox([w, h, d], matrix, { owner = null, thin = false } = {}) {
    matrix.decompose(_pos, _rot, _size);
    const c = new BoxCollider(_pos, _size.set(w / 2, h / 2, d / 2), _rot, owner);
    c.blocksSight = !thin;
    return this.addCollider(c);
  }

  /** A solid round post between two points [x, y, z], radius ra at a and rb at b. */
  solidPost(a, b, ra, rb = ra, { matrix = null, owner = null, thin = false } = {}) {
    const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b);
    if (matrix) { A.applyMatrix4(matrix); B.applyMatrix4(matrix); }
    const c = new PostCollider(A, B, ra, rb, owner);
    c.blocksSight = !thin;
    return this.addCollider(c);
  }

  /** Solid in the exact shape of some geometry: a boulder, a sheet of canvas. (Each piece of it has to be closed.) */
  solidGeometry(geo, { matrix = new THREE.Matrix4(), owner = null, thin = false } = {}) {
    const c = new SkinCollider(new Skin().setGeometry(geo), matrix, owner);
    c.blocksSight = !thin;
    return this.addCollider(c);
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

  /**
   * How high the ground is at (x, z). y: about how high you are, for a place with one floor above another.
   * walking: for the middle of something on its feet, to which stairs are a slope.
   */
  groundAt() { return 0; }

  /** Just before each frame is drawn, from where your head is: draw the woods you can see. */
  draw(eye, dir, fogFar) { this.forest?.update(eye, dir, fogFar); }

  dispose(scene) {
    this.forest?.dispose();
    for (const c of this.colliders) this.world.remove(c);
    this.colliders.clear();
    scene.remove(this.group);
    this.group.traverse(o => { if (o.geometry) o.geometry.dispose(); });
  }
}

/** A long line broken into shorter ones, all about the same length, so that none has much over `most` characters. */
export function wrapped(text, most = 46) {
  const n = Math.ceil(text.length / most), cuts = [0];
  for (let i = 1; i < n; i++) {
    const at = (i * text.length) / n, before = text.lastIndexOf(' ', at), after = text.indexOf(' ', at);
    cuts.push(after < 0 || at - before < after - at ? before : after);
  }
  return cuts.map((c, i) => text.slice(c, cuts[i + 1]).trim());
}

/**
 * A flat panel of text drawn on a canvas. Call .set(lines) to redraw.
 * line: how high a line is at most, in metres. Without it, however many there are fill the whole panel.
 */
export function textPanel(width, height, { px = 256, bg = 'rgba(10,12,16,0.82)', fg = '#e8e6df', font = 'bold 28px system-ui, sans-serif', line = Infinity } = {}) {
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
    const lh = Math.min(c.height / (arr.length + 0.5), (opts.line ?? line) * px / width), top = (c.height - lh * arr.length) / 2;
    arr.forEach((item, i) => {
      const big = typeof item === 'object';
      const text = big ? item.text : item;
      g.font = big ? item.font : (opts.font || font);
      g.fillText(text, c.width / 2, top + lh * (i + 0.5), c.width - 16);
    });
    t.needsUpdate = true;
  };
  return mesh;
}
