/**
 * Port identik model referensi fisika 3-DOF RK4 (model/ref_model.py & lua/drop_calc.lua)
 * untuk menghitung lintasan jatuh paket dan prediksi titik jatuh di browser Three.js.
 */

export const G_ACCEL = 9.80665;

export function computeCdArea(payloadCfg) {
  if (payloadCfg.cd_area_override_m2 != null) {
    return Number(payloadCfg.cd_area_override_m2);
  }
  const L = payloadCfg.length_m;
  const W = payloadCfg.width_m;
  const H = payloadCfg.height_m;
  if (payloadCfg.shape === "sphere") {
    const r = 0.5 * W;
    return payloadCfg.cd * Math.PI * r * r;
  }
  const aMean = 0.5 * (L * W + L * H + W * H);
  return payloadCfg.cd * aMean;
}

function accelNed(vn, ve, vd, wn, we, wd, kDrag) {
  const rn = vn - wn;
  const re = ve - we;
  const rd = vd - wd;
  const rmag = Math.hypot(rn, re, rd);
  return [
    -kDrag * rmag * rn,
    -kDrag * rmag * re,
    G_ACCEL - kDrag * rmag * rd
  ];
}

/**
 * Simulasi RK4 mulai dari posisi rilis absolut (n0, e0, hAgl0) dan kecepatan awal (vn0, ve0, vd0).
 * Mendukung kompensasi `servoDelayS` dan elevasi tanah target `groundAltM`.
 * Mengembalikan { tFall, impactN, impactE, trajectory: [{t, n, e, d}, ...] }.
 */
export function simulateDropTrajectory({
  n0,
  e0,
  hAgl0,
  vn0,
  ve0,
  vd0,
  wn = 0,
  we = 0,
  wd = 0,
  payloadCfg,
  rho = 1.225,
  dt = 0.02,
  maxFallS = 25.0,
  servoDelayS = 0,
  groundAltM = 0
}) {
  const delay = Math.max(0, Number(servoDelayS || 0));
  const altGround = Number(groundAltM || 0);
  const hRel = hAgl0 - vd0 * delay;
  const hDrop = hRel - altGround;

  if (hDrop <= 0.05) {
    return {
      tFall: delay,
      impactN: n0 + vn0 * delay,
      impactE: e0 + ve0 * delay,
      trajectory: [{ t: 0, n: n0, e: e0, d: -altGround }]
    };
  }

  const cdA = computeCdArea(payloadCfg);
  const kDrag = (0.5 * rho * cdA) / payloadCfg.mass_kg;

  const nRel = n0 + vn0 * delay;
  const eRel = e0 + ve0 * delay;

  let pn = 0;
  let pe = 0;
  let pd = 0;
  let vn = vn0;
  let ve = ve0;
  let vd = vd0;
  let t = delay;

  const trajectory = [{ t: 0, n: n0, e: e0, d: -hAgl0 }];
  if (delay > 1e-6) {
    trajectory.push({ t: delay, n: nRel, e: eRel, d: -hRel });
  }
  const maxSteps = Math.ceil(maxFallS / dt);

  for (let i = 0; i < maxSteps; i++) {
    const pnPrev = pn;
    const pePrev = pe;
    const pdPrev = pd;
    const tPrev = t;

    const [an1, ae1, ad1] = accelNed(vn, ve, vd, wn, we, wd, kDrag);

    const vn2 = vn + 0.5 * dt * an1;
    const ve2 = ve + 0.5 * dt * ae1;
    const vd2 = vd + 0.5 * dt * ad1;
    const [an2, ae2, ad2] = accelNed(vn2, ve2, vd2, wn, we, wd, kDrag);

    const vn3 = vn + 0.5 * dt * an2;
    const ve3 = ve + 0.5 * dt * ae2;
    const vd3 = vd + 0.5 * dt * ad2;
    const [an3, ae3, ad3] = accelNed(vn3, ve3, vd3, wn, we, wd, kDrag);

    const vn4 = vn + dt * an3;
    const ve4 = ve + dt * ae3;
    const vd4 = vd + dt * ad3;
    const [an4, ae4, ad4] = accelNed(vn4, ve4, vd4, wn, we, wd, kDrag);

    pn += (dt / 6) * (vn + 2 * vn2 + 2 * vn3 + vn4);
    pe += (dt / 6) * (ve + 2 * ve2 + 2 * ve3 + ve4);
    pd += (dt / 6) * (vd + 2 * vd2 + 2 * vd3 + vd4);
    vn += (dt / 6) * (an1 + 2 * an2 + 2 * an3 + an4);
    ve += (dt / 6) * (ae1 + 2 * ae2 + 2 * ae3 + ae4);
    vd += (dt / 6) * (ad1 + 2 * ad2 + 2 * ad3 + ad4);
    t += dt;

    if (pd >= hDrop) {
      const dpd = pd - pdPrev;
      const frac = dpd > 1e-9 ? Math.max(0, Math.min(1, (hDrop - pdPrev) / dpd)) : 1;
      const tHit = tPrev + frac * dt;
      const nHit = nRel + pnPrev + frac * (pn - pnPrev);
      const eHit = eRel + pePrev + frac * (pe - pePrev);
      trajectory.push({ t: tHit, n: nHit, e: eHit, d: -altGround });
      return {
        tFall: tHit,
        impactN: nHit,
        impactE: eHit,
        trajectory
      };
    }
    trajectory.push({ t, n: nRel + pn, e: eRel + pe, d: pd - hRel });
  }

  return {
    tFall: t,
    impactN: nRel + pn,
    impactE: eRel + pe,
    trajectory
  };
}

