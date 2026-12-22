// The shapes things are made of (boxes, round posts, exact skins) and the grid that finds them.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { CollisionWorld, BoxCollider, PostCollider, Skin, SkinCollider, segmentBlocked } from '../src/collision.js';
import { seeded } from '../src/levels/build.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const near = (a, e, tol = 0.01, what = '') => assert.ok(Math.abs(a - e) <= tol, `${what} ${a} not within ${tol} of ${e}`);
const cast = (w, from, dir, r = 0.05, far = 20) => w.sphereCast(from, r, dir.clone().normalize(), far, true);
const skin = (geo, matrix = new THREE.Matrix4()) => new SkinCollider(new Skin().setGeometry(geo), matrix);
const prism = (pts, depth) => new THREE.ExtrudeGeometry(new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y))), { depth, bevelEnabled: false });

test('a round trunk is round: every side is the same distance away', () => {
  const w = new CollisionWorld();
  w.add(new PostCollider(V(0, 0, 0), V(0, 10, 0), 0.3));
  for (let i = 0; i < 12; i++) {
    const a = i / 12 * Math.PI * 2, out = V(Math.cos(a), 0, Math.sin(a));
    const hit = cast(w, out.clone().multiplyScalar(3).setY(1.2), out.clone().negate());
    near(hit.distance, 3 - 0.35, 0.002, `at ${i}`);
    near(hit.normal.dot(out), 1, 0.001, 'normal');
  }
});

test('a tapering trunk is thinner at the top, and you can stand on a stump', () => {
  const w = new CollisionWorld();
  w.add(new PostCollider(V(5, 0, 5), V(5, 4, 5), 0.4, 0.2));
  const low = cast(w, V(2, 0.4, 5), V(1, 0, 0)), high = cast(w, V(2, 3.6, 5), V(1, 0, 0));
  near(low.distance, 3 - 0.38 - 0.05, 0.005);
  near(high.distance, 3 - 0.22 - 0.05, 0.005);
  const top = cast(w, V(5.1, 6, 5), V(0, -1, 0), 0.15);
  near(top.distance, 2 - 0.15, 0.002);
  near(top.normal.y, 1, 1e-6);
});

test('a fallen log and a leaning trunk are solid along their whole length', () => {
  const w = new CollisionWorld();
  w.add(new PostCollider(V(-2.5, 0.3, 0), V(2.5, 0.3, 0.4), 0.3));
  for (const x of [-2.3, -1, 0, 1.4, 2.3]) {
    const hit = cast(w, V(x, 3, 0.2 + x * 0.08), V(0, -1, 0));
    near(hit.distance, 3 - 0.6 - 0.05, 0.01, `at x ${x}`);
  }
  assert.equal(cast(w, V(3.2, 3, 0.2), V(0, -1, 0)), null);
});

test('a geometry is solid with its sides exactly where they look', () => {
  // A ridge tent: a triangular prism, 2 m wide, 1.5 m high, 2.4 m long.
  const w = new CollisionWorld();
  w.add(skin(prism([[-1, 0], [1, 0], [0, 1.5]], 2.4)));
  const side = cast(w, V(4, 0.75, 1.2), V(-1, 0, 0));
  const slant = Math.hypot(1, 1.5); // the wall leans: the ball meets it a little before the line does
  near(side.distance, 4 - 0.5 - 0.05 * slant / 1.5, 0.004);
  near(side.normal.y, 1 / slant, 0.001);
  near(cast(w, V(0, 4, 1.2), V(0, -1, 0)).distance, 2.5 - 0.05, 0.01); // the ridge itself, not a point above it
  near(cast(w, V(0, 0.5, -3), V(0, 0, 1)).distance, 3 - 0.05, 0.003);
  assert.equal(cast(w, V(1.2, 1.2, -3), V(0, 0, 1)), null); // past the slope
});

test("a rock's hitbox follows the rock's own shape, wherever it stands", () => {
  const geo = new THREE.IcosahedronGeometry(1, 0), pos = geo.attributes.position;
  const m = new THREE.Matrix4().compose(V(20, 0.5, -30), new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), 0.7), V(1.5, 0.8, 1.5));
  const w = new CollisionWorld();
  w.add(skin(geo, m));
  for (let i = 0; i < pos.count; i++) {
    const corner = V(0, 0, 0).fromBufferAttribute(pos, i).applyMatrix4(m), out = corner.clone().sub(V(20, 0.5, -30)).normalize();
    const hit = cast(w, corner.clone().addScaledVector(out, 2), out.clone().negate());
    near(hit.distance, 2 - 0.05, 0.02, 'corner');
  }
});

