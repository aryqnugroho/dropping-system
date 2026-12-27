import "../style.css";
import {
  formatE7,
  normalizeNumToken,
  parseCoordToE7,
  trySplitCoordPair
} from "./coordParser.js";
import { degE7ToNED } from "./coords.js";
import { FlightHud } from "./hud.js";
import { DropScene3D } from "./scene.js";

const GPS_FIX_LABELS = {
  0: ["No GPS", "text-danger"],
  1: ["No Fix", "text-danger"],
  2: ["2D Fix", "text-warn"],
  3: ["3D Fix", "text-ok"],
  4: ["DGPS", "text-ok"],
  5: ["RTK Flt", "text-ok"],
  6: ["RTK Fix", "text-ok"]
};

const MAP_ATTRIB = {
  osm: "© OpenStreetMap contributors",
  satellite: "© Esri World Imagery",
  grid: ""
};

const EXPAND_ICON =
  '<polyline points="15 3 21 3 21 9"></polyline><polyline points="9 21 3 21 3 15"></polyline><line x1="21" y1="3" x2="14" y2="10"></line><line x1="3" y1="21" x2="10" y2="14"></line>';
const DOCK_ICON =
  '<polyline points="4 14 10 14 10 20"></polyline><polyline points="20 10 14 10 14 4"></polyline><line x1="14" y1="10" x2="21" y2="3"></line><line x1="3" y1="21" x2="10" y2="14"></line>';

function formatDistance(distM) {
  if (!Number.isFinite(distM)) return "--";
  if (distM >= 1000) return `${(distM / 1000).toFixed(2)} km`;
  if (distM < 100) return `${distM.toFixed(1)} m`;
  return `${distM.toFixed(0)} m`;
}

