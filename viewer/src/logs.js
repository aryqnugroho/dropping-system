import "../style.css";
import { LogChart } from "./chart.js";
import { degE7ToNED, threeQuaternionToNedEuler } from "./coords.js";
import { FlightHud } from "./hud.js";
import { DropScene3D, getFlightModeColor } from "./scene.js";

const GPS_FIX_SHORT = {
  0: "No GPS",
  1: "No Fix",
  2: "2D Fix",
  3: "3D Fix",
  4: "DGPS",
  5: "RTK Flt",
  6: "RTK Fix"
};

const MAP_ATTRIB = {
  osm: "© OpenStreetMap contributors",
  satellite: "© Esri World Imagery",
  grid: ""
};

const PRESETS = {
  flight: {
    docsUrl: "https://ardupilot.org/plane/docs/common-diagnosing-problems-using-logs.html",
    docsLabel: "Docs: Flight Logs",
    series: [
      { key: "as", label: "AS", unit: "m/s", color: "#16497b", axis: "left", getValue: (f) => numOrNull(f.airspeed) },
      { key: "gs", label: "GS", unit: "m/s", color: "#0284c7", axis: "left", getValue: (f) => numOrNull(f.groundspeed) },
      { key: "alt", label: "Alt AGL", unit: "m", color: "#15803d", axis: "right", getValue: (f) => numOrNull(f.alt_agl_m) }
    ]
  },
  attitude: {
    docsUrl: "https://ardupilot.org/plane/docs/tuning-roll-pitch-controllers.html",
    docsLabel: "Docs: Roll/Pitch",
    series: [
      { key: "roll", label: "Roll", unit: "°", color: "#16497b", axis: "left", getValue: (f) => (Number(f.roll || 0) * 180) / Math.PI },
      { key: "pitch", label: "Pitch", unit: "°", color: "#b45309", axis: "left", getValue: (f) => (Number(f.pitch || 0) * 180) / Math.PI },
      { key: "yaw", label: "Yaw", unit: "°", color: "#0284c7", axis: "right", getValue: (f) => (((Number(f.yaw || 0) * 180) / Math.PI) % 360 + 360) % 360 }
    ]
  },
  power: {
    docsUrl: "https://ardupilot.org/plane/docs/common-power-module-configuration-in-mission-planner.html",
    docsLabel: "Docs: Power",
    series: [
      { key: "vbatt", label: "Volt", unit: "V", color: "#16497b", axis: "left", getValue: (f) => (f.battery_v != null ? Number(f.battery_v) : null), format: (v) => `${v.toFixed(2)} V` },
      { key: "ibatt", label: "Arus", unit: "A", color: "#b91c1c", axis: "right", getValue: (f) => (f.battery_a != null ? Number(f.battery_a) : null), format: (v) => `${v.toFixed(1)} A` }
    ]
  },
  gps: {
    docsUrl: "https://ardupilot.org/plane/docs/common-gps-how-it-works.html",
    docsLabel: "Docs: GPS",
    series: [
      { key: "sats", label: "GPS Sats", unit: "", color: "#15803d", axis: "left", getValue: (f) => numOrNull(f.gps_sats), format: (v) => `${Math.round(v)} sat` },
      { key: "sig", label: "Sinyal", unit: "%", color: "#16497b", axis: "right", getValue: (f) => computeSignalPct(f).pct, format: (v) => `${Math.round(v)}%` }
    ]
  },
  dropping: {
    docsUrl: "https://ardupilot.org/plane/docs/common-lua-scripts.html",
    docsLabel: "Docs: Lua Scripting",
    series: [
      { key: "dist", label: "DRP_DIST", unit: "m", color: "#16497b", axis: "left", getValue: (f) => (f.drop?.DRP_DIST !== undefined ? Number(f.drop.DRP_DIST) : null) },
      { key: "xtk", label: "DRP_XTK", unit: "m", color: "#b45309", axis: "left", getValue: (f) => (f.drop?.DRP_XTK !== undefined ? Number(f.drop.DRP_XTK) : null) },
      { key: "miss", label: "DRP_MISS", unit: "m", color: "#b91c1c", axis: "left", getValue: (f) => (f.drop?.DRP_MISS !== undefined ? Number(f.drop.DRP_MISS) : null) },
      { key: "servo", label: "Servo 8", unit: "µs", color: "#15803d", axis: "right", getValue: (f) => numOrNull(f.servo8_pwm), format: (v) => `${Math.round(v)} µs` }
    ]
  }
};