test('hollows stay hollow, and thin cloth stops you from either side', () => {
  const w = new CollisionWorld();
  w.add(skin(prism([[-1, 0], [1, 0], [1, 1], [0.3, 1], [0.3, 0.2], [-0.3, 0.2], [-0.3, 1], [-1, 1]], 0.5))); // a block with a slot in it
  near(cast(w, V(0, 3, 0.25), V(0, -1, 0)).distance, 3 - 0.2 - 0.05, 0.003, 'down into the slot');
  near(cast(w, V(0.7, 3, 0.25), V(0, -1, 0)).distance, 2 - 0.05, 0.003, 'the block beside it');
  const sheet = new THREE.BoxGeometry(1, 1, 1, 6, 4, 1), p = sheet.attributes.position; // slack canvas, 1 cm thick
  for (let i = 0; i < p.count; i++) p.setZ(i, (p.getZ(i) + 0.5) * 0.01 + 0.1 * Math.cos(p.getX(i) * Math.PI) * Math.cos(p.getY(i) * Math.PI));
  w.add(skin(sheet, new THREE.Matrix4().setPosition(9, 1, 0)));
  near(cast(w, V(9, 1, 2), V(0, 0, -1)).distance, 2 - 0.11 - 0.05, 0.003, 'from the front, where it bulges');
  near(cast(w, V(9, 1, -2), V(0, 0, 1)).distance, 2 + 0.1 - 0.05, 0.003, 'from behind');
  near(cast(w, V(9.48, 1, 2), V(0, 0, -1)).distance, 2 - 0.02 - 0.05, 0.01, 'near its edge');
});

test('sweeps never tunnel, wherever they come from', () => {
  // Fire balls at random shapes and check the contact point really is one radius off the surface.
  const rnd = seeded(5), r = (a, b) => a + rnd() * (b - a);
  const n = new THREE.Vector3();
  for (let i = 0; i < 300; i++) {
    const w = new CollisionWorld();
    const c = V(r(-20, 20), r(-1, 3), r(-20, 20));
    const kind = i % 3;
    const shape = kind === 0 ? new BoxCollider(c, V(r(0.1, 2), r(0.1, 2), r(0.1, 2)), new THREE.Quaternion().setFromEuler(new THREE.Euler(r(-3, 3), r(-3, 3), r(-3, 3))))
      : kind === 1 ? new PostCollider(c, c.clone().add(V(r(-3, 3), r(-3, 3), r(-3, 3))), r(0.1, 0.6), r(0.05, 0.6))
        : skin(new THREE.DodecahedronGeometry(r(0.3, 1.5), 0), new THREE.Matrix4().makeRotationY(r(0, 6)).setPosition(c));
    w.add(shape);
    const from = shape.center.clone().add(V(r(-1, 1), r(-1, 1), r(-1, 1)).normalize().multiplyScalar(6));
    if (shape.penetration(from, 0.1, n) > 0) continue;
    const dir = shape.center.clone().sub(from).normalize();
    const hit = w.sphereCast(from, 0.1, dir, 12);
    assert.ok(hit, `missed shape ${i}`);
    const at = from.clone().addScaledVector(dir, hit.distance);
    assert.ok(shape.penetration(at, 0.1, n) <= 1e-6, 'stopped inside it');
    assert.ok(shape.penetration(at, 0.1 + 2e-4, n) > 0, 'stopped short of it');
    assert.equal(segmentBlocked(w, from, shape.center.clone().addScaledVector(dir, 6)), true, 'a line through it is blocked');
    assert.equal(segmentBlocked(w, from, from.clone().addScaledVector(dir, -5)), false);
  }
});

