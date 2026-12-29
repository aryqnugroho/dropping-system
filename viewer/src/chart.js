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

function computeRange(frames, seriesList, startS, endS, extraValues = []) {
  let lo = Infinity;
  let hi = -Infinity;
  for (const s of seriesList) {
    for (let i = 0; i < frames.length; i++) {
      const t = frames[i].t_rel_s;
      if (t < startS || t > endS) continue;
      const v = s.getValue(frames[i]);
      if (v != null && Number.isFinite(v)) {
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
    }
  }
  for (const val of extraValues) {
    if (Number.isFinite(val)) {
      if (val < lo) lo = val;
      if (val > hi) hi = val;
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
  constructor({ canvas, onSeek, onViewRangeChange }) {
    this.canvas = canvas;
    this.ctx = canvas ? canvas.getContext("2d") : null;
    this.onSeek = onSeek || null;
    this.onViewRangeChange = onViewRangeChange || null;

    this.frames = [];
    this.durationS = 0;
    this.viewStartS = 0;
    this.viewEndS = 0;
    this.releaseTimesS = [];
    this.series = [];
    this.thresholds = [];
    this.modeBands = [];
    this.cursorTimeS = 0;
    this.hoverTimeS = null;
    this.dragging = false;
    this._panMoved = false;
    this._downX = 0;
    this._downY = 0;
    this._downViewStart = 0;
    this._downViewEnd = 0;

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
      const span = Math.max(0, this.viewEndS - this.viewStartS);
      return this.viewStartS + frac * span;
    };

    this.canvas.addEventListener("pointerdown", (e) => {
      if (!this.frames.length || this.durationS <= 0 || e.button !== 0) return;
      this.dragging = true;
      this._panMoved = false;
      this._downX = e.clientX;
      this._downY = e.clientY;
      this._downViewStart = this.viewStartS;
      this._downViewEnd = this.viewEndS;
      try {
        this.canvas.setPointerCapture(e.pointerId);
      } catch {
        // noop
      }
      if (this.isZoomed()) {
        this.canvas.style.cursor = "grabbing";
      }
    });

    this.canvas.addEventListener("pointermove", (e) => {
      if (!this.frames.length || this.durationS <= 0) return;
      if (this.dragging) {
        const dx = e.clientX - this._downX;
        if (Math.abs(dx) > 4) {
          this._panMoved = true;
        }
        if (this._panMoved && this.isZoomed()) {
          const plotW = Math.max(1, this.width - this.pad.left - this.pad.right);
          const span = this._downViewEnd - this._downViewStart;
          const dt = -(dx / plotW) * span;
          let nextStart = this._downViewStart + dt;
          let nextEnd = nextStart + span;
          if (nextStart < 0) {
            nextStart = 0;
            nextEnd = span;
          }
          if (nextEnd > this.durationS) {
            nextEnd = this.durationS;
            nextStart = Math.max(0, nextEnd - span);
          }
          this.viewStartS = nextStart;
          this.viewEndS = nextEnd;
          this.hoverTimeS = null;
          this.onViewRangeChange?.(this.isZoomed(), this.viewStartS, this.viewEndS);
          this.draw();
        }
      } else {
        this.hoverTimeS = clientXToTime(e.clientX);
        this.draw();
      }
    });

    const endDrag = (e, cancelled = false) => {
      if (!this.dragging) return;
      const wasPan = this._panMoved;
      this.dragging = false;
      this._panMoved = false;
      try {
        this.canvas.releasePointerCapture(e.pointerId);
      } catch {
        // noop
      }
      this._syncCursorStyle();
      if (!cancelled && !wasPan && this.frames.length && this.durationS > 0) {
        const t = clientXToTime(e.clientX);
        this.hoverTimeS = t;
        this.onSeek?.(t);
      }
    };

    this.canvas.addEventListener("pointerup", (e) => endDrag(e, false));
    this.canvas.addEventListener("pointercancel", (e) => endDrag(e, true));
    this.canvas.addEventListener("pointerleave", () => {
      if (!this.dragging) {
        this.hoverTimeS = null;
        this.draw();
      }
    });

    this.canvas.addEventListener("dblclick", () => {
      if (!this.frames.length || this.durationS <= 0) return;
      if (this.isZoomed()) {
        this.resetZoom();
      }
    });

    this.canvas.addEventListener(
      "wheel",
      (e) => {
        if (!this.frames.length || this.durationS <= 0) return;
        e.preventDefault();
        const anchorT = clientXToTime(e.clientX);
        const curSpan = Math.max(0.5, this.viewEndS - this.viewStartS);
        const frac = (anchorT - this.viewStartS) / curSpan;
        const zoomFactor = e.deltaY < 0 ? 0.8 : 1.25;
        const minSpan = Math.min(3.0, this.durationS);
        const nextSpan = Math.max(minSpan, Math.min(this.durationS, curSpan * zoomFactor));
        let nextStart = anchorT - frac * nextSpan;
        let nextEnd = nextStart + nextSpan;
        if (nextStart < 0) {
          nextStart = 0;
          nextEnd = nextSpan;
        }
        if (nextEnd > this.durationS) {
          nextEnd = this.durationS;
          nextStart = Math.max(0, nextEnd - nextSpan);
        }
        this.setViewRange(nextStart, nextEnd);
      },
      { passive: false }
    );
  }

  _syncCursorStyle() {
    if (!this.canvas) return;
    if (this.dragging && this.isZoomed()) {
      this.canvas.style.cursor = "grabbing";
    } else if (this.isZoomed()) {
      this.canvas.style.cursor = "grab";
    } else {
      this.canvas.style.cursor = "crosshair";
    }
  }

  isZoomed() {
    return (
      this.durationS > 0 &&
      (this.viewStartS > 0.05 || this.viewEndS < this.durationS - 0.05)
    );
  }

  setViewRange(startS, endS) {
    if (this.durationS <= 0) {
      this.viewStartS = 0;
      this.viewEndS = 0;
      this._syncCursorStyle();
      this.onViewRangeChange?.(false, 0, 0);
      this.draw();
      return;
    }
    const minSpan = Math.min(3.0, this.durationS);
    let s = Math.max(0, Math.min(this.durationS, Number(startS ?? 0)));
    let e = Math.max(0, Math.min(this.durationS, Number(endS ?? this.durationS)));
    if (e - s < minSpan) {
      const mid = (s + e) * 0.5;
      s = Math.max(0, mid - minSpan * 0.5);
      e = Math.min(this.durationS, s + minSpan);
      s = Math.max(0, e - minSpan);
    }
    this.viewStartS = s;
    this.viewEndS = e;
    this._syncCursorStyle();
    this.onViewRangeChange?.(this.isZoomed(), this.viewStartS, this.viewEndS);
    this.draw();
  }

  resetZoom() {
    this.setViewRange(0, this.durationS);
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

  setData({
    frames = [],
    durationS = 0,
    releaseTimesS = [],
    series = [],
    thresholds = [],
    modeBands = [],
    resetView = false
  }) {
    const newDur = Math.max(0, Number(durationS || 0));
    const durChanged = Math.abs(newDur - this.durationS) > 0.01;
    this.frames = frames;
    this.durationS = newDur;
    this.releaseTimesS = releaseTimesS || [];
    this.series = series || [];
    this.thresholds = thresholds || [];
    this.modeBands = modeBands || [];
    if (resetView || durChanged || this.viewEndS <= 0 || this.viewEndS > newDur) {
      this.viewStartS = 0;
      this.viewEndS = newDur;
      this._syncCursorStyle();
      this.onViewRangeChange?.(false, 0, newDur);
    }
    this.draw();
  }

  setCursorTime(tSec, { autoFollow = true } = {}) {
    const nextT = Math.max(0, Math.min(this.durationS || 0, Number(tSec || 0)));
    this.cursorTimeS = nextT;

    if (autoFollow && this.isZoomed()) {
      const span = Math.max(0.5, this.viewEndS - this.viewStartS);
      const rightEdge = this.viewEndS - span * 0.06;
      const leftEdge = this.viewStartS + span * 0.06;
      let nextStart = this.viewStartS;
      let nextEnd = this.viewEndS;
      let moved = false;

      if (nextT > this.viewEndS || nextT < this.viewStartS) {
        // Large scrub or outside window: center the zoomed window on playhead
        nextStart = nextT - span * 0.5;
        nextEnd = nextStart + span;
        moved = true;
      } else if (nextT > rightEdge && this.viewEndS < this.durationS) {
        // Smooth follow forward near right margin
        nextEnd = nextT + span * 0.12;
        nextStart = nextEnd - span;
        moved = true;
      } else if (nextT < leftEdge && this.viewStartS > 0) {
        // Smooth follow backward near left margin
        nextStart = nextT - span * 0.12;
        nextEnd = nextStart + span;
        moved = true;
      }

      if (moved) {
        if (nextStart < 0) {
          nextStart = 0;
          nextEnd = span;
        }
        if (nextEnd > this.durationS) {
          nextEnd = this.durationS;
          nextStart = Math.max(0, nextEnd - span);
        }
        if (
          Math.abs(nextStart - this.viewStartS) > 1e-4 ||
          Math.abs(nextEnd - this.viewEndS) > 1e-4
        ) {
          this.viewStartS = nextStart;
          this.viewEndS = nextEnd;
          this.onViewRangeChange?.(this.isZoomed(), this.viewStartS, this.viewEndS);
        }
      }
    }

    this.draw();
  }

  draw() {
    const ctx = this.ctx;
    if (!ctx) return;

    const w = this.width;
    const h = this.height;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const activeSeries = this.series.filter((s) => s.visible !== false);
    const hasRight = activeSeries.some((s) => s.axis === "right");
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

    const vStart = this.viewStartS;
    const vEnd = this.viewEndS > vStart ? this.viewEndS : this.durationS;
    const vSpan = Math.max(1e-3, vEnd - vStart);
    const timeToX = (t) => pl + ((t - vStart) / vSpan) * pw;

    // 1. Flight mode bands + high-contrast top ribbon (clipped to zoomed range)
    const ribbonH = 18;
    const ribbonY = pt - ribbonH - 2;
    ctx.save();
    ctx.beginPath();
    ctx.rect(pl, ribbonY, pw, ribbonH + 2 + ph);
    ctx.clip();
    ctx.font = `700 9px ${FONT_SANS}`;
    ctx.textBaseline = "middle";
    for (let i = 0; i < this.modeBands.length; i++) {
      const band = this.modeBands[i];
      if (band.end < vStart || band.start > vEnd) continue;
      const x0 = Math.max(pl, timeToX(band.start));
      const x1 = Math.min(pl + pw, timeToX(band.end));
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
      if (i > 0 && band.start >= vStart) {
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
    ctx.restore();

    // 2. Compute left & right Y ranges (visible series + zoomed window + thresholds)
    const leftSeries = activeSeries.filter((s) => s.axis !== "right");
    const rightSeries = activeSeries.filter((s) => s.axis === "right");
    const leftThreshVals = this.thresholds
      .filter((t) => t.axis !== "right")
      .map((t) => t.value);
    const rightThreshVals = this.thresholds
      .filter((t) => t.axis === "right")
      .map((t) => t.value);
    const leftRange = leftSeries.length
      ? computeRange(this.frames, leftSeries, vStart, vEnd, leftThreshVals)
      : null;
    const rightRange = rightSeries.length
      ? computeRange(this.frames, rightSeries, vStart, vEnd, rightThreshVals)
      : null;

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
        ctx.fillStyle = leftSeries.length === 1 ? leftSeries[0].color : "#4b6077";
        ctx.textAlign = "right";
        ctx.textBaseline = "middle";
        ctx.fillText(fmtTick(val), pl - 6, y);
      }
      if (rightRange) {
        const val = rightRange.min + frac * (rightRange.max - rightRange.min);
        ctx.fillStyle = rightSeries.length === 1 ? rightSeries[0].color : "#4b6077";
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
      const t = vStart + (i / xTicks) * vSpan;
      const x = timeToX(t);
      ctx.beginPath();
      ctx.strokeStyle = "#edf2f7";
      ctx.moveTo(x, pt);
      ctx.lineTo(x, pt + ph);
      ctx.stroke();
      ctx.fillText(vSpan <= 30 ? fmtClockPrecise(t) : fmtClock(t), x, pt + ph + 5);
    }

    // Plot border
    ctx.strokeStyle = "#d8e2ec";
    ctx.strokeRect(pl, pt, pw, ph);

    // 5. Series curves (with light pixel decimation inside zoomed range)
    ctx.save();
    ctx.beginPath();
    ctx.rect(pl, pt, pw, ph);
    ctx.clip();

    // 5a. Horizontal diagnostic threshold lines
    for (const th of this.thresholds) {
      const range = th.axis === "right" ? rightRange : leftRange;
      if (!range || !Number.isFinite(th.value)) continue;
      if (th.value < range.min || th.value > range.max) continue;
      const ty = yFor(th.value, range);
      ctx.save();
      ctx.strokeStyle = th.color || "#b91c1c";
      ctx.globalAlpha = 0.72;
      ctx.lineWidth = 1.25;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.moveTo(pl, ty);
      ctx.lineTo(pl + pw, ty);
      ctx.stroke();
      ctx.restore();

      if (th.label) {
        ctx.save();
        ctx.font = `600 9px ${FONT_SANS}`;
        const tw = ctx.measureText(th.label).width + 10;
        const tx = pl + 8;
        const labelY = ty - 14 >= pt + 2 ? ty - 14 : ty + 2;
        ctx.fillStyle = "rgba(255, 255, 255, 0.94)";
        ctx.strokeStyle = th.color || "#b91c1c";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(tx, labelY, tw, 12, 4);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = th.color || "#b91c1c";
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        ctx.fillText(th.label, tx + 5, labelY + 6.5);
        ctx.restore();
      }
    }

    // Estimate visible frame count for smooth decimation
    let startIdx = Math.max(0, findNearestIndex(this.frames, vStart) - 1);
    let endIdx = Math.min(this.frames.length - 1, findNearestIndex(this.frames, vEnd) + 1);
    const visCount = Math.max(1, endIdx - startIdx + 1);
    const stride = Math.max(1, Math.floor(visCount / Math.max(200, pw)));

    for (const s of activeSeries) {
      const range = s.axis === "right" ? rightRange : leftRange;
      if (!range) continue;
      ctx.save();
      ctx.strokeStyle = s.color;
      ctx.lineWidth = s.dashed ? 1.7 : 2.0;
      if (s.dashed) ctx.setLineDash([6, 4]);
      ctx.beginPath();
      let started = false;
      for (let i = startIdx; i <= endIdx; i += stride) {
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
      if (endIdx > startIdx && (endIdx - startIdx) % stride !== 0) {
        const f = this.frames[endIdx];
        const v = s.getValue(f);
        if (v != null && Number.isFinite(v) && started) {
          ctx.lineTo(timeToX(f.t_rel_s), yFor(v, range));
        }
      }
      ctx.stroke();
      ctx.restore();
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

    // 7. Playhead cursor line (clamped strictly inside plot bounds)
    const cx = Math.max(pl, Math.min(pl + pw, timeToX(this.cursorTimeS)));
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
      for (const s of activeSeries) {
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
    if (this.hoverTimeS != null && !this.dragging && activeSeries.length > 0) {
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
        for (const s of activeSeries) {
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
          ctx.fillStyle = idx === 0 ? "#0a1e33" : activeSeries[idx - 1]?.color || "#0a1e33";
          ctx.fillText(line, bx + 8, by + 5 + lineH * idx + lineH * 0.5);
        });
      }
    }
  }

  destroy() {
    this._resizeObs?.disconnect();
  }
}
