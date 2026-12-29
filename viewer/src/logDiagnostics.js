import { degE7ToNED } from "./coords.js";
import { computeSignalPct } from "./logCatalog.js";

const DEFAULT_THRESHOLDS = {
  stallSpeedMs: 13.0,
  stallMarginMs: 2.0,
  cellCount: 0,
  minCellV: 3.7,
  warnCellV: 3.8,
  maxXtkWarnM: 15.0,
  maxAttErrWarnDeg: 12.0,
  maxVibeWarnMs2: 30.0,
  maxHdopWarn: 2.0
};

export function inferCellCount(maxBattV) {
  const v = Number(maxBattV);
  if (!Number.isFinite(v) || v <= 5.0) return null;
  if (v < 13.5) return 3;
  if (v < 18.0) return 4;
  if (v < 26.5) return 6;
  return 8;
}

export function resolveActiveProfile(config = {}, overrideState = {}) {
  const diagCfg = config?.logDiagnostics || {};
  const legacyBase =
    diagCfg.profiles && overrideState?.profileId
      ? diagCfg.profiles[overrideState.profileId]
      : null;
  const base = {
    ...DEFAULT_THRESHOLDS,
    ...(legacyBase || {}),
    stallSpeedMs: diagCfg.stallSpeedMs ?? legacyBase?.stallSpeedMs ?? DEFAULT_THRESHOLDS.stallSpeedMs,
    stallMarginMs: diagCfg.stallMarginMs ?? legacyBase?.stallMarginMs ?? DEFAULT_THRESHOLDS.stallMarginMs,
    cellCount: diagCfg.cellCount ?? legacyBase?.cellCount ?? DEFAULT_THRESHOLDS.cellCount,
    minCellV: diagCfg.minCellV ?? legacyBase?.minCellV ?? DEFAULT_THRESHOLDS.minCellV,
    warnCellV: diagCfg.warnCellV ?? legacyBase?.warnCellV ?? DEFAULT_THRESHOLDS.warnCellV,
    maxXtkWarnM: diagCfg.maxXtkWarnM ?? legacyBase?.maxXtkWarnM ?? DEFAULT_THRESHOLDS.maxXtkWarnM,
    maxAttErrWarnDeg:
      diagCfg.maxAttErrWarnDeg ?? legacyBase?.maxAttErrWarnDeg ?? DEFAULT_THRESHOLDS.maxAttErrWarnDeg,
    maxVibeWarnMs2:
      diagCfg.maxVibeWarnMs2 ?? legacyBase?.maxVibeWarnMs2 ?? DEFAULT_THRESHOLDS.maxVibeWarnMs2,
    maxHdopWarn: diagCfg.maxHdopWarn ?? legacyBase?.maxHdopWarn ?? DEFAULT_THRESHOLDS.maxHdopWarn
  };

  const stallOverride = Number(overrideState?.stallSpeedMs);
  const cellOverride = overrideState?.cellCount;
  const minCellVOverride = Number(overrideState?.minCellV);

  return {
    id: "default",
    label: "Umum",
    stallSpeedMs:
      Number.isFinite(stallOverride) && stallOverride > 0 ? stallOverride : Number(base.stallSpeedMs),
    stallMarginMs: Number(base.stallMarginMs ?? 2.0),
    cellCount:
      cellOverride != null && Number.isFinite(Number(cellOverride)) && Number(cellOverride) >= 0
        ? Math.round(Number(cellOverride))
        : Number(base.cellCount ?? 0),
    minCellV:
      Number.isFinite(minCellVOverride) && minCellVOverride > 2.5 && minCellVOverride < 4.3
        ? minCellVOverride
        : Number(base.minCellV ?? 3.7),
    warnCellV: Number(base.warnCellV ?? 3.8),
    maxXtkWarnM: Number(base.maxXtkWarnM ?? 15.0),
    maxAttErrWarnDeg: Number(base.maxAttErrWarnDeg ?? 12.0),
    maxVibeWarnMs2: Number(base.maxVibeWarnMs2 ?? 30.0),
    maxHdopWarn: Number(base.maxHdopWarn ?? 2.0)
  };
}

