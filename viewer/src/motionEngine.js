/**
 * Mesin interpolasi gerak wahana (Cubic Hermite + Quaternion SLERP) untuk mode LIVE & REPLAY.
 * Bersifat adaptif terhadap laju paket nyata (30 Hz ideal hingga 1 Hz terdegradasi)
 * dengan ekstrapolasi maju monoton agar bebas sentakan balik maupun teleportasi.
 */
import * as THREE from "three";

export function evalHermitePos(p0, v0, p1, v1, dtSec, u, out) {
  const u2 = u * u;
  const u3 = u2 * u;
  const h00 = 2 * u3 - 3 * u2 + 1;
  const h10 = u3 - 2 * u2 + u;
  const h01 = -2 * u3 + 3 * u2;
  const h11 = u3 - u2;
  return out.set(
    h00 * p0.x + h10 * (v0.x * dtSec) + h01 * p1.x + h11 * (v1.x * dtSec),
    h00 * p0.y + h10 * (v0.y * dtSec) + h01 * p1.y + h11 * (v1.y * dtSec),
    h00 * p0.z + h10 * (v0.z * dtSec) + h01 * p1.z + h11 * (v1.z * dtSec)
  );
}

export class MotionEngine {
  constructor({ maxRingSamples = 64 } = {}) {
    this.maxRingSamples = maxRingSamples;
    this.posBuf = [];
    this.attBuf = [];
    this.lastPosBootMs = -1;
    this.lastAttBootMs = -1;
    this.lastRawSig = "";
    this.lastAttSig = "";
    this.liveClockMs = null;
    this.lastPosClockWallMs = 0;
    this.lastPosClockBootMs = 0;
    this.liveSimRate = 1.0;
    this.emaPosDtMs = 35;

    this.replayPosKeys = [];
    this.replayAttKeys = [];
    this.replayDurationS = 0;
  }

  resetReplay() {
    this.replayPosKeys = [];
    this.replayAttKeys = [];
    this.replayDurationS = 0;
  }

  hasReplayTimeline() {
    return this.replayPosKeys.length > 0;
  }

  resetLive() {
    this.posBuf = [];
    this.attBuf = [];
    this.lastPosBootMs = -1;
    this.lastAttBootMs = -1;
    this.lastRawSig = "";
    this.lastAttSig = "";
    this.liveClockMs = null;
    this.lastPosClockWallMs = 0;
    this.lastPosClockBootMs = 0;
    this.emaPosDtMs = 35;
  }

  getInterpDelayMs() {
    return THREE.MathUtils.clamp(this.emaPosDtMs * 2.4, 90, 1250);
  }

  pushLiveSample({ posBoot, attBoot, tRelS, wallMs, pos, vel, quat, rawSig, attSig }) {
    if (posBoot > 0 && this.lastPosBootMs > 0 && posBoot < this.lastPosBootMs - 1000) {
      this.resetLive();
      return true;
    }

    const isFreshPos = posBoot > 0
      ? posBoot > this.lastPosBootMs
      : rawSig !== this.lastRawSig;

    if (isFreshPos) {
      const tMs = posBoot > 0 ? posBoot : tRelS * 1000;
      if (this.lastPosClockBootMs > 0 && tMs > this.lastPosClockBootMs) {
        const bootDt = tMs - this.lastPosClockBootMs;
        if (bootDt >= 10 && bootDt <= 2500) {
          this.emaPosDtMs = this.emaPosDtMs * 0.7 + bootDt * 0.3;
        }
      }
      if (this.lastPosClockWallMs > 0 && posBoot > this.lastPosClockBootMs) {
        const dtWall = wallMs - this.lastPosClockWallMs;
        if (dtWall > 4 && dtWall < 2500) {
          const instRate = (posBoot - this.lastPosClockBootMs) / dtWall;
          this.liveSimRate = THREE.MathUtils.clamp(
            this.liveSimRate * 0.82 + instRate * 0.18,
            0.25,
            8.0
          );
        }
      }
      this.lastPosBootMs = posBoot;
      this.lastPosClockBootMs = tMs;
      this.lastPosClockWallMs = wallMs;
      this.lastRawSig = rawSig;

      this.posBuf.push({ tMs, pos, vel });
      if (this.posBuf.length > this.maxRingSamples) {
        this.posBuf.shift();
      }
    }

    const isFreshAtt = attBoot > 0
      ? attBoot > this.lastAttBootMs
      : attSig !== this.lastAttSig;

    if (isFreshAtt) {
      const tMs = attBoot > 0 ? attBoot : (posBoot > 0 ? posBoot : tRelS * 1000);
      this.lastAttBootMs = attBoot;
      this.lastAttSig = attSig;
      this.attBuf.push({ tMs, quat });
      if (this.attBuf.length > this.maxRingSamples) {
        this.attBuf.shift();
      }
    }
    return false;
  }

