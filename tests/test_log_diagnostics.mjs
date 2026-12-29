import assert from "node:assert/strict";
import {
  detectAvailableSignals,
  getSeriesColor,
  materializeSeries,
  resolveTopicSeries
} from "../viewer/src/logCatalog.js";
import {
  analyzeFlightLog,
  inferCellCount,
  resolveActiveProfile
} from "../viewer/src/logDiagnostics.js";

const mockConfig = {
  logDiagnostics: {
    stallSpeedMs: 13.0,
    stallMarginMs: 2.0,
    cellCount: 0,
    minCellV: 3.7,
    warnCellV: 3.8,
    maxXtkWarnM: 15.0,
    maxAttErrWarnDeg: 12.0,
    maxVibeWarnMs2: 30.0,
    maxHdopWarn: 2.0
  }
};

// 1. Cell count auto-detection
assert.equal(inferCellCount(12.6), 3);
assert.equal(inferCellCount(16.8), 4);
assert.equal(inferCellCount(25.2), 6);
assert.equal(inferCellCount(33.6), 8);
assert.equal(inferCellCount(null), null);

// 2. Ground idle must NOT trigger stall risk & 6S auto-detected cleanly
const idleAndFlight = [
  { t_rel_s: 0, alt_agl_m: 0.2, groundspeed: 0.5, airspeed: 1.0, battery_v: 25.0, roll: 0, pitch: 0, gps_sats: 14, gps_hdop: 0.9 },
  { t_rel_s: 10, alt_agl_m: 45, groundspeed: 18.0, airspeed: 17.5, battery_v: 23.8, roll: 0.1, pitch: 0.02, nav_roll_deg: 6.0, nav_pitch_deg: 1.0, gps_sats: 14, gps_hdop: 0.9 },
  { t_rel_s: 20, alt_agl_m: 50, groundspeed: 16.0, airspeed: 16.0, battery_v: 23.0, roll: 0.05, pitch: 0.0, nav_roll_deg: 3.0, nav_pitch_deg: 0.0, gps_sats: 14, gps_hdop: 0.9 }
];
const defaultProf = resolveActiveProfile(mockConfig);
const okDiag = analyzeFlightLog({
  frames: idleAndFlight,
  durationS: 20,
  releaseTimesS: [15],
  releaseEvents: [idleAndFlight[1]],
  logFormat: "tlog",
  profile: defaultProf
});
assert.equal(okDiag.topicsById.navigation.status, "ok");
assert.equal(okDiag.topicsById.power.status, "ok");
assert.equal(okDiag.flightStats.detectedCells, 6);
assert.equal(okDiag.topicsById.power.thresholds[0].value, 22.2);
assert.equal(okDiag.topicsById.dropping.status, "ok");

// 3. Stall danger (< 13 m/s airborne), low batt (< 22.2 V for 6S), vibe clipping, non-drop is calm Info
const badFrames = [
  { t_rel_s: 0, alt_agl_m: 45, groundspeed: 14.0, airspeed: 12.1, armed: true, battery_v: 21.8, roll: 0.4, pitch: 0.0, nav_roll_deg: 0.0, nav_pitch_deg: 0.0, vibe_x: 12, vibe_y: 15, vibe_z: 35, vibe_clip: 0, gps_sats: 12, gps_hdop: 1.0 },
  { t_rel_s: 15, alt_agl_m: 45, groundspeed: 16.0, airspeed: 16.0, armed: true, battery_v: 24.8, roll: 0.0, pitch: 0.0, nav_roll_deg: 0.0, nav_pitch_deg: 0.0, vibe_x: 10, vibe_y: 10, vibe_z: 62, vibe_clip: 4, gps_sats: 12, gps_hdop: 1.0 }
];
const badDiag = analyzeFlightLog({
  frames: badFrames,
  durationS: 15,
  releaseTimesS: [],
  releaseEvents: [],
  logFormat: "bin",
  profile: defaultProf
});
assert.equal(badDiag.topicsById.navigation.status, "danger");
assert.equal(badDiag.topicsById.navigation.badge, "Risiko");
assert.equal(badDiag.topicsById.power.status, "danger");
assert.equal(badDiag.topicsById.power.badge, "Risiko");
assert.equal(badDiag.topicsById.health.status, "danger");
assert.equal(badDiag.topicsById.health.badge, "Risiko");
assert.equal(badDiag.topicsById.attitude.status, "warn");
assert.equal(badDiag.topicsById.attitude.badge, "Cek");
assert.equal(badDiag.topicsById.dropping.status, "info");
assert.equal(badDiag.topicsById.dropping.badge, "Info");

