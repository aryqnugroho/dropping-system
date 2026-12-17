import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import * as THREE from "../viewer/node_modules/three/build/three.module.js";
import { degE7ToNED, nedEulerToThreeQuaternion, nedToThree } from "../viewer/src/coords.js";
import { formatE7, parseCoordToE7, trySplitCoordPair } from "../viewer/src/coordParser.js";
import { MotionEngine } from "../viewer/src/motionEngine.js";
import { computeCdArea, sampleDropTrajectory, simulateDropTrajectory } from "../viewer/src/physics.js";

const cfg = JSON.parse(
  fs.readFileSync(path.resolve("viewer/public/viewer_config.json"), "utf-8")
);

// 1. Cek Cd*A identik dengan payload 14.5 x 7.0 x 6.5 cm, Cd = 1.05
const cdA = computeCdArea(cfg.payload);
assert.ok(Math.abs(cdA - 0.012665625) < 1e-9, `Cd*A mismatch: ${cdA}`);

// 2. Cek rotasi NED -> Three.js: yaw = +90 deg (menghadap Timur = +X di Three.js)
const qEast = nedEulerToThreeQuaternion(0, 0, Math.PI / 2);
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

// 5. Cek kompensasi servoDelayS dan groundAltM pada simulateDropTrajectory
const simDelayed = simulateDropTrajectory({
  n0: 0,
  e0: 440,
  hAgl0: 65.0,
  vn0: 0,
  ve0: 20.0,
  vd0: 0,
  wn: 0,
  we: 0,
  payloadCfg: cfg.payload,
  servoDelayS: 0.15,
  groundAltM: 5.0
});
assert.ok(
  Math.abs(simDelayed.impactE - (sim.impactE + 20.0 * 0.15)) < 1e-6,
  `servoDelayS offset mismatch: ${simDelayed.impactE} vs ${sim.impactE + 3.0}`
);
assert.ok(
  Math.abs(simDelayed.tFall - (sim.tFall + 0.15)) < 1e-6,
  `tFall w/ delay mismatch: ${simDelayed.tFall}`
);
assert.equal(simDelayed.trajectory[simDelayed.trajectory.length - 1].d, -5.0);

const simClimbDelayed = simulateDropTrajectory({
  n0: 0,
  e0: 440,
  hAgl0: 60.0,
  vn0: 0,
  ve0: 20.0,
  vd0: 2.0,
  wn: 0,
  we: 0,
  payloadCfg: cfg.payload,
  servoDelayS: 0.15
});
const simClimbImmediate = simulateDropTrajectory({
  n0: 0,
  e0: 440 + 20.0 * 0.15,
  hAgl0: 60.0 - 2.0 * 0.15,
  vn0: 0,
  ve0: 20.0,
  vd0: 2.0,
  wn: 0,
  we: 0,
  payloadCfg: cfg.payload,
  servoDelayS: 0
});
assert.ok(
  Math.abs(simClimbDelayed.impactE - simClimbImmediate.impactE) < 1e-9,
  `vd0 servoDelay impactE mismatch: ${simClimbDelayed.impactE} vs ${simClimbImmediate.impactE}`
);
assert.ok(
  Math.abs((simClimbDelayed.tFall - 0.15) - simClimbImmediate.tFall) < 1e-9,
  `vd0 servoDelay tFall mismatch: ${simClimbDelayed.tFall - 0.15} vs ${simClimbImmediate.tFall}`
);
assert.ok(
  Math.abs(simClimbDelayed.trajectory[1].d - (-(60.0 - 2.0 * 0.15))) < 1e-9,
  `vd0 servoDelay post-delay altitude mismatch: ${simClimbDelayed.trajectory[1].d}`
);

// 6. Cek coordParser (titik, koma Indonesia, DMS, hemisfer, paste pair)
assert.equal(parseCoordToE7("-7.6181431"), -76181431);
assert.equal(parseCoordToE7("-7,6179999"), -76179999);
assert.equal(formatE7(-76179999), "-7.6179999");
assert.ok(Math.abs(parseCoordToE7(`7°37'05.31"S`) - -76181417) <= 2);
const pair = trySplitCoordPair("-7,6188530\t112,8458722");
assert.deepEqual(pair, { latE7: -76188530, lonE7: 1128458722 });

// 7. Cek MotionEngine: 30 Hz smooth Hermite & 1 Hz degraded monotonic extrapolation
const eng30 = new MotionEngine();
for (let i = 0; i < 6; i++) {
  const t = 1000 + i * 33;
  eng30.pushLiveSample({
    posBoot: t,
    attBoot: t,
    tRelS: t / 1000,
    wallMs: t,
    pos: new THREE.Vector3((i * 33 * 20) / 1000, 60, 0),
    vel: new THREE.Vector3(20, 0, 0),
    quat: nedEulerToThreeQuaternion(0, 0, Math.PI / 2),
    rawSig: `r${i}`,
    attSig: `a${i}`
  });
}
assert.ok(eng30.getInterpDelayMs() >= 90 && eng30.getInterpDelayMs() <= 130);
const outP = new THREE.Vector3();
const outQ = new THREE.Quaternion();
eng30.sampleLive(0.016, true, outP, outQ);
assert.ok(outP.x > 0);

// Degraded 1 Hz stream: verify extrapolation NEVER moves backwards under constant +X velocity
const eng1 = new MotionEngine();
eng1.pushLiveSample({
  posBoot: 1000,
  attBoot: 1000,
  tRelS: 1,
  wallMs: 1000,
  pos: new THREE.Vector3(0, 60, 0),
  vel: new THREE.Vector3(20, 0, 0),
  quat: nedEulerToThreeQuaternion(0, 0, Math.PI / 2),
  rawSig: "0",
  attSig: "0"
});
eng1.pushLiveSample({
  posBoot: 2000,
  attBoot: 2000,
  tRelS: 2,
  wallMs: 2000,
  pos: new THREE.Vector3(20, 60, 0),
  vel: new THREE.Vector3(20, 0, 0),
  quat: nedEulerToThreeQuaternion(0, 0, Math.PI / 2),
  rawSig: "1",
  attSig: "1"
});
eng1.liveClockMs = 2005; // already into forward extrapolation (> newestT=2000)
let prevX = -Infinity;
for (let k = 0; k < 25; k++) {
  eng1.sampleLive(0.02, true, outP, outQ);
  assert.ok(outP.x >= prevX - 1e-9, `MotionEngine moved backwards at step ${k}: ${outP.x} < ${prevX}`);
  prevX = outP.x;
}

console.log(
  `OK: JS physics & coords verified (tFall=${sim.tFall.toFixed(4)}s, impactE=${sim.impactE.toFixed(3)}m)`
);
