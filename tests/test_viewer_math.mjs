import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import * as THREE from "../viewer/node_modules/three/build/three.module.js";
import { degE7ToNED, nedEulerToThreeQuaternion, nedToThree } from "../viewer/src/coords.js";
import { computeCdArea, sampleDropTrajectory, simulateDropTrajectory } from "../viewer/src/physics.js";

const cfg = JSON.parse(
  fs.readFileSync(path.resolve("viewer/public/viewer_config.json"), "utf-8")
);

// 1. Cek Cd*A identik dengan payload 14.5 x 7.0 x 6.5 cm, Cd = 1.05
const cdA = computeCdArea(cfg.payload);
assert.ok(Math.abs(cdA - 0.012665625) < 1e-9, `Cd*A mismatch: ${cdA}`);

// 2. Cek rotasi NED -> Three.js: yaw = +90 deg (menghadap Timur = +X di Three.js)
const qEast = nedEulerToThreeQuaternion(0, 0, Math.PI / 2);
// Dalam model lokal Three.js (setelah rotOffset [0, -90, 0]), hidung adalah -Z, sayap kanan +X, atas +Y
const noseWorld = new THREE.Vector3(0, 0, -1).applyQuaternion(qEast);
const rightWorld = new THREE.Vector3(1, 0, 0).applyQuaternion(qEast);
const upWorld = new THREE.Vector3(0, 1, 0).applyQuaternion(qEast);

assert.ok(noseWorld.distanceTo(new THREE.Vector3(1, 0, 0)) < 1e-6, `Nose East failed: ${noseWorld.toArray()}`);
assert.ok(rightWorld.distanceTo(new THREE.Vector3(0, 0, 1)) < 1e-6, `RightWing South failed: ${rightWorld.toArray()}`);
assert.ok(upWorld.distanceTo(new THREE.Vector3(0, 1, 0)) < 1e-6, `Up failed: ${upWorld.toArray()}`);

// Pitch +15 deg -> hidung naik (+Y)
const qPitchUp = nedEulerToThreeQuaternion(0, THREE.MathUtils.degToRad(15), 0);
const nosePitch = new THREE.Vector3(0, 0, -1).applyQuaternion(qPitchUp);
assert.ok(nosePitch.y > 0.25, `Pitch up should raise nose +Y: ${nosePitch.toArray()}`);

// Roll +30 deg -> sayap kanan turun (-Y)
const qRollRight = nedEulerToThreeQuaternion(THREE.MathUtils.degToRad(30), 0, 0);
const rightRoll = new THREE.Vector3(1, 0, 0).applyQuaternion(qRollRight);
assert.ok(rightRoll.y < -0.45, `Roll right should drop right wing -Y: ${rightRoll.toArray()}`);

// 3. Cek degE7 -> NED -> Three.js (WP5 Target ke Timur Home)
const wp5Ned = degE7ToNED(-79770000, 1105685000, 60.0, -79770000, 1105640000);
assert.ok(Math.abs(wp5Ned.n) < 1e-6);
assert.ok(wp5Ned.e > 490 && wp5Ned.e < 505);
const wp5Three = nedToThree(wp5Ned.n, wp5Ned.e, wp5Ned.d);
assert.ok(wp5Three.x > 490 && wp5Three.y === 60 && Math.abs(wp5Three.z) < 1e-6);

// 4. Cek simulasi RK4 JS menghasilkan kurva & sampling valid
const sim = simulateDropTrajectory({
  n0: 0,
  e0: 440,
  hAgl0: 60.0,
  vn0: 0,
  ve0: 20.0,
  vd0: 0,
  wn: 0,
  we: 0,
  payloadCfg: cfg.payload
});
assert.ok(sim.tFall > 3.5 && sim.tFall < 4.5);
assert.ok(sim.impactE > 480 && sim.impactE < 510);
const mid = sampleDropTrajectory(sim, sim.tFall * 0.5);
assert.ok(mid.d < 0 && mid.d > -60);

console.log(
  `OK: JS physics & coords verified (tFall=${sim.tFall.toFixed(4)}s, impactE=${sim.impactE.toFixed(3)}m)`
);