// 3b. Bench unplug (4.8V disarmed on ground) must NOT trigger low batt when flight is 23.5V
const benchFrames = [
  { t_rel_s: 0, alt_agl_m: 0.0, groundspeed: 0.0, airspeed: 0.0, armed: false, battery_v: 4.8, gps_sats: 14, gps_hdop: 0.9 },
  { t_rel_s: 10, alt_agl_m: 40.0, groundspeed: 16.0, airspeed: 16.5, armed: true, battery_v: 23.5, gps_sats: 14, gps_hdop: 0.9 },
  { t_rel_s: 20, alt_agl_m: 40.0, groundspeed: 17.0, airspeed: 17.0, armed: true, battery_v: 23.2, gps_sats: 14, gps_hdop: 0.9 },
  { t_rel_s: 30, alt_agl_m: 0.0, groundspeed: 0.0, airspeed: 0.0, armed: false, battery_v: 4.9, gps_sats: 14, gps_hdop: 0.9 }
];
const benchDiag = analyzeFlightLog({
  frames: benchFrames,
  durationS: 30,
  releaseTimesS: [],
  releaseEvents: [],
  logFormat: "tlog",
  profile: defaultProf
});
assert.equal(benchDiag.topicsById.power.status, "ok");
assert.equal(benchDiag.topicsById.power.badge, "Aman");
assert.equal(benchDiag.flightStats.minBattV, 23.2);

// 4. Unified config auto-detects 4S battery from peak 16.6 V & non-drop stays Info
const fourSDiag = analyzeFlightLog({
  frames: [
    { t_rel_s: 0, alt_agl_m: 35, groundspeed: 17, airspeed: 16, battery_v: 16.6, gps_sats: 12, gps_hdop: 1.0 },
    { t_rel_s: 10, alt_agl_m: 35, groundspeed: 17, airspeed: 15.5, battery_v: 15.2, gps_sats: 12, gps_hdop: 1.0 }
  ],
  durationS: 10,
  releaseTimesS: [],
  releaseEvents: [],
  logFormat: "tlog",
  profile: defaultProf
});
assert.equal(fourSDiag.flightStats.detectedCells, 4);
assert.equal(fourSDiag.topicsById.power.status, "ok");
assert.equal(fourSDiag.topicsById.dropping.status, "info");

// 5. Catalog availability detection & .bin topic adaptation
const avail = detectAvailableSignals(badFrames);
assert.equal(avail.has("vibe.z"), true);
assert.equal(avail.has("drop.dist"), false);
const healthSeries = resolveTopicSeries("health", avail, "bin");
assert.equal(healthSeries.some((s) => s.signalId === "vibe.z" && s.visible), true);

// 6. Dynamic slot-based high-contrast colors
const mixedSeries = materializeSeries([
  { signalId: "flight.airspeed", axis: "left", visible: true },
  { signalId: "att.roll", axis: "left", visible: true },
  { signalId: "power.volt", axis: "left", visible: true },
  { signalId: "servo.c1", axis: "right", visible: true }
]);
assert.equal(new Set(mixedSeries.map((s) => s.color)).size, 4);
assert.match(getSeriesColor(12), /^hsl\(\d+,\s*72%,\s*38%\)$/);

console.log("OK: logDiagnostics & logCatalog verified");
