import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { STLLoader } from "three/examples/jsm/loaders/STLLoader.js";
import { degE7ToNED, nedEulerToThreeQuaternion, nedToThree } from "./coords.js";
import { sampleDropTrajectory, simulateDropTrajectory } from "./physics.js";

const DEFAULT_ORIGIN_LAT_E7 = -76181431;
const DEFAULT_ORIGIN_LON_E7 = 1128460063;
const LIVE_INTERP_DELAY_MS = 105;

function lonLatToTileXY(lonDeg, latDeg, z) {
  const n = 1 << z;
  const x = Math.floor(((lonDeg + 180.0) / 360.0) * n);
  const clampedLat = Math.max(-85.0511, Math.min(85.0511, latDeg));
  const latRad = (clampedLat * Math.PI) / 180.0;
  const y = Math.floor(
    ((1.0 - Math.log(Math.tan(latRad) + 1.0 / Math.cos(latRad)) / Math.PI) / 2.0) * n
  );
  return {
    x: Math.max(0, Math.min(n - 1, x)),
    y: Math.max(0, Math.min(n - 1, y))
  };
}

function tileXYToBoundsDeg(tx, ty, z) {
  const n = 1 << z;
  const lonWest = (tx / n) * 360.0 - 180.0;
  const lonEast = ((tx + 1) / n) * 360.0 - 180.0;
  const nNorth = Math.PI - (2.0 * Math.PI * ty) / n;
  const nSouth = Math.PI - (2.0 * Math.PI * (ty + 1)) / n;
  const latNorth = (180.0 / Math.PI) * Math.atan(Math.sinh(nNorth));
  const latSouth = (180.0 / Math.PI) * Math.atan(Math.sinh(nSouth));
  return { latNorth, latSouth, lonWest, lonEast };
}

function evalHermitePos(p0, v0, p1, v1, dtSec, u, out) {
  const u2 = u * u;
  const u3 = u2 * u;
  const h00 = 2 * u3 - 3 * u2 + 1;
  const h10 = u3 - 2 * u2 + u;
  const h01 = -2 * u3 + 3 * u2;
  const h11 = u3 - u2;
  return out.set(
    h00 * p0.x + h10 * (v0.x * dtSec) + h01 * p1.x + h11 * (v1.x * dtSec),
    h00 * p0.y + h10 * (v0.y * dtSec) + h01 * p1.y + h11 * (v1.y * dtSec),
    h00 * p0.z + h10 * (v0.z * dtSec) + h01 * p1.z + h11 * (v1.z * dtSec)
  );
}

function makeRingMesh(innerR, outerR, color, opacity = 0.85) {
  const geo = new THREE.RingGeometry(innerR, outerR, 48);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity,
    side: THREE.DoubleSide
  });
  return new THREE.Mesh(geo, mat);
}

function makeTextSprite(text, color = "#eceef2", scale = 14) {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 80;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "rgba(22, 24, 28, 0.9)";
  ctx.strokeStyle = "rgba(56, 62, 74, 0.92)";
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.roundRect(6, 10, 244, 60, 10);
  ctx.fill();
  ctx.stroke();

  ctx.font = '600 30px "Public Sans", "Segoe UI", system-ui, sans-serif';
  ctx.fillStyle = color;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, 128, 41);

  const tex = new THREE.CanvasTexture(canvas);
  tex.minFilter = THREE.LinearFilter;
  const mat = new THREE.SpriteMaterial({
    map: tex,
    transparent: true,
    depthTest: false
  });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(scale * 2.1, scale * 0.66, 1);
  return sprite;
}

export class DropScene3D {
  constructor(container, config) {
    this.container = container;
    this.config = config;
    this.originLatE7 = DEFAULT_ORIGIN_LAT_E7;
    this.originLonE7 = DEFAULT_ORIGIN_LON_E7;
    this.mapOriginLatE7 = null;
    this.mapOriginLonE7 = null;
    this.mapLayer = "osm";
    this._mapBuildGen = 0;

    this.targetNed = null;
    this.lastTargetData = null;
    this.lastMissionData = null;
    this.trueScale = false;
    this.cameraMode = "orbit";

    this.playbackMode = "live";
    this.replayPlaying = true;
    this.replaySpeed = 1.0;
    this.liveSimRate = 1.0;

    // LIVE timestamped ring buffers for Hermite + SLERP
    this.posBuf = [];
    this.attBuf = [];
    this.maxRingSamples = 64;
    this.lastPosBootMs = -1;
    this.lastAttBootMs = -1;
    this.lastRawSig = "";
    this.lastAttSig = "";
    this.liveClockMs = null;
    this.lastPosClockWallMs = 0;
    this.lastPosClockBootMs = 0;

    // Local REPLAY timeline (UAV Log Viewer style)
    this.replayFrames = [];
    this.replayDurationS = 0;
    this.replayLastEmittedIdx = -1;
    this.replayLastHudEmitMs = 0;
    this.onReplayFrame = null;

    this.maxTrailPoints = 3000;
    this.trailCount = 0;
    this.dropEvent = null;
    this.lastServo8 = 1100;
    this.lastFrameT = 0;
    this.renderSimTimeS = 0;
    this.hasTelemetry = false;
    this._lastFrameSpeed = 0;
    this._lastFrameVd = 0;

    // Pre-allocated vectors/quaternions (zero per-frame GC)
    this.renderPos = new THREE.Vector3();
    this.prevRenderPos = new THREE.Vector3();
    this.renderQuat = new THREE.Quaternion();
    this._frameDelta = new THREE.Vector3();
    this._chaseOffset = new THREE.Vector3(0, 12, 34);
    this._chaseDesired = new THREE.Vector3();
    this._windDir = new THREE.Vector3(1, 0, 0);
    this._tmpAcNed = { n: 0, e: 0, d: 0 };

    this._lastAnimMs = 0;
    this._fpsEma = 0;
    this._lastPerfEmitMs = 0;
    this.onPerfStats = null;

    this._initScene();
    this._initEnvironment();
    this._initDynamicMarkers();
    this._loadAircraftModel();
    this._rebuildGroundMap();
    this._setupResizeObserver();
    this._rafId = requestAnimationFrame((t) => this._animate(t));
  }

  _initScene() {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color("#111316");
    this.scene.fog = new THREE.FogExp2("#111316", 0.00024);

    const w = this.container.clientWidth || 1280;
    const h = this.container.clientHeight || 720;
    this.camera = new THREE.PerspectiveCamera(50, w / h, 0.5, 8000);
    this.camera.position.set(160, 190, 260);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: "high-performance",
      stencil: false
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.setSize(w, h);
    this.renderer.shadowMap.enabled = false;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.02;
    this.container.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.09;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.target.set(120, 10, 0);

    window.addEventListener("resize", () => this.resize());
  }

