const CUSTOM_PRESETS_KEY = "espyro.logs.customPresets.v1";

/**
 * Palet dinamis kontras tinggi untuk latar putih (#ffffff).
 * Warna diberikan berdasarkan urutan slot aktif (data 1, data 2, ...), bukan nama parameter.
 */
export const CHART_PALETTE = [
  "#16497b", // Navy Marine (ESPYRO)
  "#dc2626", // Crimson Red
  "#15803d", // Forest Green
  "#d97706", // Amber Orange
  "#7c3aed", // Royal Violet
  "#0891b2", // Deep Cyan
  "#db2777", // Magenta Pink
  "#4f46e5", // Indigo
  "#65a30d", // Olive Lime
  "#334155"  // Slate Charcoal
];

export function getSeriesColor(index = 0) {
  const i = Math.max(0, Math.floor(Number(index) || 0));
  if (i < CHART_PALETTE.length) {
    return CHART_PALETTE[i];
  }
  // Golden-angle fallback untuk > 10 garis agar tetap terpisah & terbaca di latar putih
  const hue = Math.round((i * 137.508) % 360);
  return `hsl(${hue}, 72%, 38%)`;
}

function numOrNull(v) {
  if (v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function radToDegOrNull(v) {
  if (v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? (n * 180) / Math.PI : null;
}

function yawDegOrNull(v) {
  if (v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? ((((n * 180) / Math.PI) % 360) + 360) % 360 : null;
}

export function computeSignalPct(f) {
  if (f?.radio_rssi != null && Number(f.radio_rssi) >= 0) {
    return {
      pct: Math.round(Math.min(100, (Number(f.radio_rssi) / 254) * 100)),
      src: "Radio"
    };
  }
  if (f?.rc_rssi != null && Number(f.rc_rssi) >= 0) {
    return {
      pct: Math.round(Math.min(100, (Number(f.rc_rssi) / 254) * 100)),
      src: "RC"
    };
  }
  if (f?.link_drop_pct != null && Number.isFinite(Number(f.link_drop_pct))) {
    return {
      pct: Math.round(Math.max(0, Math.min(100, 100 - Number(f.link_drop_pct)))),
      src: "Link"
    };
  }
  return { pct: null, src: "No RSSI" };
}

export const SIGNAL_CATEGORIES = [
  { id: "all", label: "Semua" },
  { id: "flight", label: "Terbang & Angin" },
  { id: "attitude", label: "Attitude & Kontrol" },
  { id: "actuator", label: "Aktuator / Servo" },
  { id: "power", label: "Daya" },
  { id: "gps", label: "GPS, Link & Getaran" },
  { id: "dropping", label: "Dropping" }
];

export const SIGNAL_CATALOG = [
  // Terbang & Angin
  {
    id: "flight.airspeed",
    label: "Airspeed (AS)",
    unit: "m/s",
    category: "flight",
    color: "#16497b",
    defaultAxis: "left",
    dashed: false,
    source: "VFR_HUD.airspeed / ARSP.Airspeed",
    description: "Kecepatan pesawat terhadap udara (kunci deteksi stall).",
    getValue: (f) => numOrNull(f.airspeed)
  },
  {
    id: "tecs.sp_dem",
    label: "Target Speed (TECS)",
    unit: "m/s",
    category: "flight",
    color: "#1d4ed8",
    defaultAxis: "left",
    dashed: true,
    source: "TECS.spdem",
    description: "Target airspeed yang diminta pengendali energi TECS (.bin).",
    getValue: (f) => numOrNull(f.tecs_sp_dem)
  },
  {
    id: "flight.groundspeed",
    label: "Groundspeed (GS)",
    unit: "m/s",
    category: "flight",
    color: "#0284c7",
    defaultAxis: "left",
    dashed: false,
    source: "VFR_HUD.groundspeed / GPS.Spd",
    description: "Kecepatan pesawat terhadap tanah (dipengaruhi angin).",
    getValue: (f) => numOrNull(f.groundspeed)
  },
  {
    id: "flight.alt_agl",
    label: "Altitude AGL",
    unit: "m",
    category: "flight",
    color: "#15803d",
    defaultAxis: "right",
    dashed: false,
    source: "GLOBAL_POSITION_INT.relative_alt / POS.RelHomeAlt",
    description: "Ketinggian pesawat relatif terhadap titik Home.",
    getValue: (f) => numOrNull(f.alt_agl_m)
  },
  {
    id: "tecs.h_dem",
    label: "Target Alt (TECS)",
    unit: "m",
    category: "flight",
    color: "#16a34a",
    defaultAxis: "right",
    dashed: true,
    source: "TECS.hdem",
    description: "Target ketinggian yang diminta pengendali energi TECS (.bin).",
    getValue: (f) => numOrNull(f.tecs_h_dem)
  },
  {
    id: "flight.throttle",
    label: "Throttle",
    unit: "%",
    category: "flight",
    color: "#b45309",
    defaultAxis: "right",
    dashed: false,
    source: "VFR_HUD.throttle / CTUN.ThO",
    description: "Persentase bukaan gas motor dari autopilot/pilot.",
    getValue: (f) => numOrNull(f.throttle),
    format: (v) => `${Math.round(v)}%`
  },
  {
    id: "flight.wind_speed",
    label: "Kecepatan Angin",
    unit: "m/s",
    category: "flight",
    color: "#0e7490",
    defaultAxis: "left",
    dashed: false,
    source: "WIND.speed / XKF2.VWN,VWE",
    description: "Estimasi laju angin dari EKF pesawat.",
    getValue: (f) => numOrNull(f.wind_speed)
  },
  {
    id: "flight.wind_from",
    label: "Arah Angin (Dari)",
    unit: "°",
    category: "flight",
    color: "#0369a1",
    defaultAxis: "right",
    dashed: false,
    source: "WIND.direction / XKF2",
    description: "Arah mata angin tempat angin berhembus datang.",
    getValue: (f) => numOrNull(f.wind_from_deg),
    format: (v) => `${Math.round(v)}°`
  },
  {
    id: "flight.xtrack",
    label: "Cross-Track Error (XTK)",
    unit: "m",
    category: "flight",
    color: "#c2410c",
    defaultAxis: "right",
    dashed: false,
    source: "NAV_CONTROLLER_OUTPUT.xtrack_error / NTUN.XT",
    description: "Jarak menyimpang ke samping dari garis jalur misi.",
    getValue: (f) => numOrNull(f.xtrack_error_m)
  },
  {
    id: "flight.wp_dist",
    label: "Jarak ke WP",
    unit: "m",
    category: "flight",
    color: "#475569",
    defaultAxis: "right",
    dashed: false,
    source: "NAV_CONTROLLER_OUTPUT.wp_dist / NTUN.WpDist",
    description: "Jarak mendatar menuju waypoint aktif.",
    getValue: (f) => numOrNull(f.wp_dist_m),
    format: (v) => `${v.toFixed(0)} m`
  },

  // Attitude & Kontrol
  {
    id: "att.roll",
    label: "Roll (Aktual)",
    unit: "°",
    category: "attitude",
    color: "#16497b",
    defaultAxis: "left",
    dashed: false,
    source: "ATTITUDE.roll / ATT.Roll",
    description: "Sudut miring sayap aktual pesawat (positif = kanan turun).",
    getValue: (f) => radToDegOrNull(f.roll)
  },
  {
    id: "ctrl.nav_roll",
    label: "Target Roll",
    unit: "°",
    category: "attitude",
    color: "#2563eb",
    defaultAxis: "left",
    dashed: true,
    source: "NAV_CONTROLLER_OUTPUT.nav_roll / ATT.DesRoll",
    description: "Sudut roll yang diminta autopilot (bandingkan dengan aktual).",
    getValue: (f) => numOrNull(f.nav_roll_deg)
  },
  {
    id: "att.pitch",
    label: "Pitch (Aktual)",
    unit: "°",
    category: "attitude",
    color: "#b45309",
    defaultAxis: "left",
    dashed: false,
    source: "ATTITUDE.pitch / ATT.Pitch",
    description: "Sudut dongak/tukik hidung aktual pesawat.",
    getValue: (f) => radToDegOrNull(f.pitch)
  },
  {
    id: "ctrl.nav_pitch",
    label: "Target Pitch",
    unit: "°",
    category: "attitude",
    color: "#d97706",
    defaultAxis: "left",
    dashed: true,
    source: "NAV_CONTROLLER_OUTPUT.nav_pitch / ATT.DesPitch",
    description: "Sudut pitch yang diminta autopilot (bandingkan dengan aktual).",
    getValue: (f) => numOrNull(f.nav_pitch_deg)
  },
  {
    id: "att.yaw",
    label: "Yaw / Heading",
    unit: "°",
    category: "attitude",
    color: "#0284c7",
    defaultAxis: "right",
    dashed: false,
    source: "ATTITUDE.yaw / ATT.Yaw",
    description: "Arah hadap hidung pesawat terhadap Utara sejati (0–360°).",
    getValue: (f) => yawDegOrNull(f.yaw),
    format: (v) => `${v.toFixed(0)}°`
  },

  // Aktuator / Servo
  {
    id: "servo.c1",
    label: "Servo 1 (CH1)",
    unit: "µs",
    category: "actuator",
    color: "#16497b",
    defaultAxis: "right",
    dashed: false,
    source: "SERVO_OUTPUT_RAW.servo1_raw / RCOU.C1",
    description: "PWM keluaran kanal 1 (umumnya aileron).",
    getValue: (f) => numOrNull(f.servo1_pwm),
    format: (v) => `${Math.round(v)} µs`
  },
  {
    id: "servo.c2",
    label: "Servo 2 (CH2)",
    unit: "µs",
    category: "actuator",
    color: "#b45309",
    defaultAxis: "right",
    dashed: false,
    source: "SERVO_OUTPUT_RAW.servo2_raw / RCOU.C2",
    description: "PWM keluaran kanal 2 (umumnya elevator).",
    getValue: (f) => numOrNull(f.servo2_pwm),
    format: (v) => `${Math.round(v)} µs`
  },
  {
    id: "servo.c3",
    label: "Servo 3 (CH3 / Motor)",
    unit: "µs",
    category: "actuator",
    color: "#b91c1c",
    defaultAxis: "right",
    dashed: false,
    source: "SERVO_OUTPUT_RAW.servo3_raw / RCOU.C3",
    description: "PWM keluaran kanal 3 (umumnya ESC throttle motor).",
    getValue: (f) => numOrNull(f.servo3_pwm),
    format: (v) => `${Math.round(v)} µs`
  },
  {
    id: "servo.c4",
    label: "Servo 4 (CH4)",
    unit: "µs",
    category: "actuator",
    color: "#0284c7",
    defaultAxis: "right",
    dashed: false,
    source: "SERVO_OUTPUT_RAW.servo4_raw / RCOU.C4",
    description: "PWM keluaran kanal 4 (umumnya rudder).",
    getValue: (f) => numOrNull(f.servo4_pwm),
    format: (v) => `${Math.round(v)} µs`
  },
  {
    id: "servo.c8",
    label: "Servo 8 (Drop)",
    unit: "µs",
    category: "actuator",
    color: "#15803d",
    defaultAxis: "right",
    dashed: false,
    source: "SERVO_OUTPUT_RAW.servo8_raw / RCOU.C8",
    description: "PWM aktuator mekanisme rilis payload LELA.",
    getValue: (f) => numOrNull(f.servo8_pwm),
    format: (v) => `${Math.round(v)} µs`
  },

  // Daya
  {
    id: "power.volt",
    label: "Tegangan Baterai",
    unit: "V",
    category: "power",
    color: "#16497b",
    defaultAxis: "left",
    dashed: false,
    source: "SYS_STATUS.voltage_battery / BAT.Volt",
    description: "Tegangan pack baterai utama (waspadai sag saat gas tinggi).",
    getValue: (f) => (f.battery_v != null && Number(f.battery_v) > 0 ? Number(f.battery_v) : null),
    format: (v) => `${v.toFixed(2)} V`
  },
  {
    id: "power.curr",
    label: "Arus Motor",
    unit: "A",
    category: "power",
    color: "#b91c1c",
    defaultAxis: "right",
    dashed: false,
    source: "SYS_STATUS.current_battery / BAT.Curr",
    description: "Konsumsi arus listrik total saat terbang.",
    getValue: (f) => numOrNull(f.battery_a),
    format: (v) => `${v.toFixed(1)} A`
  },
  {
    id: "power.mah",
    label: "Konsumsi Energi",
    unit: "mAh",
    category: "power",
    color: "#7c3aed",
    defaultAxis: "right",
    dashed: false,
    source: "BATTERY_STATUS.current_consumed / BAT.CurrTot",
    description: "Total kapasitas baterai yang sudah terpakai.",
    getValue: (f) => numOrNull(f.battery_mah),
    format: (v) => `${Math.round(v)} mAh`
  },
  {
    id: "power.pct",
    label: "Sisa Baterai",
    unit: "%",
    category: "power",
    color: "#15803d",
    defaultAxis: "right",
    dashed: false,
    source: "SYS_STATUS.battery_remaining / BAT.RemPct",
    description: "Estimasi persentase kapasitas baterai tersisa.",
    getValue: (f) => (f.battery_pct != null && Number(f.battery_pct) >= 0 ? Number(f.battery_pct) : null),
    format: (v) => `${Math.round(v)}%`
  },

  // GPS, Link & Getaran
  {
    id: "gps.sats",
    label: "Satelit GPS",
    unit: "sat",
    category: "gps",
    color: "#15803d",
    defaultAxis: "left",
    dashed: false,
    source: "GPS_RAW_INT.satellites_visible / GPS.NSats",
    description: "Jumlah satelit GPS yang terkunci (ideal >= 10 sat).",
    getValue: (f) => numOrNull(f.gps_sats),
    format: (v) => `${Math.round(v)} sat`
  },
  {
    id: "gps.hdop",
    label: "GPS HDOP",
    unit: "",
    category: "gps",
    color: "#b45309",
    defaultAxis: "left",
    dashed: false,
    source: "GPS_RAW_INT.eph / GPS.HDop",
    description: "Kualitas sebaran satelit (semakin kecil semakin akurat, ideal < 1.5).",
    getValue: (f) => numOrNull(f.gps_hdop),
    format: (v) => v.toFixed(2)
  },
  {
    id: "link.signal",
    label: "Kualitas Sinyal",
    unit: "%",
    category: "gps",
    color: "#16497b",
    defaultAxis: "right",
    dashed: false,
    source: "RADIO_STATUS / RC_CHANNELS.rssi / RSSI.RXRSSI",
    description: "Kekuatan sinyal radio telemetri atau RC (%).",
    getValue: (f) => computeSignalPct(f).pct,
    format: (v) => `${Math.round(v)}%`
  },
  {
    id: "vibe.x",
    label: "Getaran X (IMU)",
    unit: "m/s²",
    category: "gps",
    color: "#dc2626",
    defaultAxis: "left",
    dashed: false,
    source: "VIBE.VibeX / VIBRATION.vibration_x",
    description: "Getaran sumbu depan-belakang (aman < 30 m/s²).",
    getValue: (f) => numOrNull(f.vibe_x)
  },
  {
    id: "vibe.y",
    label: "Getaran Y (IMU)",
    unit: "m/s²",
    category: "gps",
    color: "#ea580c",
    defaultAxis: "left",
    dashed: false,
    source: "VIBE.VibeY / VIBRATION.vibration_y",
    description: "Getaran sumbu kiri-kanan sayap (aman < 30 m/s²).",
    getValue: (f) => numOrNull(f.vibe_y)
  },
  {
    id: "vibe.z",
    label: "Getaran Z (IMU)",
    unit: "m/s²",
    category: "gps",
    color: "#9333ea",
    defaultAxis: "left",
    dashed: false,
    source: "VIBE.VibeZ / VIBRATION.vibration_z",
    description: "Getaran vertikal rangka/propeller (aman < 30 m/s²).",
    getValue: (f) => numOrNull(f.vibe_z)
  },

  // Dropping
  {
    id: "drop.dist",
    label: "Jarak Target (DRP_DIST)",
    unit: "m",
    category: "dropping",
    color: "#16497b",
    defaultAxis: "left",
    dashed: false,
    source: "NAMED_VALUE_FLOAT.DRP_DIST",
    description: "Jarak pesawat ke titik target drop saat final pass (.tlog).",
    getValue: (f) => numOrNull(f.drop?.DRP_DIST)
  },
  {
    id: "drop.xtk",
    label: "Deviasi Garis (DRP_XTK)",
    unit: "m",
    category: "dropping",
    color: "#b45309",
    defaultAxis: "left",
    dashed: false,
    source: "NAMED_VALUE_FLOAT.DRP_XTK",
    description: "Simpangan samping dari garis target drop (gate <= 15 m).",
    getValue: (f) => numOrNull(f.drop?.DRP_XTK)
  },
  {
    id: "drop.miss",
    label: "Prediksi Miss (DRP_MISS)",
    unit: "m",
    category: "dropping",
    color: "#b91c1c",
    defaultAxis: "left",
    dashed: false,
    source: "NAMED_VALUE_FLOAT.DRP_MISS",
    description: "Estimasi jarak meleset titik jatuh terhadap target (.tlog).",
    getValue: (f) => numOrNull(f.drop?.DRP_MISS)
  },
  {
    id: "drop.tgo",
    label: "Waktu ke Rilis (DRP_TGO)",
    unit: "s",
    category: "dropping",
    color: "#0284c7",
    defaultAxis: "left",
    dashed: false,
    source: "NAMED_VALUE_FLOAT.DRP_TGO",
    description: "Hitung mundur estimasi detik menuju titik rilis optimal.",
    getValue: (f) => numOrNull(f.drop?.DRP_TGO),
    format: (v) => `${v.toFixed(2)} s`
  },
  {
    id: "drop.rho",
    label: "Kerapatan Udara (DRP_RHO)",
    unit: "kg/m³",
    category: "dropping",
    color: "#475569",
    defaultAxis: "right",
    dashed: false,
    source: "NAMED_VALUE_FLOAT.DRP_RHO",
    description: "Massa jenis udara barometrik yang dipakai solver RK4 Lua.",
    getValue: (f) => numOrNull(f.drop?.DRP_RHO),
    format: (v) => `${v.toFixed(3)} kg/m³`
  },
  {
    id: "drop.stat",
    label: "Status Gate (DRP_STAT)",
    unit: "",
    category: "dropping",
    color: "#15803d",
    defaultAxis: "right",
    dashed: true,
    source: "NAMED_VALUE_FLOAT.DRP_STAT",
    description: "Status skrip drop_calc.lua (0=Idle, 1=Block, 2=Armed, 3=Released).",
    getValue: (f) => numOrNull(f.drop?.DRP_STAT),
    format: (v) => `${Math.round(v)}`
  }
];

export const SIGNAL_BY_ID = Object.fromEntries(SIGNAL_CATALOG.map((s) => [s.id, s]));

export function detectAvailableSignals(frames) {
  const available = new Set();
  if (!Array.isArray(frames) || !frames.length) return available;
  for (const sig of SIGNAL_CATALOG) {
    for (let i = 0; i < frames.length; i++) {
      const v = sig.getValue(frames[i]);
      if (v != null && Number.isFinite(v)) {
        available.add(sig.id);
        break;
      }
    }
  }
  return available;
}

export const EVALUATION_TOPICS = [
  {
    id: "dropping",
    shortTitle: "Dropping",
    title: "Evaluasi Dropping",
    guidance: "Cek momen rilis Servo 8, deviasi jalur (XTK/DRP_XTK), dan kecepatan angin saat final pass.",
    docsUrl: "https://ardupilot.org/plane/docs/common-lua-scripts.html",
    docsLabel: "Docs: Lua Scripting",
    defaultSeries: [
      { signalId: "drop.dist", axis: "left", visible: true },
      { signalId: "drop.xtk", axis: "left", visible: true },
      { signalId: "drop.miss", axis: "left", visible: true },
      { signalId: "servo.c8", axis: "right", visible: true }
    ],
    fallbackSeries: [
      { signalId: "flight.xtrack", axis: "left", visible: true },
      { signalId: "flight.wind_speed", axis: "left", visible: true },
      { signalId: "flight.alt_agl", axis: "left", visible: true },
      { signalId: "servo.c8", axis: "right", visible: true }
    ]
  },
  {
    id: "navigation",
    shortTitle: "Jalur & Speed",
    title: "Navigasi & Kecepatan",
    guidance: "Pantau AS terhadap garis batas stall, kestabilan ketinggian, throttle, dan deviasi jalur (XTK).",
    docsUrl: "https://ardupilot.org/plane/docs/common-diagnosing-problems-using-logs.html",
    docsLabel: "Docs: Flight Logs",
    defaultSeries: [
      { signalId: "flight.airspeed", axis: "left", visible: true },
      { signalId: "tecs.sp_dem", axis: "left", visible: true },
      { signalId: "flight.groundspeed", axis: "left", visible: true },
      { signalId: "flight.alt_agl", axis: "right", visible: true },
      { signalId: "flight.xtrack", axis: "right", visible: false }
    ]
  },
  {
    id: "attitude",
    shortTitle: "Attitude & Servo",
    title: "Kendali Sikap & Servo",
    guidance: "Bandingkan garis solid (aktual) vs putus-putus (target autopilot) untuk mendeteksi osilasi atau lambat belok.",
    docsUrl: "https://ardupilot.org/plane/docs/tuning-roll-pitch-controllers.html",
    docsLabel: "Docs: Roll/Pitch",
    defaultSeries: [
      { signalId: "att.roll", axis: "left", visible: true },
      { signalId: "ctrl.nav_roll", axis: "left", visible: true },
      { signalId: "att.pitch", axis: "left", visible: true },
      { signalId: "ctrl.nav_pitch", axis: "left", visible: true },
      { signalId: "servo.c1", axis: "right", visible: false }
    ]
  },
  {
    id: "power",
    shortTitle: "Daya & Propulsi",
    title: "Daya & Baterai",
    guidance: "Waspadai tegangan jatuh di bawah batas habis (3.7 V/sel) saat throttle atau arus naik.",
    docsUrl: "https://ardupilot.org/plane/docs/common-power-module-configuration-in-mission-planner.html",
    docsLabel: "Docs: Power",
    defaultSeries: [
      { signalId: "power.volt", axis: "left", visible: true },
      { signalId: "power.curr", axis: "right", visible: true },
      { signalId: "flight.throttle", axis: "right", visible: true }
    ]
  },
  {
    id: "health",
    shortTitle: "GPS & Sensor",
    title: "GPS, Link & Getaran",
    guidance: "Cek jumlah satelit, akurasi HDOP, kualitas sinyal radio, dan getaran IMU (khusus .bin).",
    docsUrl: "https://ardupilot.org/plane/docs/common-measuring-vibration.html",
    docsLabel: "Docs: Vibration & GPS",
    defaultSeries: [
      { signalId: "gps.sats", axis: "left", visible: true },
      { signalId: "gps.hdop", axis: "left", visible: true },
      { signalId: "link.signal", axis: "right", visible: true }
    ],
    binExtraSeries: [
      { signalId: "vibe.x", axis: "left", visible: true },
      { signalId: "vibe.y", axis: "left", visible: true },
      { signalId: "vibe.z", axis: "left", visible: true }
    ]
  }
];

export const TOPIC_BY_ID = Object.fromEntries(EVALUATION_TOPICS.map((t) => [t.id, t]));

export function resolveTopicSeries(topicId, availableSet = new Set(), logFormat = "tlog") {
  const topic = TOPIC_BY_ID[topicId] || EVALUATION_TOPICS[1];
  let defs = topic.defaultSeries;

  if (topic.id === "dropping") {
    const hasDrp =
      availableSet.has("drop.dist") ||
      availableSet.has("drop.xtk") ||
      availableSet.has("drop.miss");
    if (!hasDrp && topic.fallbackSeries) {
      defs = topic.fallbackSeries;
    }
  }

  let resolved = defs
    .filter((d) => SIGNAL_BY_ID[d.signalId])
    .filter((d) => availableSet.size === 0 || availableSet.has(d.signalId))
    .map((d) => ({ signalId: d.signalId, axis: d.axis, visible: d.visible !== false }));

  if (topic.id === "health" && (logFormat === "bin" || availableSet.has("vibe.x"))) {
    const hasVibe =
      availableSet.has("vibe.x") ||
      availableSet.has("vibe.y") ||
      availableSet.has("vibe.z");
    if (hasVibe) {
      resolved = [
        ...resolved.map((s) =>
          s.signalId === "gps.sats" || s.signalId === "gps.hdop" ? { ...s, visible: false } : s
        ),
        ...topic.binExtraSeries
          .filter((d) => availableSet.has(d.signalId))
          .map((d) => ({ signalId: d.signalId, axis: d.axis, visible: true }))
      ];
    }
  }

  if (!resolved.length && availableSet.size > 0) {
    resolved = defs
      .filter((d) => SIGNAL_BY_ID[d.signalId])
      .map((d) => ({ signalId: d.signalId, axis: d.axis, visible: d.visible !== false }));
  }

  return resolved;
}

export function materializeSeries(seriesDefs) {
  let slot = 0;
  return (seriesDefs || [])
    .map((def) => {
      const meta = SIGNAL_BY_ID[def.signalId];
      if (!meta) return null;
      const color = def.color || getSeriesColor(slot);
      slot += 1;
      return {
        key: meta.id,
        signalId: meta.id,
        label: meta.label,
        unit: meta.unit,
        color,
        axis: def.axis || meta.defaultAxis || "left",
        dashed: Boolean(meta.dashed),
        visible: def.visible !== false,
        getValue: meta.getValue,
        format: meta.format || null
      };
    })
    .filter(Boolean);
}

export function loadCustomPresets() {
  if (typeof window === "undefined" || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(CUSTOM_PRESETS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (p) => p && typeof p.id === "string" && typeof p.name === "string" && Array.isArray(p.series)
    );
  } catch {
    return [];
  }
}

export function saveCustomPreset({ name, note = "", series = [] }) {
  const cleanName = String(name || "").trim();
  if (!cleanName) throw new Error("Nama preset tidak boleh kosong.");
  const cleanSeries = (series || [])
    .filter((s) => SIGNAL_BY_ID[s.signalId])
    .map((s) => ({
      signalId: s.signalId,
      axis: s.axis === "right" ? "right" : "left",
      visible: s.visible !== false
    }));
  if (!cleanSeries.length) throw new Error("Pilih minimal 1 parameter terlebih dahulu.");

  const list = loadCustomPresets();
  const preset = {
    id: `custom-${Date.now()}`,
    name: cleanName,
    note: String(note || "").trim(),
    series: cleanSeries
  };
  list.push(preset);
  try {
    window.localStorage.setItem(CUSTOM_PRESETS_KEY, JSON.stringify(list));
  } catch {
    // noop
  }
  return preset;
}

export function deleteCustomPreset(presetId) {
  const next = loadCustomPresets().filter((p) => p.id !== presetId);
  try {
    window.localStorage.setItem(CUSTOM_PRESETS_KEY, JSON.stringify(next));
  } catch {
    // noop
  }
  return next;
}