function fmtClockShort(sec) {
  const s = Math.max(0, Number(sec || 0));
  const m = Math.floor(s / 60);
  const rem = Math.floor(s % 60);
  return `${String(m).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}

function numFinite(v) {
  if (v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export function analyzeFlightLog({
  frames = [],
  durationS = 0,
  releaseTimesS = [],
  releaseEvents = [],
  logFormat = "tlog",
  profile = DEFAULT_THRESHOLDS
}) {
  const activeProfile = { id: "default", label: "Umum", ...DEFAULT_THRESHOLDS, ...(profile || {}) };
  const dur = Number(durationS || (frames.length ? frames[frames.length - 1].t_rel_s : 0));

  let distanceM = 0;
  let maxAltM = -Infinity;
  let maxGsMs = 0;
  let minBattV = null;
  let maxBattV = null;
  let minBattT = null;
  let maxCurrA = null;
  let maxMah = null;
  let prevLat = 0;
  let prevLon = 0;

  let takeoffT = null;
  let landingT = null;

  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    const alt = Number(f.alt_agl_m || 0);
    const gs = Number(f.groundspeed || 0);
    if (alt > maxAltM) maxAltM = alt;
    if (gs > maxGsMs) maxGsMs = gs;

    if (takeoffT === null && alt >= 10 && gs >= 6) {
      takeoffT = f.t_rel_s;
    }
    if (takeoffT !== null && alt >= 10 && gs >= 6) {
      landingT = f.t_rel_s;
    }

    const bv = numFinite(f.battery_v);
    if (bv !== null && bv > 1.0) {
      if (minBattV === null || bv < minBattV) {
        minBattV = bv;
        minBattT = f.t_rel_s;
      }
      if (maxBattV === null || bv > maxBattV) {
        maxBattV = bv;
      }
    }
    const ba = numFinite(f.battery_a);
    if (ba !== null && (maxCurrA === null || ba > maxCurrA)) maxCurrA = ba;
    const bm = numFinite(f.battery_mah);
    if (bm !== null && (maxMah === null || bm > maxMah)) maxMah = bm;

    if (f.lat_e7 && f.lon_e7) {
      if (prevLat && prevLon) {
        const step = degE7ToNED(f.lat_e7, f.lon_e7, 0, prevLat, prevLon);
        const d = Math.hypot(step.n, step.e);
        if (d <= 200) distanceM += d;
      }
      prevLat = f.lat_e7;
      prevLon = f.lon_e7;
    }
  }
  if (!Number.isFinite(maxAltM)) maxAltM = 0;

  const detectedCells =
    activeProfile.cellCount > 0 ? activeProfile.cellCount : inferCellCount(maxBattV);

  const isAirborne = (f) => {
    const alt = Number(f.alt_agl_m || 0);
    const gs = Number(f.groundspeed || 0);
    const as = Number(f.airspeed || 0);
    if (maxAltM >= 15) return alt >= 15 && (gs >= 8 || as >= 8);
    return gs >= 8 || as >= 8;
  };

  // Compute battery minimum across airborne/armed frames first (ignore bench unplugging)
  let flightMinBattV = null;
  let flightMinBattT = null;
  let armedMinBattV = null;
  let armedMinBattT = null;
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    const bv = numFinite(f.battery_v);
    if (bv === null || bv <= 5.0) continue;
    if (isAirborne(f)) {
      if (flightMinBattV === null || bv < flightMinBattV) {
        flightMinBattV = bv;
        flightMinBattT = f.t_rel_s;
      }
    }
    if (f.armed) {
      if (armedMinBattV === null || bv < armedMinBattV) {
        armedMinBattV = bv;
        armedMinBattT = f.t_rel_s;
      }
    }
  }
  if (flightMinBattV !== null) {
    minBattV = flightMinBattV;
    minBattT = flightMinBattT;
  } else if (armedMinBattV !== null) {
    minBattV = armedMinBattV;
    minBattT = armedMinBattT;
  } else {
    let fallbackBattV = null;
    let fallbackBattT = null;
    for (let i = 0; i < frames.length; i++) {
      const f = frames[i];
      const bv = numFinite(f.battery_v);
      if (bv !== null && bv > 8.0 && (fallbackBattV === null || bv < fallbackBattV)) {
        fallbackBattV = bv;
        fallbackBattT = f.t_rel_s;
      }
    }
    minBattV = fallbackBattV;
    minBattT = fallbackBattT;
  }

  // --- 1. DROPPING ---
  let hasDropTelemetry = false;
  for (let i = 0; i < frames.length; i++) {
    const d = frames[i]?.drop;
    if (d && (d.DRP_STAT !== undefined || d.DRP_DIST !== undefined || d.DRP_XTK !== undefined)) {
      hasDropTelemetry = true;
      break;
    }
  }
  let dropTopic;
  if (releaseTimesS.length > 0) {
    const tRel = Number(releaseTimesS[0]);
    const relEvt = releaseEvents[0] || frames.find((f) => f.t_rel_s >= tRel) || null;
    const drpXtk = numFinite(relEvt?.drop?.DRP_XTK);
    const drpMiss = numFinite(relEvt?.drop?.DRP_MISS);
    const xtk = drpXtk !== null ? drpXtk : numFinite(relEvt?.xtrack_error_m);
    const rollDeg = relEvt ? Math.abs((Number(relEvt.roll || 0) * 180) / Math.PI) : null;
    const windSpd = numFinite(relEvt?.wind_speed);
    const parts = [];
    if (xtk !== null) parts.push(`XTK ${xtk.toFixed(1)} m`);
    if (drpMiss !== null) parts.push(`Miss ${drpMiss.toFixed(1)} m`);
    if (rollDeg !== null) parts.push(`Roll ${rollDeg.toFixed(0)}°`);
    if (windSpd !== null && windSpd > 0.1) parts.push(`Angin ${windSpd.toFixed(1)} m/s`);
    const badXtk = xtk !== null && Math.abs(xtk) > activeProfile.maxXtkWarnM;
    dropTopic = {
      id: "dropping",
      status: badXtk ? "warn" : "ok",
      badge: badXtk ? "Cek" : "Rilis",
      summary: `${releaseTimesS.length}× @ ${fmtClockShort(tRel)}`,
      detail: parts.length ? parts.join(" · ") : `Rilis @ ${fmtClockShort(tRel)}`,
      focusTimeS: tRel,
      focusWindow: [Math.max(0, tRel - 15), Math.min(dur, tRel + 10)],
      thresholds: []
    };
  } else if (hasDropTelemetry) {
    dropTopic = {
      id: "dropping",
      status: "info",
      badge: "Info",
      summary: "Tanpa rilis",
      detail:
        maxAltM < 30
          ? `Alt maks ${maxAltM.toFixed(1)} m · tanpa rilis`
          : "Skrip drop aktif · tanpa rilis",
      focusTimeS: null,
      focusWindow: null,
      thresholds: []
    };
  } else {
    dropTopic = {
      id: "dropping",
      status: "info",
      badge: "Info",
      summary: "Tanpa rilis",
      detail: "Tidak ada rilis pada log ini",
      focusTimeS: null,
      focusWindow: null,
      thresholds: []
    };
  }

  // --- 2. NAVIGASI & KECEPATAN ---
  let hasAirspeedData = false;
  let minSpeed = null;
  let minSpeedT = null;
  let speedLabel = "AS";
  let maxAbsXtk = null;
  let maxAbsXtkT = null;

  for (const f of frames) {
    if (!isAirborne(f)) continue;
    const as = numFinite(f.airspeed);
    if (as !== null && as > 0.5) {
      hasAirspeedData = true;
      if (minSpeed === null || as < minSpeed) {
        minSpeed = as;
        minSpeedT = f.t_rel_s;
      }
    }
    const xt = numFinite(f.xtrack_error_m);
    if (xt !== null && (maxAbsXtk === null || Math.abs(xt) > maxAbsXtk)) {
      maxAbsXtk = Math.abs(xt);
      maxAbsXtkT = f.t_rel_s;
    }
  }
  if (!hasAirspeedData) {
    speedLabel = "GS";
    for (const f of frames) {
      if (!isAirborne(f)) continue;
      const gs = numFinite(f.groundspeed);
      if (gs !== null && gs > 0.5 && (minSpeed === null || gs < minSpeed)) {
        minSpeed = gs;
        minSpeedT = f.t_rel_s;
      }
    }
  }

  const stallWarnMs = activeProfile.stallSpeedMs + activeProfile.stallMarginMs;
  let navStatus = "info";
  let navBadge = "Info";
  if (minSpeed !== null) {
    if (hasAirspeedData && minSpeed < activeProfile.stallSpeedMs) {
      navStatus = "danger";
      navBadge = "Risiko";
    } else if (
      (hasAirspeedData && minSpeed < stallWarnMs) ||
      (maxAbsXtk !== null && maxAbsXtk > activeProfile.maxXtkWarnM)
    ) {
      navStatus = "warn";
      navBadge = "Cek";
    } else {
      navStatus = "ok";
      navBadge = "Aman";
    }
  }
  const navParts = [];
  if (minSpeed !== null) {
    navParts.push(`Min ${speedLabel} ${minSpeed.toFixed(1)} m/s`);
  }
  if (maxAbsXtk !== null) {
    navParts.push(`XTK ${maxAbsXtk.toFixed(0)} m`);
  }
  const navTopic = {
    id: "navigation",
    status: navStatus,
    badge: navBadge,
    summary: minSpeed !== null ? `Min ${speedLabel} ${minSpeed.toFixed(1)} m/s` : "--",
    detail: navParts.length
      ? `${navParts.join(" · ")} · stall ${activeProfile.stallSpeedMs.toFixed(1)}`
      : "Belum ada fase terbang.",
    focusTimeS: minSpeedT ?? maxAbsXtkT,
    focusWindow:
      minSpeedT !== null
        ? [Math.max(0, minSpeedT - 10), Math.min(dur, minSpeedT + 10)]
        : null,
    thresholds: hasAirspeedData
      ? [
          {
            axis: "left",
            value: activeProfile.stallSpeedMs,
            label: `Stall ${activeProfile.stallSpeedMs.toFixed(1)} m/s`,
            color: "#b91c1c"
          }
        ]
      : []
  };

  // --- 3. ATTITUDE & SERVO ---
  let maxRollErr = null;
  let maxRollErrT = null;
  let maxPitchErr = null;
  let saturatedServos = new Set();

  for (const f of frames) {
    if (!isAirborne(f)) continue;
    const rollDeg = (Number(f.roll || 0) * 180) / Math.PI;
    const pitchDeg = (Number(f.pitch || 0) * 180) / Math.PI;
    const nr = numFinite(f.nav_roll_deg);
    const np = numFinite(f.nav_pitch_deg);
    if (nr !== null) {
      const err = Math.abs(rollDeg - nr);
      if (maxRollErr === null || err > maxRollErr) {
        maxRollErr = err;
        maxRollErrT = f.t_rel_s;
      }
    }
    if (np !== null) {
      const err = Math.abs(pitchDeg - np);
      if (maxPitchErr === null || err > maxPitchErr) {
        maxPitchErr = err;
      }
    }
    for (const ch of [1, 2, 4]) {
      const pwm = numFinite(f[`servo${ch}_pwm`]);
      if (pwm !== null && (pwm <= 1020 || pwm >= 1980)) {
        saturatedServos.add(`CH${ch}`);
      }
    }
  }

  let attStatus = "ok";
  let attBadge = "Aman";
  if (maxRollErr === null && maxPitchErr === null) {
    attStatus = saturatedServos.size > 0 ? "warn" : "info";
    attBadge = saturatedServos.size > 0 ? "Cek" : "Info";
  } else if (
    (maxRollErr !== null && maxRollErr > activeProfile.maxAttErrWarnDeg * 1.5) ||
    saturatedServos.size > 0
  ) {
    attStatus = "warn";
    attBadge = "Cek";
  } else if (
    (maxRollErr !== null && maxRollErr > activeProfile.maxAttErrWarnDeg) ||
    (maxPitchErr !== null && maxPitchErr > activeProfile.maxAttErrWarnDeg)
  ) {
    attStatus = "warn";
    attBadge = "Cek";
  }
  const attParts = [];
  if (maxRollErr !== null) attParts.push(`Roll ${maxRollErr.toFixed(0)}°`);
  if (maxPitchErr !== null) attParts.push(`Pitch ${maxPitchErr.toFixed(0)}°`);
  if (saturatedServos.size > 0) attParts.push(`Mentok ${[...saturatedServos].join(",")}`);
  const attTopic = {
    id: "attitude",
    status: attStatus,
    badge: attBadge,
    summary:
      maxRollErr !== null
        ? `Err Roll ${maxRollErr.toFixed(1)}°`
        : saturatedServos.size > 0
          ? `Mentok ${[...saturatedServos].join(",")}`
          : "Tanpa target",
    detail: attParts.length
      ? attParts.join(" · ")
      : "Tidak ada target nav_roll/DesRoll.",
    focusTimeS: maxRollErrT,
    focusWindow:
      maxRollErrT !== null
        ? [Math.max(0, maxRollErrT - 8), Math.min(dur, maxRollErrT + 8)]
        : null,
    thresholds: []
  };

  // --- 4. DAYA & BATERAI ---
  let pwrStatus = "info";
  let pwrBadge = "Info";
  const pwrThresholds = [];
  let pwrSummary = "--";
  let pwrDetail = "Data baterai tidak tersedia.";

  if (minBattV !== null && detectedCells !== null) {
    const minPackV = Math.round(detectedCells * activeProfile.minCellV * 100) / 100;
    const warnPackV = Math.round(detectedCells * activeProfile.warnCellV * 100) / 100;
    const perCell = minBattV / detectedCells;
    if (minBattV < minPackV) {
      pwrStatus = "danger";
      pwrBadge = "Risiko";
    } else if (minBattV < warnPackV) {
      pwrStatus = "warn";
      pwrBadge = "Cek";
    } else {
      pwrStatus = "ok";
      pwrBadge = "Aman";
    }
    pwrSummary = `Min ${minBattV.toFixed(2)} V (${perCell.toFixed(2)}V/sel)`;
    const pParts = [`${detectedCells}S`, `Min ${minBattV.toFixed(1)} V`];
    if (maxCurrA !== null) pParts.push(`${maxCurrA.toFixed(0)} A`);
    if (maxMah !== null) pParts.push(`${Math.round(maxMah)} mAh`);
    pwrDetail = pParts.join(" · ");
    pwrThresholds.push({
      axis: "left",
      value: minPackV,
      label: `Batas ${minPackV.toFixed(1)} V (${activeProfile.minCellV.toFixed(1)}V/sel)`,
      color: "#b91c1c"
    });
  } else if (minBattV !== null) {
    pwrStatus = "info";
    pwrBadge = "Info";
    pwrSummary = `Min ${minBattV.toFixed(2)} V`;
    pwrDetail = maxCurrA !== null ? `Puncak ${maxCurrA.toFixed(0)} A` : "Jumlah sel tidak diketahui.";
  }
  const pwrTopic = {
    id: "power",
    status: pwrStatus,
    badge: pwrBadge,
    summary: pwrSummary,
    detail: pwrDetail,
    focusTimeS: minBattT,
    focusWindow:
      minBattT !== null
        ? [Math.max(0, minBattT - 10), Math.min(dur, minBattT + 10)]
        : null,
    thresholds: pwrThresholds
  };

  // --- 5. GPS, LINK & GETARAN ---
  let minSats = null;
  let maxHdop = null;
  let minSig = null;
  let maxVibe = null;
  let maxVibeT = null;
  let maxClip = 0;

  for (const f of frames) {
    const sats = numFinite(f.gps_sats);
    if (sats !== null && sats > 0 && (minSats === null || sats < minSats)) minSats = sats;
    const hdop = numFinite(f.gps_hdop);
    if (hdop !== null && hdop > 0 && (maxHdop === null || hdop > maxHdop)) maxHdop = hdop;
    const sig = computeSignalPct(f).pct;
    if (sig !== null && (minSig === null || sig < minSig)) minSig = sig;
    const vx = numFinite(f.vibe_x);
    const vy = numFinite(f.vibe_y);
    const vz = numFinite(f.vibe_z);
    const vPeak = Math.max(vx ?? -1, vy ?? -1, vz ?? -1);
    if (vPeak >= 0 && (maxVibe === null || vPeak > maxVibe)) {
      maxVibe = vPeak;
      maxVibeT = f.t_rel_s;
    }
    const clip = numFinite(f.vibe_clip);
    if (clip !== null && clip > maxClip) maxClip = clip;
  }

  let healthStatus = "ok";
  let healthBadge = "Aman";
  if (maxClip > 0 || (maxVibe !== null && maxVibe >= 60)) {
    healthStatus = "danger";
    healthBadge = "Risiko";
  } else if (
    (maxVibe !== null && maxVibe >= activeProfile.maxVibeWarnMs2) ||
    (maxHdop !== null && maxHdop > activeProfile.maxHdopWarn) ||
    (minSats !== null && minSats < 8)
  ) {
    healthStatus = "warn";
    healthBadge = "Cek";
  } else if (minSats === null && maxVibe === null && minSig === null) {
    healthStatus = "info";
    healthBadge = "Info";
  }

  const hParts = [];
  if (minSats !== null) hParts.push(`${Math.round(minSats)} sat`);
  if (maxHdop !== null) hParts.push(`HDOP ${maxHdop.toFixed(2)}`);
  if (maxVibe !== null) hParts.push(`Vibe ${maxVibe.toFixed(0)}`);
  if (maxClip > 0) hParts.push(`Clip ${maxClip}`);
  else if (minSig !== null) hParts.push(`Sig ${Math.round(minSig)}%`);
  const healthTopic = {
    id: "health",
    status: healthStatus,
    badge: healthBadge,
    summary:
      maxVibe !== null
        ? `Vibe ${maxVibe.toFixed(1)} m/s²`
        : minSats !== null
          ? `Min ${Math.round(minSats)} sat`
          : minSig !== null
            ? `Sig ${Math.round(minSig)}%`
            : "--",
    detail: hParts.length ? hParts.join(" · ") : "Data GPS/sensor minim.",
    focusTimeS: maxVibeT,
    focusWindow:
      maxVibeT !== null && maxVibe >= activeProfile.maxVibeWarnMs2
        ? [Math.max(0, maxVibeT - 8), Math.min(dur, maxVibeT + 8)]
        : null,
    thresholds:
      maxVibe !== null
        ? [
            {
              axis: "left",
              value: activeProfile.maxVibeWarnMs2,
              label: `Batas Vibe ${activeProfile.maxVibeWarnMs2}`,
              color: "#b45309"
            }
          ]
        : []
  };

  const topics = [dropTopic, navTopic, attTopic, pwrTopic, healthTopic];
  const topicsById = Object.fromEntries(topics.map((t) => [t.id, t]));

  // --- Key Moments ---
  const moments = [];
  if (takeoffT !== null) {
    moments.push({
      id: "takeoff",
      label: "Takeoff",
      timeS: takeoffT,
      window: [Math.max(0, takeoffT - 5), Math.min(dur, takeoffT + 15)],
      topicId: "navigation",
      kind: "neutral"
    });
  }
  if (releaseTimesS.length > 0) {
    const tRel = Number(releaseTimesS[0]);
    moments.push({
      id: "final-pass",
      label: "Final Pass",
      timeS: Math.max(0, tRel - 15),
      window: [Math.max(0, tRel - 15), Math.min(dur, tRel + 10)],
      topicId: "dropping",
      kind: "accent"
    });
    moments.push({
      id: "release",
      label: `Release ${fmtClockShort(tRel)}`,
      timeS: tRel,
      window: [Math.max(0, tRel - 8), Math.min(dur, tRel + 8)],
      topicId: "dropping",
      kind: "signal"
    });
  }
  if (minSpeedT !== null && (navStatus === "danger" || navStatus === "warn")) {
    moments.push({
      id: "min-speed",
      label: `Min ${speedLabel}`,
      timeS: minSpeedT,
      window: [Math.max(0, minSpeedT - 10), Math.min(dur, minSpeedT + 10)],
      topicId: "navigation",
      kind: navStatus === "danger" ? "danger" : "warn"
    });
  }
  if (maxAbsXtkT !== null && maxAbsXtk !== null && maxAbsXtk > activeProfile.maxXtkWarnM) {
    moments.push({
      id: "max-xtk",
      label: "Max XTK",
      timeS: maxAbsXtkT,
      window: [Math.max(0, maxAbsXtkT - 10), Math.min(dur, maxAbsXtkT + 10)],
      topicId: "navigation",
      kind: "warn"
    });
  }
  if (minBattT !== null && (pwrStatus === "danger" || pwrStatus === "warn")) {
    moments.push({
      id: "min-batt",
      label: "Min Batt",
      timeS: minBattT,
      window: [Math.max(0, minBattT - 10), Math.min(dur, minBattT + 10)],
      topicId: "power",
      kind: pwrStatus === "danger" ? "danger" : "warn"
    });
  }
  if (landingT !== null && takeoffT !== null && landingT - takeoffT > 10) {
    moments.push({
      id: "landing",
      label: "Landing",
      timeS: landingT,
      window: [Math.max(0, landingT - 15), Math.min(dur, landingT + 5)],
      topicId: "navigation",
      kind: "neutral"
    });
  }

  return {
    logFormat,
    profile: activeProfile,
    flightStats: {
      durationS: dur,
      distanceM,
      maxAltM,
      maxGsMs,
      minBattV,
      maxBattV,
      maxCurrA,
      maxMah,
      detectedCells,
      takeoffT,
      landingT
    },
    topics,
    topicsById,
    moments
  };
}
