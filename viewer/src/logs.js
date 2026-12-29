import "../style.css";
import { LogChart } from "./chart.js";
import { degE7ToNED, threeQuaternionToNedEuler } from "./coords.js";
import { FlightHud } from "./hud.js";
import {
  EVALUATION_TOPICS,
  SIGNAL_BY_ID,
  SIGNAL_CATALOG,
  SIGNAL_CATEGORIES,
  TOPIC_BY_ID,
  computeSignalPct,
  deleteCustomPreset,
  detectAvailableSignals,
  getSeriesColor,
  loadCustomPresets,
  materializeSeries,
  resolveTopicSeries,
  saveCustomPreset
} from "./logCatalog.js";
import { analyzeFlightLog, resolveActiveProfile } from "./logDiagnostics.js";
import { DropScene3D } from "./scene.js";

const PROFILE_STORAGE_KEY = "espyro.logs.profile.v1";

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

const DOT_CLASS = {
  ok: "status-dot dot-ok",
  warn: "status-dot dot-warn",
  danger: "status-dot dot-danger",
  info: "status-dot dot-info"
};

const STAR_SVG =
  '<svg width="11" height="11" viewBox="0 0 24 24" fill="#f2c900" class="shrink-0" aria-hidden="true"><path d="M12 2l2.6 7.4L22 12l-7.4 2.6L12 22l-2.6-7.4L2 12l7.4-2.6z"/></svg>';

