/**
 * Pengelola lapisan peta 3D Web Mercator full-Indonesia (z=6 Sabang–Merauke + LOD dinamis LRU z=7..17)
 * dan lapisan Grid referensi tanpa Z-fighting.
 */
import * as THREE from "three";

export const R_MERC = 6378137.0;
export const MERC_HALF = Math.PI * R_MERC;
export const MERC_CIRC = 2.0 * MERC_HALF;
const MAX_LOD_CACHE = 280;

// Cakupan tetap seluruh kepulauan Indonesia pada zoom 6 (90°E..146.25°E, +11.2°N..-16.6°S)
const ID_BASE_Z = 6;
const ID_BASE_X_MIN = 48;
const ID_BASE_X_MAX = 57;
const ID_BASE_Y_MIN = 30;
const ID_BASE_Y_MAX = 34;

export function latLonDegToMercXY(latDeg, lonDeg) {
  const x = R_MERC * ((lonDeg * Math.PI) / 180.0);
  const clampedLat = Math.max(-85.05112878, Math.min(85.05112878, latDeg));
  const rad = (clampedLat * Math.PI) / 180.0;
  const y = R_MERC * Math.log(Math.tan(Math.PI / 4.0 + rad / 2.0));
  return { x, y };
}

export function lonLatToTileXY(lonDeg, latDeg, z) {
  const n = 1 << z;
  const x = Math.floor(((lonDeg + 180.0) / 360.0) * n);
  const clampedLat = Math.max(-85.05112878, Math.min(85.05112878, latDeg));
  const latRad = (clampedLat * Math.PI) / 180.0;
  const y = Math.floor(
    ((1.0 - Math.log(Math.tan(latRad) + 1.0 / Math.cos(latRad)) / Math.PI) / 2.0) * n
  );
  return {
    x: Math.max(0, Math.min(n - 1, x)),
    y: Math.max(0, Math.min(n - 1, y))
  };
}

export function disposeThreeObject(child) {
  if (child.geometry) child.geometry.dispose();
  if (child.material) {
    if (Array.isArray(child.material)) {
      for (const m of child.material) {
        if (m.map) m.map.dispose();
        m.dispose();
      }
    } else {
      if (child.material.map) child.material.map.dispose();
      child.material.dispose();
    }
  }
}

export function clearThreeGroup(group) {
  while (group.children.length > 0) {
    const child = group.children[0];
    group.remove(child);
    disposeThreeObject(child);
  }
}

export class MapTileManager {
  constructor(scene, renderer, { originLatE7, originLonE7, layer = "satellite" }) {
    this.scene = scene;
    this.renderer = renderer;
    this.originLatE7 = originLatE7;
    this.originLonE7 = originLonE7;
    this.mapOriginLatE7 = null;
    this.mapOriginLonE7 = null;
    this.layer = layer;
    this._mapBuildGen = 0;

    this._mercOriginX = 0;
    this._mercOriginY = 0;
    this._originCos = 1;
    this._lodCache = new Map();
    this._lodFrameCounter = 0;
    this._lastLodZ = -1;
    this._lastLodTx = -1;
    this._lastLodTy = -1;
    this._texLoader = new THREE.TextureLoader();

    const groundGeo = new THREE.PlaneGeometry(14000000, 14000000);
    groundGeo.rotateX(-Math.PI / 2);
    const groundMat = new THREE.MeshBasicMaterial({
      color: "#0c1a2a",
      depthWrite: false,
      depthTest: false
    });
    this.baseGround = new THREE.Mesh(groundGeo, groundMat);
    this.baseGround.position.set(0, 0, 0);
    this.baseGround.renderOrder = 0;
    this.scene.add(this.baseGround);

    this.baseMapGroup = new THREE.Group();
    this.lodMapGroup = new THREE.Group();
    this.scene.add(this.baseMapGroup, this.lodMapGroup);

    this.gridHelper = new THREE.GridHelper(4000, 40, "#2f81f7", "#383e4a");
    this.gridHelper.position.set(0, 0.04, 0);
    this.gridHelper.renderOrder = 22;
    const gMats = Array.isArray(this.gridHelper.material)
      ? this.gridHelper.material
      : [this.gridHelper.material];
    for (const m of gMats) {
      m.transparent = true;
      m.opacity = 0.12;
      m.depthWrite = false;
    }
    this.scene.add(this.gridHelper);

    this._updateMercOrigin();
  }

  _updateMercOrigin() {
    const latDeg = this.originLatE7 * 1e-7;
    const lonDeg = this.originLonE7 * 1e-7;
    const m = latLonDegToMercXY(latDeg, lonDeg);
    this._mercOriginX = m.x;
    this._mercOriginY = m.y;
    this._originCos = Math.max(0.01, Math.cos((latDeg * Math.PI) / 180.0));
  }

