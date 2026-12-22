import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { RobeCloth, LIFT, POOL } from '../src/robe.js';

const DT = 1 / 72; // a Quest 3 frame
const ROWS = [[1.02, 0.19], [0.86, 0.21], [0.70, 0.23], [0.50, 0.26], [0.30, 0.29]]; // height, radius

/** A model's robe strands at rest: 12 chains of bones round a flared robe, as the avatar model has them. */
function strands(n = 12) {
  const bones = {};
  for (let j = 0; j < n; j++) {
    const a = (2 * Math.PI * j) / n;
    ROWS.forEach(([y, r], k) => {
      const b = new THREE.Bone();
      b.userData.restPos = new THREE.Vector3(Math.cos(a) * r, y, -Math.sin(a) * r);
      bones[`Robe${String(j).padStart(2, '0')}_${k}`] = b;
    });
  }
  return bones;
}

/** The body carrying the robe: moved by `at`, the ground flat at y = 0. */
function body() {
  const posed = new Map();
  return {
    at: new THREE.Vector3(),
    target(rest, out) { return out.copy(rest).add(this.at); },
    groundY: () => 0,
    frame: (bone, pos, dir) => posed.set(bone, { pos: pos.clone(), dir: dir.clone() }),
    posed,
  };
}

const rows = (robe, k) => robe.p.map((c) => c[k]);
const mean = (ps) => ps.reduce((s, p) => s.add(p), new THREE.Vector3()).divideScalar(ps.length);
function run(robe, b, seconds, each) {
  for (let i = 0; i < Math.round(seconds / DT); i++) { each?.(i * DT); robe.update(DT, b); }
}

test('a model without robe strands gets no cloth', () => {
  assert.equal(RobeCloth.fromModel(() => undefined), null);
  const robe = RobeCloth.fromModel((n) => strands()[n]);
  assert.ok(robe);
  assert.equal(robe.N, 12);
  assert.equal(robe.K, 5);
});

test('standing still, it holds the robe shape and poses every bone', () => {
  const s = strands(), robe = RobeCloth.fromModel((n) => s[n]), b = body();
  run(robe, b, 3);
  for (let j = 0; j < robe.N; j++) {
    for (let k = 0; k < robe.K; k++) {
      assert.ok(robe.p[j][k].distanceTo(robe.t[j][k]) < 0.05, `strand ${j} row ${k} stays near its rest place`);
    }
  }
  assert.equal(b.posed.size, robe.N * robe.K);
  for (const { dir } of b.posed.values()) assert.ok(Math.abs(dir.length() - 1) < 1e-6);
});

test('crouched, it folds onto the ground instead of going through it, without stretching', () => {
  const s = strands(), robe = RobeCloth.fromModel((n) => s[n]), b = body();
  run(robe, b, 1);
  run(robe, b, 3, (t) => b.at.set(0, -0.75 * Math.min(1, t / 0.5), 0));   // the waist comes down to 0.27 m
  for (let j = 0; j < robe.N; j++) {
    for (let k = 1; k < robe.K; k++) {
      assert.ok(robe.p[j][k].y > LIFT - 0.005, 'above the ground, clear of the dirt on it');
      const d = robe.p[j][k].distanceTo(robe.p[j][k - 1]);
      assert.ok(Math.abs(d - robe.len[j][k]) < 1e-3, 'strand keeps its length');
    }
  }
  // the hem lies on the ground round the figure; it can only part so far, so the cloth above it folds
  const hem = rows(robe, 4);
  assert.ok(hem.every((p) => p.y < LIFT + 0.01), 'hem on the ground');
  const r = hem.reduce((m, p) => m + Math.hypot(p.x, p.z), 0) / hem.length;
  assert.ok(r > ROWS[4][1] + 0.02 && r < ROWS[4][1] * (1.12 + POOL), `lies out round the figure (${r.toFixed(2)} m)`);
  const low = robe.p.flatMap((c) => c.slice(2));
  assert.ok(low.filter((p) => p.y < LIFT + 0.02).length > low.length / 2, 'most of the lower robe lies on the ground');
});