function setText(el, val) {
  if (el && el.textContent !== val) {
    el.textContent = val;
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

function loadProfileOverrides() {
  try {
    const raw = window.localStorage.getItem(PROFILE_STORAGE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function saveProfileOverrides(obj) {
  try {
    window.localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(obj));
  } catch {
    // noop
  }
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

  // Topbar elements
  const elUploadBtn = document.getElementById("btn-upload-tlog");
  const elFileBadge = document.getElementById("log-file-badge");
  const elFormatTag = document.getElementById("log-format-tag");
  const elFileName = document.getElementById("log-file-name");
  const elUploadSpinner = document.getElementById("upload-spinner");
  const elUploadIcon = document.getElementById("upload-icon");
  const elUploadLabel = document.getElementById("upload-btn-label");
  const elFileInput = document.getElementById("log-file-input");

  const elProfileSettingsBtn = document.getElementById("btn-profile-settings");
  const elProfilePopover = document.getElementById("profile-popover");
  const elCloseProfile = document.getElementById("btn-close-profile");
  const elCfgStall = document.getElementById("cfg-stall-speed");
  const elCfgCells = document.getElementById("cfg-cell-count");
  const elCfgMinCell = document.getElementById("cfg-min-cell-v");
  const elResetProfile = document.getElementById("btn-reset-profile");
  const elApplyProfile = document.getElementById("btn-apply-profile");

  const elCamBtns = document.querySelectorAll("[data-cam]");
  const elMapBtns = document.querySelectorAll("[data-map]");
  const elMapAttrib = document.getElementById("map-attrib");
  const elLeftResizer = document.getElementById("left-rail-resizer");

  // Left rail tabs
  const elRailTabBtns = document.querySelectorAll("[data-rail-tab]");
  const elRailPaneEval = document.getElementById("rail-pane-eval");
  const elRailPaneTelem = document.getElementById("rail-pane-telem");
  const elEvalProfileMeta = document.getElementById("eval-profile-meta");
  const elTopicList = document.getElementById("topic-list");
  const elCustomPresetsSection = document.getElementById("custom-presets-section");
  const elCustomPresetList = document.getElementById("custom-preset-list");

  // Overlays & pop-ups
  const elLoadingOverlay = document.getElementById("log-loading-overlay");
  const elLoadingTitle = document.getElementById("log-loading-title");
  const elLoadingDetail = document.getElementById("log-loading-detail");
  const elToggleMessages = document.getElementById("btn-toggle-messages");
  const elMessagesPopup = document.getElementById("messages-popup");
  const elCloseMessages = document.getElementById("btn-close-messages");
  const elMsgBadge = document.getElementById("msg-count-badge");
  const elLogList = document.getElementById("status-log");

  // Docked Right Parameter Drawer
  const elOpenPicker = document.getElementById("btn-open-picker");
  const elPickerDrawer = document.getElementById("param-picker-drawer");
  const elClosePicker = document.getElementById("btn-close-picker");
  const elParamSearch = document.getElementById("param-search");
  const elParamCategorySelect = document.getElementById("param-category-select");
  const elParamList = document.getElementById("param-list");
  const elResetTopicSeries = document.getElementById("btn-reset-topic-series");
  const elCustomPresetName = document.getElementById("custom-preset-name");
  const elSaveCustomPreset = document.getElementById("btn-save-custom-preset");
  const elPickerFeedback = document.getElementById("picker-feedback");

  // Chart header & replay controls
  const elActiveTopicTitle = document.getElementById("active-topic-title");
  const elTopicInfoIcon = document.getElementById("topic-info-icon");
  const elChartLegend = document.getElementById("chart-legend");
  const elMomentSelect = document.getElementById("moment-select");
  const elResetZoom = document.getElementById("btn-reset-zoom");
  const elDocsLink = document.getElementById("ardupilot-docs-link");
  const elChartEmpty = document.getElementById("chart-empty");

  const elPlayBtn = document.getElementById("btn-play-pause");
  const elPlayLabel = document.getElementById("play-pause-label");
  const elTimeReadout = document.getElementById("time-readout");
  const elScrubber = document.getElementById("scrubber");
  const elScrubberZoomBand = document.getElementById("scrubber-zoom-band");
  const elScrubberMarkers = document.getElementById("scrubber-markers");
  const elSpeedBtns = document.querySelectorAll("[data-speed]");

  const sumEls = {
    dur: document.getElementById("sum-dur"),
    dist: document.getElementById("sum-dist"),
    maxAlt: document.getElementById("sum-max-alt"),
    release: document.getElementById("sum-release")
  };

  const curEls = {
    battV: document.getElementById("cur-batt-v"),
    battPct: document.getElementById("cur-batt-pct"),
    battA: document.getElementById("cur-batt-a"),
    battMah: document.getElementById("cur-batt-mah"),
    gpsFix: document.getElementById("cur-gps-fix"),
    gpsSat: document.getElementById("cur-gps-sat"),
    as: document.getElementById("cur-as"),
    gs: document.getElementById("cur-gs"),
    alt: document.getElementById("cur-alt"),
    roll: document.getElementById("cur-roll"),
    pitch: document.getElementById("cur-pitch"),
    yaw: document.getElementById("cur-yaw"),
    home: document.getElementById("cur-home"),
    wpDist: document.getElementById("cur-wp-dist"),
    wp: document.getElementById("cur-wp"),
    distTraveled: document.getElementById("cur-dist-traveled"),
    timeAir: document.getElementById("cur-time-air"),
    signal: document.getElementById("cur-signal"),
    signalSrc: document.getElementById("cur-signal-src"),
    mode: document.getElementById("cur-mode"),
    servo: document.getElementById("cur-servo")
  };

  // Left-rail resize (shared localStorage key with Live page)
  const LEFT_W_STORAGE_KEY = "espyro.layout.leftWidth";
  const LEFT_W_DEFAULT = 308;
  const LEFT_W_MIN = 250;

  function clampLeftWidth(px) {
    const maxW = Math.max(LEFT_W_MIN, Math.min(520, Math.floor(window.innerWidth * 0.45)));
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

  // Populate category select once
  if (elParamCategorySelect) {
    elParamCategorySelect.innerHTML = SIGNAL_CATEGORIES.map(
      (c) => `<option value="${c.id}">${c.label}</option>`
    ).join("");
  }

  // State
  let frames = [];
  let cumDistM = [];
  let cumAirTimeS = [];
  let durationS = 0;
  let logFormat = "tlog";
  let releaseTimesS = [];
  let releaseEvents = [];
  let modeBands = [];
  let homeLatE7 = 0;
  let homeLonE7 = 0;
  let availableSignals = new Set();
  let diagnostics = null;
  let activeTopicId = "dropping";
  let activeCustomPresetId = null;
  let activeSeriesDefs = resolveTopicSeries("dropping", new Set(), "tlog");
  let customPresets = loadCustomPresets();
  let profileOverrides = loadProfileOverrides();
  let activeProfile = resolveActiveProfile(config, profileOverrides);
  let pickerCategory = "all";
  let pickerQuery = "";

  let currentTimeS = 0;
  let isPlaying = false;
  let playbackSpeed = 1;
  let lastCardPaintMs = 0;
  let messagesOpen = false;
  let pickerOpen = false;
  let profileOpen = false;
  const hudEuler = { roll: 0, pitch: 0, yaw: 0 };

  const chart = new LogChart({
    canvas: document.getElementById("log-chart"),
    onSeek: (tSec) => seekTo(tSec),
    onViewRangeChange: (zoomed, startS, endS) => {
      elResetZoom?.classList.toggle("hidden", !zoomed);
      if (elScrubberZoomBand) {
        if (zoomed && durationS > 0) {
          const leftPct = Math.max(0, Math.min(100, (startS / durationS) * 100));
          const rightPct = Math.max(leftPct, Math.min(100, (endS / durationS) * 100));
          elScrubberZoomBand.style.left = `${leftPct}%`;
          elScrubberZoomBand.style.width = `${Math.max(1, rightPct - leftPct)}%`;
          elScrubberZoomBand.classList.remove("hidden");
        } else {
          elScrubberZoomBand.classList.add("hidden");
        }
      }
    }
  });

  function setRailTab(tab) {
    elRailTabBtns.forEach((btn) => {
      const active = btn.dataset.railTab === tab;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-selected", String(active));
    });
    elRailPaneEval?.classList.toggle("hidden", tab !== "eval");
    elRailPaneTelem?.classList.toggle("hidden", tab !== "telem");
  }

  function setMessagesOpen(open) {
    messagesOpen = Boolean(open);
    elMessagesPopup?.classList.toggle("hidden", !messagesOpen);
    elToggleMessages?.classList.toggle("active", messagesOpen);
    elToggleMessages?.setAttribute("aria-pressed", String(messagesOpen));
  }

  function setPickerOpen(open) {
    pickerOpen = Boolean(open);
    elPickerDrawer?.classList.toggle("hidden", !pickerOpen);
    elOpenPicker?.classList.toggle("active", pickerOpen);
    elOpenPicker?.setAttribute("aria-pressed", String(pickerOpen));
    if (pickerOpen) {
      elPickerFeedback?.classList.add("hidden");
      renderPicker();
    }
    // Let flex layout settle then refresh chart & 3D sizing smoothly
    requestAnimationFrame(() => {
      chart.resize();
      chart.draw();
    });
  }

  function setProfileOpen(open) {
    profileOpen = Boolean(open);
    elProfilePopover?.classList.toggle("hidden", !profileOpen);
    elProfileSettingsBtn?.classList.toggle("active", profileOpen);
    elProfileSettingsBtn?.setAttribute("aria-pressed", String(profileOpen));
    if (profileOpen) {
      syncProfileInputs();
    }
  }

  function syncProfileInputs() {
    if (elCfgStall) elCfgStall.value = String(activeProfile.stallSpeedMs);
    if (elCfgCells) elCfgCells.value = String(activeProfile.cellCount);
    if (elCfgMinCell) elCfgMinCell.value = String(activeProfile.minCellV);
  }

  function syncProfileMeta() {
    const cells =
      activeProfile.cellCount > 0
        ? activeProfile.cellCount
        : diagnostics?.flightStats?.detectedCells || null;
    const cellLabel = cells ? `${cells}S` : "Auto";
    setText(elEvalProfileMeta, `${cellLabel} · ${activeProfile.stallSpeedMs} m/s`);
  }

  function showPickerFeedback(msg, isError = true) {
    if (!elPickerFeedback) return;
    elPickerFeedback.textContent = msg;
    elPickerFeedback.className = isError
      ? "text-[11px] font-medium text-danger"
      : "text-[11px] font-medium text-ok";
    elPickerFeedback.classList.remove("hidden");
  }

  function renderTopicList() {
    if (!elTopicList) return;
    elTopicList.innerHTML = "";
    for (const topic of EVALUATION_TOPICS) {
      const verdict = diagnostics?.topicsById?.[topic.id] || null;
      const isAct = !activeCustomPresetId && activeTopicId === topic.id;

      const row = document.createElement("button");
      row.type = "button";
      row.className = isAct ? "topic-row active" : "topic-row";

      const topLine = document.createElement("div");
      topLine.className = "flex w-full items-center justify-between gap-2";

      const titleWrap = document.createElement("span");
      titleWrap.className = "inline-flex min-w-0 items-center gap-1.5";
      if (isAct) {
        titleWrap.innerHTML = STAR_SVG;
      }
      const titleEl = document.createElement("span");
      titleEl.className = "truncate font-display text-[12px] font-semibold";
      titleEl.textContent = topic.shortTitle;
      titleWrap.appendChild(titleEl);
      topLine.appendChild(titleWrap);

      if (verdict) {
        const statusWrap = document.createElement("span");
        statusWrap.className = "topic-status-text inline-flex shrink-0 items-center gap-1.5 text-[11px] font-medium";
        const dot = document.createElement("i");
        dot.className = DOT_CLASS[verdict.status] || DOT_CLASS.info;
        statusWrap.appendChild(dot);
        const stTxt = document.createElement("span");
        stTxt.textContent = verdict.badge;
        statusWrap.appendChild(stTxt);
        topLine.appendChild(statusWrap);
      }

      row.appendChild(topLine);

      const detailEl = document.createElement("span");
      detailEl.className = "topic-detail mono truncate text-[10px] leading-snug";
      detailEl.textContent = verdict ? verdict.detail : "Unggah log untuk analisa";
      row.appendChild(detailEl);

      row.addEventListener("click", () => selectTopic(topic.id, true));
      elTopicList.appendChild(row);
    }
  }

  function renderCustomPresetList() {
    if (!elCustomPresetsSection || !elCustomPresetList) return;
    if (!customPresets.length) {
      elCustomPresetsSection.classList.add("hidden");
      elCustomPresetList.innerHTML = "";
      return;
    }
    elCustomPresetsSection.classList.remove("hidden");
    elCustomPresetList.innerHTML = "";

    for (const preset of customPresets) {
      const isAct = activeCustomPresetId === preset.id;
      const row = document.createElement("div");
      row.className = isAct
        ? "flex items-center justify-between gap-2 rounded-lg bg-hangar px-2.5 py-2 text-white"
        : "flex items-center justify-between gap-2 rounded-lg border-b border-border px-2.5 py-2 text-hangar hover:bg-surface-muted";

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "inline-flex min-w-0 flex-1 items-center gap-1.5 border-0 bg-transparent p-0 text-left font-display text-[12px] font-medium text-inherit cursor-pointer";
      btn.innerHTML = isAct ? `${STAR_SVG}` : "";
      const nm = document.createElement("span");
      nm.className = "truncate";
      nm.textContent = preset.name;
      btn.appendChild(nm);
      btn.addEventListener("click", () => selectCustomPreset(preset));

      const del = document.createElement("button");
      del.type = "button";
      del.className = isAct
        ? "inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-0 bg-transparent text-white/70 hover:bg-white/15 hover:text-white cursor-pointer"
        : "inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-0 bg-transparent text-ink-subtle hover:bg-danger-bg hover:text-danger cursor-pointer";
      del.title = `Hapus preset "${preset.name}"`;
      del.setAttribute("aria-label", `Hapus preset ${preset.name}`);
      del.innerHTML = '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>';
      del.addEventListener("click", () => {
        customPresets = deleteCustomPreset(preset.id);
        if (activeCustomPresetId === preset.id) {
          selectTopic(activeTopicId, false);
        } else {
          renderCustomPresetList();
        }
      });

      row.appendChild(btn);
      row.appendChild(del);
      elCustomPresetList.appendChild(row);
    }
  }

  function renderMomentsSelect() {
    if (!elMomentSelect) return;
    const moments = diagnostics?.moments || [];
    if (!moments.length) {
      elMomentSelect.classList.add("hidden");
      elMomentSelect.innerHTML = '<option value="">Lompat momen...</option>';
      return;
    }
    elMomentSelect.classList.remove("hidden");
    elMomentSelect.innerHTML = '<option value="">Lompat momen...</option>';
    for (const m of moments) {
      const opt = document.createElement("option");
      opt.value = m.id;
      opt.textContent = `${m.label} (${formatClock(m.timeS)})`;
      elMomentSelect.appendChild(opt);
    }
    elMomentSelect.value = "";
  }

  function getActiveThresholds() {
    if (activeCustomPresetId || !diagnostics?.topicsById) return [];
    const topicVerdict = diagnostics.topicsById[activeTopicId];
    if (!topicVerdict?.thresholds?.length) return [];
    const visAxes = new Set(
      activeSeriesDefs.filter((s) => s.visible !== false).map((s) => s.axis || "left")
    );
    return topicVerdict.thresholds.filter((t) => visAxes.has(t.axis || "left"));
  }

  function renderChartState(resetView = false) {
    const topic = TOPIC_BY_ID[activeTopicId] || EVALUATION_TOPICS[0];
    if (activeCustomPresetId) {
      const cp = customPresets.find((p) => p.id === activeCustomPresetId);
      setText(elActiveTopicTitle, cp?.name || "Preset Kustom");
      if (elTopicInfoIcon) elTopicInfoIcon.title = cp?.note || "Kombinasi parameter kustom tersimpan.";
    } else {
      setText(elActiveTopicTitle, topic.title);
      if (elTopicInfoIcon) elTopicInfoIcon.title = topic.guidance;
    }
    if (elDocsLink) {
      elDocsLink.href = topic.docsUrl;
      elDocsLink.title = `${topic.docsLabel} (ArduPilot Docs)`;
    }

    const series = materializeSeries(activeSeriesDefs);

    elChartLegend.innerHTML = "";
    for (const s of series) {
      const item = document.createElement("button");
      item.type = "button";
      item.className = s.visible ? "legend-item" : "legend-item is-hidden";
      item.title = s.visible ? "Klik untuk menyembunyikan" : "Klik untuk menampilkan";

      const swatch = document.createElement("span");
      swatch.className = "inline-block w-3.5 shrink-0";
      swatch.style.borderTop = s.dashed ? `2px dashed ${s.color}` : `2.5px solid ${s.color}`;
      item.appendChild(swatch);

      const lbl = document.createElement("span");
      lbl.textContent = s.label;
      item.appendChild(lbl);

      item.addEventListener("click", () => {
        const target = activeSeriesDefs.find((d) => d.signalId === s.signalId);
        if (target) {
          target.visible = target.visible === false;
          renderChartState(false);
          if (pickerOpen) renderPicker();
        }
      });
      elChartLegend.appendChild(item);
    }

    chart.setData({
      frames,
      durationS,
      releaseTimesS,
      series,
      thresholds: getActiveThresholds(),
      modeBands,
      resetView
    });
  }

  function selectTopic(topicId, focusWindow = false) {
    activeCustomPresetId = null;
    activeTopicId = TOPIC_BY_ID[topicId] ? topicId : "navigation";
    activeSeriesDefs = resolveTopicSeries(activeTopicId, availableSignals, logFormat);
    renderTopicList();
    renderCustomPresetList();
    renderChartState(false);
    if (pickerOpen) renderPicker();

    if (focusWindow && frames.length) {
      const verdict = diagnostics?.topicsById?.[activeTopicId];
      if (verdict?.focusWindow) {
        chart.setViewRange(verdict.focusWindow[0], verdict.focusWindow[1]);
        if (verdict.focusTimeS != null) {
          seekTo(verdict.focusTimeS);
        }
      } else {
        chart.resetZoom();
      }
    }
  }

  function selectCustomPreset(preset) {
    activeCustomPresetId = preset.id;
    activeSeriesDefs = preset.series
      .filter((s) => SIGNAL_BY_ID[s.signalId])
      .map((s) => ({
        signalId: s.signalId,
        axis: s.axis === "right" ? "right" : "left",
        visible: s.visible !== false
      }));
    renderTopicList();
    renderCustomPresetList();
    renderChartState(false);
    if (pickerOpen) renderPicker();
  }

  function renderPicker() {
    if (!elParamList) return;

    const q = pickerQuery.trim().toLowerCase();
    const filtered = SIGNAL_CATALOG.filter((sig) => {
      if (pickerCategory !== "all" && sig.category !== pickerCategory) return false;
      if (!q) return true;
      return (
        sig.label.toLowerCase().includes(q) ||
        sig.description.toLowerCase().includes(q) ||
        sig.source.toLowerCase().includes(q) ||
        sig.id.toLowerCase().includes(q)
      );
    });

    elParamList.innerHTML = "";
    if (!filtered.length) {
      const none = document.createElement("div");
      none.className = "py-6 text-center text-[12px] text-ink-subtle";
      none.textContent = "Tidak ada parameter yang cocok.";
      elParamList.appendChild(none);
      return;
    }

    for (const sig of filtered) {
      const activeDef = activeSeriesDefs.find((d) => d.signalId === sig.id);
      const isAvail = frames.length === 0 || availableSignals.has(sig.id);

      const row = document.createElement("div");
      row.className = isAvail
        ? "flex items-start justify-between gap-2 border-b border-border py-2 last:border-b-0"
        : "flex items-start justify-between gap-2 border-b border-border py-2 opacity-50 last:border-b-0";
      row.title = sig.source;

      const left = document.createElement("label");
      left.className = "flex min-w-0 flex-1 cursor-pointer items-start gap-2";

      const chk = document.createElement("input");
      chk.type = "checkbox";
      chk.className = "mt-0.5 h-3.5 w-3.5 shrink-0 accent-[#0a1e33]";
      chk.checked = Boolean(activeDef);
      chk.addEventListener("change", () => {
        if (chk.checked) {
          if (!activeSeriesDefs.some((d) => d.signalId === sig.id)) {
            activeSeriesDefs.push({
              signalId: sig.id,
              axis: sig.defaultAxis || "left",
              visible: true
            });
          }
        } else {
          activeSeriesDefs = activeSeriesDefs.filter((d) => d.signalId !== sig.id);
        }
        renderChartState(false);
        renderPicker();
      });
      left.appendChild(chk);

      const textCol = document.createElement("div");
      textCol.className = "flex min-w-0 flex-1 flex-col";

      const head = document.createElement("div");
      head.className = "flex items-center gap-1.5";
      if (activeDef) {
        const slotIdx = activeSeriesDefs.findIndex((d) => d.signalId === sig.id);
        const swatch = document.createElement("span");
        swatch.className = "inline-block w-2.5 shrink-0";
        const lineColor = activeDef.color || getSeriesColor(slotIdx);
        swatch.style.borderTop = sig.dashed
          ? `2px dashed ${lineColor}`
          : `2.5px solid ${lineColor}`;
        head.appendChild(swatch);
      }
      const nm = document.createElement("span");
      nm.className = "truncate text-[12px] font-semibold text-hangar";
      nm.textContent = sig.label;
      head.appendChild(nm);
      if (sig.unit) {
        const unitEl = document.createElement("span");
        unitEl.className = "mono text-[10px] text-ink-subtle";
        unitEl.textContent = sig.unit;
        head.appendChild(unitEl);
      }
      if (!isAvail) {
        const missEl = document.createElement("span");
        missEl.className = "text-[10px] text-ink-subtle";
        missEl.textContent = "· kosong";
        head.appendChild(missEl);
      }
      textCol.appendChild(head);

      const desc = document.createElement("span");
      desc.className = "truncate text-[11px] text-ink-muted";
      desc.textContent = sig.description;
      textCol.appendChild(desc);

      left.appendChild(textCol);
      row.appendChild(left);

      if (activeDef) {
        const axBtn = document.createElement("button");
        axBtn.type = "button";
        axBtn.className =
          "mono shrink-0 rounded-full border border-border bg-canvas px-2 py-0.5 text-[10px] font-semibold text-hangar hover:bg-surface-hover cursor-pointer";
        axBtn.textContent = activeDef.axis === "right" ? "R" : "L";
        axBtn.title = "Pindah sumbu Kiri (L) / Kanan (R)";
        axBtn.addEventListener("click", () => {
          activeDef.axis = activeDef.axis === "right" ? "left" : "right";
          renderChartState(false);
          renderPicker();
        });
        row.appendChild(axBtn);
      }

      elParamList.appendChild(row);
    }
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
        btn.addEventListener("click", () => seekTo(f.t_rel_s));
        elLogList.appendChild(btn);
      }
    }
    if (count === 0) {
      elLogList.innerHTML = '<div class="log-empty">Tidak ada pesan STATUSTEXT / MSG.</div>';
      elMsgBadge.classList.add("hidden");
    } else {
      elMsgBadge.textContent = count > 99 ? "99+" : String(count);
      elMsgBadge.classList.remove("hidden");
    }
  }

  function renderSummaryAndDiagnostics() {
    if (!frames.length) {
      diagnostics = null;
      setText(sumEls.dur, "--");
      setText(sumEls.dist, "--");
      setText(sumEls.maxAlt, "--");
      setText(sumEls.release, "0");
      if (sumEls.release) sumEls.release.className = "mono text-[14px] font-bold leading-tight text-white";
      renderTopicList();
      renderMomentsSelect();
      return;
    }

    diagnostics = analyzeFlightLog({
      frames,
      durationS,
      releaseTimesS,
      releaseEvents,
      logFormat,
      profile: activeProfile
    });

    const st = diagnostics.flightStats;
    setText(sumEls.dur, formatClock(st.durationS));
    setText(sumEls.dist, formatDistance(st.distanceM));
    setText(sumEls.maxAlt, `${st.maxAltM.toFixed(1)} m`);
    setText(
      sumEls.release,
      releaseTimesS.length ? `${releaseTimesS.length}× @ ${formatClock(releaseTimesS[0])}` : "0"
    );
    if (sumEls.release) {
      sumEls.release.className = releaseTimesS.length
        ? "mono text-[14px] font-bold leading-tight text-signal"
        : "mono text-[14px] font-bold leading-tight text-white";
    }

    renderTopicList();
    renderMomentsSelect();
    syncProfileMeta();
    renderChartState(false);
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

  function findFrameIndex(tSec) {
    if (!frames.length) return -1;
    let lo = 0;
    let hi = frames.length - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (frames[mid].t_rel_s <= tSec) lo = mid;
      else hi = mid;
    }
    return Math.abs(frames[hi].t_rel_s - tSec) < Math.abs(frames[lo].t_rel_s - tSec) ? hi : lo;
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

    chart.setCursorTime(tSec, { autoFollow: true });
    elScrubber.value = String(tSec);
    setText(elTimeReadout, `${formatClock(tSec, true)} / ${formatClock(durationS, true)}`);

    const nowMs = performance.now();
    if (!forceCards && nowMs - lastCardPaintMs < 70) return;
    lastCardPaintMs = nowMs;

    const idx = findFrameIndex(tSec);

    // Row 1: Baterai | Arus | Status GPS
    setText(curEls.battV, f.battery_v != null ? `${Number(f.battery_v).toFixed(2)} V` : "--");
    setText(
      curEls.battPct,
      f.battery_pct != null && Number(f.battery_pct) >= 0 ? `${Math.round(Number(f.battery_pct))}%` : "--%"
    );
    setText(curEls.battA, f.battery_a != null ? `${Number(f.battery_a).toFixed(1)} A` : "--");
    setText(curEls.battMah, f.battery_mah != null ? `${Math.round(Number(f.battery_mah))} mAh` : "-- mAh");
    setText(curEls.gpsFix, GPS_FIX_SHORT[Number(f.gps_fix ?? 0)] || "No GPS");
    setText(curEls.gpsSat, `${Number(f.gps_sats ?? 0)} sat`);

    // Row 2: AS | GS | Altitude
    setText(curEls.as, `${Number(f.airspeed || 0).toFixed(1)} m/s`);
    setText(curEls.gs, `${Number(f.groundspeed || 0).toFixed(1)} m/s`);
    setText(curEls.alt, `${Number(f.alt_agl_m || 0).toFixed(1)} m`);

    // Row 3: Roll | Pitch | Yaw
    setText(curEls.roll, `${((Number(f.roll || 0) * 180) / Math.PI).toFixed(1)}°`);
    setText(curEls.pitch, `${((Number(f.pitch || 0) * 180) / Math.PI).toFixed(1)}°`);
    setText(curEls.yaw, `${yawDeg.toFixed(1)}°`);

    // Row 4: Jarak Home | Jarak WP | WP Tujuan
    if (f.lat_e7 && f.lon_e7 && homeLatE7 && homeLonE7) {
      const dh = degE7ToNED(f.lat_e7, f.lon_e7, 0, homeLatE7, homeLonE7);
      setText(curEls.home, formatDistance(Math.hypot(dh.n, dh.e)));
    } else {
      setText(curEls.home, "--");
    }
    setText(curEls.wpDist, f.wp_dist_m != null ? formatDistance(Number(f.wp_dist_m)) : "--");
    setText(curEls.wp, `WP ${f.wp_seq ?? 0}`);

    // Row 5: Dist Traveled | Time in Air | Sinyal
    setText(curEls.distTraveled, idx >= 0 ? formatDistance(cumDistM[idx] || 0) : "--");
    setText(curEls.timeAir, idx >= 0 ? formatClock(cumAirTimeS[idx] || 0) : "00:00");
    const sig = computeSignalPct(f);
    setText(curEls.signal, sig.pct !== null ? `${sig.pct}%` : "--");
    setText(curEls.signalSrc, sig.src);

    // Extra row: Mode | Servo 8
    setText(curEls.mode, f.mode || "--");
    setText(curEls.servo, `${f.servo8_pwm ?? 1100} µs`);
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
    logFormat = String(data.log_format || "tlog").toLowerCase();
    durationS = Number(data.duration_s || (frames.length ? frames[frames.length - 1].t_rel_s : 0));
    releaseTimesS = Array.isArray(data.release_times_s) ? data.release_times_s : [];
    releaseEvents = Array.isArray(data.release_events) ? data.release_events : [];

    if (!frames.length) {
      elChartEmpty.classList.remove("hidden");
      elPlayBtn.disabled = true;
      elScrubber.disabled = true;
      return;
    }

    const binWaypoints = Array.isArray(data.waypoints) ? data.waypoints : [];
    if (data.home?.lat_e7 && data.home?.lon_e7) {
      homeLatE7 = Number(data.home.lat_e7);
      homeLonE7 = Number(data.home.lon_e7);
      scene3d.setOrigin(homeLatE7, homeLonE7);
      scene3d.setMission({
        home: data.home,
        waypoints: binWaypoints.length > 1 ? binWaypoints : [data.home]
      });
    } else if (binWaypoints.length > 0 && binWaypoints[0].lat_e7 && binWaypoints[0].lon_e7) {
      homeLatE7 = Number(binWaypoints[0].lat_e7);
      homeLonE7 = Number(binWaypoints[0].lon_e7);
      scene3d.setOrigin(homeLatE7, homeLonE7);
      scene3d.setMission({ home: binWaypoints[0], waypoints: binWaypoints });
    } else {
      const firstValid = frames.find((f) => f.lat_e7 && f.lon_e7);
      if (firstValid) {
        homeLatE7 = Number(firstValid.lat_e7);
        homeLonE7 = Number(firstValid.lon_e7);
        scene3d.setOrigin(homeLatE7, homeLonE7);
      }
    }

    // Precompute cumulative distance traveled & time in air for Live-Monitor telemetry parity
    cumDistM = new Array(frames.length).fill(0);
    cumAirTimeS = new Array(frames.length).fill(0);
    let totalDist = 0;
    let totalAir = 0;
    let prevLat = 0;
    let prevLon = 0;
    for (let i = 0; i < frames.length; i++) {
      const fr = frames[i];
      if (i > 0) {
        const dt = Math.max(0, Number(fr.t_rel_s || 0) - Number(frames[i - 1].t_rel_s || 0));
        if (dt <= 5.0 && (Number(fr.alt_agl_m || 0) >= 5.0 || Number(fr.groundspeed || 0) >= 5.0)) {
          totalAir += dt;
        }
      }
      if (fr.lat_e7 && fr.lon_e7) {
        if (prevLat && prevLon) {
          const step = degE7ToNED(fr.lat_e7, fr.lon_e7, 0, prevLat, prevLon);
          const d = Math.hypot(step.n, step.e);
          if (d <= 200) totalDist += d;
        }
        prevLat = fr.lat_e7;
        prevLon = fr.lon_e7;
      }
      cumDistM[i] = totalDist;
      cumAirTimeS[i] = totalAir;
    }

    availableSignals = detectAvailableSignals(frames);
    modeBands = buildModeBands(frames, durationS);
    elChartEmpty.classList.add("hidden");
    elPlayBtn.disabled = false;
    elScrubber.disabled = false;
    elScrubber.min = "0";
    elScrubber.max = String(durationS);
    elScrubber.value = "0";

    scene3d.setReplayPath(frames);
    renderMessages(frames);
    renderScrubberMarkers();

    activeCustomPresetId = null;
    activeTopicId = releaseTimesS.length > 0 ? "dropping" : "navigation";
    activeSeriesDefs = resolveTopicSeries(activeTopicId, availableSignals, logFormat);

    renderSummaryAndDiagnostics();
    renderCustomPresetList();
    renderChartState(true);
    if (pickerOpen) renderPicker();

    currentTimeS = 0;
    paintAtTime(0, true);
  }

  function setLoading(active, title = "Memuat file log...", detail = "Memparsing data penerbangan...") {
    const busy = Boolean(active);
    elLoadingOverlay?.classList.toggle("hidden", !busy);
    if (elLoadingTitle) elLoadingTitle.textContent = title;
    if (elLoadingDetail) elLoadingDetail.textContent = detail;
    if (elUploadBtn) elUploadBtn.disabled = busy;
    elUploadSpinner?.classList.toggle("hidden", !busy);
    elUploadIcon?.classList.toggle("hidden", busy);
    setText(elUploadLabel, busy ? "Memuat..." : "Upload Log");
  }

  function showLoadError(msg) {
    elChartEmpty.innerHTML = `<span class="font-medium text-danger">${msg}</span>`;
    elChartEmpty.classList.remove("hidden");
  }

  async function uploadLocalLog(file) {
    if (!file) return;
    const ext = file.name.toLowerCase().endsWith(".bin") ? "BIN" : "TLOG";
    const mb = (file.size / (1024 * 1024)).toFixed(2);
    setLoading(true, `Memuat .${ext.toLowerCase()}...`, `${file.name} (${mb} MB)`);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const resp = await fetch("/api/upload_log", { method: "POST", body: fd });
      const data = await resp.json();
      if (!resp.ok || !data.ok) {
        showLoadError(data.error || `Gagal memparsing ${file.name}.`);
        return;
      }
      if (elFileBadge && elFileName && elFormatTag) {
        elFormatTag.textContent = (data.log_format || ext).toUpperCase();
        elFileName.textContent = file.name;
        elFileName.title = `${file.name} (${mb} MB)`;
        elFileBadge.classList.remove("hidden");
      }
      applyTimelinePayload(data);
    } catch {
      showLoadError(`Koneksi gagal saat mengunggah ${file.name}.`);
    } finally {
      setLoading(false);
    }
  }

  // Event bindings
  elUploadBtn?.addEventListener("click", () => elFileInput?.click());
  elFileInput?.addEventListener("change", () => {
    const file = elFileInput.files?.[0];
    if (file) uploadLocalLog(file);
    elFileInput.value = "";
  });

  elRailTabBtns.forEach((btn) => {
    btn.addEventListener("click", () => setRailTab(btn.dataset.railTab));
  });

  elProfileSettingsBtn?.addEventListener("click", () => setProfileOpen(!profileOpen));
  elCloseProfile?.addEventListener("click", () => setProfileOpen(false));

  elApplyProfile?.addEventListener("click", () => {
    const stall = Number(elCfgStall?.value);
    const cells = Number(elCfgCells?.value);
    const minCellV = Number(elCfgMinCell?.value);
    profileOverrides = {
      stallSpeedMs: Number.isFinite(stall) && stall > 0 ? stall : undefined,
      cellCount: Number.isFinite(cells) && cells >= 0 ? Math.round(cells) : undefined,
      minCellV: Number.isFinite(minCellV) && minCellV > 2.5 ? minCellV : undefined
    };
    saveProfileOverrides(profileOverrides);
    activeProfile = resolveActiveProfile(config, profileOverrides);
    syncProfileMeta();
    setProfileOpen(false);
    renderSummaryAndDiagnostics();
  });

  elResetProfile?.addEventListener("click", () => {
    profileOverrides = {};
    saveProfileOverrides(profileOverrides);
    activeProfile = resolveActiveProfile(config, profileOverrides);
    syncProfileMeta();
    syncProfileInputs();
    renderSummaryAndDiagnostics();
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

  elMomentSelect?.addEventListener("change", () => {
    const id = elMomentSelect.value;
    if (!id) return;
    const m = diagnostics?.moments?.find((x) => x.id === id);
    if (m) {
      if (m.topicId && m.topicId !== activeTopicId && !activeCustomPresetId) {
        selectTopic(m.topicId, false);
      }
      seekTo(m.timeS);
      if (m.window) {
        chart.setViewRange(m.window[0], m.window[1]);
      }
    }
    elMomentSelect.value = "";
  });

  elOpenPicker?.addEventListener("click", () => setPickerOpen(!pickerOpen));
  elClosePicker?.addEventListener("click", () => setPickerOpen(false));
  elParamSearch?.addEventListener("input", () => {
    pickerQuery = elParamSearch.value || "";
    renderPicker();
  });
  elParamCategorySelect?.addEventListener("change", () => {
    pickerCategory = elParamCategorySelect.value || "all";
    renderPicker();
  });

  elResetTopicSeries?.addEventListener("click", () => {
    activeCustomPresetId = null;
    activeSeriesDefs = resolveTopicSeries(activeTopicId, availableSignals, logFormat);
    renderTopicList();
    renderCustomPresetList();
    renderChartState(false);
    renderPicker();
  });

  elSaveCustomPreset?.addEventListener("click", () => {
    try {
      const preset = saveCustomPreset({
        name: elCustomPresetName?.value || "",
        series: activeSeriesDefs
      });
      customPresets = loadCustomPresets();
      if (elCustomPresetName) elCustomPresetName.value = "";
      activeCustomPresetId = preset.id;
      renderTopicList();
      renderCustomPresetList();
      renderChartState(false);
      showPickerFeedback(`Tersimpan: ${preset.name}`, false);
    } catch (err) {
      showPickerFeedback(err?.message || "Gagal menyimpan preset.", true);
    }
  });

  elResetZoom?.addEventListener("click", () => chart.resetZoom());

  elPlayBtn?.addEventListener("click", () => setPlaying(!isPlaying));
  elScrubber?.addEventListener("input", () => seekTo(Number(elScrubber.value)));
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
    if (e.key === "Escape") {
      if (pickerOpen) setPickerOpen(false);
      else if (profileOpen) setProfileOpen(false);
      else if (messagesOpen) setMessagesOpen(false);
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

  // Initial render
  syncProfileMeta();
  renderTopicList();
  renderCustomPresetList();
  renderChartState(true);
}

boot();
