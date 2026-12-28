import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import * as PS1 from '../src/ps1.js';

/**
 * A headset session as three.js sets it up each frame: the player's camera sits on a rig that
 * the game moves around, and three's XR camera holds each eye's pose in the headset's own
 * tracking space (relative to that rig), with no parent of its own.
 */
function headset(rigAt, headLocal = new THREE.Vector3(0.1, 1.6, -0.2)) {
  const rig = new THREE.Group();
  rig.position.copy(rigAt);
  const camera = new THREE.PerspectiveCamera();
  rig.add(camera);
  const eye = (dx) => {
    const c = new THREE.PerspectiveCamera();
    c.matrix.makeTranslation(headLocal.x + dx, headLocal.y, headLocal.z);
    c.matrix.decompose(c.position, c.quaternion, c.scale);
    return c;
  };
  const xrCam = new THREE.ArrayCamera([eye(-0.032), eye(0.032)]);
  xrCam.matrix.copy(xrCam.cameras[0].matrix); // three copies the left eye's pose into it
  xrCam.matrix.decompose(xrCam.position, xrCam.quaternion, xrCam.scale);
  const renderer = { xr: { isPresenting: true, getCamera: () => xrCam } };
  return { renderer, camera, rig, xrCam };
}

const near = (a, b, what) => assert.ok(a.distanceTo(b) < 1e-6, `${what}: got ${a.toArray()}, want ${b.toArray()}`);

test('in VR, the wobble is centred on your head wherever you have moved to', () => {
  // 72 m from the middle of the map: the wobble used to centre on the middle instead (the head's
  // place relative to the rig), which made everything near you snap to 14 cm blocks.
  const { renderer, camera, xrCam } = headset(new THREE.Vector3(60, 0, 40));
  assert.deepEqual(xrCam.getWorldPosition(new THREE.Vector3()).toArray().map(v => +v.toFixed(3)), [0.068, 1.6, -0.2],
    "three's XR camera really does answer in the rig's space (the old way)");
  PS1.update(renderer, camera);
  near(PS1.uniforms.uHead.value, new THREE.Vector3(60.1, 1.6, 39.8), 'uHead is between the eyes, in the world');
});

test('the wobble follows the rig the moment it moves, the same frame', () => {
  const { renderer, camera, rig } = headset(new THREE.Vector3(0, 0, 2.6));
  PS1.update(renderer, camera);
  near(PS1.uniforms.uHead.value, new THREE.Vector3(0.1, 1.6, 2.4), 'at the start');
  rig.position.set(-35, 0.5, 12); // swung along by the arms this frame; no matrix update yet
  PS1.update(renderer, camera);
  near(PS1.uniforms.uHead.value, new THREE.Vector3(-34.9, 2.1, 11.8), 'after moving');
});

test('on a flat screen, the wobble is centred on the camera', () => {
  const rig = new THREE.Group();
  rig.position.set(20, 0, -5);
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(0, 0.95, 0);
  rig.add(camera);
  PS1.update({ xr: { isPresenting: false } }, camera);
  near(PS1.uniforms.uHead.value, new THREE.Vector3(20, 0.95, -5), 'uHead');
});

test("the house and the woods still have their hand in three's own lights", () => {
  // They're written into three's shader by looking for its words. If a new version of it words them differently,
  // the woods at night would be as bright as anywhere.
  assert.equal(PS1.LIGHTS.match(/directionalLight\.color \* ps1Sky\(\)/g)?.length, 1);
  assert.equal(PS1.LIGHTS.match(/irradiance \* ps1Sky\(\) \+ ps1Spill\(\)/g)?.length, 1);
  assert.equal(PS1.LIGHTS.match(/vec3 lVector = [^;]*;[^}]*ps1Hidden\( lVector \)/g)?.length, 2, "a lamp's and a flashlight's: neither gets through the cabin's floor");
  const shader = { uniforms: {}, vertexShader: THREE.ShaderLib.lambert.vertexShader, fragmentShader: THREE.ShaderLib.lambert.fragmentShader };
  PS1.material().onBeforeCompile(shader);
  assert.ok(shader.fragmentShader.includes(PS1.LIGHTS) && shader.fragmentShader.includes('ps1Faces = (') && shader.uniforms.uShade === PS1.uniforms.uShade);
});