  _setupResizeObserver() {
    if (typeof ResizeObserver === "undefined") return;
    this._resizeObs = new ResizeObserver(() => this.resize());
    this._resizeObs.observe(this.container);
  }

  resize() {
    const w = this.container.clientWidth || 1280;
    const h = this.container.clientHeight || 720;
    if (w <= 0 || h <= 0) return;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  _clearGroup(group) {
    while (group.children.length > 0) {
      const child = group.children[0];
      group.remove(child);
      if (child.geometry) child.geometry.dispose();
      if (child.material) {
        if (child.material.map) child.material.map.dispose();
        child.material.dispose();
      }
    }
  }

  _initEnvironment() {
    const hemi = new THREE.HemisphereLight("#dbeafe", "#1c1f24", 1.25);
    this.scene.add(hemi);

    const sun = new THREE.DirectionalLight("#fff7ed", 1.4);
    sun.position.set(360, 520, -240);
    this.scene.add(sun);

    const rim = new THREE.DirectionalLight("#93c5fd", 0.4);
    rim.position.set(-280, 180, 320);
    this.scene.add(rim);

    const groundGeo = new THREE.PlaneGeometry(7000, 7000);
    groundGeo.rotateX(-Math.PI / 2);
    const groundMat = new THREE.MeshStandardMaterial({
      color: "#16191f",
      roughness: 0.96,
      metalness: 0.04
    });
    this.baseGround = new THREE.Mesh(groundGeo, groundMat);
    this.baseGround.position.set(200, -0.25, 0);
    this.scene.add(this.baseGround);

    this.mapGroup = new THREE.Group();
    this.scene.add(this.mapGroup);

    this.gridHelper = new THREE.GridHelper(2400, 48, "#2f81f7", "#383e4a");
    this.gridHelper.position.set(200, 0.03, 0);
    if (Array.isArray(this.gridHelper.material)) {
      this.gridHelper.material.forEach((m) => {
        m.transparent = true;
        m.opacity = 0.22;
      });
    } else {
      this.gridHelper.material.transparent = true;
      this.gridHelper.material.opacity = 0.22;
    }
    this.scene.add(this.gridHelper);

    const northLbl = makeTextSprite("N (Utara)", "#cbd5e1", 13);
    northLbl.position.set(200, 12, -950);
    this.scene.add(northLbl);

    const eastLbl = makeTextSprite("E (Timur)", "#cbd5e1", 13);
    eastLbl.position.set(1150, 12, 0);
    this.scene.add(eastLbl);

    this.missionGroup = new THREE.Group();
    this.scene.add(this.missionGroup);

    this.targetGroup = new THREE.Group();
    this.scene.add(this.targetGroup);
  }

  setMapLayer(layer) {
    if (!["osm", "satellite", "grid"].includes(layer)) return;
    if (this.mapLayer === layer) return;
    this.mapLayer = layer;
    this._rebuildGroundMap(true);
  }

  setOrigin(latE7, lonE7) {
    if (!latE7 && !lonE7) return;
    const moved =
      Math.abs(latE7 - this.originLatE7) > 500 ||
      Math.abs(lonE7 - this.originLonE7) > 500;
    this.originLatE7 = latE7;
    this.originLonE7 = lonE7;
    if (moved || this.mapOriginLatE7 === null) {
      this._rebuildGroundMap(true);
      if (this.lastTargetData) {
        this.setTarget(this.lastTargetData);
      }
    }
  }

  _rebuildGroundMap(force = false) {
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
    this._clearGroup(this.mapGroup);

    const isGrid = this.mapLayer === "grid";
    const gridMats = Array.isArray(this.gridHelper.material)
      ? this.gridHelper.material
      : [this.gridHelper.material];
    for (const m of gridMats) {
      m.opacity = isGrid ? 0.85 : 0.18;
    }
    if (isGrid) return;

    const originLatDeg = this.originLatE7 * 1e-7;
    const originLonDeg = this.originLonE7 * 1e-7;
    const texLoader = new THREE.TextureLoader();
    const maxAniso = Math.min(8, this.renderer.capabilities.getMaxAnisotropy() || 1);
    const tint = this.mapLayer === "osm" ? "#cbd5e1" : "#e2e8f0";

    const rings = [
      { z: 15, radius: 2, y: -0.10 }, // ~6 km context
      { z: 17, radius: 2, y: -0.02 }  // ~1.5 km high-res drop zone
    ];

    for (const ring of rings) {
      const centerTile = lonLatToTileXY(originLonDeg, originLatDeg, ring.z);
      const maxIdx = 1 << ring.z;
      for (let dx = -ring.radius; dx <= ring.radius; dx++) {
        for (let dy = -ring.radius; dy <= ring.radius; dy++) {
          const tx = centerTile.x + dx;
          const ty = centerTile.y + dy;
          if (tx < 0 || tx >= maxIdx || ty < 0 || ty >= maxIdx) continue;

          const b = tileXYToBoundsDeg(tx, ty, ring.z);
          const nw = degE7ToNED(
            Math.round(b.latNorth * 1e7),
            Math.round(b.lonWest * 1e7),
            0,
            this.originLatE7,
            this.originLonE7
          );
          const se = degE7ToNED(
            Math.round(b.latSouth * 1e7),
            Math.round(b.lonEast * 1e7),
            0,
            this.originLatE7,
            this.originLonE7
          );
          const widthX = Math.max(1, se.e - nw.e);
          const depthZ = Math.max(1, nw.n - se.n);
          const centerX = 0.5 * (nw.e + se.e);
          const centerZ = -0.5 * (nw.n + se.n);

          const geo = new THREE.PlaneGeometry(widthX, depthZ);
          geo.rotateX(-Math.PI / 2);
          const mat = new THREE.MeshBasicMaterial({
            color: "#1b1f27",
            polygonOffset: true,
            polygonOffsetFactor: ring.z === 17 ? -1 : 1,
            polygonOffsetUnits: 1
          });
          const tileMesh = new THREE.Mesh(geo, mat);
          tileMesh.position.set(centerX, ring.y, centerZ);
          this.mapGroup.add(tileMesh);

          const url = `/api/tiles/${this.mapLayer}/${ring.z}/${tx}/${ty}.png`;
          texLoader.load(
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
              mat.color.set(tint);
              mat.needsUpdate = true;
            },
            undefined,
            () => {
              // Offline fallback: retain matte ground tile cleanly without throwing
            }
          );
        }
      }
    }
  }

