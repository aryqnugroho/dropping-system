const FONT_MONO = '"IBM Plex Mono", "Cascadia Mono", Consolas, ui-monospace, monospace';
const FONT_SANS = '"Inter", "Segoe UI", -apple-system, BlinkMacSystemFont, sans-serif';

const MODE_STYLES = {
  AUTO: { fill: "rgba(250, 204, 21, 0.06)", ribbon: "#fef9c3", bar: "#eab308" },
  MANUAL: { fill: "rgba(34, 211, 238, 0.06)", ribbon: "#cffafe", bar: "#06b6d4" },
  FBWA: { fill: "rgba(251, 146, 60, 0.06)", ribbon: "#ffedd5", bar: "#f97316" },
  FBWB: { fill: "rgba(251, 146, 60, 0.06)", ribbon: "#ffedd5", bar: "#f97316" },
  LOITER: { fill: "rgba(74, 222, 128, 0.06)", ribbon: "#dcfce7", bar: "#22c55e" },
  CIRCLE: { fill: "rgba(74, 222, 128, 0.06)", ribbon: "#dcfce7", bar: "#22c55e" },
  RTL: { fill: "rgba(244, 114, 182, 0.06)", ribbon: "#fce7f3", bar: "#ec4899" },
  QRTL: { fill: "rgba(244, 114, 182, 0.06)", ribbon: "#fce7f3", bar: "#ec4899" },
  CRUISE: { fill: "rgba(167, 139, 250, 0.05)", ribbon: "#ede9fe", bar: "#8b5cf6" },
  STABILIZE: { fill: "rgba(167, 139, 250, 0.05)", ribbon: "#ede9fe", bar: "#8b5cf6" },
  GUIDED: { fill: "rgba(56, 189, 248, 0.06)", ribbon: "#e0f2fe", bar: "#0284c7" }
};
const DEFAULT_MODE_STYLE = { fill: "rgba(100, 116, 139, 0.05)", ribbon: "#edf2f7", bar: "#64748b" };

function fmtClock(sec) {
  const s = Math.max(0, Number(sec || 0));
  const m = Math.floor(s / 60);
  const rem = Math.floor(s % 60);
  return `${String(m).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}

function fmtClockPrecise(sec) {
  const s = Math.max(0, Number(sec || 0));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, "0")}:${rem.toFixed(1).padStart(4, "0")}`;
}

function findNearestIndex(frames, tSec) {
  if (!frames || frames.length === 0) return -1;
  let lo = 0;
  let hi = frames.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (frames[mid].t_rel_s < tSec) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  if (lo > 0) {
    const dPrev = Math.abs(frames[lo - 1].t_rel_s - tSec);
    const dCur = Math.abs(frames[lo].t_rel_s - tSec);
    if (dPrev < dCur) return lo - 1;
  }
  return lo;
}