/**
 * Interpolasi posisi NED paket pada waktu `elapsedS` sejak momen pelepasan (O(log N) binary search).
 */
export function sampleDropTrajectory(simResult, elapsedS) {
  const traj = simResult.trajectory;
  if (!traj || traj.length === 0) return null;
  if (elapsedS <= 0) return traj[0];
  const last = traj[traj.length - 1];
  if (elapsedS >= last.t) return last;

  let lo = 0;
  let hi = traj.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (traj[mid].t <= elapsedS) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  const a = traj[lo];
  const b = traj[hi];
  const span = b.t - a.t;
  const alpha = span > 1e-9 ? (elapsedS - a.t) / span : 1;
  return {
    t: elapsedS,
    n: a.n + alpha * (b.n - a.n),
    e: a.e + alpha * (b.e - a.e),
    d: a.d + alpha * (b.d - a.d)
  };
}

/**
 * Deteksi apakah nilai PWM servo sudah berada di posisi rilis,
 * mendukung polaritas normal (locked < release) maupun terbalik (locked > release).
 */
export function isServoReleased(pwm, payloadCfg) {
  const locked = Number(payloadCfg?.servoPwmLocked);
  const release = Number(payloadCfg?.servoPwmRelease);
  if (Number.isFinite(locked) && Number.isFinite(release) && Math.abs(release - locked) >= 100) {
    const mid = 0.5 * (locked + release);
    return release > locked ? pwm >= mid : pwm <= mid;
  }
  return pwm >= (payloadCfg?.releasePwmThreshold || 1700);
}

/**
 * Status rilis otoritatif untuk animasi drop:
 * utamakan DRP_STAT dari skrip Lua FC (>= 3 berarti rilis), lalu fallback ke PWM servo.
 */
export function isDropReleased(frame, payloadCfg) {
  const drpStat = frame?.drop?.DRP_STAT;
  if (drpStat !== undefined && drpStat !== null && Number.isFinite(Number(drpStat))) {
    return Number(drpStat) >= 3;
  }
  return isServoReleased(Number(frame?.servo8_pwm ?? 0), payloadCfg);
}
