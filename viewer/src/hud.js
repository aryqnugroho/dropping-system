const STORAGE_KEY = "espyro.hud.cam";
const FONT_MONO = '"IBM Plex Mono", "Cascadia Mono", Consolas, ui-monospace, monospace';
const FONT_SANS = '"Inter", "Segoe UI", -apple-system, BlinkMacSystemFont, sans-serif';

const HEADING_LABELS = {
  0: "N",
  45: "NE",
  90: "E",
  135: "SE",
  180: "S",
  225: "SW",
  270: "W",
  315: "NW"
};

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function loadPrefs() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function savePrefs(prefs) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Abaikan jika localStorage tidak tersedia
  }
}

export class FlightHud {
  constructor(refs) {
    this.canvas = refs.canvas;
    this.ctx = this.canvas ? this.canvas.getContext("2d") : null;
    this.videoEl = refs.videoEl;
    this.mjpegEl = refs.mjpegEl;
    this.placeholderEl = refs.placeholderEl;
    this.camControlsEl = refs.camControlsEl;
    this.camStatusEl = refs.camStatusEl;
    this.sourceTabs = refs.sourceTabs || [];
    this.localPaneEl = refs.localPaneEl;
    this.urlPaneEl = refs.urlPaneEl;
    this.deviceSelect = refs.deviceSelect;
    this.refreshDevBtn = refs.refreshDevBtn;
    this.localToggleBtn = refs.localToggleBtn;
    this.urlInput = refs.urlInput;
    this.protoSelect = refs.protoSelect;
    this.urlToggleBtn = refs.urlToggleBtn;
    this.bgModeBtns = refs.bgModeBtns || [];

    this.width = 280;
    this.height = 176;
    this.dpr = 1;

    const prefs = loadPrefs();
    this.bgMode = prefs.bgMode === "cam" ? "cam" : "pfd";
    this.camSource = prefs.camSource === "url" ? "url" : "local";
    this.savedDeviceId = typeof prefs.deviceId === "string" ? prefs.deviceId : "";
    this.savedUrl = typeof prefs.url === "string" ? prefs.url : "";
    this.savedProto =
      prefs.proto === "mjpeg" || prefs.proto === "video" || prefs.proto === "whep"
        ? prefs.proto
        : "whep";

    this._streamActive = false;
    this._activeKind = null; // "local" | "whep" | "mjpeg" | "video" | null
    this._mediaStream = null;
    this._pc = null;
    this._connectGen = 0;

    this._boundBeforeUnload = () => this.stopStream({ silent: true });
    this._bindEvents();
    this._hydrateControls();
    this._syncBgModeUI();
    this._syncSourceUI();
    this._syncPlaceholder();
    this.resize();

    if (typeof ResizeObserver !== "undefined" && this.canvas?.parentElement) {
      this._resizeObs = new ResizeObserver(() => this.resize());
      this._resizeObs.observe(this.canvas.parentElement);
    }
    window.addEventListener("beforeunload", this._boundBeforeUnload);
  }

  _persistPrefs() {
    savePrefs({
      bgMode: this.bgMode,
      camSource: this.camSource,
      deviceId: this.deviceSelect?.value || this.savedDeviceId || "",
      url: this.urlInput?.value?.trim() || "",
      proto: this.protoSelect?.value || this.savedProto
    });
  }

  _hydrateControls() {
    if (this.urlInput && this.savedUrl) {
      this.urlInput.value = this.savedUrl;
    }
    if (this.protoSelect) {
      this.protoSelect.value = this.savedProto;
    }
    this._updateToggleLabels();
    this._setCamStatus("Kamera belum aktif.", "neutral");
  }

