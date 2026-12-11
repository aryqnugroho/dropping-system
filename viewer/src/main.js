import "../style.css";
import { DropScene3D } from "./scene.js";

const STAT_LABELS = {
  "-1": ["NOT READY", "badge-warn"],
  "0": ["STANDBY", "badge-muted"],
  "1": ["FINAL ARMED", "badge-info"],
  "2": ["GATES BLOCKED", "badge-warn"],
  "3": ["RELEASED!", "badge-ok"]
};

function fmtTime(sec) {
  const s = Math.max(0, sec || 0);
  const m = Math.floor(s / 60);
  const rem = (s % 60).toFixed(1).padStart(4, "0");
  return `${String(m).padStart(2, "0")}:${rem}`;
}

async function boot() {
  const cfgResp = await fetch("/viewer_config.json");
  const config = await cfgResp.json();

  const canvasWrap = document.getElementById("viewport");
  const scene3d = new DropScene3D(canvasWrap, config);

  const elConn = document.getElementById("conn-badge");
  const elWpBadge = document.getElementById("wp-count-badge");
  const elModeSwitch = document.getElementById("mode-select");
  const elTlogSelect = document.getElementById("tlog-select");
  const elCamSelect = document.getElementById("cam-select");
  const elTrueScale = document.getElementById("true-scale-toggle");
  const elReplayBar = document.getElementById("replay-bar");
  const elPlayBtn = document.getElementById("btn-play");
  const elTimeline = document.getElementById("timeline-slider");
  const elTimeLabel = document.getElementById("time-label");
  const elSpeedBtns = document.querySelectorAll(".speed-btn");
  const elLogList = document.getElementById("status-log");

  const elTargetForm = document.getElementById("target-form");
  const elTgtLat = document.getElementById("tgt-lat");
  const elTgtLon = document.getElementById("tgt-lon");
  const elTgtAlt = document.getElementById("tgt-alt");
  const elTargetFeedback = document.getElementById("target-feedback");
  const elSyncWpBtn = document.getElementById("btn-sync-wp");
  const elResetDropBtn = document.getElementById("btn-reset-drop");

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

  let ws = null;
  let isPlaying = true;
  let userSeeking = false;
  let lastTlogKey = null;

  function appendLog(txt) {
    const li = document.createElement("div");
    li.className = txt.includes("RELEASE!") ? "log-item log-release" : "log-item";
    li.textContent = txt;
    elLogList.prepend(li);
    while (elLogList.children.length > 40) {
      elLogList.removeChild(elLogList.lastChild);
    }
  }

  function sendCmd(obj) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(obj));
    }
  }

  function updateReplayControls(playing, speed, tNow, duration) {
    isPlaying = Boolean(playing);
    elPlayBtn.textContent = isPlaying ? "Pause" : "Play";
    elSpeedBtns.forEach((btn) => {
      btn.classList.toggle("active", Math.abs(Number(btn.dataset.speed) - (speed || 1)) < 0.05);
    });
    if (!userSeeking && duration > 0) {
      elTimeline.max = duration.toFixed(2);
      elTimeline.value = (tNow || 0).toFixed(2);
    }
    elTimeLabel.textContent = `${fmtTime(tNow)} / ${fmtTime(duration)}`;
  }

  function connectWS() {
    const proto = window.location.protocol === "https:" ? "wss" : "ws";
    ws = new WebSocket(`${proto}://${window.location.host}/ws`);

    ws.onopen = () => {
      elConn.textContent = "CONNECTED";
      elConn.className = "badge badge-ok";
    };

    ws.onclose = () => {
      elConn.textContent = "RECONNECTING...";
      elConn.className = "badge badge-warn";
      setTimeout(connectWS, 1500);
    };

    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.type === "error") {
        elTargetFeedback.textContent = `Error: ${msg.message}`;
        return;
      }
      if (msg.type === "metadata") {
        elModeSwitch.value = msg.mode;
        elReplayBar.classList.toggle("hidden", msg.mode !== "replay");

        if (msg.mission) {
          scene3d.setMission(msg.mission);
          const navCount = (msg.mission.waypoints || []).filter((w) => w.seq > 0).length;
          elWpBadge.textContent = `Misi FC: ${navCount} WP`;
        }

        if (msg.target) {
          scene3d.setTarget(msg.target);
          if (document.activeElement !== elTgtLat) {
            elTgtLat.value = (msg.target.lat_e7 * 1e-7).toFixed(7);
          }
          if (document.activeElement !== elTgtLon) {
            elTgtLon.value = (msg.target.lon_e7 * 1e-7).toFixed(7);
          }
          if (document.activeElement !== elTgtAlt) {
            elTgtAlt.value = Number(msg.target.alt_rel_home_m || 0).toFixed(1);
          }
        }

        const tlogKey = `${msg.mode}:${msg.current_tlog || ""}`;
        if (msg.mode === "replay" && tlogKey !== lastTlogKey) {
          scene3d.resetFlightVisuals();
          scene3d.setReplayReleaseEvents(msg.release_events);
        }
        lastTlogKey = tlogKey;

        elTlogSelect.innerHTML = "";
        for (const item of msg.tlogs || []) {
          const opt = document.createElement("option");
          opt.value = item.name;
          opt.textContent = `${item.name} (${(item.size_bytes / 1024).toFixed(0)} KB)`;
          if (item.name === msg.current_tlog) opt.selected = true;
          elTlogSelect.appendChild(opt);
        }
        elTlogSelect.disabled = (msg.tlogs || []).length === 0;
        updateReplayControls(msg.playing, msg.speed, 0, msg.duration_s || 0);
      } else if (msg.type === "telemetry") {
        const f = msg.frame;
        if (!f) return;
        if (msg.mode === "replay") {
          updateReplayControls(msg.playing, msg.speed, msg.replay_time_s, msg.duration_s);
        }

        const dropEvt = scene3d.updateTelemetry(f);

        hud.mode.textContent = f.mode || "--";
        hud.armed.textContent = f.armed ? "ARMED" : "DISARMED";
        hud.armed.className = f.armed ? "val val-warn" : "val";
        hud.ias.textContent = `${(f.airspeed || 0).toFixed(1)} m/s`;
        hud.gs.textContent = `${(f.groundspeed || 0).toFixed(1)} m/s`;
        hud.alt.textContent = `${(f.alt_agl_m || 0).toFixed(1)} m`;
        hud.hdg.textContent = `${Math.round(f.heading_deg || 0)}°`;
        const rDeg = ((f.roll || 0) * 180) / Math.PI;
        const pDeg = ((f.pitch || 0) * 180) / Math.PI;
        hud.att.textContent = `R ${rDeg.toFixed(1)}° / P ${pDeg.toFixed(1)}°`;
        hud.wind.textContent = `${(f.wind_speed || 0).toFixed(1)} m/s @ ${Math.round(f.wind_from_deg || 0)}°`;
        hud.wp.textContent = `WP ${f.wp_seq ?? 0}`;
        hud.servo.textContent = `${f.servo8_pwm ?? 1100} µs`;

        const drp = f.drop || {};
        const statKey = drp.DRP_STAT !== undefined ? String(Math.round(drp.DRP_STAT)) : "0";
        const [statTxt, statCls] = STAT_LABELS[statKey] || ["STANDBY", "badge-muted"];
        hud.dropStat.textContent = statTxt;
        hud.dropStat.className = `badge ${statCls}`;

        hud.distRel.textContent = drp.DRP_DIST !== undefined ? `${drp.DRP_DIST.toFixed(1)} m` : "--";
        hud.tgo.textContent = drp.DRP_TGO !== undefined ? `${drp.DRP_TGO.toFixed(2)} s` : "--";
        hud.xtk.textContent = drp.DRP_XTK !== undefined ? `${drp.DRP_XTK.toFixed(2)} m` : "--";
        hud.predMiss.textContent = drp.DRP_MISS !== undefined ? `${drp.DRP_MISS.toFixed(2)} m` : "--";

        if (dropEvt && dropEvt.simMissTotal != null && f.t_rel_s >= dropEvt.tReleaseS) {
          hud.simMiss.textContent =
            `${dropEvt.simMissTotal.toFixed(2)} m (A:${dropEvt.simMissAlong.toFixed(1)} C:${dropEvt.simMissCross.toFixed(1)})`;
        } else {
          hud.simMiss.textContent = "--";
        }

        if (Array.isArray(f.status_texts)) {
          for (const t of f.status_texts) appendLog(t);
        }
      }
    };
  }

  elTargetForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const lat = elTgtLat.value.trim();
    const lon = elTgtLon.value.trim();
    const alt = Number(elTgtAlt.value || 0);
    if (!lat || !lon || Number.isNaN(Number(lat)) || Number.isNaN(Number(lon))) {
      elTargetFeedback.textContent = "Masukkan angka Latitude & Longitude yang valid.";
      return;
    }
    scene3d.resetFlightVisuals();
    sendCmd({ action: "set_target", lat, lon, alt_rel_home_m: alt, active: true });
    elTargetFeedback.textContent = `Target dikirim ke FC: ${lat}, ${lon} (alt=${alt.toFixed(1)}m)`;
  });

  elSyncWpBtn.addEventListener("click", () => {
    sendCmd({ action: "sync_mission" });
    elTargetFeedback.textContent = "Meminta sinkronisasi waypoint terbaru dari FC...";
  });

  elResetDropBtn.addEventListener("click", () => {
    scene3d.resetFlightVisuals();
    sendCmd({ action: "reset_drop" });
    elTargetFeedback.textContent = "Perintah reset servo drop dikirim ke FC.";
  });

  elModeSwitch.addEventListener("change", () => {
    const mode = elModeSwitch.value;
    lastTlogKey = null;
    scene3d.resetFlightVisuals();
    sendCmd({ action: "set_mode", mode, tlog: elTlogSelect.value || null });
  });

  elTlogSelect.addEventListener("change", () => {
    if (!elTlogSelect.value) return;
    lastTlogKey = null;
    scene3d.resetFlightVisuals();
    sendCmd({ action: "select_tlog", tlog: elTlogSelect.value });
  });

  elCamSelect.addEventListener("change", () => {
    scene3d.setCameraMode(elCamSelect.value);
  });

  elTrueScale.addEventListener("change", () => {
    scene3d.setTrueScale(elTrueScale.checked);
  });

  elPlayBtn.addEventListener("click", () => {
    sendCmd({ action: isPlaying ? "pause" : "play" });
  });

  elSpeedBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      sendCmd({ action: "set_speed", speed: Number(btn.dataset.speed) });
    });
  });

  elTimeline.addEventListener("pointerdown", () => { userSeeking = true; });
  elTimeline.addEventListener("pointerup", () => { userSeeking = false; });
  elTimeline.addEventListener("input", () => {
    sendCmd({ action: "seek", time_s: Number(elTimeline.value) });
  });

  connectWS();
}

boot();