function formatDuration(sec) {
  const s = Math.max(0, Math.floor(sec || 0));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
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

async function boot() {
  const cfgResp = await fetch("/viewer_config.json");
  const config = await cfgResp.json();

  const workbench = document.getElementById("workbench");
  const canvasWrap = document.getElementById("viewport");
  const scene3d = new DropScene3D(canvasWrap, config);

  const elConn = document.getElementById("conn-badge");
  const elConnText = document.getElementById("conn-text");
  const elFpsBadge = document.getElementById("fps-badge");
  const elWpBadge = document.getElementById("wp-count-badge");

  const elCamBtns = document.querySelectorAll("[data-cam]");
  const elMapBtns = document.querySelectorAll("[data-map]");
  const elMapAttrib = document.getElementById("map-attrib");
  const elTrueScale = document.getElementById("true-scale-toggle");
  const elFocusUav = document.getElementById("btn-focus-uav");
  const elLeftResizer = document.getElementById("left-rail-resizer");
  const elToggleMessages = document.getElementById("btn-toggle-messages");
  const elMessagesPopup = document.getElementById("messages-popup");
  const elCloseMessages = document.getElementById("btn-close-messages");
  const elMsgUnreadBadge = document.getElementById("msg-unread-badge");

  const elHudDockHost = document.getElementById("hud-dock-host");
  const elHudFloatHost = document.getElementById("hud-float-host");
  const elHudCard = document.getElementById("hud-card");
  const elHudExpandBtn = document.getElementById("btn-hud-expand");
  const elHudExpandIcon = document.getElementById("icon-hud-expand");

  const elLogList = document.getElementById("status-log");

  const elTargetForm = document.getElementById("target-form");
  const elTgtLat = document.getElementById("tgt-lat");
  const elTgtLon = document.getElementById("tgt-lon");
  const elTgtAlt = document.getElementById("tgt-alt");
  const elTargetFeedback = document.getElementById("target-feedback");
  const elSyncWpBtn = document.getElementById("btn-sync-wp");
  const elResetDropBtn = document.getElementById("btn-reset-drop");

  const hud = {
    battV: document.getElementById("tel-batt-v"),
    battPct: document.getElementById("tel-batt-pct"),
    battA: document.getElementById("tel-batt-a"),
    battMah: document.getElementById("tel-batt-mah"),
    gpsFix: document.getElementById("tel-gps-fix"),
    gpsSat: document.getElementById("tel-gps-sat"),
    as: document.getElementById("tel-as"),
    gs: document.getElementById("tel-gs"),
    alt: document.getElementById("tel-alt"),
    roll: document.getElementById("tel-roll"),
    pitch: document.getElementById("tel-pitch"),
    yaw: document.getElementById("tel-yaw"),
    distHome: document.getElementById("tel-dist-home"),
    distWp: document.getElementById("tel-dist-wp"),
    wpTarget: document.getElementById("tel-wp-target"),
    distTraveled: document.getElementById("tel-dist-traveled"),
    timeAir: document.getElementById("tel-time-air"),
    signal: document.getElementById("tel-signal"),
    signalSrc: document.getElementById("tel-signal-src"),
    distRel: document.getElementById("hud-dist-rel"),
    tgo: document.getElementById("hud-tgo"),
    xtk: document.getElementById("hud-xtk"),
    predMiss: document.getElementById("hud-pred-miss"),
    simMiss: document.getElementById("hud-sim-miss"),
    payloadSpec: document.getElementById("payload-spec")
  };

  const flightHud = new FlightHud({
    canvas: document.getElementById("hud-canvas"),
    videoEl: document.getElementById("hud-video"),
    mjpegEl: document.getElementById("hud-mjpeg"),
    placeholderEl: document.getElementById("hud-cam-placeholder"),
    camControlsEl: document.getElementById("hud-cam-controls"),
    camStatusEl: document.getElementById("hud-cam-status"),
    sourceTabs: document.querySelectorAll("[data-cam-src]"),
    localPaneEl: document.getElementById("hud-local-pane"),
    urlPaneEl: document.getElementById("hud-url-pane"),
    deviceSelect: document.getElementById("hud-cam-device"),
    refreshDevBtn: document.getElementById("btn-hud-refresh-dev"),
    localToggleBtn: document.getElementById("btn-hud-local-toggle"),
    urlInput: document.getElementById("hud-cam-url"),
    protoSelect: document.getElementById("hud-cam-proto"),
    urlToggleBtn: document.getElementById("btn-hud-url-toggle"),
    bgModeBtns: document.querySelectorAll("[data-hud-bg]")
  });

  const p = config.payload;
  if (hud.payloadSpec) {
    hud.payloadSpec.textContent =
      `${p.mass_kg.toFixed(2)} kg | ${(p.length_m * 100).toFixed(1)}×${(p.width_m * 100).toFixed(1)}×${(p.height_m * 100).toFixed(1)} cm | Cd=${p.cd}`;
  }

  scene3d.setOnPerfStats(({ fps }) => {
    setText(elFpsBadge, `${fps} fps`);
  });

  let ws = null;
  let lastHudPaintMs = 0;
  let lastDiscreteKey = "";
  let targetFormDirty = false;
  let targetHydratedOnce = false;
  let requestedLiveOnce = false;
  let hudExpanded = false;
  let messagesOpen = false;
  let unreadMessages = 0;

  let latestMission = null;
  let homeLatE7 = 0;
  let homeLonE7 = 0;
  let distTraveledM = 0;
  let timeInAirS = 0;
  let lastSampleLatE7 = 0;
  let lastSampleLonE7 = 0;
  let lastSampleNowMs = 0;
  let lastSampleTRelS = -1;
  let wasArmed = false;

  let latestTelemetry = {
    airspeed: 0,
    groundspeed: 0,
    alt_agl_m: 0,
    heading_deg: 10,
    throttle: 0,
    mode: "--",
    armed: false,
    wp_seq: 0
  };

  scene3d.setOnRenderFrame(({ hasTelemetry, euler, altAglM }) => {
    const yawDeg = ((euler.yaw * 180) / Math.PI + 360) % 360;
    flightHud.render({
      rollRad: euler.roll,
      pitchRad: euler.pitch,
      headingDeg: hasTelemetry ? yawDeg : (latestTelemetry.heading_deg ?? 10),
      airspeed: latestTelemetry.airspeed ?? 0,
      groundspeed: latestTelemetry.groundspeed ?? 0,
      altAglM: hasTelemetry ? altAglM : (latestTelemetry.alt_agl_m ?? 0),
      throttle: latestTelemetry.throttle ?? 0,
      mode: latestTelemetry.mode || "--",
      armed: Boolean(latestTelemetry.armed),
      wpSeq: latestTelemetry.wp_seq ?? 0
    });
  });

  function setFeedback(text, kind = "neutral") {
    elTargetFeedback.textContent = text;
    if (kind === "ok") {
      elTargetFeedback.className = "target-feedback fb-ok";
    } else if (kind === "err") {
      elTargetFeedback.className = "target-feedback fb-err";
    } else {
      elTargetFeedback.className = "target-feedback";
    }
  }

  function updateUnreadBadge() {
    if (!elMsgUnreadBadge) return;
    if (unreadMessages > 0 && !messagesOpen) {
      elMsgUnreadBadge.textContent = unreadMessages > 99 ? "99+" : String(unreadMessages);
      elMsgUnreadBadge.classList.remove("hidden");
    } else {
      elMsgUnreadBadge.classList.add("hidden");
    }
  }

  function setMessagesOpen(open) {
    messagesOpen = Boolean(open);
    elMessagesPopup?.classList.toggle("hidden", !messagesOpen);
    elToggleMessages?.classList.toggle("active", messagesOpen);
    elToggleMessages?.setAttribute("aria-pressed", String(messagesOpen));
    if (messagesOpen) {
      unreadMessages = 0;
    }
    updateUnreadBadge();
  }

  function appendLog(txt) {
    const emptyEl = elLogList.querySelector(".log-empty");
    if (emptyEl) emptyEl.remove();

    const li = document.createElement("div");
    li.className = txt.includes("RELEASE!") ? "log-item log-release" : "log-item";
    li.textContent = txt;
    elLogList.prepend(li);
    while (elLogList.children.length > 50) {
      elLogList.removeChild(elLogList.lastChild);
    }

    if (!messagesOpen) {
      unreadMessages += 1;
      updateUnreadBadge();
    }
  }

  function sendCmd(obj) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(obj));
    }
  }

  function updateFlightSessionStats(f, nowMs) {
    const tRel = Number(f.t_rel_s ?? 0);
    const armed = Boolean(f.armed);
    const alt = Number(f.alt_agl_m || 0);
    const gs = Number(f.groundspeed || 0);

    const jumpedBackward = lastSampleTRelS >= 0 && tRel + 0.5 < lastSampleTRelS;
    const freshArmOnGround = !wasArmed && armed && alt < 5.0;
    if (jumpedBackward || freshArmOnGround) {
      distTraveledM = 0;
      timeInAirS = 0;
      lastSampleLatE7 = 0;
      lastSampleLonE7 = 0;
    }

    if (lastSampleNowMs > 0) {
      const dtS = Math.max(0, Math.min(2.0, (nowMs - lastSampleNowMs) / 1000));
      if (armed && (alt > 3.0 || gs > 4.0)) {
        timeInAirS += dtS;
      }
    }

    if (f.lat_e7 && f.lon_e7) {
      if (armed && gs >= 0.5 && lastSampleLatE7 !== 0 && lastSampleLonE7 !== 0) {
        const step = degE7ToNED(f.lat_e7, f.lon_e7, 0, lastSampleLatE7, lastSampleLonE7);
        const stepDist = Math.hypot(step.n, step.e);
        if (stepDist <= 200.0) {
          distTraveledM += stepDist;
        }
      }
      lastSampleLatE7 = f.lat_e7;
      lastSampleLonE7 = f.lon_e7;
    }

    lastSampleNowMs = nowMs;
    lastSampleTRelS = tRel;
    wasArmed = armed;
  }

  function renderTelemetryHud(f, dropEvt, forcePaint = false) {
    if (!f) return;
    if (Array.isArray(f.status_texts)) {
      for (const t of f.status_texts) appendLog(t);
    }

    const nowMs = performance.now();
    updateFlightSessionStats(f, nowMs);

    const drp = f.drop || {};
    const statKey = drp.DRP_STAT !== undefined ? String(Math.round(drp.DRP_STAT)) : "0";
    const discreteKey = `${f.mode}|${f.armed}|${f.wp_seq}|${f.gps_fix}|${statKey}`;
    if (!forcePaint && discreteKey === lastDiscreteKey && nowMs - lastHudPaintMs < 80) {
      return;
    }
    lastDiscreteKey = discreteKey;
    lastHudPaintMs = nowMs;

    // Baris 1: Baterai (V) | Arus (A) | Status GPS
    const bPct = Number(f.battery_pct ?? -1);
    const bTone =
      bPct >= 0 && bPct <= 20
        ? "text-danger"
        : bPct >= 0 && bPct <= 35
          ? "text-warn"
          : "text-hangar";
    setText(hud.battV, f.battery_v != null ? `${Number(f.battery_v).toFixed(2)} V` : "--");
    setClass(hud.battV, `mono w-full truncate text-[13px] leading-tight font-semibold ${bTone}`);
    setText(hud.battPct, bPct >= 0 ? `${bPct}%` : "--%");

    setText(hud.battA, f.battery_a != null ? `${Number(f.battery_a).toFixed(1)} A` : "--");
    setText(hud.battMah, f.battery_mah != null ? `${Math.round(Number(f.battery_mah))} mAh` : "-- mAh");

    const fixNum = Number(f.gps_fix ?? 0);
    const [fixLabel, fixTone] = GPS_FIX_LABELS[fixNum] || ["No GPS", "text-danger"];
    setText(hud.gpsFix, fixLabel);
    setClass(hud.gpsFix, `mono w-full truncate text-[13px] leading-tight font-semibold ${fixTone}`);
    const sats = Number(f.gps_sats ?? 0);
    const hdopStr = f.gps_hdop != null ? ` · ${Number(f.gps_hdop).toFixed(1)}` : "";
    setText(hud.gpsSat, `${sats} sat${hdopStr}`);

    // Baris 2: AS | GS | Altitude
    setText(hud.as, `${Number(f.airspeed || 0).toFixed(1)} m/s`);
    setText(hud.gs, `${Number(f.groundspeed || 0).toFixed(1)} m/s`);
    setText(hud.alt, `${Number(f.alt_agl_m || 0).toFixed(1)} m`);

    // Baris 3: Roll | Pitch | Yaw
    const rDeg = (Number(f.roll || 0) * 180) / Math.PI;
    const pDeg = (Number(f.pitch || 0) * 180) / Math.PI;
    const yawDeg = (((Number(f.yaw || 0) * 180) / Math.PI) % 360 + 360) % 360;
    setText(hud.roll, `${rDeg.toFixed(1)}°`);
    setText(hud.pitch, `${pDeg.toFixed(1)}°`);
    setText(hud.yaw, `${yawDeg.toFixed(1)}°`);

    // Baris 4: Jarak Home | Jarak WP | WP Tujuan
    const refHomeLatE7 = homeLatE7 || scene3d.originLatE7;
    const refHomeLonE7 = homeLonE7 || scene3d.originLonE7;
    if (f.lat_e7 && f.lon_e7 && refHomeLatE7 && refHomeLonE7) {
      const dHome = degE7ToNED(f.lat_e7, f.lon_e7, 0, refHomeLatE7, refHomeLonE7);
      setText(hud.distHome, formatDistance(Math.hypot(dHome.n, dHome.e)));
    } else {
      setText(hud.distHome, "--");
    }

    if (f.wp_dist_m != null && Number.isFinite(Number(f.wp_dist_m))) {
      setText(hud.distWp, formatDistance(Math.max(0, Number(f.wp_dist_m))));
    } else if (f.lat_e7 && f.lon_e7 && latestMission?.waypoints) {
      const targetWp = latestMission.waypoints.find((w) => Number(w.seq) === Number(f.wp_seq));
      if (targetWp && targetWp.lat_e7 && targetWp.lon_e7) {
        const dWp = degE7ToNED(f.lat_e7, f.lon_e7, 0, targetWp.lat_e7, targetWp.lon_e7);
        setText(hud.distWp, formatDistance(Math.hypot(dWp.n, dWp.e)));
      } else {
        setText(hud.distWp, "--");
      }
    } else {
      setText(hud.distWp, "--");
    }
    setText(hud.wpTarget, `WP ${f.wp_seq ?? 0}`);

    // Baris 5: Dist Traveled | Time in Air | Sinyal
    setText(hud.distTraveled, formatDistance(distTraveledM));
    setText(hud.timeAir, formatDuration(timeInAirS));

    let sigPct = null;
    let sigSrc = "No RSSI";
    if (f.radio_rssi != null && Number(f.radio_rssi) >= 0) {
      sigPct = Math.round(Math.min(100, (Number(f.radio_rssi) / 254) * 100));
      sigSrc = "Radio";
    } else if (f.rc_rssi != null && Number(f.rc_rssi) >= 0) {
      sigPct = Math.round(Math.min(100, (Number(f.rc_rssi) / 254) * 100));
      sigSrc = "RC";
    } else if (f.link_drop_pct != null && Number.isFinite(Number(f.link_drop_pct))) {
      sigPct = Math.round(Math.max(0, Math.min(100, 100 - Number(f.link_drop_pct))));
      sigSrc = "Link";
    }
    const sigTone =
      sigPct === null
        ? "text-hangar"
        : sigPct >= 70
          ? "text-ok"
          : sigPct >= 40
            ? "text-warn"
            : "text-danger";
    setText(hud.signal, sigPct !== null ? `${sigPct}%` : "--");
    setClass(hud.signal, `mono w-full truncate text-[13px] leading-tight font-semibold ${sigTone}`);
    setText(hud.signalSrc, sigSrc);

    // Dropping telemetry
    setText(hud.distRel, drp.DRP_DIST !== undefined ? `${drp.DRP_DIST.toFixed(1)} m` : "--");
    setText(hud.tgo, drp.DRP_TGO !== undefined ? `${drp.DRP_TGO.toFixed(2)} s` : "--");
    setText(hud.xtk, drp.DRP_XTK !== undefined ? `${drp.DRP_XTK.toFixed(2)} m` : "--");
    setText(hud.predMiss, drp.DRP_MISS !== undefined ? `${drp.DRP_MISS.toFixed(2)} m` : "--");

    if (dropEvt && dropEvt.simMissTotal != null && f.t_rel_s >= dropEvt.tReleaseS) {
      setText(
        hud.simMiss,
        `${dropEvt.simMissTotal.toFixed(2)} m (A:${dropEvt.simMissAlong.toFixed(1)} C:${dropEvt.simMissCross.toFixed(1)})`
      );
    } else {
      setText(hud.simMiss, "--");
    }
  }

  function setHudExpanded(expanded) {
    hudExpanded = Boolean(expanded);
    if (hudExpanded) {
      elHudFloatHost.classList.remove("hidden");
      elHudFloatHost.appendChild(elHudCard);
      elHudDockHost.classList.add("hidden");
    } else {
      elHudDockHost.classList.remove("hidden");
      elHudDockHost.appendChild(elHudCard);
      elHudFloatHost.classList.add("hidden");
    }
    elHudExpandBtn.classList.toggle("active", hudExpanded);
    elHudExpandBtn.setAttribute("aria-pressed", String(hudExpanded));
    elHudExpandBtn.title = hudExpanded
      ? "Kembalikan HUD ke panel kiri"
      : "Perbesar HUD di atas viewport";
    elHudExpandIcon.innerHTML = hudExpanded ? DOCK_ICON : EXPAND_ICON;
    flightHud.resize();
  }

  function connectWS() {
    const proto = window.location.protocol === "https:" ? "wss" : "ws";
    ws = new WebSocket(`${proto}://${window.location.host}/ws`);

    ws.onopen = () => {
      requestedLiveOnce = false;
      setText(elConnText, "CONNECTED");
      setClass(elConn, "status-chip chip-ok");
    };

    ws.onclose = () => {
      setText(elConnText, "RECONNECTING");
      setClass(elConn, "status-chip chip-warn");
      setTimeout(connectWS, 1500);
    };

    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.type === "error") {
        setFeedback(`Error: ${msg.message}`, "err");
        return;
      }
      if (msg.type === "metadata") {
        if (msg.mode !== "live" && !requestedLiveOnce) {
          requestedLiveOnce = true;
          sendCmd({ action: "set_mode", mode: "live" });
        }

        if (msg.mission) {
          latestMission = msg.mission;
          if (msg.mission.home && msg.mission.home.lat_e7 && msg.mission.home.lon_e7) {
            homeLatE7 = Number(msg.mission.home.lat_e7);
            homeLonE7 = Number(msg.mission.home.lon_e7);
          }
          scene3d.setMission(msg.mission);
          const navCount = (msg.mission.waypoints || []).filter((w) => w.seq > 0).length;
          setText(elWpBadge, `${navCount} WP`);
        }

        if (msg.target) {
          scene3d.setTarget(msg.target);
          if (!targetFormDirty || !targetHydratedOnce) {
            elTgtLat.value = msg.target.lat_str || formatE7(msg.target.lat_e7);
            elTgtLon.value = msg.target.lon_str || formatE7(msg.target.lon_e7);
            elTgtAlt.value = Number(msg.target.alt_rel_home_m || 0).toFixed(1);
            targetHydratedOnce = true;
          }
        }
      } else if (msg.type === "telemetry") {
        if (msg.mode !== "live") return;
        const f = msg.frame;
        if (!f) return;
        latestTelemetry = f;
        const dropEvt = scene3d.updateTelemetry(f);
        renderTelemetryHud(f, dropEvt, false);
      }
    };
  }

  for (const inp of [elTgtLat, elTgtLon, elTgtAlt]) {
    inp.addEventListener("input", () => {
      targetFormDirty = true;
    });
  }

  elTgtLat.addEventListener("paste", (e) => {
    const pasted = e.clipboardData?.getData("text");
    const pair = trySplitCoordPair(pasted);
    if (pair) {
      e.preventDefault();
      elTgtLat.value = formatE7(pair.latE7);
      elTgtLon.value = formatE7(pair.lonE7);
      targetFormDirty = true;
      setFeedback("Pasangan Lat/Lon Mission Planner terdeteksi otomatis. Klik Set Target Drop.", "neutral");
    }
  });

  elTargetForm.addEventListener("submit", (e) => {
    e.preventDefault();
    let latE7 = parseCoordToE7(elTgtLat.value);
    let lonE7 = parseCoordToE7(elTgtLon.value);

    // Jika user menempelkan "lat, lon" sekaligus di salah satu kotak lalu tekan Enter
    if (latE7 === null || lonE7 === null) {
      const pair = trySplitCoordPair(elTgtLat.value) || trySplitCoordPair(elTgtLon.value);
      if (pair) {
        latE7 = pair.latE7;
        lonE7 = pair.lonE7;
      }
    }

    if (
      latE7 === null ||
      lonE7 === null ||
      latE7 < -900000000 ||
      latE7 > 900000000 ||
      lonE7 < -1800000000 ||
      lonE7 > 1800000000
    ) {
      setFeedback("Format Latitude/Longitude tidak valid (contoh: -7.6181431 atau -7,6181431).", "err");
      return;
    }

    const latNorm = formatE7(latE7);
    const lonNorm = formatE7(lonE7);
    const alt = Number(normalizeNumToken(elTgtAlt.value) || 0);
    elTgtLat.value = latNorm;
    elTgtLon.value = lonNorm;
    targetFormDirty = false;

    scene3d.resetDropVisuals();
    sendCmd({ action: "set_target", lat: latNorm, lon: lonNorm, alt_rel_home_m: alt, active: true });
    setFeedback(`Target presisi dikirim ke FC: ${latNorm}, ${lonNorm} (alt=${alt.toFixed(1)} m)`, "ok");
  });

  elSyncWpBtn.addEventListener("click", () => {
    sendCmd({ action: "sync_mission" });
    setFeedback("Meminta sinkronisasi waypoint terbaru dari FC...", "neutral");
  });

  elResetDropBtn.addEventListener("click", () => {
    scene3d.resetDropVisuals();
    sendCmd({ action: "reset_drop" });
    setFeedback("Perintah reset servo drop dikirim ke FC.", "ok");
  });

  elCamBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      const cam = btn.dataset.cam;
      elCamBtns.forEach((b) => b.classList.toggle("active", b === btn));
      scene3d.setCameraMode(cam);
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

  elTrueScale.addEventListener("click", () => {
    const next = elTrueScale.getAttribute("aria-pressed") !== "true";
    elTrueScale.setAttribute("aria-pressed", String(next));
    scene3d.setTrueScale(next);
  });

  elFocusUav.addEventListener("click", () => {
    scene3d.focusAircraft();
  });

  elHudExpandBtn.addEventListener("click", () => {
    setHudExpanded(!hudExpanded);
  });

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
        // Abaikan jika localStorage tidak tersedia
      }
    }
    return next;
  }

  let currentLeftWidth = LEFT_W_DEFAULT;
  try {
    const saved = Number(window.localStorage.getItem(LEFT_W_STORAGE_KEY));
    if (Number.isFinite(saved) && saved >= LEFT_W_MIN) {
      currentLeftWidth = saved;
    }
  } catch {
    // Abaikan jika localStorage tidak tersedia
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

  elToggleMessages?.addEventListener("click", () => {
    setMessagesOpen(!messagesOpen);
  });

  elCloseMessages?.addEventListener("click", () => {
    setMessagesOpen(false);
  });

  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && messagesOpen) {
      setMessagesOpen(false);
    }
  });

  connectWS();
}

boot();
