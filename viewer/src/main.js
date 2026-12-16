import "../style.css";
import {
  formatE7,
  normalizeNumToken,
  parseCoordToE7,
  trySplitCoordPair
} from "./coordParser.js";
import { DropScene3D } from "./scene.js";

const STAT_LABELS = {
  "-1": ["NOT READY", "pill-warn"],
  "0": ["STANDBY", "pill-muted"],
  "1": ["FINAL ARMED", "pill-info"],
  "2": ["GATES BLOCKED", "pill-warn"],
  "3": ["RELEASED!", "pill-ok"],
  "4": ["EMRG DROP!", "pill-warn"]
};

const MAP_ATTRIB = {
  osm: "© OpenStreetMap contributors",
  satellite: "© Esri World Imagery",
  grid: ""
};

const PAUSE_ICON =
  '<rect x="6" y="4" width="4" height="16" rx="1"></rect><rect x="14" y="4" width="4" height="16" rx="1"></rect>';
const PLAY_ICON =
  '<polygon points="6,4 20,12 6,20"></polygon>';

function fmtTime(sec) {
  const s = Math.max(0, sec || 0);
  const m = Math.floor(s / 60);
  const rem = (s % 60).toFixed(1).padStart(4, "0");
  return `${String(m).padStart(2, "0")}:${rem}`;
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

  const elModeBtns = document.querySelectorAll("[data-mode]");
  const elCamBtns = document.querySelectorAll("[data-cam]");
  const elMapBtns = document.querySelectorAll("[data-map]");
  const elMapAttrib = document.getElementById("map-attrib");
  const elTlogWrap = document.getElementById("tlog-wrap");
  const elTlogSelect = document.getElementById("tlog-select");
  const elTrueScale = document.getElementById("true-scale-toggle");
  const elFocusUav = document.getElementById("btn-focus-uav");
  const elToggleLeft = document.getElementById("btn-toggle-left");
  const elToggleRight = document.getElementById("btn-toggle-right");

  const elReplayBar = document.getElementById("replay-bar");
  const elPlayBtn = document.getElementById("btn-play");
  const elPlayIcon = document.getElementById("icon-play");
  const elPlayLbl = document.getElementById("lbl-play");
  const elTimeline = document.getElementById("timeline-slider");
  const elReplayMarkers = document.getElementById("replay-markers");
  const elTimeLabel = document.getElementById("time-label");
  const elSpeedBtns = document.querySelectorAll(".speed-btn");

  const elLogList = document.getElementById("status-log");
  const elClearLogBtn = document.getElementById("btn-clear-log");

  const elTargetForm = document.getElementById("target-form");
  const elTgtLat = document.getElementById("tgt-lat");
  const elTgtLon = document.getElementById("tgt-lon");
  const elTgtAlt = document.getElementById("tgt-alt");
  const elTargetFeedback = document.getElementById("target-feedback");
  const elSyncWpBtn = document.getElementById("btn-sync-wp");
  const elResetDropBtn = document.getElementById("btn-reset-drop");

  const elCompassUav = document.getElementById("compass-uav");
  const elCompassWind = document.getElementById("compass-wind");

  const hud = {
    mode: document.getElementById("hud-mode"),
    armed: document.getElementById("hud-armed"),
    ias: document.getElementById("hud-ias"),
    gs: document.getElementById("hud-gs"),
    alt: document.getElementById("hud-alt"),
    hdg: document.getElementById("hud-hdg"),
    att: document.getElementById("hud-att"),
    wind: document.getElementById("hud-wind"),
    wp: document.getElementById("hud-wp"),
    servo: document.getElementById("hud-servo"),
    dropStat: document.getElementById("hud-drop-stat"),
    distRel: document.getElementById("hud-dist-rel"),
    tgo: document.getElementById("hud-tgo"),
    xtk: document.getElementById("hud-xtk"),
    predMiss: document.getElementById("hud-pred-miss"),
    simMiss: document.getElementById("hud-sim-miss"),
    payloadSpec: document.getElementById("payload-spec")
  };

  const p = config.payload;
  hud.payloadSpec.textContent =
    `${p.mass_kg.toFixed(2)} kg | ${(p.length_m * 100).toFixed(1)}×${(p.width_m * 100).toFixed(1)}×${(p.height_m * 100).toFixed(1)} cm | Cd=${p.cd}`;

  scene3d.setOnPerfStats(({ fps }) => {
    setText(elFpsBadge, `${fps} fps`);
  });

  let ws = null;
  let currentMode = "live";
  let isPlaying = true;
  let replaySpeed = 1.0;
  let localReplayActive = false;
  let replayFetchGen = 0;
  let userSeeking = false;
  let lastTlogKey = null;
  let lastHudPaintMs = 0;
  let lastDiscreteKey = "";
  let lastCompassHdg = -999;
  let lastCompassWind = -999;
  let targetFormDirty = false;
  let targetHydratedOnce = false;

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
  }

  function clearLog() {
    elLogList.innerHTML = '<div class="log-empty">Log dibersihkan. Menunggu pesan baru...</div>';
  }

  function renderReleaseMarkers(releaseTimes, durationS) {
    elReplayMarkers.innerHTML = "";
    if (!Array.isArray(releaseTimes) || !durationS || durationS <= 0) return;
    for (const tRel of releaseTimes) {
      const pct = Math.max(0, Math.min(100, (tRel / durationS) * 100));
      const dot = document.createElement("span");
      dot.className = "replay-marker";
      dot.style.left = `${pct.toFixed(2)}%`;
      elReplayMarkers.appendChild(dot);
    }
  }

  function sendCmd(obj) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(obj));
    }
  }

  function syncModeButtons(mode) {
    currentMode = mode;
    elModeBtns.forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.mode === mode);
    });
    elTlogWrap.classList.toggle("hidden", mode !== "replay");
    elReplayBar.classList.toggle("hidden", mode !== "replay");
  }

  function updateReplayControls(playing, speed, tNow, duration) {
    isPlaying = Boolean(playing);
    if (speed) replaySpeed = Number(speed);
    scene3d.setPlaybackState({ mode: currentMode, playing: isPlaying, speed: replaySpeed });

    setText(elPlayLbl, isPlaying ? "Pause" : "Play");
    const wantIcon = isPlaying ? PAUSE_ICON : PLAY_ICON;
    if (elPlayIcon.innerHTML !== wantIcon) {
      elPlayIcon.innerHTML = wantIcon;
    }

    elSpeedBtns.forEach((btn) => {
      btn.classList.toggle("active", Math.abs(Number(btn.dataset.speed) - replaySpeed) < 0.05);
    });
    if (!userSeeking && duration > 0) {
      elTimeline.max = duration.toFixed(2);
      elTimeline.value = (tNow || 0).toFixed(2);
    }
    setText(elTimeLabel, `${fmtTime(tNow)} / ${fmtTime(duration)}`);
  }

  function updateCompass(hdgDeg, windFromDeg, windSpd) {
    const hdg = Math.round(hdgDeg || 0);
    if (Math.abs(hdg - lastCompassHdg) >= 0.5) {
      elCompassUav.setAttribute("transform", `rotate(${hdg} 50 50)`);
      lastCompassHdg = hdg;
    }
    if ((windSpd || 0) >= 0.1) {
      const wDir = ((Math.round(windFromDeg || 0) % 360) + 360) % 360;
      if (Math.abs(wDir - lastCompassWind) >= 0.5 || elCompassWind.getAttribute("opacity") !== "0.95") {
        elCompassWind.setAttribute("transform", `rotate(${wDir} 50 50)`);
        elCompassWind.setAttribute("opacity", "0.95");
        lastCompassWind = wDir;
      }
    } else if (elCompassWind.getAttribute("opacity") !== "0.2") {
      elCompassWind.setAttribute("opacity", "0.2");
    }
  }

  function renderTelemetryHud(f, dropEvt, forcePaint = false) {
    if (!f) return;
    if (Array.isArray(f.status_texts)) {
      for (const t of f.status_texts) appendLog(t);
    }

    const drp = f.drop || {};
    const statKey = drp.DRP_STAT !== undefined ? String(Math.round(drp.DRP_STAT)) : "0";
    const discreteKey = `${f.mode}|${f.armed}|${f.wp_seq}|${statKey}`;
    const nowMs = performance.now();

    if (!forcePaint && discreteKey === lastDiscreteKey && nowMs - lastHudPaintMs < 80) {
      return;
    }
    lastDiscreteKey = discreteKey;
    lastHudPaintMs = nowMs;

    setText(hud.mode, f.mode || "--");
    setText(hud.armed, f.armed ? "ARMED" : "DISARMED");
    setClass(hud.armed, f.armed ? "state-pill pill-danger" : "state-pill pill-muted");

    setText(hud.ias, `${(f.airspeed || 0).toFixed(1)} m/s`);
    setText(hud.gs, `${(f.groundspeed || 0).toFixed(1)} m/s`);
    setText(hud.alt, `${(f.alt_agl_m || 0).toFixed(1)} m`);
    setText(hud.hdg, `${Math.round(f.heading_deg || 0)}°`);

    const rDeg = ((f.roll || 0) * 180) / Math.PI;
    const pDeg = ((f.pitch || 0) * 180) / Math.PI;
    const wSpd = f.wind_speed || 0;
    const wFromNorm = ((Math.round(f.wind_from_deg || 0) % 360) + 360) % 360;
    setText(hud.att, `${rDeg.toFixed(1)}° / ${pDeg.toFixed(1)}°`);
    setText(hud.wind, wSpd >= 0.1 ? `${wSpd.toFixed(1)} m/s @ ${wFromNorm}°` : "0.0 m/s @ --");
    setText(hud.wp, `WP ${f.wp_seq ?? 0}`);
    setText(hud.servo, `${f.servo8_pwm ?? 1100} µs`);

    updateCompass(f.heading_deg, f.wind_from_deg, f.wind_speed);

    const [statTxt, statCls] = STAT_LABELS[statKey] || ["STANDBY", "pill-muted"];
    setText(hud.dropStat, statTxt);
    setClass(hud.dropStat, `state-pill ${statCls}`);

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

  scene3d.setOnReplayFrame((frame, tNow, duration, playing, dropEvt, forcePaint) => {
    if (!localReplayActive) return;
    updateReplayControls(playing, replaySpeed, tNow, duration);
    renderTelemetryHud(frame, dropEvt, forcePaint);
  });

  async function loadLocalReplayTimeline() {
    const gen = ++replayFetchGen;
    try {
      const resp = await fetch("/api/replay_timeline");
      if (!resp.ok || gen !== replayFetchGen) return;
      const tl = await resp.json();
      if (gen !== replayFetchGen || currentMode !== "replay") return;
      localReplayActive = true;
      replaySpeed = 1.0;
      scene3d.setReplayTimeline(tl);
      renderReleaseMarkers(tl.release_times_s, tl.duration_s);
      updateReplayControls(true, replaySpeed, 0, tl.duration_s || 0);
      sendCmd({ action: "pause" });
    } catch (err) {
      console.error("Gagal memuat replay timeline lokal:", err);
      localReplayActive = false;
    }
  }

  function togglePlayPause() {
    if (localReplayActive) {
      if (!isPlaying && scene3d.renderSimTimeS >= scene3d.replayDurationS - 0.01) {
        scene3d.setReplayTime(0, { snap: true });
      }
      isPlaying = !isPlaying;
      updateReplayControls(isPlaying, replaySpeed, scene3d.renderSimTimeS, scene3d.replayDurationS);
    } else {
      sendCmd({ action: isPlaying ? "pause" : "play" });
    }
  }

  function connectWS() {
    const proto = window.location.protocol === "https:" ? "wss" : "ws";
    ws = new WebSocket(`${proto}://${window.location.host}/ws`);

    ws.onopen = () => {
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
        syncModeButtons(msg.mode);
        if (msg.mode !== "replay") {
          localReplayActive = false;
        }

        if (msg.mission) {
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

        const tlogKey = `${msg.mode}:${msg.current_tlog || ""}`;
        if (msg.mode === "replay" && tlogKey !== lastTlogKey) {
          lastTlogKey = tlogKey;
          loadLocalReplayTimeline();
        } else {
          lastTlogKey = tlogKey;
        }

        elTlogSelect.innerHTML = "";
        for (const item of msg.tlogs || []) {
          const opt = document.createElement("option");
          opt.value = item.name;
          opt.textContent = `${item.name} (${(item.size_bytes / 1024).toFixed(0)} KB)`;
          if (item.name === msg.current_tlog) opt.selected = true;
          elTlogSelect.appendChild(opt);
        }
        elTlogSelect.disabled = (msg.tlogs || []).length === 0;
        if (!localReplayActive) {
          updateReplayControls(msg.playing, msg.speed, 0, msg.duration_s || 0);
        }
      } else if (msg.type === "telemetry") {
        if (msg.mode === "replay" && localReplayActive) {
          return;
        }
        const f = msg.frame;
        if (!f) return;
        if (msg.mode === "replay") {
          updateReplayControls(msg.playing, msg.speed, msg.replay_time_s, msg.duration_s);
        }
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

    if (!localReplayActive) {
      scene3d.resetDropVisuals();
    }
    sendCmd({ action: "set_target", lat: latNorm, lon: lonNorm, alt_rel_home_m: alt, active: true });
    setFeedback(`Target presisi dikirim ke FC: ${latNorm}, ${lonNorm} (alt=${alt.toFixed(1)} m)`, "ok");
  });

  elSyncWpBtn.addEventListener("click", () => {
    sendCmd({ action: "sync_mission" });
    setFeedback("Meminta sinkronisasi waypoint terbaru dari FC...", "neutral");
  });

  elResetDropBtn.addEventListener("click", () => {
    if (!localReplayActive) {
      scene3d.resetDropVisuals();
    }
    sendCmd({ action: "reset_drop" });
    setFeedback("Perintah reset servo drop dikirim ke FC.", "ok");
  });

  elClearLogBtn.addEventListener("click", clearLog);

  elModeBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      const mode = btn.dataset.mode;
      if (mode === currentMode) return;
      lastTlogKey = null;
      localReplayActive = false;
      syncModeButtons(mode);
      scene3d.setPlaybackState({ mode });
      scene3d.resetFlightVisuals();
      sendCmd({ action: "set_mode", mode, tlog: elTlogSelect.value || null });
    });
  });

  elTlogSelect.addEventListener("change", () => {
    if (!elTlogSelect.value) return;
    lastTlogKey = null;
    localReplayActive = false;
    scene3d.resetFlightVisuals();
    sendCmd({ action: "select_tlog", tlog: elTlogSelect.value });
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

  elToggleLeft.addEventListener("click", () => {
    const collapsed = workbench.classList.toggle("left-collapsed");
    elToggleLeft.classList.toggle("active", !collapsed);
    elToggleLeft.setAttribute("aria-pressed", String(!collapsed));
  });

  elToggleRight.addEventListener("click", () => {
    const collapsed = workbench.classList.toggle("right-collapsed");
    elToggleRight.classList.toggle("active", !collapsed);
    elToggleRight.setAttribute("aria-pressed", String(!collapsed));
  });

  elPlayBtn.addEventListener("click", togglePlayPause);

  elSpeedBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      const spd = Number(btn.dataset.speed);
      if (localReplayActive) {
        updateReplayControls(isPlaying, spd, scene3d.renderSimTimeS, scene3d.replayDurationS);
      } else {
        sendCmd({ action: "set_speed", speed: spd });
      }
    });
  });

  elTimeline.addEventListener("pointerdown", () => { userSeeking = true; });
  elTimeline.addEventListener("pointerup", () => { userSeeking = false; });
  elTimeline.addEventListener("input", () => {
    const t = Number(elTimeline.value);
    if (localReplayActive) {
      scene3d.setReplayTime(t, { snap: true });
      updateReplayControls(isPlaying, replaySpeed, t, scene3d.replayDurationS);
    } else {
      sendCmd({ action: "seek", time_s: t });
    }
  });

  window.addEventListener("keydown", (e) => {
    if (e.code !== "Space" || currentMode !== "replay") return;
    const tag = document.activeElement?.tagName;
    if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA" || tag === "BUTTON") return;
    e.preventDefault();
    togglePlayPause();
  });

  connectWS();
}

boot();