function numOrNull(v) {
  if (v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function setText(el, val) {
  if (el && el.textContent !== val) {
    el.textContent = val;
  }
}

function setClass(el, cls) {
  if (el && el.className !== cls) {
    el.className = cls;
  }
}

function formatDistance(distM) {
  if (!Number.isFinite(distM)) return "--";
  if (distM >= 1000) return `${(distM / 1000).toFixed(2)} km`;
  if (distM < 100) return `${distM.toFixed(1)} m`;
  return `${distM.toFixed(0)} m`;
}

function formatClock(sec, showTenths = false) {
  const s = Math.max(0, Number(sec || 0));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  const secStr = showTenths
    ? rem.toFixed(1).padStart(4, "0")
    : String(Math.floor(rem)).padStart(2, "0");
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${secStr}`;
  }
  return `${String(mins).padStart(2, "0")}:${secStr}`;
}

function computeSignalPct(f) {
  if (f?.radio_rssi != null && Number(f.radio_rssi) >= 0) {
    return { pct: Math.round(Math.min(100, (Number(f.radio_rssi) / 254) * 100)), src: "Radio" };
  }
  if (f?.rc_rssi != null && Number(f.rc_rssi) >= 0) {
    return { pct: Math.round(Math.min(100, (Number(f.rc_rssi) / 254) * 100)), src: "RC" };
  }
  if (f?.link_drop_pct != null && Number.isFinite(Number(f.link_drop_pct))) {
    return { pct: Math.round(Math.max(0, Math.min(100, 100 - Number(f.link_drop_pct)))), src: "Link" };
  }
  return { pct: null, src: "No RSSI" };
}

function buildModeBands(frames, durationS) {
  if (!frames.length) return [];
  const bands = [];
  let curMode = frames[0].mode || "UNKNOWN";
  let start = frames[0].t_rel_s;
  for (let i = 1; i < frames.length; i++) {
    const m = frames[i].mode || "UNKNOWN";
    if (m !== curMode) {
      bands.push({ mode: curMode, start, end: frames[i].t_rel_s });
      curMode = m;
      start = frames[i].t_rel_s;
    }
  }
  bands.push({ mode: curMode, start, end: Math.max(start, durationS) });
  return bands;
}

function interpolateFrame(frames, tSec) {
  if (!frames.length) return null;
  if (tSec <= frames[0].t_rel_s) return frames[0];
  const last = frames[frames.length - 1];
  if (tSec >= last.t_rel_s) return last;

  let lo = 0;
  let hi = frames.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (frames[mid].t_rel_s <= tSec) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  const f0 = frames[lo];
  const f1 = frames[hi];
  const span = f1.t_rel_s - f0.t_rel_s;
  if (span <= 1e-6) return f0;
  const a = Math.max(0, Math.min(1, (tSec - f0.t_rel_s) / span));

  const out = { ...f0 };
  if (f0.lat_e7 && f1.lat_e7) {
    out.lat_e7 = Math.round(f0.lat_e7 + a * (f1.lat_e7 - f0.lat_e7));
    out.lon_e7 = Math.round(f0.lon_e7 + a * (f1.lon_e7 - f0.lon_e7));
  }
  for (const k of ["alt_agl_m", "alt_msl_m", "airspeed", "groundspeed", "roll", "pitch", "vn", "ve", "vd"]) {
    out[k] = Number(f0[k] || 0) + a * (Number(f1[k] || 0) - Number(f0[k] || 0));
  }
  const dyaw = Math.atan2(
    Math.sin(Number(f1.yaw || 0) - Number(f0.yaw || 0)),
    Math.cos(Number(f1.yaw || 0) - Number(f0.yaw || 0))
  );
  out.yaw = Number(f0.yaw || 0) + a * dyaw;
  const h0 = Number(f0.heading_deg || 0);
  const h1 = Number(f1.heading_deg || 0);
  const dh = ((h1 - h0 + 540) % 360) - 180;
  out.heading_deg = (h0 + a * dh + 360) % 360;
  out.t_rel_s = tSec;
  return out;
}

async function boot() {
  const cfgResp = await fetch("/viewer_config.json");
  const config = await cfgResp.json();

  const scene3d = new DropScene3D(document.getElementById("viewport"), config);
  const flightHud = new FlightHud({
    canvas: document.getElementById("hud-canvas")
  });

  const elUploadBtn = document.getElementById("btn-upload-tlog");
  const elFileName = document.getElementById("log-file-name");
  const elModeLegend = document.getElementById("mode-legend-items");
  const elUploadSpinner = document.getElementById("upload-spinner");
  const elUploadIcon = document.getElementById("upload-icon");
  const elUploadLabel = document.getElementById("upload-btn-label");
  const elLoadingOverlay = document.getElementById("log-loading-overlay");
  const elLoadingTitle = document.getElementById("log-loading-title");
  const elLoadingDetail = document.getElementById("log-loading-detail");
  const elFileInput = document.getElementById("log-file-input");
  const elStatusChip = document.getElementById("log-status-chip");
  const elCamBtns = document.querySelectorAll("[data-cam]");
  const elMapBtns = document.querySelectorAll("[data-map]");
  const elMapAttrib = document.getElementById("map-attrib");
  const elLeftResizer = document.getElementById("left-rail-resizer");

  const elToggleMessages = document.getElementById("btn-toggle-messages");
  const elMessagesPopup = document.getElementById("messages-popup");
  const elCloseMessages = document.getElementById("btn-close-messages");
  const elMsgBadge = document.getElementById("msg-count-badge");
  const elLogList = document.getElementById("status-log");

  const elPresetBtns = document.querySelectorAll("[data-preset]");
  const elChartLegend = document.getElementById("chart-legend");
  const elDocsLink = document.getElementById("ardupilot-docs-link");
  const elDocsLabel = document.getElementById("ardupilot-docs-label");
  const elChartEmpty = document.getElementById("chart-empty");

  const elPlayBtn = document.getElementById("btn-play-pause");
  const elPlayLabel = document.getElementById("play-pause-label");
  const elTimeReadout = document.getElementById("time-readout");
  const elScrubber = document.getElementById("scrubber");
  const elScrubberMarkers = document.getElementById("scrubber-markers");
  const elSpeedBtns = document.querySelectorAll("[data-speed]");

  const sumEls = {
    dur: document.getElementById("sum-dur"),
    dist: document.getElementById("sum-dist"),
    maxAlt: document.getElementById("sum-max-alt"),
    maxGs: document.getElementById("sum-max-gs"),
    minBatt: document.getElementById("sum-min-batt"),
    release: document.getElementById("sum-release")
  };

  const curEls = {
    mode: document.getElementById("cur-mode"),
    batt: document.getElementById("cur-batt"),
    gps: document.getElementById("cur-gps"),
    as: document.getElementById("cur-as"),
    gs: document.getElementById("cur-gs"),
    alt: document.getElementById("cur-alt"),
    roll: document.getElementById("cur-roll"),
    pitch: document.getElementById("cur-pitch"),
    yaw: document.getElementById("cur-yaw"),
    wp: document.getElementById("cur-wp"),
    servo: document.getElementById("cur-servo"),
    home: document.getElementById("cur-home")
  };

  // Left-rail resize (shared localStorage key with Live page)
  const LEFT_W_STORAGE_KEY = "espyro.layout.leftWidth";
  const LEFT_W_DEFAULT = 308;
  const LEFT_W_MIN = 240;

  function clampLeftWidth(px) {
    const maxW = Math.max(LEFT_W_MIN, Math.min(560, Math.floor(window.innerWidth * 0.5)));
    return Math.max(LEFT_W_MIN, Math.min(maxW, Math.round(px)));
  }

  function applyLeftWidth(px, persist = false) {
    const next = clampLeftWidth(px);
    document.documentElement.style.setProperty("--left-w", `${next}px`);
    flightHud.resize();
    if (persist) {
      try {
        window.localStorage.setItem(LEFT_W_STORAGE_KEY, String(next));
      } catch {
        // noop
      }
    }
    return next;
  }

  let currentLeftWidth = LEFT_W_DEFAULT;
  try {
    const saved = Number(window.localStorage.getItem(LEFT_W_STORAGE_KEY));
    if (Number.isFinite(saved) && saved >= LEFT_W_MIN) currentLeftWidth = saved;
  } catch {
    // noop
  }
  currentLeftWidth = applyLeftWidth(currentLeftWidth, false);

  if (elLeftResizer) {
    let activePointerId = null;
    const finishResize = () => {
      if (activePointerId === null) return;
      try {
        elLeftResizer.releasePointerCapture(activePointerId);
      } catch {
        // noop
      }
      activePointerId = null;
      document.body.classList.remove("is-resizing");
      elLeftResizer.classList.remove("is-resizing");
      currentLeftWidth = applyLeftWidth(currentLeftWidth, true);
    };
    elLeftResizer.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      activePointerId = e.pointerId;
      try {
        elLeftResizer.setPointerCapture(e.pointerId);
      } catch {
        // noop
      }
      document.body.classList.add("is-resizing");
      elLeftResizer.classList.add("is-resizing");
    });
    elLeftResizer.addEventListener("pointermove", (e) => {
      if (activePointerId !== e.pointerId) return;
      currentLeftWidth = applyLeftWidth(e.clientX, false);
    });
    elLeftResizer.addEventListener("pointerup", finishResize);
    elLeftResizer.addEventListener("pointercancel", finishResize);
    elLeftResizer.addEventListener("dblclick", () => {
      currentLeftWidth = applyLeftWidth(LEFT_W_DEFAULT, true);
    });
  }
  window.addEventListener("resize", () => {
    currentLeftWidth = applyLeftWidth(currentLeftWidth, false);
  });

  // Playback state
  let frames = [];
  let durationS = 0;
  let releaseTimesS = [];
  let releaseEvents = [];
  let modeBands = [];
  let homeLatE7 = 0;
  let homeLonE7 = 0;
  let activePreset = "flight";
  let currentTimeS = 0;
  let isPlaying = false;
  let playbackSpeed = 1;
  let lastCardPaintMs = 0;
  let messagesOpen = false;
  const hudEuler = { roll: 0, pitch: 0, yaw: 0 };

  const chart = new LogChart({
    canvas: document.getElementById("log-chart"),
    onSeek: (tSec) => seekTo(tSec)
  });

  function setStatusChip(text, kind = "neutral") {
    setText(elStatusChip, text);
    if (kind === "ok") setClass(elStatusChip, "status-chip chip-ok mono");
    else if (kind === "warn") setClass(elStatusChip, "status-chip chip-warn mono");
    else setClass(elStatusChip, "status-chip mono");
  }

  function setMessagesOpen(open) {
    messagesOpen = Boolean(open);
    elMessagesPopup?.classList.toggle("hidden", !messagesOpen);
    elToggleMessages?.classList.toggle("active", messagesOpen);
    elToggleMessages?.setAttribute("aria-pressed", String(messagesOpen));
  }

  function renderModeLegend(bands) {
    if (!elModeLegend) return;
    const seen = new Set();
    const modes = [];
    for (const b of bands || []) {
      const m = String(b.mode || "").toUpperCase();
      if (m && !seen.has(m)) {
        seen.add(m);
        modes.push(m);
      }
    }
    elModeLegend.innerHTML = modes
      .map(
        (m) =>
          `<span class="inline-flex items-center gap-1 whitespace-nowrap"><i class="inline-block h-2 w-3.5 rounded-full ring-1 ring-hangar/25" style="background:${getFlightModeColor(m)}"></i>${m}</span>`
      )
      .join("");
  }

  function renderPresetMeta() {
    const p = PRESETS[activePreset] || PRESETS.flight;
    elDocsLink.href = p.docsUrl;
    setText(elDocsLabel, p.docsLabel);
    elChartLegend.innerHTML = p.series
      .map(
        (s) =>
          `<span class="inline-flex items-center gap-1 whitespace-nowrap"><i class="inline-block h-2 w-2 rounded-full" style="background:${s.color}"></i>${s.label}${s.unit ? ` (${s.unit})` : ""}</span>`
      )
      .join("");
    chart.setData({ frames, durationS, releaseTimesS, series: p.series, modeBands });
  }

  function renderMessages(tlFrames) {
    elLogList.innerHTML = "";
    let count = 0;
    for (const f of tlFrames) {
      if (!Array.isArray(f.status_texts)) continue;
      for (const txt of f.status_texts) {
        count += 1;
        const btn = document.createElement("button");
        btn.type = "button";
        const isRel = txt.includes("RELEASE!");
        btn.className = isRel
          ? "log-item log-release w-full cursor-pointer text-left"
          : "log-item w-full cursor-pointer text-left transition-colors hover:bg-surface-hover";
        btn.innerHTML = `<span class="mr-1.5 font-semibold text-marine">[${formatClock(f.t_rel_s, true)}]</span>`;
        const span = document.createElement("span");
        span.textContent = txt;
        btn.appendChild(span);
        btn.addEventListener("click", () => {
          seekTo(f.t_rel_s);
        });
        elLogList.appendChild(btn);
      }
    }
    if (count === 0) {
      elLogList.innerHTML = '<div class="log-empty">Tidak ada pesan STATUSTEXT pada log ini.</div>';
      elMsgBadge.classList.add("hidden");
    } else {
      elMsgBadge.textContent = count > 99 ? "99+" : String(count);
      elMsgBadge.classList.remove("hidden");
    }
  }

  function renderSummary(tlFrames, relTimes) {
    let distM = 0;
    let maxAlt = 0;
    let maxGs = 0;
    let minBatt = null;
    let prevLat = 0;
    let prevLon = 0;
    for (const f of tlFrames) {
      if (f.alt_agl_m > maxAlt) maxAlt = f.alt_agl_m;
      if (f.groundspeed > maxGs) maxGs = f.groundspeed;
      if (f.battery_v != null && Number(f.battery_v) > 0) {
        const v = Number(f.battery_v);
        if (minBatt === null || v < minBatt) minBatt = v;
      }
      if (f.lat_e7 && f.lon_e7) {
        if (prevLat && prevLon) {
          const step = degE7ToNED(f.lat_e7, f.lon_e7, 0, prevLat, prevLon);
          const d = Math.hypot(step.n, step.e);
          if (d <= 200) distM += d;
        }
        prevLat = f.lat_e7;
        prevLon = f.lon_e7;
      }
    }
    setText(sumEls.dur, formatClock(durationS));
    setText(sumEls.dist, formatDistance(distM));
    setText(sumEls.maxAlt, `${maxAlt.toFixed(1)} m`);
    setText(sumEls.maxGs, `${maxGs.toFixed(1)} m/s`);
    setText(sumEls.minBatt, minBatt !== null ? `${minBatt.toFixed(2)} V` : "--");
    setText(
      sumEls.release,
      relTimes.length ? `${relTimes.length}× @ ${formatClock(relTimes[0])}` : "0"
    );
  }

  function renderScrubberMarkers() {
    elScrubberMarkers.innerHTML = "";
    if (durationS <= 0) return;
    for (const rt of releaseTimesS) {
      const pct = Math.max(0, Math.min(100, (rt / durationS) * 100));
      const tick = document.createElement("div");
      tick.style.cssText = `position:absolute;top:2px;bottom:2px;left:${pct}%;width:3px;transform:translateX(-50%);background:#f2c900;border:1px solid #0a1e33;border-radius:2px;`;
      tick.title = `RELEASE @ ${formatClock(rt, true)}`;
      elScrubberMarkers.appendChild(tick);
    }
  }

  function paintAtTime(tSec, forceCards = false, isSeek = false) {
    if (!frames.length) return;
    const f = interpolateFrame(frames, tSec);
    if (!f) return;

    const firstRel = releaseEvents.length ? releaseEvents[0] : null;
    scene3d.setReplayPose(f, tSec, firstRel, { isSeek });

    let hudRoll = Number(f.roll || 0);
    let hudPitch = Number(f.pitch || 0);
    let hudYawRad = Number(f.yaw || 0);
    let hudAlt = Number(f.alt_agl_m || 0);
    if (scene3d.hasTelemetry) {
      threeQuaternionToNedEuler(scene3d.renderQuat, hudEuler);
      hudRoll = hudEuler.roll;
      hudPitch = hudEuler.pitch;
      hudYawRad = hudEuler.yaw;
      hudAlt = scene3d.renderPos.y;
    }
    const yawDeg = (((hudYawRad * 180) / Math.PI) % 360 + 360) % 360;
    flightHud.render({
      rollRad: hudRoll,
      pitchRad: hudPitch,
      headingDeg: yawDeg,
      airspeed: Number(f.airspeed || 0),
      groundspeed: Number(f.groundspeed || 0),
      altAglM: hudAlt,
      throttle: Number(f.throttle || 0),
      mode: f.mode || "--",
      armed: Boolean(f.armed),
      wpSeq: Number(f.wp_seq ?? 0)
    });

    chart.setCursorTime(tSec);
    elScrubber.value = String(tSec);
    setText(elTimeReadout, `${formatClock(tSec, true)} / ${formatClock(durationS, true)}`);

    const nowMs = performance.now();
    if (!forceCards && nowMs - lastCardPaintMs < 70) return;
    lastCardPaintMs = nowMs;

    setText(curEls.mode, f.mode || "--");
    setText(curEls.batt, f.battery_v != null ? `${Number(f.battery_v).toFixed(2)} V` : "--");
    const fixTxt = GPS_FIX_SHORT[Number(f.gps_fix ?? 0)] || "--";
    setText(curEls.gps, f.gps_sats ? `${fixTxt} (${f.gps_sats})` : fixTxt);
    setText(curEls.as, `${Number(f.airspeed || 0).toFixed(1)} m/s`);
    setText(curEls.gs, `${Number(f.groundspeed || 0).toFixed(1)} m/s`);
    setText(curEls.alt, `${Number(f.alt_agl_m || 0).toFixed(1)} m`);
    setText(curEls.roll, `${((Number(f.roll || 0) * 180) / Math.PI).toFixed(1)}°`);
    setText(curEls.pitch, `${((Number(f.pitch || 0) * 180) / Math.PI).toFixed(1)}°`);
    setText(curEls.yaw, `${yawDeg.toFixed(1)}°`);
    setText(curEls.wp, `WP ${f.wp_seq ?? 0}`);
    setText(curEls.servo, `${f.servo8_pwm ?? 1100} µs`);
    if (f.lat_e7 && f.lon_e7 && homeLatE7 && homeLonE7) {
      const dh = degE7ToNED(f.lat_e7, f.lon_e7, 0, homeLatE7, homeLonE7);
      setText(curEls.home, formatDistance(Math.hypot(dh.n, dh.e)));
    } else {
      setText(curEls.home, "--");
    }
  }

  function seekTo(tSec) {
    if (!frames.length) return;
    currentTimeS = Math.max(0, Math.min(durationS, Number(tSec || 0)));
    paintAtTime(currentTimeS, true, true);
  }

  function setPlaying(next) {
    if (!frames.length) return;
    isPlaying = Boolean(next);
    if (isPlaying && currentTimeS >= durationS - 0.05) {
      currentTimeS = 0;
    }
    setText(elPlayLabel, isPlaying ? "Pause" : "Play");
  }

  function applyTimelinePayload(data) {
    setPlaying(false);
    frames = Array.isArray(data.frames) ? data.frames : [];
    durationS = Number(data.duration_s || (frames.length ? frames[frames.length - 1].t_rel_s : 0));
    releaseTimesS = Array.isArray(data.release_times_s) ? data.release_times_s : [];
    releaseEvents = Array.isArray(data.release_events) ? data.release_events : [];

    if (!frames.length) {
      elChartEmpty.classList.remove("hidden");
      elPlayBtn.disabled = true;
      elScrubber.disabled = true;
      setStatusChip("LOG KOSONG", "warn");
      return;
    }

    if (data.home?.lat_e7 && data.home?.lon_e7) {
      homeLatE7 = Number(data.home.lat_e7);
      homeLonE7 = Number(data.home.lon_e7);
      scene3d.setOrigin(homeLatE7, homeLonE7);
      scene3d.setMission({ home: data.home, waypoints: [data.home] });
    } else {
      const firstValid = frames.find((f) => f.lat_e7 && f.lon_e7);
      if (firstValid) {
        homeLatE7 = Number(firstValid.lat_e7);
        homeLonE7 = Number(firstValid.lon_e7);
        scene3d.setOrigin(homeLatE7, homeLonE7);
      }
    }

    modeBands = buildModeBands(frames, durationS);
    elChartEmpty.classList.add("hidden");
    elPlayBtn.disabled = false;
    elScrubber.disabled = false;
    elScrubber.min = "0";
    elScrubber.max = String(durationS);
    elScrubber.value = "0";

    scene3d.setReplayPath(frames);
    renderSummary(frames, releaseTimesS);
    renderModeLegend(modeBands);
    renderMessages(frames);
    renderScrubberMarkers();
    renderPresetMeta();
    setStatusChip(`${frames.length} FRAME`, "ok");

    currentTimeS = 0;
    paintAtTime(0, true);
  }

  function setLoading(active, title = "Memuat file log .tlog...", detail = "Memparsing paket MAVLink, mohon tunggu...") {
    const busy = Boolean(active);
    elLoadingOverlay?.classList.toggle("hidden", !busy);
    if (elLoadingTitle) elLoadingTitle.textContent = title;
    if (elLoadingDetail) elLoadingDetail.textContent = detail;
    if (elUploadBtn) elUploadBtn.disabled = busy;
    elUploadSpinner?.classList.toggle("hidden", !busy);
    elUploadIcon?.classList.toggle("hidden", busy);
    setText(elUploadLabel, busy ? "Memuat..." : "Upload .tlog");
  }

  function showLoadError(msg) {
    elChartEmpty.innerHTML = `<span class="font-medium text-danger">${msg}</span>`;
    elChartEmpty.classList.remove("hidden");
  }

  async function uploadLocalTlog(file) {
    if (!file) return;
    const mb = (file.size / (1024 * 1024)).toFixed(2);
    setStatusChip("MEMPARSING...", "warn");
    setLoading(true, "Mengunggah & memparsing .tlog...", `${file.name} (${mb} MB)`);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const resp = await fetch("/api/upload_tlog", { method: "POST", body: fd });
      const data = await resp.json();
      if (!resp.ok || !data.ok) {
        setStatusChip(data.error ? "UPLOAD GAGAL" : "ERROR", "warn");
        showLoadError(data.error || `Gagal memparsing ${file.name}.`);
        return;
      }
      if (elFileName) {
        elFileName.textContent = `${file.name} (${mb} MB)`;
        elFileName.classList.remove("hidden");
      }
      applyTimelinePayload(data);
    } catch {
      setStatusChip("UPLOAD ERROR", "warn");
      showLoadError(`Koneksi gagal saat mengunggah ${file.name}.`);
    } finally {
      setLoading(false);
    }
  }

  // Event bindings
  elUploadBtn.addEventListener("click", () => elFileInput.click());
  elFileInput.addEventListener("change", () => {
    const file = elFileInput.files?.[0];
    if (file) uploadLocalTlog(file);
    elFileInput.value = "";
  });

  elPresetBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      activePreset = btn.dataset.preset;
      elPresetBtns.forEach((b) => b.classList.toggle("active", b === btn));
      renderPresetMeta();
    });
  });

  elCamBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      elCamBtns.forEach((b) => b.classList.toggle("active", b === btn));
      scene3d.setCameraMode(btn.dataset.cam);
    });
  });

  elMapBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      const layer = btn.dataset.map;
      elMapBtns.forEach((b) => b.classList.toggle("active", b === btn));
      scene3d.setMapLayer(layer);
      const attrib = MAP_ATTRIB[layer] || "";
      elMapAttrib.textContent = attrib;
      elMapAttrib.classList.toggle("hidden", !attrib);
    });
  });

  elPlayBtn.addEventListener("click", () => setPlaying(!isPlaying));
  elScrubber.addEventListener("input", () => {
    seekTo(Number(elScrubber.value));
  });
  elSpeedBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      playbackSpeed = Number(btn.dataset.speed || 1);
      elSpeedBtns.forEach((b) => b.classList.toggle("active", b === btn));
    });
  });

  elToggleMessages?.addEventListener("click", () => setMessagesOpen(!messagesOpen));
  elCloseMessages?.addEventListener("click", () => setMessagesOpen(false));

  window.addEventListener("keydown", (e) => {
    const tag = e.target?.tagName?.toLowerCase();
    if (e.key === "Escape" && messagesOpen) {
      setMessagesOpen(false);
    } else if (e.code === "Space" && tag !== "input" && tag !== "select" && tag !== "button") {
      e.preventDefault();
      if (frames.length) setPlaying(!isPlaying);
    }
  });

  scene3d.setOnBeforeRender((dt) => {
    if (!isPlaying || !frames.length) return;
    currentTimeS += dt * playbackSpeed;
    if (currentTimeS >= durationS) {
      currentTimeS = durationS;
      setPlaying(false);
    }
    paintAtTime(currentTimeS, false, false);
  });

  renderPresetMeta();
  setStatusChip("PILIH LOG", "neutral");
}

boot();