  _threeXZToLatLon(x, z) {
    const mercX = this._mercOriginX + x / this._originCos;
    const mercY = this._mercOriginY - z / this._originCos;
    const lonDeg = (mercX / R_MERC) * (180.0 / Math.PI);
    const latDeg =
      (2.0 * Math.atan(Math.exp(mercY / R_MERC)) - Math.PI / 2.0) * (180.0 / Math.PI);
    return {
      latDeg: Math.max(-85.0, Math.min(85.0, latDeg)),
      lonDeg: Math.max(-179.99, Math.min(179.99, lonDeg))
    };
  }

  _tileBoundsInThree(z, tx, ty) {
    const tileSpanM = MERC_CIRC / (1 << z);
    const mercW = -MERC_HALF + tx * tileSpanM;
    const mercE = mercW + tileSpanM;
    const mercN = MERC_HALF - ty * tileSpanM;
    const mercS = mercN - tileSpanM;
    const xMin = (mercW - this._mercOriginX) * this._originCos;
    const xMax = (mercE - this._mercOriginX) * this._originCos;
    const zMin = -(mercN - this._mercOriginY) * this._originCos;
    const zMax = -(mercS - this._mercOriginY) * this._originCos;
    return {
      widthX: Math.max(1, xMax - xMin),
      depthZ: Math.max(1, zMax - zMin),
      centerX: 0.5 * (xMin + xMax),
      centerZ: 0.5 * (zMin + zMax)
    };
  }

  setLayer(layer, camera, target) {
    if (!["osm", "satellite", "grid"].includes(layer)) return false;
    if (this.layer === layer) return false;
    this.layer = layer;
    this.rebuild(true, camera, target);
    return true;
  }

  setOrigin(latE7, lonE7, camera, target) {
    if (!latE7 && !lonE7) return false;
    const changed = latE7 !== this.originLatE7 || lonE7 !== this.originLonE7;
    this.originLatE7 = latE7;
    this.originLonE7 = lonE7;
    if (changed || this.mapOriginLatE7 === null) {
      this._updateMercOrigin();
      this.rebuild(true, camera, target);
      return true;
    }
    return false;
  }

  _clearLodCache() {
    for (const entry of this._lodCache.values()) {
      this.lodMapGroup.remove(entry.mesh);
      disposeThreeObject(entry.mesh);
    }
    this._lodCache.clear();
    this._lastLodZ = -1;
    this._lastLodTx = -1;
    this._lastLodTy = -1;
  }

  rebuild(force = false, camera = null, target = null) {
    if (
      !force &&
      this.mapOriginLatE7 === this.originLatE7 &&
      this.mapOriginLonE7 === this.originLonE7
    ) {
      return;
    }
    this.mapOriginLatE7 = this.originLatE7;
    this.mapOriginLonE7 = this.originLonE7;
    this._mapBuildGen++;
    const gen = this._mapBuildGen;

    clearThreeGroup(this.baseMapGroup);
    this._clearLodCache();

    const isGrid = this.layer === "grid";
    this.scene.background.set(isGrid ? "#111316" : "#0c1a2a");
    this.scene.fog = isGrid ? new THREE.FogExp2("#111316", 0.00018) : null;
    this.baseGround.material.color.set(isGrid ? "#16191f" : "#0c1a2a");

    const gridMats = Array.isArray(this.gridHelper.material)
      ? this.gridHelper.material
      : [this.gridHelper.material];
    for (const m of gridMats) {
      m.opacity = isGrid ? 0.85 : 0.12;
    }
    if (isGrid) return;

    const maxAniso = Math.min(8, this.renderer.capabilities.getMaxAnisotropy() || 1);
    const tint = this.layer === "osm" ? "#d0d7e2" : "#c8d2df";
    for (let tx = ID_BASE_X_MIN; tx <= ID_BASE_X_MAX; tx++) {
      for (let ty = ID_BASE_Y_MIN; ty <= ID_BASE_Y_MAX; ty++) {
        const rect = this._tileBoundsInThree(ID_BASE_Z, tx, ty);
        const geo = new THREE.PlaneGeometry(rect.widthX, rect.depthZ);
        geo.rotateX(-Math.PI / 2);
        const mat = new THREE.MeshBasicMaterial({
          color: tint,
          transparent: true,
          opacity: 0.0,
          depthWrite: false,
          depthTest: false
        });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.set(rect.centerX, 0, rect.centerZ);
        mesh.renderOrder = ID_BASE_Z;
        this.baseMapGroup.add(mesh);

        const url = `/api/tiles/${this.layer}/${ID_BASE_Z}/${tx}/${ty}.png`;
        this._texLoader.load(
          url,
          (tex) => {
            if (gen !== this._mapBuildGen) {
              tex.dispose();
              return;
            }
            tex.colorSpace = THREE.SRGBColorSpace;
            tex.anisotropy = maxAniso;
            tex.minFilter = THREE.LinearMipmapLinearFilter;
            tex.magFilter = THREE.LinearFilter;
            mat.map = tex;
            mat.opacity = 1.0;
            mat.transparent = false;
            mat.needsUpdate = true;
          },
          undefined,
          () => {}
        );
      }
    }

    if (camera && target) {
      this.updateLOD(camera, target, true);
    }
  }

