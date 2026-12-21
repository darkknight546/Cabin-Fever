// Things you can pick up: boards and the hammer.
import * as THREE from 'three';
import * as PS1 from '../ps1.js';
import { tex } from '../levels/common.js';

export const BOARD_SIZE = { w: 1.15, h: 0.16, d: 0.04 };

let boardMat, brokenMat, hammerHeadMat, handleMat, nailMat;
function mats() {
  if (boardMat) return;
  boardMat = PS1.material({ map: tex('Planks', 1, 0.25), color: 0xd8c4a0 });
  brokenMat = PS1.material({ map: tex('Planks', 0.5, 0.25), color: 0x6e5a44 });
  hammerHeadMat = PS1.material({ color: 0x55585e });
  handleMat = PS1.material({ map: tex('Bark', 0.3, 1), color: 0xa08060 });
  nailMat = PS1.material({ color: 0x222222 });
}

const _v = new THREE.Vector3();

export class Grabbable {
  constructor(object3d, kind) {
    this.object = object3d;
    this.kind = kind;
    this.heldBy = null; // 'left' | 'right' | 'desktop'
    this.velocity = new THREE.Vector3();
    this.resting = true;
    this.grabRadius = 0.18;
  }

  /** Closest distance from a point to this item (roughly), for grabbing. */
  distanceTo(point) {
    return this.object.position.distanceTo(point);
  }

  /** Simple falling when dropped: gravity, land flat on the ground. */
  updateLoose(dt, groundHeight = 0) {
    if (this.heldBy || this.resting) return;
    this.velocity.y -= 9.81 * dt;
    this.object.position.addScaledVector(this.velocity, dt);
    const rest = groundHeight + this.restHeight;
    if (this.object.position.y <= rest) {
      this.object.position.y = rest;
      this.velocity.set(0, 0, 0);
      this.resting = true;
      // Lie flat, keeping its heading.
      const e = new THREE.Euler().setFromQuaternion(this.object.quaternion, 'YXZ');
      this.object.rotation.set(0, e.y, 0, 'YXZ');
      this.onLand?.();
    }
  }
}

export class Board extends Grabbable {
  constructor(parent) {
    mats();
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(BOARD_SIZE.w, BOARD_SIZE.h, BOARD_SIZE.d, 3, 1, 1), boardMat);
    mesh.rotation.order = 'YXZ';
    parent.add(mesh);
    super(mesh, 'board');
    this.restHeight = BOARD_SIZE.d / 2;
    this.grabRadius = 0.35; // long thing: grab anywhere along it
    this.slot = null; // {entrance, index} when fixed to an entrance
    this.nails = [];
    this.broken = false;
    this.onLand = () => this.layFlat();
  }

  distanceTo(point) {
    // Distance to the board's long axis, so you can grab it by either end.
    const local = this.object.worldToLocal(_v.copy(point));
    local.x = Math.max(0, Math.abs(local.x) - BOARD_SIZE.w / 2);
    return local.length();
  }

  layFlat() {
    // Boards on the ground lie on their wide face.
    this.object.rotation.x = -Math.PI / 2;
  }

  addNail(index) {
    const n = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.025, 0.03), nailMat);
    n.position.set(index === 0 ? -BOARD_SIZE.w * 0.4 : BOARD_SIZE.w * 0.4, 0, -BOARD_SIZE.d / 2 - 0.005);
    this.object.add(n);
    this.nails.push(n);
  }
  clearNails() { for (const n of this.nails) this.object.remove(n); this.nails.length = 0; }

  breakApart() {
    this.broken = true;
    this.object.material = brokenMat;
    this.object.scale.x = 0.55;
  }

  /** A whole board again (a new night's supplies). */
  repair() {
    this.broken = false;
    this.object.material = boardMat;
    this.object.scale.x = 1;
  }
}

export class Hammer extends Grabbable {
  constructor(parent) {
    mats();
    const group = new THREE.Group();
    const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.02, 0.34, 6), handleMat);
    handle.position.y = 0.0;
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.04, 0.045), hammerHeadMat);
    head.position.y = 0.17;
    group.add(handle, head);
    parent.add(group);
    super(group, 'hammer');
    this.head = head;
    this.restHeight = 0.02;
    this.grabRadius = 0.22;
    this.headPos = new THREE.Vector3();
    this.lastHeadPos = new THREE.Vector3();
    this.headVelocity = new THREE.Vector3();
    this.cooldown = 0;
    this.onLand = () => this.layFlat();
  }

  /** Track the head's speed for strikes. */
  track(dt) {
    this.lastHeadPos.copy(this.headPos);
    this.head.getWorldPosition(this.headPos);
    if (dt > 0) this.headVelocity.copy(this.headPos).sub(this.lastHeadPos).divideScalar(dt);
    this.cooldown = Math.max(0, this.cooldown - dt);
  }

  layFlat() { this.object.rotation.set(0, this.object.rotation.y, Math.PI / 2, 'YXZ'); }
}