test('sitting with the waist on the ground, the robe pools out round the figure in one piece', () => {
  const s = strands(), robe = RobeCloth.fromModel((n) => s[n]), b = body();
  run(robe, b, 1);
  run(robe, b, 3, (t) => b.at.set(0, -1.0 * Math.min(1, t / 0.5), 0));   // the waist's rest place is at the ground
  const waist = mean(rows(robe, 0)).y;
  assert.ok(waist >= LIFT && waist < 0.1, `the body stands on the ground (${waist.toFixed(2)} m)`);
  for (let j = 0; j < robe.N; j++) {
    for (let k = 1; k < robe.K; k++) {
      const p = robe.p[j][k];
      assert.ok(p.y > LIFT - 0.005, 'not in the ground');
      assert.ok(p.y < waist + 0.05, 'not piled up over the body');
      assert.ok(Math.abs(p.distanceTo(robe.p[j][k - 1]) - robe.len[j][k]) < 1e-3, 'strand keeps its length');
    }
  }
  const hem = rows(robe, 4);
  const r = hem.reduce((m, p) => m + Math.hypot(p.x, p.z), 0) / hem.length;
  assert.ok(r > ROWS[4][1] * 1.25, `spreads out wider than it hangs (${r.toFixed(2)} m)`);
  for (let j = 0; j < robe.N; j++) {
    const d = hem[j].distanceTo(hem[(j + 1) % robe.N]);
    assert.ok(d < robe.gap[4][j] * (1.12 + POOL) + 0.01, 'neighbouring strands stay together (no torn strips)');
  }
});

test('moving, it trails behind; stopped, it swings back under the figure', () => {
  const s = strands(), robe = RobeCloth.fromModel((n) => s[n]), b = body();
  run(robe, b, 1);
  run(robe, b, 1.2, (t) => b.at.set(2.5 * t, 0, 0));
  const lag = mean(rows(robe, 4)).x - mean(robe.t.map((c) => c[4])).x;
  assert.ok(lag < -0.03, `hem behind the body (${lag.toFixed(3)} m)`);
  run(robe, b, 3);
  const back = mean(rows(robe, 4)).x - mean(robe.t.map((c) => c[4])).x;
  assert.ok(Math.abs(back) < 0.02, `settles back (${back.toFixed(3)} m)`);
});

test('crouched and moving, the hem drags along the ground behind', () => {
  const s = strands(), robe = RobeCloth.fromModel((n) => s[n]), b = body();
  run(robe, b, 1, (t) => b.at.set(0, -0.6 * Math.min(1, t / 0.4), 0));
  run(robe, b, 1, (t) => b.at.set(2 * t, -0.6, 0));
  const hem = rows(robe, 4);
  assert.ok(hem.every((p) => p.y < 0.04 && p.y > 0.005), 'on the ground, not in it');
  const lag = mean(hem).x - b.at.x;
  assert.ok(lag < -0.1, `dragging behind (${lag.toFixed(2)} m)`);
});

test('a teleport starts it over in the rest shape', () => {
  const s = strands(), robe = RobeCloth.fromModel((n) => s[n]), b = body();
  run(robe, b, 1, (t) => b.at.set(2 * t, 0, 0));
  b.at.set(40, 0, 12);
  robe.update(DT, b);
  for (let j = 0; j < robe.N; j++) for (let k = 0; k < robe.K; k++) assert.ok(robe.p[j][k].distanceTo(robe.t[j][k]) < 1e-9);
});

test('a long frame does not blow it up', () => {
  const s = strands(), robe = RobeCloth.fromModel((n) => s[n]), b = body();
  run(robe, b, 0.5);
  b.at.set(0.4, -0.3, 0);
  robe.update(0.5, b);                       // a hitch
  run(robe, b, 1);
  for (const c of robe.p) for (const p of c) assert.ok(Number.isFinite(p.x + p.y + p.z) && p.distanceTo(b.at) < 2);
});