  _bindEvents() {
    this.bgModeBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        const next = btn.dataset.hudBg === "cam" ? "cam" : "pfd";
        this.setBgMode(next);
      });
    });

    this.sourceTabs.forEach((btn) => {
      btn.addEventListener("click", () => {
        const next = btn.dataset.camSrc === "url" ? "url" : "local";
        this.setCamSource(next);
      });
    });

    if (this.refreshDevBtn) {
      this.refreshDevBtn.addEventListener("click", () => {
        this.refreshDevices();
      });
    }

    if (this.deviceSelect) {
      this.deviceSelect.addEventListener("change", () => {
        this.savedDeviceId = this.deviceSelect.value;
        this._persistPrefs();
      });
    }

    if (this.localToggleBtn) {
      this.localToggleBtn.addEventListener("click", () => {
        if (this._streamActive && this._activeKind === "local") {
          this.stopStream();
        } else {
          this.startLocalCamera();
        }
      });
    }

    if (this.urlToggleBtn) {
      this.urlToggleBtn.addEventListener("click", () => {
        if (
          this._streamActive &&
          (this._activeKind === "whep" ||
            this._activeKind === "mjpeg" ||
            this._activeKind === "video")
        ) {
          this.stopStream();
        } else {
          this.startStreamUrl();
        }
      });
    }

    if (this.urlInput) {
      this.urlInput.addEventListener("change", () => this._persistPrefs());
      this.urlInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          this.startStreamUrl();
        }
      });
    }

    if (this.protoSelect) {
      this.protoSelect.addEventListener("change", () => {
        this.savedProto = this.protoSelect.value;
        this._persistPrefs();
      });
    }

    if (this.mjpegEl) {
      this.mjpegEl.addEventListener("load", () => {
        if (this._activeKind === "mjpeg") {
          this._streamActive = true;
          this._setCamStatus("Stream MJPEG terhubung.", "ok");
          this._syncPlaceholder();
          this._updateToggleLabels();
        }
      });
      this.mjpegEl.addEventListener("error", () => {
        if (this._activeKind === "mjpeg") {
          this._streamActive = false;
          this._activeKind = null;
          this.mjpegEl.classList.add("hidden");
          this._setCamStatus("Gagal memuat MJPEG stream. Periksa URL / CORS.", "err");
          this._syncPlaceholder();
          this._updateToggleLabels();
        }
      });
    }

    if (this.videoEl) {
      this.videoEl.addEventListener("playing", () => {
        if (this._activeKind === "video" || this._activeKind === "whep" || this._activeKind === "local") {
          this._syncPlaceholder();
        }
      });
      this.videoEl.addEventListener("error", () => {
        if (this._activeKind === "video") {
          this._streamActive = false;
          this._activeKind = null;
          this.videoEl.classList.add("hidden");
          this._setCamStatus("Gagal memutar video URL. Periksa format / CORS.", "err");
          this._syncPlaceholder();
          this._updateToggleLabels();
        }
      });
    }
  }

  setBgMode(mode) {
    this.bgMode = mode === "cam" ? "cam" : "pfd";
    this._persistPrefs();
    this._syncBgModeUI();
    this._syncPlaceholder();
    if (this.bgMode === "cam" && this.camSource === "local") {
      this.refreshDevices();
    }
    this.resize();
  }

  setCamSource(src) {
    this.camSource = src === "url" ? "url" : "local";
    this._persistPrefs();
    this._syncSourceUI();
    if (this.camSource === "local") {
      this.refreshDevices();
    }
  }

  _syncBgModeUI() {
    this.bgModeBtns.forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.hudBg === this.bgMode);
    });
    if (this.camControlsEl) {
      this.camControlsEl.classList.toggle("hidden", this.bgMode !== "cam");
    }
    if (this.bgMode !== "cam") {
      this.videoEl?.classList.add("hidden");
      this.mjpegEl?.classList.add("hidden");
    } else {
      if (this._activeKind === "mjpeg") {
        this.videoEl?.classList.add("hidden");
        this.mjpegEl?.classList.remove("hidden");
      } else if (this._streamActive && this.videoEl) {
        this.mjpegEl?.classList.add("hidden");
        this.videoEl.classList.remove("hidden");
      }
    }
  }

  _syncSourceUI() {
    this.sourceTabs.forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.camSrc === this.camSource);
    });
    this.localPaneEl?.classList.toggle("hidden", this.camSource !== "local");
    this.urlPaneEl?.classList.toggle("hidden", this.camSource !== "url");
  }

  _syncPlaceholder() {
    if (!this.placeholderEl) return;
    const show = this.bgMode === "cam" && !this._streamActive;
    this.placeholderEl.classList.toggle("hidden", !show);
  }

  _updateToggleLabels() {
    if (this.localToggleBtn) {
      const running = this._streamActive && this._activeKind === "local";
      this.localToggleBtn.textContent = running ? "Stop Cam" : "Mulai Cam";
      this.localToggleBtn.classList.toggle("btn-danger-outline", running);
    }
    if (this.urlToggleBtn) {
      const running =
        this._streamActive &&
        (this._activeKind === "whep" ||
          this._activeKind === "mjpeg" ||
          this._activeKind === "video");
      this.urlToggleBtn.textContent = running ? "Putus" : "Sambung";
      this.urlToggleBtn.classList.toggle("btn-danger-outline", running);
    }
  }

  _setCamStatus(text, kind = "neutral") {
    if (!this.camStatusEl) return;
    this.camStatusEl.textContent = text;
    if (kind === "ok") {
      this.camStatusEl.className = "hud-cam-status status-ok";
    } else if (kind === "err") {
      this.camStatusEl.className = "hud-cam-status status-err";
    } else {
      this.camStatusEl.className = "hud-cam-status";
    }
  }

  async refreshDevices() {
    if (!this.deviceSelect) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) {
      this.deviceSelect.innerHTML = '<option value="">Browser tidak mendukung kamera</option>';
      this._setCamStatus("API mediaDevices tidak tersedia di context ini.", "err");
      return;
    }
    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      const cams = all.filter((d) => d.kind === "videoinput");
      const current = this.deviceSelect.value || this.savedDeviceId;
      this.deviceSelect.innerHTML = "";
      if (cams.length === 0) {
        const opt = document.createElement("option");
        opt.value = "";
        opt.textContent = "Tidak ada kamera terdeteksi";
        this.deviceSelect.appendChild(opt);
        return;
      }
      cams.forEach((cam, idx) => {
        const opt = document.createElement("option");
        opt.value = cam.deviceId;
        opt.textContent = cam.label || `Kamera ${idx + 1}`;
        if (cam.deviceId && cam.deviceId === current) opt.selected = true;
        this.deviceSelect.appendChild(opt);
      });
    } catch (err) {
      console.error("Gagal membaca daftar kamera:", err);
      this._setCamStatus("Gagal membaca daftar kamera.", "err");
    }
  }

  async startLocalCamera() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      this._setCamStatus("getUserMedia tidak didukung (gunakan localhost/HTTPS).", "err");
      return;
    }
    const gen = ++this._connectGen;
    this.stopStream({ silent: true, keepGen: true });
    this._setCamStatus("Membuka kamera lokal...", "neutral");
    const deviceId = this.deviceSelect?.value || "";
    const constraints = {
      video: deviceId
        ? { deviceId: { exact: deviceId }, width: { ideal: 1280 }, height: { ideal: 720 } }
        : { width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false
    };

    try {
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      if (gen !== this._connectGen) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      this._mediaStream = stream;
      this._activeKind = "local";
      this._streamActive = true;
      this.mjpegEl?.classList.add("hidden");
      if (this.videoEl) {
        this.videoEl.src = "";
        this.videoEl.srcObject = stream;
        if (this.bgMode === "cam") this.videoEl.classList.remove("hidden");
        await this.videoEl.play().catch(() => {});
      }
      await this.refreshDevices();
      this._persistPrefs();
      this._setCamStatus("Kamera lokal aktif (latensi rendah).", "ok");
      this._syncPlaceholder();
      this._updateToggleLabels();
    } catch (err) {
      if (gen !== this._connectGen) return;
      console.error("Gagal membuka kamera lokal:", err);
      this._setCamStatus(
        err?.name === "NotAllowedError"
          ? "Izin kamera ditolak oleh browser."
          : "Gagal membuka perangkat kamera.",
        "err"
      );
      this._syncPlaceholder();
      this._updateToggleLabels();
    }
  }

  async startStreamUrl() {
    const url = (this.urlInput?.value || "").trim();
    const proto = this.protoSelect?.value || "whep";
    if (!url) {
      this._setCamStatus("Masukkan URL stream terlebih dahulu.", "err");
      return;
    }
    this._persistPrefs();
    const gen = ++this._connectGen;
    this.stopStream({ silent: true, keepGen: true });

    if (proto === "mjpeg") {
      this._activeKind = "mjpeg";
      this._setCamStatus("Menghubungkan MJPEG stream...", "neutral");
      this.videoEl?.classList.add("hidden");
      if (this.mjpegEl) {
        this.mjpegEl.src = url;
        if (this.bgMode === "cam") this.mjpegEl.classList.remove("hidden");
      }
      this._updateToggleLabels();
      return;
    }

    if (proto === "video") {
      this._activeKind = "video";
      this._streamActive = true;
      this._setCamStatus("Memuat video URL...", "neutral");
      this.mjpegEl?.classList.add("hidden");
      if (this.videoEl) {
        this.videoEl.srcObject = null;
        this.videoEl.src = url;
        if (this.bgMode === "cam") this.videoEl.classList.remove("hidden");
        this.videoEl
          .play()
          .then(() => {
            if (gen === this._connectGen) {
              this._setCamStatus("Video stream aktif.", "ok");
              this._syncPlaceholder();
            }
          })
          .catch(() => {
            if (gen === this._connectGen) {
              this._streamActive = false;
              this._activeKind = null;
              this.videoEl.classList.add("hidden");
              this._setCamStatus("Browser gagal memutar URL video ini.", "err");
              this._syncPlaceholder();
              this._updateToggleLabels();
            }
          });
      }
      this._syncPlaceholder();
      this._updateToggleLabels();
      return;
    }

    // Default: WebRTC WHEP (MediaMTX / go2rtc)
    if (typeof RTCPeerConnection === "undefined") {
      this._setCamStatus("Browser tidak mendukung WebRTC.", "err");
      return;
    }
    this._setCamStatus("Negosiasi WebRTC (WHEP)...", "neutral");
    try {
      const pc = new RTCPeerConnection({ iceServers: [] });
      this._pc = pc;
      this._activeKind = "whep";
      pc.addTransceiver("video", { direction: "recvonly" });

      pc.ontrack = (ev) => {
        if (gen !== this._connectGen) return;
        const stream = ev.streams?.[0] || new MediaStream([ev.track]);
        this._mediaStream = stream;
        this._streamActive = true;
        this.mjpegEl?.classList.add("hidden");
        if (this.videoEl) {
          this.videoEl.src = "";
          this.videoEl.srcObject = stream;
          if (this.bgMode === "cam") this.videoEl.classList.remove("hidden");
          this.videoEl.play().catch(() => {});
        }
        this._setCamStatus("WebRTC Live Cam terhubung.", "ok");
        this._syncPlaceholder();
        this._updateToggleLabels();
      };

      pc.onconnectionstatechange = () => {
        if (gen !== this._connectGen) return;
        if (pc.connectionState === "failed" || pc.connectionState === "disconnected") {
          this._setCamStatus(`WebRTC ${pc.connectionState}. Periksa server stream.`, "err");
          if (pc.connectionState === "failed") {
            this.stopStream({ silent: true, keepGen: true });
            this._setCamStatus("Koneksi WebRTC gagal. Periksa URL WHEP / ICE.", "err");
          }
        }
      };

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);

      const resp = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/sdp" },
        body: pc.localDescription?.sdp || offer.sdp
      });
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status}`);
      }
      const answerSdp = await resp.text();
      if (gen !== this._connectGen) {
        pc.close();
        return;
      }
      await pc.setRemoteDescription({ type: "answer", sdp: answerSdp });
      this._updateToggleLabels();
    } catch (err) {
      if (gen !== this._connectGen) return;
      console.error("Gagal negosiasi WebRTC WHEP:", err);
      this.stopStream({ silent: true, keepGen: true });
      this._setCamStatus(`Gagal terhubung ke WHEP (${err?.message || "CORS/network"}).`, "err");
    }
  }

  stopStream({ silent = false, keepGen = false } = {}) {
    if (!keepGen) this._connectGen++;
    if (this._pc) {
      try {
        this._pc.ontrack = null;
        this._pc.onconnectionstatechange = null;
        this._pc.close();
      } catch {
        // noop
      }
      this._pc = null;
    }
    if (this._mediaStream) {
      this._mediaStream.getTracks().forEach((t) => t.stop());
      this._mediaStream = null;
    }
    if (this.videoEl) {
      this.videoEl.srcObject = null;
      this.videoEl.removeAttribute("src");
      this.videoEl.load?.();
      this.videoEl.classList.add("hidden");
    }
    if (this.mjpegEl) {
      this.mjpegEl.removeAttribute("src");
      this.mjpegEl.classList.add("hidden");
    }
    this._streamActive = false;
    this._activeKind = null;
    this._syncPlaceholder();
    this._updateToggleLabels();
    if (!silent) {
      this._setCamStatus("Kamera dimatikan.", "neutral");
    }
  }

  resize() {
    if (!this.canvas || !this.canvas.parentElement) return;
    const rect = this.canvas.parentElement.getBoundingClientRect();
    const w = Math.max(180, Math.round(rect.width));
    const h = Math.max(120, Math.round(rect.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (w !== this.width || h !== this.height || dpr !== this.dpr) {
      this.width = w;
      this.height = h;
      this.dpr = dpr;
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
      this.canvas.style.width = `${w}px`;
      this.canvas.style.height = `${h}px`;
    }
  }

  render(data) {
    const ctx = this.ctx;
    if (!ctx) return;

    const w = this.width;
    const h = this.height;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const rollRad = Number(data?.rollRad || 0);
    const pitchRad = Number(data?.pitchRad || 0);
    const pitchDeg = (pitchRad * 180) / Math.PI;
    const rollDeg = (rollRad * 180) / Math.PI;
    const headingDeg = ((Number(data?.headingDeg || 0) % 360) + 360) % 360;
    const airspeed = Number(data?.airspeed || 0);
    const groundspeed = Number(data?.groundspeed || 0);
    const altAgl = Number(data?.altAglM || 0);
    const throttle = clamp(Math.round(Number(data?.throttle || 0)), 0, 100);
    const mode = String(data?.mode || "--");
    const armed = Boolean(data?.armed);
    const wpSeq = data?.wpSeq ?? 0;

    const isCam = this.bgMode === "cam";
    const cx = w * 0.5;
    const cy = h * 0.52;
    const pxPerDeg = clamp(h * 0.0175, 2.2, 5.0);

    // 1. Artificial horizon sky/ground (only in PFD mode)
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, w, h);
    ctx.clip();

    if (!isCam) {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(-rollRad);
      const pitchShift = clamp(pitchDeg, -65, 65) * pxPerDeg;
      ctx.translate(0, pitchShift);

      const big = Math.max(w, h) * 2.2;
      const skyGrad = ctx.createLinearGradient(0, -big * 0.45, 0, 0);
      skyGrad.addColorStop(0, "#173756");
      skyGrad.addColorStop(1, "#2a6292");
      ctx.fillStyle = skyGrad;
      ctx.fillRect(-big, -big, big * 2, big);

      const gndGrad = ctx.createLinearGradient(0, 0, 0, big * 0.45);
      gndGrad.addColorStop(0, "#4f3e2c");
      gndGrad.addColorStop(1, "#2b2117");
      ctx.fillStyle = gndGrad;
      ctx.fillRect(-big, 0, big * 2, big);

      ctx.strokeStyle = "rgba(236, 238, 242, 0.85)";
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(-big, 0);
      ctx.lineTo(big, 0);
      ctx.stroke();
      ctx.restore();
    }

    // 2. Pitch ladder rotated with roll and shifted by pitch
    const strokeHalo = (color, lw = 1.2) => {
      if (isCam) {
        ctx.strokeStyle = "rgba(9, 11, 13, 0.85)";
        ctx.lineWidth = lw + 1.8;
        ctx.stroke();
      }
      ctx.strokeStyle = color;
      ctx.lineWidth = lw;
      ctx.stroke();
    };

    const drawText = (txt, x, y, color, font, align = "center", baseline = "middle") => {
      ctx.font = font;
      ctx.textAlign = align;
      ctx.textBaseline = baseline;
      if (isCam) {
        ctx.lineWidth = 3;
        ctx.strokeStyle = "rgba(9, 11, 13, 0.85)";
        ctx.strokeText(txt, x, y);
      }
      ctx.fillStyle = color;
      ctx.fillText(txt, x, y);
    };

    const fontTiny = `600 ${clamp(Math.round(h * 0.052), 9, 11)}px ${FONT_MONO}`;
    const fontTape = `600 ${clamp(Math.round(h * 0.056), 9, 12)}px ${FONT_MONO}`;
    const fontBox = `700 ${clamp(Math.round(h * 0.064), 10, 13)}px ${FONT_MONO}`;
    const fontSmallUi = `600 ${clamp(Math.round(h * 0.05), 9, 11)}px ${FONT_SANS}`;

    ctx.save();
    ctx.beginPath();
    ctx.rect(w * 0.19, 26, w * 0.62, h - 50);
    ctx.clip();
    ctx.translate(cx, cy);
    ctx.rotate(-rollRad);
    ctx.translate(0, clamp(pitchDeg, -65, 65) * pxPerDeg);

    if (isCam) {
      // Subtle horizon line in cam mode
      ctx.setLineDash([6, 6]);
      ctx.beginPath();
      ctx.moveTo(-w * 0.35, 0);
      ctx.lineTo(w * 0.35, 0);
      strokeHalo("rgba(236, 238, 242, 0.9)", 1.3);
      ctx.setLineDash([]);
    }

    for (let deg = -30; deg <= 30; deg += 10) {
      if (deg === 0) continue;
      const y = -deg * pxPerDeg;
      const half = deg % 20 === 0 ? clamp(w * 0.1, 24, 46) : clamp(w * 0.075, 18, 34);
      ctx.setLineDash(deg < 0 ? [4, 3] : []);
      ctx.beginPath();
      ctx.moveTo(-half, y);
      ctx.lineTo(-half * 0.35, y);
      ctx.moveTo(half * 0.35, y);
      ctx.lineTo(half, y);
      if (deg > 0) {
        ctx.moveTo(-half, y);
        ctx.lineTo(-half, y + 4);
        ctx.moveTo(half, y);
        ctx.lineTo(half, y + 4);
      } else {
        ctx.moveTo(-half, y);
        ctx.lineTo(-half, y - 4);
        ctx.moveTo(half, y);
        ctx.lineTo(half, y - 4);
      }
      strokeHalo("rgba(236, 238, 242, 0.88)", 1.15);
      ctx.setLineDash([]);
      const lbl = String(Math.abs(deg));
      drawText(lbl, -half - 4, y, "#eceef2", fontTiny, "right");
      drawText(lbl, half + 4, y, "#eceef2", fontTiny, "left");
    }
    ctx.restore();

    // 3. Bank / roll arc at top center
    const bankR = clamp(Math.min(w, h) * 0.31, 44, 88);
    const bankCy = cy + 6;
    ctx.save();
    ctx.translate(cx, bankCy);
    ctx.beginPath();
    ctx.arc(0, 0, bankR, -Math.PI * 0.5 - Math.PI / 3, -Math.PI * 0.5 + Math.PI / 3);
    strokeHalo("rgba(236, 238, 242, 0.68)", 1.0);

    const bankTicks = [-60, -45, -30, -20, -10, 0, 10, 20, 30, 45, 60];
    for (const b of bankTicks) {
      const a = -Math.PI * 0.5 + (b * Math.PI) / 180;
      const tickLen = b % 30 === 0 ? 6 : 3.5;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * bankR, Math.sin(a) * bankR);
      ctx.lineTo(Math.cos(a) * (bankR + tickLen), Math.sin(a) * (bankR + tickLen));
      strokeHalo("rgba(236, 238, 242, 0.82)", b % 30 === 0 ? 1.3 : 1.0);
    }

    // Moving roll pointer triangle
    const ptrA = -Math.PI * 0.5 - clamp(rollDeg, -60, 60) * (Math.PI / 180);
    ctx.save();
    ctx.rotate(ptrA + Math.PI * 0.5);
    ctx.fillStyle = "#eceef2";
    ctx.beginPath();
    ctx.moveTo(0, -(bankR - 1));
    ctx.lineTo(-4, -(bankR - 7));
    ctx.lineTo(4, -(bankR - 7));
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    ctx.restore();

    // 4. Central fixed aircraft reticle
    ctx.save();
    ctx.translate(cx, cy);
    ctx.beginPath();
    ctx.moveTo(-26, 0);
    ctx.lineTo(-9, 0);
    ctx.lineTo(0, 5);
    ctx.lineTo(9, 0);
    ctx.lineTo(26, 0);
    strokeHalo("#f0b429", 2.0);
    ctx.fillStyle = "#f0b429";
    ctx.beginPath();
    ctx.arc(0, 0, 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // 5. Top heading tape
    ctx.fillStyle = isCam ? "rgba(17, 19, 22, 0.62)" : "rgba(17, 19, 22, 0.5)";
    ctx.fillRect(0, 0, w, 22);
    const hdgSpanDeg = 110;
    const hdgPxPerDeg = (w * 0.72) / hdgSpanDeg;
    ctx.save();
    ctx.beginPath();
    ctx.rect(w * 0.14, 0, w * 0.72, 22);
    ctx.clip();
    const baseDeg = Math.floor((headingDeg - hdgSpanDeg * 0.5) / 15) * 15;
    for (let d = baseDeg; d <= headingDeg + hdgSpanDeg * 0.5 + 15; d += 15) {
      const dx = (d - headingDeg) * hdgPxPerDeg;
      const x = cx + dx;
      const norm = ((d % 360) + 360) % 360;
      const lbl = HEADING_LABELS[norm] || String(norm);
      ctx.beginPath();
      ctx.moveTo(x, 17);
      ctx.lineTo(x, 22);
      strokeHalo("rgba(236, 238, 242, 0.78)", 1.0);
      drawText(lbl, x, 10, HEADING_LABELS[norm] ? "#eceef2" : "#cbd5e1", fontTiny);
    }
    ctx.restore();

    // Centered heading readout box
    const hBoxW = 38;
    ctx.fillStyle = "#121418";
    ctx.strokeStyle = "#383e4a";
    ctx.lineWidth = 1;
    ctx.fillRect(cx - hBoxW / 2, 2, hBoxW, 18);
    ctx.strokeRect(cx - hBoxW / 2, 2, hBoxW, 18);
    drawText(`${String(Math.round(headingDeg) % 360).padStart(3, "0")}°`, cx, 11, "#eceef2", fontTape);

    // 6. Left Airspeed tape & box
    const tapeW = clamp(Math.round(w * 0.18), 48, 66);
    const tapeTop = 26;
    const tapeBot = h - 26;
    const tapeH = tapeBot - tapeTop;
    const spdSpan = 20;
    const spdPx = tapeH / spdSpan;

    ctx.fillStyle = isCam ? "rgba(17, 19, 22, 0.55)" : "rgba(17, 19, 22, 0.36)";
    ctx.fillRect(0, tapeTop, tapeW, tapeH);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, tapeTop, tapeW, Math.max(0, tapeH - 24));
    ctx.clip();
    const minSpd = Math.floor((airspeed - spdSpan * 0.5) / 5) * 5;
    for (let s = minSpd; s <= airspeed + spdSpan * 0.5 + 5; s += 5) {
      if (s < 0) continue;
      const y = cy - (s - airspeed) * spdPx;
      ctx.beginPath();
      ctx.moveTo(tapeW - 6, y);
      ctx.lineTo(tapeW, y);
      strokeHalo("rgba(236, 238, 242, 0.72)", 1.0);
      drawText(String(s), tapeW - 9, y, "#cbd5e1", fontTiny, "right");
    }
    ctx.restore();

    ctx.fillStyle = "#121418";
    ctx.strokeStyle = "#383e4a";
    ctx.fillRect(1, cy - 10, tapeW - 2, 20);
    ctx.strokeRect(1, cy - 10, tapeW - 2, 20);
    drawText(`${airspeed.toFixed(1)}`, (tapeW - 2) * 0.5 + 1, cy, "#eceef2", fontBox);

    ctx.fillStyle = "rgba(17, 19, 22, 0.72)";
    ctx.fillRect(0, tapeBot - 22, tapeW, 22);
    drawText(`GS ${groundspeed.toFixed(1)}`, tapeW * 0.5, tapeBot - 15, "#cbd5e1", fontTiny);
    drawText(`AS ${airspeed.toFixed(1)}`, tapeW * 0.5, tapeBot - 5, "#eceef2", fontTiny);

    // 7. Right Altitude AGL tape & box
    const rx = w - tapeW;
    ctx.fillStyle = isCam ? "rgba(17, 19, 22, 0.55)" : "rgba(17, 19, 22, 0.36)";
    ctx.fillRect(rx, tapeTop, tapeW, tapeH);
    const altSpan = 40;
    const altPx = tapeH / altSpan;
    ctx.save();
    ctx.beginPath();
    ctx.rect(rx, tapeTop, tapeW, tapeH);
    ctx.clip();
    const minAlt = Math.floor((altAgl - altSpan * 0.5) / 10) * 10;
    for (let a = minAlt; a <= altAgl + altSpan * 0.5 + 10; a += 10) {
      const y = cy - (a - altAgl) * altPx;
      ctx.beginPath();
      ctx.moveTo(rx, y);
      ctx.lineTo(rx + 6, y);
      strokeHalo("rgba(236, 238, 242, 0.72)", 1.0);
      drawText(String(a), rx + 9, y, "#cbd5e1", fontTiny, "left");
    }
    ctx.restore();

    ctx.fillStyle = "#121418";
    ctx.strokeStyle = "#383e4a";
    ctx.fillRect(rx + 1, cy - 10, tapeW - 2, 20);
    ctx.strokeRect(rx + 1, cy - 10, tapeW - 2, 20);
    drawText(`${altAgl.toFixed(1)}`, rx + tapeW * 0.5, cy, "#eceef2", fontBox);
    drawText(`WP ${wpSeq}`, rx + tapeW * 0.5, tapeBot - 8, "#cbd5e1", fontTiny);

    // 8. Center DISARMED banner (only when disarmed)
    if (!armed) {
      const label = "DISARMED";
      const bw = clamp(Math.round(w * 0.34), 84, 128);
      const bh = clamp(Math.round(h * 0.115), 20, 26);
      const by = cy - bankR * 0.52;
      ctx.fillStyle = "rgba(17, 19, 22, 0.82)";
      ctx.strokeStyle = "rgba(229, 83, 75, 0.78)";
      ctx.lineWidth = 1.2;
      ctx.fillRect(cx - bw / 2, by - bh / 2, bw, bh);
      ctx.strokeRect(cx - bw / 2, by - bh / 2, bw, bh);
      drawText(label, cx, by, "#ff7b72", `700 ${clamp(Math.round(h * 0.068), 11, 14)}px ${FONT_SANS}`);
    }

    // 9. Bottom status strip inside HUD: Mode | Arm status | Throttle bar
    ctx.fillStyle = isCam ? "rgba(17, 19, 22, 0.76)" : "rgba(17, 19, 22, 0.68)";
    ctx.fillRect(0, h - 22, w, 22);
    ctx.strokeStyle = "rgba(56, 62, 74, 0.75)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, h - 22);
    ctx.lineTo(w, h - 22);
    ctx.stroke();

    drawText(mode.toUpperCase(), 8, h - 11, "#eceef2", fontSmallUi, "left");
    drawText(
      armed ? "ARMED" : "DISARMED",
      cx,
      h - 11,
      armed ? "#ff7b72" : "#98a0ad",
      fontTiny
    );

    const thrTxt = `THR ${throttle}%`;
    const barW = clamp(Math.round(w * 0.16), 34, 62);
    const barX = w - 8 - barW;
    const barY = h - 13;
    ctx.fillStyle = "#242830";
    ctx.fillRect(barX, barY, barW, 4);
    ctx.fillStyle = throttle >= 85 ? "#d29922" : "#2f81f7";
    ctx.fillRect(barX, barY, (barW * throttle) / 100, 4);
    drawText(thrTxt, barX - 6, h - 11, "#eceef2", fontTiny, "right");

    ctx.restore();
  }

  destroy() {
    this.stopStream({ silent: true });
    this._resizeObs?.disconnect();
    window.removeEventListener("beforeunload", this._boundBeforeUnload);
  }
}
