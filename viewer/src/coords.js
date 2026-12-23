/**
 * Konversi koordinat Geodetik (degE7) <-> Local NED <-> Three.js Y-up.
 *
 * Frame Three.js yang dipakai:
 *   +X = East  (m)
 *   +Y = Up    (m) = -Down
 *   +Z = South (m) = -North   (sehingga Utara = -Z)
 *
 * Matriks pemetaan ortogonal right-handed M (det(M) = +1):
 *   v_three = M * v_ned,   M = [[0, 1, 0], [0, 0, -1], [-1, 0, 0]]
 */
import * as THREE from "three";

// Identik dengan ArduPilot AP_Common/Location.cpp
export const LOCATION_SCALING_FACTOR = 0.011131884502145034;

export function longitudeScaleE7(latE7) {
  const rad = (latE7 * 1e-7 * Math.PI) / 180.0;
  return Math.max(0.01, Math.cos(rad));
}

export function degE7ToNED(latE7, lonE7, altAglM, originLatE7, originLonE7) {
  const n = (latE7 - originLatE7) * LOCATION_SCALING_FACTOR;
  const avgLatE7 = 0.5 * (latE7 + originLatE7);
  const e = (lonE7 - originLonE7) * LOCATION_SCALING_FACTOR * longitudeScaleE7(avgLatE7);
  const d = -altAglM;
  return { n, e, d };
}

export function nedToThree(n, e, d, out = null) {
  if (out) {
    return out.set(e, -d, -n);
  }
  return new THREE.Vector3(e, -d, -n);
}

const _M = new THREE.Matrix4().set(
  0, 1, 0, 0,
  0, 0, -1, 0,
  -1, 0, 0, 0,
  0, 0, 0, 1
);
const _MT = _M.clone().transpose();
const _euler = new THREE.Euler(0, 0, 0, "ZYX");
const _rNed = new THREE.Matrix4();
const _rThree = new THREE.Matrix4();

/**
 * Konversi sudut Euler NED (roll, pitch, yaw dalam radian, urutan ZYX intrinsik)
 * menjadi THREE.Quaternion di frame Three.js melalui transformasi kesamaan M * R_ned * M^T.
 */
export function nedEulerToThreeQuaternion(rollRad, pitchRad, yawRad, out = null) {
  _euler.set(rollRad, pitchRad, yawRad, "ZYX");
  _rNed.makeRotationFromEuler(_euler);
  _rThree.copy(_M).multiply(_rNed).multiply(_MT);
  if (out) {
    return out.setFromRotationMatrix(_rThree);
  }
  return new THREE.Quaternion().setFromRotationMatrix(_rThree);
}

/**
 * Konversi THREE.Quaternion di frame Three.js kembali ke sudut Euler NED
 * (roll, pitch, yaw dalam radian, urutan ZYX intrinsik).
 */
export function threeQuaternionToNedEuler(quat, out = null) {
  _rThree.makeRotationFromQuaternion(quat);
  _rNed.copy(_MT).multiply(_rThree).multiply(_M);
  _euler.setFromRotationMatrix(_rNed, "ZYX");
  const target = out || { roll: 0, pitch: 0, yaw: 0 };
  target.roll = _euler.x;
  target.pitch = _euler.y;
  target.yaw = _euler.z;
  return target;
}