test('in a big crowd of things a sweep finds the same one as checking them all', () => {
  const rnd = seeded(9), r = (a, b) => a + rnd() * (b - a);
  const w = new CollisionWorld(), all = [];
  w.add(new BoxCollider(V(0, -0.5, 0), V(150, 0.5, 150)));
  for (let i = 0; i < 1500; i++) {
    const p = V(r(-120, 120), 0, r(-120, 120));
    all.push(w.add(new PostCollider(p, p.clone().add(V(r(-0.3, 0.3), 8, r(-0.3, 0.3))), 0.3, 0.15)));
  }
  let hits = 0;
  for (let i = 0; i < 200; i++) {
    const from = V(r(-110, 110), r(0.5, 6), r(-110, 110)), a = r(0, 6.28), dir = V(Math.cos(a), 0, Math.sin(a));
    const slow = new CollisionWorld(); // the same things, filed one by one round the line
    for (const c of all) {
      const t = Math.max(0, Math.min(15, c.center.clone().sub(from).dot(dir)));
      if (from.clone().addScaledVector(dir, t).setY(0).distanceTo(c.center.clone().setY(0)) < 1.5) slow.add(new PostCollider(c.center.clone().addScaledVector(c.axis, -c.halfLength), c.center.clone().addScaledVector(c.axis, c.halfLength), c.ra, c.rb));
    }
    const x = w.sphereCast(from, 0.15, dir, 15), y = slow.sphereCast(from, 0.15, dir, 15);
    assert.equal(!!x, !!y);
    if (x) { hits++; near(x.distance, y.distance, 1e-9); }
    assert.equal(segmentBlocked(w, from, from.clone().addScaledVector(dir, 15)), segmentBlocked(slow, from, from.clone().addScaledVector(dir, 15)));
  }
  assert.ok(hits > 40, `${hits} hits`);
});

test('something that moves is found where it is now, and not once it is gone', () => {
  const w = new CollisionWorld();
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
  mesh.scale.set(1, 2, 0.1);
  const box = w.add(new BoxCollider(V(0, 0, 0), V(1, 1, 1)).syncFromMesh(mesh));
  const arm = w.add(new PostCollider(V(0, 1, 9), V(0.5, 1, 9), 0.08));
  assert.ok(cast(w, V(0, 0, 3), V(0, 0, -1)));
  mesh.position.set(40, 0, -22);
  box.syncFromMesh(mesh);
  arm.setEnds(V(-60, 1, 5), V(-60, 1.6, 5));
  assert.equal(cast(w, V(0, 0, 3), V(0, 0, -1)), null);
  assert.equal(cast(w, V(40, 0, -19), V(0, 0, -1)).collider, box);
  assert.equal(cast(w, V(-60, 1.3, 7), V(0, 0, -1)).collider, arm);
  assert.ok(w.has(box));
  w.remove(box);
  assert.ok(!w.has(box));
  assert.equal(cast(w, V(40, 0, -19), V(0, 0, -1)), null);
});

test('a lid that swings is solid where it is now', () => {
  const w = new CollisionWorld();
  const at = (turn) => new THREE.Matrix4().compose(V(0, 0.4, 0), new THREE.Quaternion().setFromAxisAngle(V(1, 0, 0), turn), V(1, 1, 1));
  const lid = w.add(skin(new THREE.BoxGeometry(1.3, 0.06, 0.5).translate(0, 0, -0.25), at(0))); // hinged along its back edge
  const down = cast(w, V(0.2, 2, -0.25), V(0, -1, 0)), r = 0.05;
  near(down.distance, 2 - 0.43 - r, 0.002);
  lid.place(at(1.9)); // up and over
  assert.equal(cast(w, V(0.2, 2, -0.3), V(0, -1, 0)), null, 'not where it was');
  const back = cast(w, V(0.2, 0.7, 3), V(0, 0, -1));
  assert.equal(back.collider, lid);
  near(3 - back.distance, 0.16, 0.05, 'but standing up behind: z');
});

test('hands pass through what only blocks heads', () => {
  const w = new CollisionWorld();
  const c = w.add(new BoxCollider(V(0, 1, 0), V(1, 1, 0.1)));
  c.blocksHands = false;
  assert.equal(w.sphereCast(V(0, 1, 2), 0.05, V(0, 0, -1), 5, true), null);
  assert.ok(w.sphereCast(V(0, 1, 2), 0.15, V(0, 0, -1), 5, false));
  c.enabled = false;
  assert.equal(w.sphereCast(V(0, 1, 2), 0.15, V(0, 0, -1), 5, false), null);
});