function computeRange(frames, seriesList) {
  let lo = Infinity;
  let hi = -Infinity;
  for (const s of seriesList) {
    for (let i = 0; i < frames.length; i++) {
      const v = s.getValue(frames[i]);
      if (v != null && Number.isFinite(v)) {
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
    }
  }
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return null;
  if (Math.abs(hi - lo) < 1e-6) {
    const pad = Math.max(1, Math.abs(lo) * 0.15);
    return { min: lo - pad, max: hi + pad };
  }
  const pad = (hi - lo) * 0.1;
  return { min: lo - pad, max: hi + pad };
}

function fmtTick(v) {
  const abs = Math.abs(v);
  if (abs >= 1000) return v.toFixed(0);
  if (abs >= 100) return v.toFixed(0);
  if (abs >= 10) return v.toFixed(1);
  return v.toFixed(2);
}

export class LogChart {
  constructor({ canvas, onSeek }) {
    this.canvas = canvas;
    this.ctx = canvas ? canvas.getContext("2d") : null;
    this.onSeek = onSeek || null;

    this.frames = [];
    this.durationS = 0;
    this.releaseTimesS = [];
    this.series = [];
    this.modeBands = [];
    this.cursorTimeS = 0;
    this.hoverTimeS = null;
    this.dragging = false;

    this.width = 640;
    this.height = 180;
    this.dpr = 1;
    this.pad = { top: 24, right: 48, bottom: 22, left: 48 };

    this._bindEvents();
    this.resize();
    if (typeof ResizeObserver !== "undefined" && this.canvas?.parentElement) {
      this._resizeObs = new ResizeObserver(() => {
        this.resize();
        this.draw();
      });
      this._resizeObs.observe(this.canvas.parentElement);
    }
  }

  _bindEvents() {
    if (!this.canvas) return;
    const clientXToTime = (clientX) => {
      const rect = this.canvas.getBoundingClientRect();
      const plotW = Math.max(1, this.width - this.pad.left - this.pad.right);
      const x = clientX - rect.left - this.pad.left;
      const frac = Math.max(0, Math.min(1, x / plotW));
      return frac * this.durationS;
    };

    this.canvas.addEventListener("pointerdown", (e) => {
      if (!this.frames.length || this.durationS <= 0) return;
      this.dragging = true;
      try {
        this.canvas.setPointerCapture(e.pointerId);
      } catch {
        // noop
      }
      const t = clientXToTime(e.clientX);
      this.hoverTimeS = t;
      this.onSeek?.(t);
    });

    this.canvas.addEventListener("pointermove", (e) => {
      if (!this.frames.length || this.durationS <= 0) return;
      const t = clientXToTime(e.clientX);
      this.hoverTimeS = t;
      if (this.dragging) {
        this.onSeek?.(t);
      } else {
        this.draw();
      }
    });

    const endDrag = (e) => {
      if (!this.dragging) return;
      this.dragging = false;
      try {
        this.canvas.releasePointerCapture(e.pointerId);
      } catch {
        // noop
      }
    };

    this.canvas.addEventListener("pointerup", endDrag);
    this.canvas.addEventListener("pointercancel", endDrag);
    this.canvas.addEventListener("pointerleave", () => {
      if (!this.dragging) {
        this.hoverTimeS = null;
        this.draw();
      }
    });
  }

  resize() {
    if (!this.canvas?.parentElement) return;
    const rect = this.canvas.parentElement.getBoundingClientRect();
    const w = Math.max(240, Math.floor(rect.width));
    const h = Math.max(100, Math.floor(rect.height));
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

  setData({ frames = [], durationS = 0, releaseTimesS = [], series = [], modeBands = [] }) {
    this.frames = frames;
    this.durationS = Math.max(0, Number(durationS || 0));
    this.releaseTimesS = releaseTimesS || [];
    this.series = series || [];
    this.modeBands = modeBands || [];
    this.draw();
  }

  setCursorTime(tSec) {
    this.cursorTimeS = Math.max(0, Math.min(this.durationS || 0, Number(tSec || 0)));
    this.draw();
  }

  draw() {
    const ctx = this.ctx;
    if (!ctx) return;

    const w = this.width;
    const h = this.height;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const hasRight = this.series.some((s) => s.axis === "right");
    this.pad.right = hasRight ? 50 : 16;
    this.pad.left = 50;

    const pl = this.pad.left;
    const pt = this.pad.top;
    const pw = Math.max(10, w - pl - this.pad.right);
    const ph = Math.max(10, h - pt - this.pad.bottom);

    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, w, h);

    if (!this.frames.length || this.durationS <= 0) {
      return;
    }

    const timeToX = (t) => pl + (t / this.durationS) * pw;

    // 1. Flight mode bands + high-contrast top ribbon
    const ribbonH = 18;
    const ribbonY = pt - ribbonH - 2;
    ctx.font = `700 9px ${FONT_SANS}`;
    ctx.textBaseline = "middle";
    for (let i = 0; i < this.modeBands.length; i++) {
      const band = this.modeBands[i];
      const x0 = timeToX(band.start);
      const x1 = timeToX(band.end);
      const bw = x1 - x0;
      if (bw < 1) continue;
      const st = MODE_STYLES[band.mode] || DEFAULT_MODE_STYLE;

      // Translucent mode shade inside plot
      ctx.fillStyle = st.fill;
      ctx.fillRect(x0, pt, bw, ph);

      // Top mode ribbon segment with solid accent top bar
      ctx.fillStyle = st.ribbon;
      ctx.fillRect(x0, ribbonY, bw, ribbonH);
      ctx.fillStyle = st.bar;
      ctx.fillRect(x0, ribbonY, bw, 3);

      // Mode transition divider line
      if (i > 0) {
        ctx.save();
        ctx.strokeStyle = st.bar;
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(x0, ribbonY);
        ctx.lineTo(x0, pt + ph);
        ctx.stroke();
        ctx.restore();
      }

      if (bw >= 34) {
        ctx.fillStyle = "#0a1e33";
        ctx.textAlign = "left";
        ctx.fillText(band.mode, x0 + 5, ribbonY + ribbonH * 0.5 + 1.5);
      }
    }

    // 2. Compute left & right Y ranges
    const leftSeries = this.series.filter((s) => s.axis !== "right");
    const rightSeries = this.series.filter((s) => s.axis === "right");
    const leftRange = computeRange(this.frames, leftSeries);
    const rightRange = computeRange(this.frames, rightSeries);

    const yFor = (v, range) => pt + ph - ((v - range.min) / (range.max - range.min)) * ph;

    // 3. Grid lines + Y ticks
    ctx.strokeStyle = "#e2eaf2";
    ctx.lineWidth = 1;
    ctx.font = `500 10px ${FONT_MONO}`;
    const yTicks = 4;
    for (let i = 0; i <= yTicks; i++) {
      const frac = i / yTicks;
      const y = pt + ph - frac * ph;
      ctx.beginPath();
      ctx.moveTo(pl, y);
      ctx.lineTo(pl + pw, y);
      ctx.stroke();

      if (leftRange) {
        const val = leftRange.min + frac * (leftRange.max - leftRange.min);
        ctx.fillStyle = leftSeries[0]?.color || "#4b6077";
        ctx.textAlign = "right";
        ctx.textBaseline = "middle";
        ctx.fillText(fmtTick(val), pl - 6, y);
      }
      if (rightRange) {
        const val = rightRange.min + frac * (rightRange.max - rightRange.min);
        ctx.fillStyle = rightSeries[0]?.color || "#4b6077";
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        ctx.fillText(fmtTick(val), pl + pw + 6, y);
      }
    }

    // 4. X axis labels
    const xTicks = Math.max(3, Math.min(8, Math.floor(pw / 90)));
    ctx.fillStyle = "#64798f";
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    for (let i = 0; i <= xTicks; i++) {
      const t = (i / xTicks) * this.durationS;
      const x = timeToX(t);
      ctx.beginPath();
      ctx.strokeStyle = "#edf2f7";
      ctx.moveTo(x, pt);
      ctx.lineTo(x, pt + ph);
      ctx.stroke();
      ctx.fillText(fmtClock(t), x, pt + ph + 5);
    }

    // Plot border
    ctx.strokeStyle = "#d8e2ec";
    ctx.strokeRect(pl, pt, pw, ph);

    // 5. Series curves (with light pixel decimation for very long logs)
    const stride = Math.max(1, Math.floor(this.frames.length / Math.max(200, pw)));
    ctx.save();
    ctx.beginPath();
    ctx.rect(pl, pt, pw, ph);
    ctx.clip();

    for (const s of this.series) {
      const range = s.axis === "right" ? rightRange : leftRange;
      if (!range) continue;
      ctx.strokeStyle = s.color;
      ctx.lineWidth = 2.0;
      ctx.beginPath();
      let started = false;
      for (let i = 0; i < this.frames.length; i += stride) {
        const f = this.frames[i];
        const v = s.getValue(f);
        if (v == null || !Number.isFinite(v)) {
          started = false;
          continue;
        }
        const x = timeToX(f.t_rel_s);
        const y = yFor(v, range);
        if (!started) {
          ctx.moveTo(x, y);
          started = true;
        } else {
          ctx.lineTo(x, y);
        }
      }
      const lastIdx = this.frames.length - 1;
      if (lastIdx > 0 && lastIdx % stride !== 0) {
        const f = this.frames[lastIdx];
        const v = s.getValue(f);
        if (v != null && Number.isFinite(v) && started) {
          ctx.lineTo(timeToX(f.t_rel_s), yFor(v, range));
        }
      }
      ctx.stroke();
    }

    // 6. Release markers
    for (const rt of this.releaseTimesS) {
      const x = timeToX(rt);
      ctx.strokeStyle = "#d4a900";
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(x, pt);
      ctx.lineTo(x, pt + ph);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = "#f2c900";
      ctx.fillRect(x - 12, pt + 2, 24, 12);
      ctx.fillStyle = "#0a1e33";
      ctx.font = `700 8px ${FONT_SANS}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("REL", x, pt + 8);
    }

    // 7. Playhead cursor line
    const cx = timeToX(this.cursorTimeS);
    ctx.strokeStyle = "#0a1e33";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(cx, pt);
    ctx.lineTo(cx, pt + ph);
    ctx.stroke();

    // Active dots on playhead
    const curIdx = findNearestIndex(this.frames, this.cursorTimeS);
    if (curIdx >= 0) {
      const f = this.frames[curIdx];
      for (const s of this.series) {
        const range = s.axis === "right" ? rightRange : leftRange;
        if (!range) continue;
        const v = s.getValue(f);
        if (v == null || !Number.isFinite(v)) continue;
        ctx.fillStyle = s.color;
        ctx.beginPath();
        ctx.arc(cx, yFor(v, range), 3, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.restore();

    // 8. Hover tooltip plate
    if (this.hoverTimeS != null && !this.dragging) {
      const hIdx = findNearestIndex(this.frames, this.hoverTimeS);
      if (hIdx >= 0) {
        const f = this.frames[hIdx];
        const hx = timeToX(f.t_rel_s);
        ctx.strokeStyle = "rgba(10, 30, 51, 0.25)";
        ctx.lineWidth = 1;
        ctx.setLineDash([2, 2]);
        ctx.beginPath();
        ctx.moveTo(hx, pt);
        ctx.lineTo(hx, pt + ph);
        ctx.stroke();
        ctx.setLineDash([]);

        const lines = [`t = ${fmtClockPrecise(f.t_rel_s)}`];
        for (const s of this.series) {
          const v = s.getValue(f);
          const vStr =
            v == null || !Number.isFinite(v)
              ? "--"
              : s.format
                ? s.format(v)
                : `${v.toFixed(1)}${s.unit ? " " + s.unit : ""}`;
          lines.push(`${s.label}: ${vStr}`);
        }
        ctx.font = `600 10px ${FONT_MONO}`;
        let boxW = 0;
        for (const line of lines) {
          boxW = Math.max(boxW, ctx.measureText(line).width);
        }
        boxW += 16;
        const lineH = 14;
        const boxH = lines.length * lineH + 10;
        const bx = hx + 12 + boxW > pl + pw ? hx - 12 - boxW : hx + 12;
        const by = pt + 6;

        ctx.fillStyle = "#ffffff";
        ctx.strokeStyle = "#b9cde0";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(bx, by, boxW, boxH, 8);
        ctx.fill();
        ctx.stroke();

        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        lines.forEach((line, idx) => {
          ctx.fillStyle = idx === 0 ? "#0a1e33" : this.series[idx - 1]?.color || "#0a1e33";
          ctx.fillText(line, bx + 8, by + 5 + lineH * idx + lineH * 0.5);
        });
      }
    }
  }

  destroy() {
    this._resizeObs?.disconnect();
  }
}