  sampleLive(dtSec, isMoving, outPos, outQuat) {
    const pLen = this.posBuf.length;
    if (pLen === 0) return;

    if (pLen === 1) {
      outPos.copy(this.posBuf[0].pos);
      if (this.attBuf.length > 0) {
        outQuat.copy(this.attBuf[0].quat);
      }
      return;
    }

    const newestT = this.posBuf[pLen - 1].tMs;
    const interpDelayMs = this.getInterpDelayMs();
    const snapThreshMs = Math.max(800, interpDelayMs * 3.0);
    const desiredT = newestT - interpDelayMs;

    if (this.liveClockMs === null || Math.abs(desiredT - this.liveClockMs) > snapThreshMs) {
      this.liveClockMs = desiredT;
    } else if (isMoving) {
      const err = desiredT - this.liveClockMs;
      const trim = THREE.MathUtils.clamp(err * 0.004, -0.18, 0.18);
      this.liveClockMs += dtSec * 1000 * this.liveSimRate * (1 + trim);
    } else {
      this.liveClockMs += (desiredT - this.liveClockMs) * Math.min(1, dtSec * 8);
    }

    const tPlay = this.liveClockMs;
    if (tPlay <= this.posBuf[0].tMs) {
      outPos.copy(this.posBuf[0].pos);
    } else if (tPlay >= newestT) {
      // Ekstrapolasi maju monoton (saturasi mulus tanpa pernah mundur)
      const last = this.posBuf[pLen - 1];
      const ageSec = Math.min(0.45, (tPlay - newestT) / 1000);
      const tau = 0.22;
      const effDt = tau * (1.0 - Math.exp(-ageSec / tau));
      outPos.copy(last.pos).addScaledVector(last.vel, effDt);
    } else {
      let i1 = pLen - 1;
      for (let i = pLen - 1; i >= 1; i--) {
        if (this.posBuf[i - 1].tMs <= tPlay) {
          i1 = i;
          break;
        }
      }
      const s0 = this.posBuf[i1 - 1];
      const s1 = this.posBuf[i1];
      const spanMs = s1.tMs - s0.tMs;
      const u = spanMs > 1 ? Math.max(0, Math.min(1, (tPlay - s0.tMs) / spanMs)) : 1;
      evalHermitePos(s0.pos, s0.vel, s1.pos, s1.vel, spanMs / 1000, u, outPos);
    }

    const aLen = this.attBuf.length;
    if (aLen === 1) {
      outQuat.copy(this.attBuf[0].quat);
    } else if (aLen >= 2) {
      const tAttNew = this.attBuf[aLen - 1].tMs;
      if (tPlay <= this.attBuf[0].tMs) {
        outQuat.copy(this.attBuf[0].quat);
      } else if (tPlay >= tAttNew) {
        outQuat.copy(this.attBuf[aLen - 1].quat);
      } else {
        let j1 = aLen - 1;
        for (let i = aLen - 1; i >= 1; i--) {
          if (this.attBuf[i - 1].tMs <= tPlay) {
            j1 = i;
            break;
          }
        }
        const a0 = this.attBuf[j1 - 1];
        const a1 = this.attBuf[j1];
        const span = a1.tMs - a0.tMs;
        const u = span > 1 ? Math.max(0, Math.min(1, (tPlay - a0.tMs) / span)) : 1;
        outQuat.slerpQuaternions(a0.quat, a1.quat, u);
      }
    }
  }

  setReplayTimeline(posKeys, attKeys, durationS = 0) {
    this.replayPosKeys = Array.isArray(posKeys) ? posKeys : [];
    this.replayAttKeys = Array.isArray(attKeys) ? attKeys : [];
    this.replayDurationS = Number(durationS || 0);
  }

  sampleReplayAtTime(timeS, outPos, outQuat) {
    const posKeys = this.replayPosKeys;
    const n = posKeys.length;
    if (n === 0) return false;

    if (n === 1 || timeS <= posKeys[0].t_rel_s) {
      outPos.copy(posKeys[0].pos);
    } else if (timeS >= posKeys[n - 1].t_rel_s) {
      outPos.copy(posKeys[n - 1].pos);
    } else {
      let lo = 0;
      let hi = n - 1;
      while (lo + 1 < hi) {
        const mid = (lo + hi) >> 1;
        if (posKeys[mid].t_rel_s <= timeS) {
          lo = mid;
        } else {
          hi = mid;
        }
      }
      const p0 = posKeys[lo];
      const p1 = posKeys[hi];
      const dtSpan = p1.t_rel_s - p0.t_rel_s;
      const u = dtSpan > 1e-6 ? Math.max(0, Math.min(1, (timeS - p0.t_rel_s) / dtSpan)) : 0;
      const chordDist = p0.pos.distanceTo(p1.pos);
      if (
        dtSpan > 1e-4 &&
        dtSpan <= 1.5 &&
        chordDist > 1e-3 &&
        p0.vel.length() * dtSpan <= chordDist * 2.5 + 5.0 &&
        p1.vel.length() * dtSpan <= chordDist * 2.5 + 5.0
      ) {
        evalHermitePos(p0.pos, p0.vel, p1.pos, p1.vel, dtSpan, u, outPos);
      } else {
        outPos.lerpVectors(p0.pos, p1.pos, u);
      }
    }

    const attKeys = this.replayAttKeys;
    const m = attKeys.length;
    if (m === 1 || (m > 0 && timeS <= attKeys[0].t_rel_s)) {
      outQuat.copy(attKeys[0].quat);
    } else if (m > 0 && timeS >= attKeys[m - 1].t_rel_s) {
      outQuat.copy(attKeys[m - 1].quat);
    } else if (m >= 2) {
      let lo = 0;
      let hi = m - 1;
      while (lo + 1 < hi) {
        const mid = (lo + hi) >> 1;
        if (attKeys[mid].t_rel_s <= timeS) {
          lo = mid;
        } else {
          hi = mid;
        }
      }
      const a0 = attKeys[lo];
      const a1 = attKeys[hi];
      const dtSpan = a1.t_rel_s - a0.t_rel_s;
      const u = dtSpan > 1e-6 ? Math.max(0, Math.min(1, (timeS - a0.t_rel_s) / dtSpan)) : 0;
      outQuat.slerpQuaternions(a0.quat, a1.quat, u);
    }

    return true;
  }
}