  _acquireLodTile(z, tx, ty, tint, maxAniso, gen) {
    const key = `${this.layer}:${z}:${tx}:${ty}`;
    const existing = this._lodCache.get(key);
    if (existing) {
      existing.lastUsed = this._lodFrameCounter;
      existing.mesh.visible = true;
      existing.mesh.renderOrder = z;
      return;
    }

    const rect = this._tileBoundsInThree(z, tx, ty);
    const geo = new THREE.PlaneGeometry(rect.widthX, rect.depthZ);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      color: tint,
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
      depthTest: false
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(rect.centerX, 0, rect.centerZ);
    mesh.renderOrder = z;
    this.lodMapGroup.add(mesh);
    this._lodCache.set(key, { mesh, lastUsed: this._lodFrameCounter });

    const url = `/api/tiles/${this.layer}/${z}/${tx}/${ty}.png`;
    this._texLoader.load(
      url,
      (tex) => {
        if (gen !== this._mapBuildGen || !this._lodCache.has(key)) {
          tex.dispose();
          return;
        }
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = maxAniso;
        tex.minFilter = THREE.LinearMipmapLinearFilter;
        tex.magFilter = THREE.LinearFilter;
        mat.map = tex;
        mat.opacity = 1.0;
        mat.transparent = false;
        mat.needsUpdate = true;
      },
      undefined,
      () => {}
    );
  }

  updateLOD(camera, target, force = false) {
    if (this.layer === "grid" || !camera || !target) return;

    const camDist = camera.position.distanceTo(target);
    const desiredZ = Math.max(
      7,
      Math.min(
        17,
        Math.round(Math.log2((MERC_CIRC * this._originCos) / Math.max(120, camDist * 0.48)))
      )
    );
    const viewGeo = this._threeXZToLatLon(target.x, target.z);
    const centerTile = lonLatToTileXY(viewGeo.lonDeg, viewGeo.latDeg, desiredZ);

    if (
      !force &&
      desiredZ === this._lastLodZ &&
      centerTile.x === this._lastLodTx &&
      centerTile.y === this._lastLodTy
    ) {
      return;
    }

    this._lastLodZ = desiredZ;
    this._lastLodTx = centerTile.x;
    this._lastLodTy = centerTile.y;
    this._lodFrameCounter++;

    for (const entry of this._lodCache.values()) {
      entry.mesh.visible = false;
    }

    const gen = this._mapBuildGen;
    const maxAniso = Math.min(8, this.renderer.capabilities.getMaxAnisotropy() || 1);
    const tint = this.layer === "osm" ? "#d0d7e2" : "#c8d2df";

    const tiers = [];
    if (desiredZ >= 9) {
      tiers.push({ z: desiredZ - 2, radius: 2 });
    }
    tiers.push({ z: desiredZ, radius: 3 });

    for (const tier of tiers) {
      const cTile = lonLatToTileXY(viewGeo.lonDeg, viewGeo.latDeg, tier.z);
      const maxIdx = 1 << tier.z;
      const offsets = [];
      for (let dx = -tier.radius; dx <= tier.radius; dx++) {
        for (let dy = -tier.radius; dy <= tier.radius; dy++) {
          offsets.push({ dx, dy, d2: dx * dx + dy * dy });
        }
      }
      offsets.sort((a, b) => a.d2 - b.d2);
      for (const off of offsets) {
        const tx = cTile.x + off.dx;
        const ty = cTile.y + off.dy;
        if (tx < 0 || tx >= maxIdx || ty < 0 || ty >= maxIdx) continue;
        this._acquireLodTile(tier.z, tx, ty, tint, maxAniso, gen);
      }
    }

    if (this._lodCache.size > MAX_LOD_CACHE) {
      const entries = Array.from(this._lodCache.entries()).filter(([, v]) => !v.mesh.visible);
      entries.sort((a, b) => a[1].lastUsed - b[1].lastUsed);
      const excess = this._lodCache.size - MAX_LOD_CACHE;
      for (let i = 0; i < excess && i < entries.length; i++) {
        const [k, v] = entries[i];
        this.lodMapGroup.remove(v.mesh);
        disposeThreeObject(v.mesh);
        this._lodCache.delete(k);
      }
    }
  }
}