  _initDynamicMarkers() {
    this.aircraftGroup = new THREE.Group();
    this.aircraftVisualGroup = new THREE.Group();
    this.aircraftGroup.add(this.aircraftVisualGroup);
    this.scene.add(this.aircraftGroup);

    this.groundShadowGroup = new THREE.Group();
    const shadowDisc = new THREE.Mesh(
      new THREE.CircleGeometry(2.2, 24),
      new THREE.MeshBasicMaterial({
        color: "#090b0d",
        transparent: true,
        opacity: 0.55,
        depthWrite: false
      })
    );
    shadowDisc.rotation.x = -Math.PI / 2;
    const shadowRing = makeRingMesh(2.25, 2.55, "#2f81f7", 0.45);
    this.groundShadowGroup.add(shadowDisc, shadowRing);
    this.groundShadowGroup.position.set(0, 0.08, 0);
    this.groundShadowGroup.visible = false;
    this.scene.add(this.groundShadowGroup);

    this.stemPositions = new Float32Array(6);
    this.stemAttr = new THREE.BufferAttribute(this.stemPositions, 3);
    this.stemAttr.setUsage(THREE.DynamicDrawUsage);
    const stemGeo = new THREE.BufferGeometry();
    stemGeo.setAttribute("position", this.stemAttr);
    this.aircraftStem = new THREE.Line(
      stemGeo,
      new THREE.LineBasicMaterial({ color: "#475569", transparent: true, opacity: 0.6 })
    );
    this.aircraftStem.frustumCulled = false;
    this.aircraftStem.visible = false;
    this.scene.add(this.aircraftStem);

    this.trailPositions = new Float32Array(this.maxTrailPoints * 3);
    this.trailAttr = new THREE.BufferAttribute(this.trailPositions, 3);
    this.trailAttr.setUsage(THREE.DynamicDrawUsage);
    this.trailGeo = new THREE.BufferGeometry();
    this.trailGeo.setAttribute("position", this.trailAttr);
    this.trailGeo.setDrawRange(0, 0);
    this.trailLine = new THREE.Line(
      this.trailGeo,
      new THREE.LineBasicMaterial({ color: "#2f81f7", transparent: true, opacity: 0.95 })
    );
    this.trailLine.frustumCulled = false;
    this.scene.add(this.trailLine);

    this.windArrow = new THREE.ArrowHelper(
      new THREE.Vector3(1, 0, 0),
      new THREE.Vector3(0, 70, 0),
      15,
      0x7dd3fc,
      3.8,
      2.0
    );
    this.windArrow.visible = false;
    this.scene.add(this.windArrow);

    this.releaseGroup = new THREE.Group();
    const relMesh = new THREE.Mesh(
      new THREE.OctahedronGeometry(2.5, 0),
      new THREE.MeshStandardMaterial({
        color: "#eceef2",
        emissive: "#2f81f7",
        emissiveIntensity: 0.35,
        roughness: 0.3
      })
    );
    this.releaseGroup.add(relMesh);
    const relPoleGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, -1, 0)
    ]);
    this.releasePole = new THREE.Line(
      relPoleGeo,
      new THREE.LineBasicMaterial({ color: "#98a0ad", transparent: true, opacity: 0.6 })
    );
    this.releaseGroup.add(this.releasePole);
    this.releaseGroup.visible = false;
    this.scene.add(this.releaseGroup);

    this.predImpactRing = makeRingMesh(1.2, 2.2, "#d29922", 0.95);
    this.predImpactRing.position.y = 0.18;
    this.predImpactRing.visible = false;
    this.scene.add(this.predImpactRing);

    const p = this.config.payload;
    const boxGeo = new THREE.BoxGeometry(p.length_m, p.height_m, p.width_m);
    const boxMat = new THREE.MeshStandardMaterial({
      color: "#e5a00d",
      emissive: "#7c4a03",
      emissiveIntensity: 0.35,
      roughness: 0.38
    });
    this.payloadMesh = new THREE.Mesh(boxGeo, boxMat);
    const ps = p.visualScale || 8.0;
    this.payloadMesh.scale.setScalar(ps);
    this.payloadMesh.visible = false;
    this.scene.add(this.payloadMesh);

    this.maxDropArcPoints = 1600;
    this.dropArcPositions = new Float32Array(this.maxDropArcPoints * 3);
    this.dropArcAttr = new THREE.BufferAttribute(this.dropArcPositions, 3);
    this.dropArcAttr.setUsage(THREE.DynamicDrawUsage);
    this.dropArcGeo = new THREE.BufferGeometry();
    this.dropArcGeo.setAttribute("position", this.dropArcAttr);
    this.dropArcGeo.setDrawRange(0, 0);
    this.dropArcLine = new THREE.Line(
      this.dropArcGeo,
      new THREE.LineBasicMaterial({ color: "#e5a00d", transparent: true, opacity: 0.95 })
    );
    this.dropArcLine.frustumCulled = false;
    this.dropArcLine.visible = false;
    this.scene.add(this.dropArcLine);

    this.simImpactGroup = new THREE.Group();
    const impPin = new THREE.Mesh(
      new THREE.CylinderGeometry(0.35, 1.3, 4.4, 16),
      new THREE.MeshStandardMaterial({
        color: "#f0b429",
        emissive: "#92400e",
        emissiveIntensity: 0.45
      })
    );
    impPin.position.y = 2.2;
    this.simImpactGroup.add(impPin);
    this.simImpactGroup.add(makeRingMesh(1.4, 2.4, "#f0b429", 0.95));
    this.simImpactGroup.position.y = 0.08;
    this.simImpactGroup.visible = false;
    this.scene.add(this.simImpactGroup);

    this.missLinePositions = new Float32Array(6);
    this.missLineAttr = new THREE.BufferAttribute(this.missLinePositions, 3);
    this.missLineAttr.setUsage(THREE.DynamicDrawUsage);
    this.missLineGeo = new THREE.BufferGeometry();
    this.missLineGeo.setAttribute("position", this.missLineAttr);
    this.missLine = new THREE.Line(
      this.missLineGeo,
      new THREE.LineBasicMaterial({ color: "#e5534b" })
    );
    this.missLine.frustumCulled = false;
    this.missLine.visible = false;
    this.scene.add(this.missLine);
  }

  _loadAircraftModel() {
    const ac = this.config.aircraft;
    const loader = new STLLoader();
    loader.load(
      ac.modelUrl,
      (geometry) => {
        geometry.computeVertexNormals();
        const mat = new THREE.MeshStandardMaterial({
          color: "#e6e9ef",
          metalness: 0.2,
          roughness: 0.42
        });
        const mesh = new THREE.Mesh(geometry, mat);

        const [cx, cy, cz] = ac.cgOffsetMm || [0, 0, 0];
        geometry.translate(-cx, -cy, -cz);

        const pivot = new THREE.Group();
        pivot.add(mesh);
        const [rx, ry, rz] = ac.rotationOffsetDeg || [0, -90, 0];
        pivot.rotation.set(
          THREE.MathUtils.degToRad(rx),
          THREE.MathUtils.degToRad(ry),
          THREE.MathUtils.degToRad(rz)
        );
        pivot.scale.setScalar(ac.unitScale || 0.001);

        const navL = new THREE.Mesh(
          new THREE.SphereGeometry(0.055, 10, 10),
          new THREE.MeshBasicMaterial({ color: "#e5534b" })
        );
        navL.position.set(-1.01, 0.02, 0.05);
        const navR = new THREE.Mesh(
          new THREE.SphereGeometry(0.055, 10, 10),
          new THREE.MeshBasicMaterial({ color: "#2ea043" })
        );
        navR.position.set(1.01, 0.02, 0.05);

        this.aircraftVisualGroup.add(pivot, navL, navR);
        this.applyVisualScale();
      },
      undefined,
      (err) => {
        console.error("Gagal memuat STL pesawat:", err);
        const fallback = new THREE.Mesh(
          new THREE.ConeGeometry(0.45, 1.8, 8),
          new THREE.MeshStandardMaterial({ color: "#2f81f7" })
        );
        fallback.rotation.x = -Math.PI / 2;
        this.aircraftVisualGroup.add(fallback);
        this.applyVisualScale();
      }
    );
  }

  _appendTrailPoint(pos) {
    if (this.trailCount > 0) {
      const idx = (this.trailCount - 1) * 3;
      const dx = pos.x - this.trailPositions[idx];
      const dy = pos.y - this.trailPositions[idx + 1];
      const dz = pos.z - this.trailPositions[idx + 2];
      if (dx * dx + dy * dy + dz * dz < 1.0) return;
    }
    if (this.trailCount >= this.maxTrailPoints) {
      this.trailPositions.copyWithin(0, 3, this.maxTrailPoints * 3);
      this.trailCount = this.maxTrailPoints - 1;
    }
    const base = this.trailCount * 3;
    this.trailPositions[base] = pos.x;
    this.trailPositions[base + 1] = pos.y;
    this.trailPositions[base + 2] = pos.z;
    this.trailCount++;
    this.trailGeo.setDrawRange(0, this.trailCount);
    this.trailAttr.needsUpdate = true;
  }

  setOnPerfStats(cb) {
    this.onPerfStats = cb;
  }

  setOnReplayFrame(cb) {
    this.onReplayFrame = cb;
  }

  setPlaybackState({ mode, playing, speed }) {
    if (mode) this.playbackMode = mode;
    if (playing !== undefined) this.replayPlaying = Boolean(playing);
    if (speed !== undefined && speed > 0) this.replaySpeed = Number(speed);
  }

  setReplayTime(timeS, { snap = true } = {}) {
    if (!this.replayFrames.length) return;
    const clamped = Math.max(0, Math.min(this.replayDurationS, Number(timeS) || 0));
    const wentBack = clamped < this.renderSimTimeS - 0.1;
    this.renderSimTimeS = clamped;
    if (snap || wentBack) {
      this._rebuildReplayTrailToTime(clamped);
      this._stepReplayAtTime(clamped, true);
    }
  }

  _rebuildReplayTrailToTime(timeS) {
    this.trailCount = 0;
    const frames = this.replayFrames;
    for (let i = 0; i < frames.length; i++) {
      if (frames[i].t_rel_s > timeS) break;
      this._appendTrailPoint(frames[i]._pos);
    }
    this.trailGeo.setDrawRange(0, this.trailCount);
    this.trailAttr.needsUpdate = true;
    this.replayLastEmittedIdx = -1;
  }

  setReplayTimeline(tlData) {
    this.resetFlightVisuals();
    this.replayFrames = [];
    this.replayDurationS = 0;
    this.replayLastEmittedIdx = -1;

    if (!tlData || !Array.isArray(tlData.frames) || tlData.frames.length === 0) {
      return;
    }

    if (tlData.home && (tlData.home.lat_e7 !== 0 || tlData.home.lon_e7 !== 0)) {
      this.setOrigin(tlData.home.lat_e7, tlData.home.lon_e7);
    }

    const prepared = [];
    for (const raw of tlData.frames) {
      if (!raw || raw.lat_e7 === 0) continue;
      const acNed = degE7ToNED(
        raw.lat_e7,
        raw.lon_e7,
        raw.alt_agl_m,
        this.originLatE7,
        this.originLonE7
      );
      prepared.push({
        ...raw,
        _ned: acNed,
        _pos: nedToThree(acNed.n, acNed.e, acNed.d),
        _vel: nedToThree(raw.vn || 0, raw.ve || 0, raw.vd || 0),
        _quat: nedEulerToThreeQuaternion(raw.roll || 0, raw.pitch || 0, raw.yaw || 0)
      });
    }

    this.replayFrames = prepared;
    this.replayDurationS = Number(tlData.duration_s || (prepared.length ? prepared[prepared.length - 1].t_rel_s : 0));
    this.playbackMode = "replay";
    this.replayPlaying = true;
    this.renderSimTimeS = 0;

    if (this.lastMissionData) {
      this.setMission(this.lastMissionData);
    }
    if (this.lastTargetData) {
      this.setTarget(this.lastTargetData);
    }
    this.setReplayReleaseEvents(tlData.release_events);

    if (prepared.length > 0) {
      this._stepReplayAtTime(0, true);
      this.prevRenderPos.copy(this.renderPos);
    }
  }

  setTrueScale(flag) {
    this.trueScale = Boolean(flag);
    this.applyVisualScale();
  }

  applyVisualScale() {
    const acScale = this.trueScale ? 1.0 : (this.config.aircraft.visualScale || 6.0);
    const pScale = this.trueScale ? 1.0 : (this.config.payload.visualScale || 8.0);
    this.aircraftVisualGroup.scale.setScalar(acScale);
    this.payloadMesh.scale.setScalar(pScale);
  }

  setCameraMode(mode) {
    this.cameraMode = mode;
    this.controls.enableDamping = mode !== "chase";
    if (mode === "target" && this.targetNed) {
      const tp = nedToThree(this.targetNed.n, this.targetNed.e, 0);
      this.controls.target.copy(tp);
      this.camera.position.set(tp.x - 55, 42, tp.z + 55);
    } else if (mode === "top") {
      const tp = this.targetNed
        ? nedToThree(this.targetNed.n, this.targetNed.e, 0)
        : this.renderPos;
      this.controls.target.set(tp.x * 0.6, 0, tp.z * 0.6);
      this.camera.position.set(tp.x * 0.6, 550, tp.z * 0.6 + 10);
    } else if (mode === "follow" && this.hasTelemetry) {
      if (this.controls.target.distanceTo(this.renderPos) > 140) {
        this.focusAircraft();
      } else {
        const offset = this.camera.position.clone().sub(this.controls.target);
        this.controls.target.copy(this.renderPos);
        this.camera.position.copy(this.renderPos).add(offset);
      }
    } else if (mode === "orbit" && this.hasTelemetry) {
      this.focusAircraft();
    }
  }

  focusAircraft() {
    if (this.hasTelemetry) {
      this.controls.target.copy(this.renderPos);
      this.camera.position.set(
        this.renderPos.x - 42,
        Math.max(24, this.renderPos.y + 28),
        this.renderPos.z + 50
      );
    } else if (this.targetNed) {
      const tp = nedToThree(this.targetNed.n, this.targetNed.e, 0);
      this.controls.target.set(tp.x * 0.5, 10, tp.z * 0.5);
      this.camera.position.set(tp.x * 0.5 + 120, 180, tp.z * 0.5 + 240);
    }
  }

  setMission(missionData) {
    if (!missionData) return;
    this.lastMissionData = missionData;
    this._clearGroup(this.missionGroup);

    const home = missionData.home || (missionData.waypoints && missionData.waypoints[0]);
    if (home && (home.lat_e7 !== 0 || home.lon_e7 !== 0)) {
      if (this.playbackMode !== "replay" || this.replayFrames.length === 0) {
        this.setOrigin(home.lat_e7, home.lon_e7);
      }
    }

    const rwy = new THREE.Mesh(
      new THREE.PlaneGeometry(75, 10),
      new THREE.MeshStandardMaterial({ color: "#272b33", roughness: 0.92 })
    );
    rwy.rotation.x = -Math.PI / 2;
    rwy.position.set(25, 0.04, 0);
    this.missionGroup.add(rwy);

    const homeLbl = makeTextSprite("HOME", "#cbd5e1", 8);
    homeLbl.position.set(0, 9, 0);
    this.missionGroup.add(homeLbl);

    const wps = missionData.waypoints || [];
    const wpPts = [];
    for (const wp of wps) {
      if (wp.seq === 0 || (wp.lat_e7 === 0 && wp.lon_e7 === 0)) continue;
      const ned = degE7ToNED(wp.lat_e7, wp.lon_e7, wp.alt_m, this.originLatE7, this.originLonE7);
      if (Math.hypot(ned.n, ned.e) > 15000) continue; // Skip mismatched region waypoints in replay
      const pos = nedToThree(ned.n, ned.e, ned.d);
      wpPts.push(pos);

      const wpPin = new THREE.Mesh(
        new THREE.SphereGeometry(1.75, 12, 12),
        new THREE.MeshBasicMaterial({ color: "#94a3b8" })
      );
      wpPin.position.copy(pos);
      this.missionGroup.add(wpPin);

      const lbl = makeTextSprite(`WP${wp.seq}`, "#cbd5e1", 6.8);
      lbl.position.set(pos.x, pos.y + 6.5, pos.z);
      this.missionGroup.add(lbl);
    }

    if (wpPts.length > 1) {
      const mLine = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(wpPts),
        new THREE.LineBasicMaterial({ color: "#4b5563", transparent: true, opacity: 0.8 })
      );
      this.missionGroup.add(mLine);
    }
  }

  setTarget(targetData) {
    this.lastTargetData = targetData;
    this._clearGroup(this.targetGroup);
    if (!targetData || (targetData.lat_e7 === 0 && targetData.lon_e7 === 0)) {
      this.targetNed = null;
      return;
    }

    const altRel = Number(targetData.alt_rel_home_m || 0);
    const ned = degE7ToNED(
      targetData.lat_e7,
      targetData.lon_e7,
      altRel,
      this.originLatE7,
      this.originLonE7
    );
    this.targetNed = { n: ned.n, e: ned.e, d: ned.d };
    const gPos = nedToThree(ned.n, ned.e, ned.d);
    this.targetGroup.position.set(gPos.x, Math.max(0.12, gPos.y), gPos.z);

    this.targetGroup.add(makeRingMesh(0.0, 1.0, "#e5534b", 0.95));
    this.targetGroup.add(makeRingMesh(2.8, 3.3, "#e5534b", 0.72));
    this.targetGroup.add(makeRingMesh(4.8, 5.2, "#a14646", 0.6));
    this.targetGroup.add(makeRingMesh(9.7, 10.1, "#4b5563", 0.5));

    const tgtPole = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(0, 62, 0)
      ]),
      new THREE.LineBasicMaterial({ color: "#e5534b", transparent: true, opacity: 0.85 })
    );
    this.targetGroup.add(tgtPole);

    const tgtLbl = makeTextSprite("TARGET DROP", "#fca5a5", 9.5);
    tgtLbl.position.set(0, 68, 0);
    this.targetGroup.add(tgtLbl);
  }

  setReplayReleaseEvents(events) {
    if (!Array.isArray(events) || events.length === 0) return;
    const ev = events[0];
    if (!ev || ev.lat_e7 === 0 || ev.alt_agl_m <= 2.0) return;
    const acNed = degE7ToNED(
      ev.lat_e7,
      ev.lon_e7,
      ev.alt_agl_m,
      this.originLatE7,
      this.originLonE7
    );
    this._triggerDropFromFrame(ev, acNed);
  }

  _triggerDropFromFrame(frame, acNed) {
    const sim = simulateDropTrajectory({
      n0: acNed.n,
      e0: acNed.e,
      hAgl0: frame.alt_agl_m,
      vn0: frame.vn,
      ve0: frame.ve,
      vd0: frame.vd,
      wn: frame.wind_n,
      we: frame.wind_e,
      wd: 0,
      payloadCfg: this.config.payload,
      rho: this.config.payload.rho || 1.225
    });

    let simMissTotal = null;
    let simMissAlong = null;
    let simMissCross = null;
    if (this.targetNed) {
      const dn = sim.impactN - this.targetNed.n;
      const de = sim.impactE - this.targetNed.e;
      if (Math.hypot(dn, de) < 15000) {
        simMissTotal = Math.hypot(dn, de);
        simMissAlong = de;
        simMissCross = dn;
      }
    }

    this.dropEvent = {
      tReleaseS: frame.t_rel_s,
      sim,
      simMissTotal,
      simMissAlong,
      simMissCross
    };

    const traj = sim.trajectory;
    const stride = traj.length > this.maxDropArcPoints
      ? Math.ceil(traj.length / this.maxDropArcPoints)
      : 1;
    let count = 0;
    for (let i = 0; i < traj.length && count < this.maxDropArcPoints; i += stride) {
      const pt = traj[i];
      const base = count * 3;
      this.dropArcPositions[base] = pt.e;
      this.dropArcPositions[base + 1] = -pt.d;
      this.dropArcPositions[base + 2] = -pt.n;
      count++;
    }
    this.dropArcGeo.setDrawRange(0, count);
    this.dropArcAttr.needsUpdate = true;

    if (this.targetNed) {
      const impX = sim.impactE;
      const impZ = -sim.impactN;
      const tgtX = this.targetNed.e;
      const tgtZ = -this.targetNed.n;
      this.simImpactGroup.position.set(impX, 0.08, impZ);

      this.missLinePositions[0] = tgtX;
      this.missLinePositions[1] = 0.28;
      this.missLinePositions[2] = tgtZ;
      this.missLinePositions[3] = impX;
      this.missLinePositions[4] = 0.28;
      this.missLinePositions[5] = impZ;
      this.missLineAttr.needsUpdate = true;
    }
  }

  resetFlightVisuals() {
    this.trailCount = 0;
    this.trailGeo.setDrawRange(0, 0);
    this.dropEvent = null;
    this.lastServo8 = 1100;
    this.lastFrameT = 0;
    this.renderSimTimeS = 0;
    this.hasTelemetry = false;

    this.posBuf = [];
    this.attBuf = [];
    this.lastPosBootMs = -1;
    this.lastAttBootMs = -1;
    this.lastRawSig = "";
    this.lastAttSig = "";
    this.liveClockMs = null;
    this.lastPosClockWallMs = 0;
    this.lastPosClockBootMs = 0;
    this.replayLastEmittedIdx = -1;

    this.groundShadowGroup.visible = false;
    this.aircraftStem.visible = false;
    this.windArrow.visible = false;
    this.payloadMesh.visible = false;
    this.dropArcLine.visible = false;
    this.simImpactGroup.visible = false;
    this.missLine.visible = false;
    this.predImpactRing.visible = false;
    this.releaseGroup.visible = false;
  }

  updateTelemetry(frame) {
    if (!frame || frame.lat_e7 === 0) return null;

    const nowMs = performance.now();
    const posBoot = Number(frame.pos_boot_ms || 0);
    const attBoot = Number(frame.att_boot_ms || 0);

    // Detect SITL reset or backward scrub
    if (posBoot > 0 && this.lastPosBootMs > 0 && posBoot < this.lastPosBootMs - 1000) {
      this.resetFlightVisuals();
    }

    this.lastFrameT = frame.t_rel_s;
    this._lastFrameSpeed = frame.groundspeed || 0;
    this._lastFrameVd = frame.vd || 0;

    const acNed = degE7ToNED(
      frame.lat_e7,
      frame.lon_e7,
      frame.alt_agl_m,
      this.originLatE7,
      this.originLonE7
    );
    this._tmpAcNed = acNed;

    // Push ONLY fresh GLOBAL_POSITION_INT samples (eliminates sawtooth stutter!)
    const rawSig = `${frame.lat_e7}|${frame.lon_e7}|${(frame.alt_agl_m || 0).toFixed(3)}|${(frame.vn || 0).toFixed(3)}|${(frame.ve || 0).toFixed(3)}`;
    const isFreshPos = posBoot > 0
      ? posBoot > this.lastPosBootMs
      : rawSig !== this.lastRawSig;

    if (isFreshPos) {
      const tMs = posBoot > 0 ? posBoot : frame.t_rel_s * 1000;
      if (this.lastPosClockWallMs > 0 && posBoot > this.lastPosClockBootMs) {
        const dtWall = nowMs - this.lastPosClockWallMs;
        if (dtWall > 4 && dtWall < 800) {
          const instRate = (posBoot - this.lastPosClockBootMs) / dtWall;
          this.liveSimRate = THREE.MathUtils.clamp(
            this.liveSimRate * 0.82 + instRate * 0.18,
            0.25,
            8.0
          );
        }
      }
      this.lastPosBootMs = posBoot;
      this.lastPosClockBootMs = posBoot;
      this.lastPosClockWallMs = nowMs;
      this.lastRawSig = rawSig;

      this.posBuf.push({
        tMs,
        pos: nedToThree(acNed.n, acNed.e, acNed.d),
        vel: nedToThree(frame.vn || 0, frame.ve || 0, frame.vd || 0)
      });
      if (this.posBuf.length > this.maxRingSamples) {
        this.posBuf.shift();
      }
    }

    // Push ONLY fresh ATTITUDE samples
    const attSig = `${(frame.roll || 0).toFixed(4)}|${(frame.pitch || 0).toFixed(4)}|${(frame.yaw || 0).toFixed(4)}`;
    const isFreshAtt = attBoot > 0
      ? attBoot > this.lastAttBootMs
      : attSig !== this.lastAttSig;

    if (isFreshAtt) {
      const tMs = attBoot > 0 ? attBoot : (posBoot > 0 ? posBoot : frame.t_rel_s * 1000);
      this.lastAttBootMs = attBoot;
      this.lastAttSig = attSig;
      this.attBuf.push({
        tMs,
        quat: nedEulerToThreeQuaternion(frame.roll || 0, frame.pitch || 0, frame.yaw || 0)
      });
      if (this.attBuf.length > this.maxRingSamples) {
        this.attBuf.shift();
      }
    }

    if (!this.hasTelemetry) {
      nedToThree(acNed.n, acNed.e, acNed.d, this.renderPos);
      this.prevRenderPos.copy(this.renderPos);
      nedEulerToThreeQuaternion(frame.roll || 0, frame.pitch || 0, frame.yaw || 0, this.renderQuat);
      this.renderSimTimeS = frame.t_rel_s;
      this.hasTelemetry = true;
      this.groundShadowGroup.visible = true;
      this.aircraftStem.visible = true;
    } else if (Math.abs(frame.t_rel_s - this.renderSimTimeS) > 0.45) {
      this.renderSimTimeS = frame.t_rel_s;
    } else {
      this.renderSimTimeS += (frame.t_rel_s - this.renderSimTimeS) * 0.25;
    }

    this._applyAncillaryTelemetry(frame, acNed);

    // Deteksi event pelepasan servo
    const threshold = this.config.payload.releasePwmThreshold || 1700;
    const s8 = frame.servo8_pwm || 1100;
    const drp = frame.drop || {};
    const isReleasedNow = s8 >= threshold || (drp.DRP_STAT ?? 0) >= 3;
    if (isReleasedNow && !this.dropEvent && frame.alt_agl_m > 2.0) {
      this._triggerDropFromFrame(frame, acNed);
    }
    this.lastServo8 = s8;

    return this.dropEvent;
  }

  _applyAncillaryTelemetry(frame, acNed) {
    const wSpd = frame.wind_speed || 0;
    if (wSpd > 0.2) {
      nedToThree(frame.wind_n, frame.wind_e, 0, this._windDir).normalize();
      this.windArrow.setDirection(this._windDir);
      this.windArrow.setLength(Math.min(45, 8 + wSpd * 4.5), 3.8, 2.0);
      this.windArrow.visible = true;
    } else {
      this.windArrow.visible = false;
    }

    const drp = frame.drop || {};
    if (this.targetNed && drp.DRP_OFFN !== undefined && drp.DRP_OFFE !== undefined && (drp.DRP_STAT ?? 0) >= 1) {
      const relX = this.targetNed.e - drp.DRP_OFFE;
      const relY = -acNed.d;
      const relZ = -(this.targetNed.n - drp.DRP_OFFN);
      this.releaseGroup.position.set(relX, relY, relZ);
      this.releasePole.scale.y = Math.max(0.1, relY);
      this.releaseGroup.visible = true;

      if (drp.DRP_IMPN !== undefined && drp.DRP_IMPE !== undefined) {
        this.predImpactRing.position.set(
          this.targetNed.e + drp.DRP_IMPE,
          0.18,
          -(this.targetNed.n + drp.DRP_IMPN)
        );
        this.predImpactRing.visible = true;
      }
    }
  }

  _sampleLiveMotion(dtSec) {
    const pLen = this.posBuf.length;
    if (pLen === 0) return;

    if (pLen === 1) {
      this.renderPos.copy(this.posBuf[0].pos);
      if (this.attBuf.length > 0) {
        this.renderQuat.copy(this.attBuf[0].quat);
      }
      return;
    }

    const newestT = this.posBuf[pLen - 1].tMs;
    const isMoving = this._lastFrameSpeed > 0.4 || Math.abs(this._lastFrameVd) > 0.3;
    const desiredT = newestT - LIVE_INTERP_DELAY_MS;

    if (this.liveClockMs === null || Math.abs(desiredT - this.liveClockMs) > 650) {
      this.liveClockMs = desiredT;
    } else if (isMoving) {
      const err = desiredT - this.liveClockMs;
      const trim = THREE.MathUtils.clamp(err * 0.004, -0.18, 0.18);
      this.liveClockMs += dtSec * 1000 * this.liveSimRate * (1 + trim);
    } else {
      this.liveClockMs += (desiredT - this.liveClockMs) * Math.min(1, dtSec * 8);
    }

    const tPlay = this.liveClockMs;
    if (tPlay <= this.posBuf[0].tMs) {
      this.renderPos.copy(this.posBuf[0].pos);
    } else if (tPlay >= newestT) {
      const last = this.posBuf[pLen - 1];
      const ageSec = Math.min(0.18, (tPlay - newestT) / 1000);
      const damp = Math.exp(-ageSec / 0.10);
      this.renderPos.copy(last.pos).addScaledVector(last.vel, ageSec * damp);
    } else {
      let i1 = pLen - 1;
      for (let i = pLen - 1; i >= 1; i--) {
        if (this.posBuf[i - 1].tMs <= tPlay) {
          i1 = i;
          break;
        }
      }
      const s0 = this.posBuf[i1 - 1];
      const s1 = this.posBuf[i1];
      const spanMs = s1.tMs - s0.tMs;
      const u = spanMs > 1 ? Math.max(0, Math.min(1, (tPlay - s0.tMs) / spanMs)) : 1;
      evalHermitePos(s0.pos, s0.vel, s1.pos, s1.vel, spanMs / 1000, u, this.renderPos);
    }

    // SLERP attitude at the same live playhead
    const aLen = this.attBuf.length;
    if (aLen === 1) {
      this.renderQuat.copy(this.attBuf[0].quat);
    } else if (aLen >= 2) {
      const tAttNew = this.attBuf[aLen - 1].tMs;
      if (tPlay <= this.attBuf[0].tMs) {
        this.renderQuat.copy(this.attBuf[0].quat);
      } else if (tPlay >= tAttNew) {
        this.renderQuat.copy(this.attBuf[aLen - 1].quat);
      } else {
        let j1 = aLen - 1;
        for (let i = aLen - 1; i >= 1; i--) {
          if (this.attBuf[i - 1].tMs <= tPlay) {
            j1 = i;
            break;
          }
        }
        const a0 = this.attBuf[j1 - 1];
        const a1 = this.attBuf[j1];
        const span = a1.tMs - a0.tMs;
        const u = span > 1 ? Math.max(0, Math.min(1, (tPlay - a0.tMs) / span)) : 1;
        this.renderQuat.slerpQuaternions(a0.quat, a1.quat, u);
      }
    }
  }

  _stepReplayAtTime(timeS, forceEmit = false) {
    const frames = this.replayFrames;
    const n = frames.length;
    if (n === 0) return;

    let lo = 0;
    let hi = n - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (frames[mid].t_rel_s <= timeS) {
        lo = mid;
      } else {
        hi = mid;
      }
    }
    const idx = timeS >= frames[hi].t_rel_s ? hi : lo;
    const f0 = frames[idx];

    if (idx < n - 1) {
      const f1 = frames[idx + 1];
      const dtSpan = f1.t_rel_s - f0.t_rel_s;
      if (dtSpan > 1e-4) {
        const u = Math.max(0, Math.min(1, (timeS - f0.t_rel_s) / dtSpan));
        evalHermitePos(f0._pos, f0._vel, f1._pos, f1._vel, dtSpan, u, this.renderPos);
        this.renderQuat.slerpQuaternions(f0._quat, f1._quat, u);
      } else {
        this.renderPos.copy(f0._pos);
        this.renderQuat.copy(f0._quat);
      }
    } else {
      this.renderPos.copy(f0._pos);
      this.renderQuat.copy(f0._quat);
    }

    this.hasTelemetry = true;
    this.groundShadowGroup.visible = true;
    this.aircraftStem.visible = true;

    if (idx !== this.replayLastEmittedIdx || forceEmit) {
      this._applyAncillaryTelemetry(f0, f0._ned);
      if (idx > this.replayLastEmittedIdx && this.replayLastEmittedIdx >= 0 && this.onReplayFrame) {
        // Flush any STATUSTEXT lines between skipped frames
        const collected = [];
        for (let j = this.replayLastEmittedIdx + 1; j <= idx; j++) {
          const st = frames[j].status_texts;
          if (Array.isArray(st) && st.length) {
            collected.push(...st);
          }
        }
        if (collected.length) {
          this.onReplayFrame(
            { ...f0, status_texts: collected, t_rel_s: timeS },
            timeS,
            this.replayDurationS,
            this.replayPlaying,
            this.dropEvent,
            true
          );
        }
      }
      this.replayLastEmittedIdx = idx;
    }

    const nowMs = performance.now();
    if (this.onReplayFrame && (forceEmit || nowMs - this.replayLastHudEmitMs >= 65)) {
      this.replayLastHudEmitMs = nowMs;
      this.onReplayFrame(
        { ...f0, status_texts: forceEmit ? f0.status_texts : [], t_rel_s: timeS },
        timeS,
        this.replayDurationS,
        this.replayPlaying,
        this.dropEvent,
        forceEmit
      );
    }
  }

  _updateDropVisualsAtTime(simTimeS) {
    if (!this.dropEvent) return;
    if (simTimeS < this.dropEvent.tReleaseS) {
      this.payloadMesh.visible = false;
      this.dropArcLine.visible = false;
      this.simImpactGroup.visible = false;
      this.missLine.visible = false;
      return;
    }
    const elapsed = simTimeS - this.dropEvent.tReleaseS;
    const sample = sampleDropTrajectory(this.dropEvent.sim, elapsed);
    if (!sample) return;

    this.payloadMesh.position.set(sample.e, Math.max(0.25, -sample.d), -sample.n);
    if (elapsed < this.dropEvent.sim.tFall) {
      this.payloadMesh.rotation.set(elapsed * 2.1, elapsed * 1.4, elapsed * 0.9);
    } else {
      this.payloadMesh.rotation.set(0, 0, 0);
    }
    this.payloadMesh.visible = true;
    this.dropArcLine.visible = true;
    this.simImpactGroup.visible = elapsed >= this.dropEvent.sim.tFall * 0.96;
    this.missLine.visible = this.simImpactGroup.visible && Boolean(this.targetNed);
  }

  _animate(nowMs) {
    this._rafId = requestAnimationFrame((t) => this._animate(t));
    if (!this._lastAnimMs) {
      this._lastAnimMs = nowMs;
    }
    const dt = Math.min(0.05, Math.max(0.001, (nowMs - this._lastAnimMs) / 1000));
    this._lastAnimMs = nowMs;

    const instFps = 1.0 / dt;
    this._fpsEma = this._fpsEma > 0 ? this._fpsEma * 0.9 + instFps * 0.1 : instFps;
    if (this.onPerfStats && nowMs - this._lastPerfEmitMs >= 500) {
      this._lastPerfEmitMs = nowMs;
      this.onPerfStats({ fps: Math.round(this._fpsEma) });
    }

    if (this.playbackMode === "replay" && this.replayFrames.length > 0) {
      this.prevRenderPos.copy(this.renderPos);
      if (this.replayPlaying) {
        this.renderSimTimeS = Math.min(
          this.replayDurationS,
          this.renderSimTimeS + dt * this.replaySpeed
        );
        const reachedEnd = this.renderSimTimeS >= this.replayDurationS;
        if (reachedEnd) {
          this.replayPlaying = false;
        }
        this._stepReplayAtTime(this.renderSimTimeS, reachedEnd);
      }
      this._updateDropVisualsAtTime(this.renderSimTimeS);
    } else if (this.hasTelemetry) {
      this.prevRenderPos.copy(this.renderPos);
      this._sampleLiveMotion(dt);

      const isLiveMoving = this._lastFrameSpeed > 0.4 || Math.abs(this._lastFrameVd) > 0.3;
      this.renderSimTimeS += dt * (isLiveMoving ? this.liveSimRate : 0);
      this._updateDropVisualsAtTime(this.renderSimTimeS);
    }

    if (this.hasTelemetry) {
      this.aircraftGroup.position.copy(this.renderPos);
      this.aircraftGroup.quaternion.copy(this.renderQuat);

      this.groundShadowGroup.position.set(this.renderPos.x, 0.08, this.renderPos.z);
      const shadowScale = THREE.MathUtils.clamp(1.0 + this.renderPos.y * 0.014, 1.0, 2.5);
      this.groundShadowGroup.scale.setScalar(shadowScale);

      this.stemPositions[0] = this.renderPos.x;
      this.stemPositions[1] = this.renderPos.y;
      this.stemPositions[2] = this.renderPos.z;
      this.stemPositions[3] = this.renderPos.x;
      this.stemPositions[4] = 0.08;
      this.stemPositions[5] = this.renderPos.z;
      this.stemAttr.needsUpdate = true;

      if (this.windArrow.visible) {
        this.windArrow.position.set(this.renderPos.x, this.renderPos.y + 14, this.renderPos.z);
      }

      if (this.playbackMode !== "replay" || this.replayPlaying) {
        this._appendTrailPoint(this.renderPos);
      }

      this._frameDelta.subVectors(this.renderPos, this.prevRenderPos);
      if (this.cameraMode === "follow") {
        this.controls.target.add(this._frameDelta);
        this.camera.position.add(this._frameDelta);
      } else if (this.cameraMode === "chase") {
        this.controls.target.copy(this.renderPos);
        this.camera.position.add(this._frameDelta);
        this._chaseDesired
          .copy(this._chaseOffset)
          .applyQuaternion(this.renderQuat)
          .add(this.renderPos);
        const alphaCam = 1 - Math.exp(-8 * dt);
        this.camera.position.lerp(this._chaseDesired, alphaCam);
      }
    }

    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }
}
