/**
 * Utilitas parsing & formatting koordinat geodetik presisi 7 desimal (int32 degE7).
 * Mendukung titik desimal, koma desimal lokal (Indonesia), DMS, serta pasangan paste Lat/Lon.
 */

export function formatE7(valE7) {
  const v = Math.round(Number(valE7));
  const sign = v < 0 ? "-" : "";
  const mag = Math.abs(v);
  const deg = Math.floor(mag / 10000000);
  const frac = String(mag % 10000000).padStart(7, "0");
  return `${sign}${deg}.${frac}`;
}

export function normalizeNumToken(raw) {
  let s = String(raw || "").trim().replace(/[°\u00a0\s]/g, "");
  if (s.includes(",") && !s.includes(".")) {
    s = s.replace(",", ".");
  } else if (s.includes(",") && s.includes(".")) {
    if (s.lastIndexOf(",") > s.lastIndexOf(".")) {
      s = s.replace(/\./g, "").replace(",", ".");
    } else {
      s = s.replace(/,/g, "");
    }
  }
  return s;
}

export function decStrToE7(decStr) {
  const m = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(decStr);
  if (!m) return null;
  const sign = m[1] === "-" ? -1 : 1;
  const intPart = Number(m[2]);
  const fracRaw = m[3] || "";
  const fracPadded = fracRaw.padEnd(8, "0");
  let frac7 = Number(fracPadded.slice(0, 7));
  if (fracPadded[7] >= "5") {
    frac7 += 1;
  }
  return sign * (intPart * 10000000 + frac7);
}

export function parseCoordToE7(raw) {
  const str = String(raw || "").trim();
  if (!str) return null;

  const dmsRe = /^\s*([+-]?\d+(?:[.,]\d+)?)\s*(?:°|deg)\s*(?:(\d+(?:[.,]\d+)?)\s*['’′m])?\s*(?:(\d+(?:[.,]\d+)?)\s*["”″s])?\s*([NSEWnsew])?\s*$/;
  const mdms = dmsRe.exec(str);
  if (mdms && (/['’′"”″]/.test(str) || mdms[4])) {
    const d = Number(normalizeNumToken(mdms[1]));
    const mins = mdms[2] ? Number(normalizeNumToken(mdms[2])) : 0;
    const secs = mdms[3] ? Number(normalizeNumToken(mdms[3])) : 0;
    if (Number.isNaN(d) || Number.isNaN(mins) || Number.isNaN(secs)) return null;
    let deg = Math.abs(d) + mins / 60.0 + secs / 3600.0;
    const hemi = (mdms[4] || "").toUpperCase();
    if (hemi === "S" || hemi === "W" || (!hemi && d < 0)) {
      deg = -deg;
    }
    return Math.round(deg * 1e7);
  }

  let norm = normalizeNumToken(str);
  let hemi = "";
  if (/[NSEWnsew]$/.test(norm)) {
    hemi = norm.slice(-1).toUpperCase();
    norm = norm.slice(0, -1);
  }
  const e7 = decStrToE7(norm);
  if (e7 === null) return null;
  if (hemi === "S" || hemi === "W") return -Math.abs(e7);
  if (hemi === "N" || hemi === "E") return Math.abs(e7);
  return e7;
}

export function trySplitCoordPair(text) {
  const s = String(text || "").trim();
  if (!s) return null;
  // Pisahkan pasangan Lat/Lon: tab, titik koma, koma diikuti spasi, atau spasi antar dua angka
  let parts = null;
  if (/[\t;]/.test(s)) {
    parts = s.split(/[\t;]+/).map((x) => x.trim()).filter(Boolean);
  } else if (/,\s+/.test(s)) {
    parts = s.split(/,\s+/).map((x) => x.trim()).filter(Boolean);
  } else if (/\s+/.test(s)) {
    const tokens = s.split(/\s+/).filter(Boolean);
    if (tokens.length === 2) {
      parts = tokens;
    }
  } else if ((s.match(/\./g) || []).length === 2 && s.includes(",")) {
    parts = s.split(",").map((x) => x.trim()).filter(Boolean);
  }
  if (!parts || parts.length !== 2) return null;
  const latE7 = parseCoordToE7(parts[0]);
  const lonE7 = parseCoordToE7(parts[1]);
  if (latE7 === null || lonE7 === null) return null;
  if (latE7 < -900000000 || latE7 > 900000000 || lonE7 < -1800000000 || lonE7 > 1800000000) {
    return null;
  }
  return { latE7, lonE7 };
}
