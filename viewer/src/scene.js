import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { STLLoader } from "three/examples/jsm/loaders/STLLoader.js";
import { degE7ToNED, nedEulerToThreeQuaternion, nedToThree } from "./coords.js";
import { MapTileManager, clearThreeGroup } from "./mapTiles.js";
import { MotionEngine } from "./motionEngine.js";
import { sampleDropTrajectory, simulateDropTrajectory } from "./physics.js";

const DEFAULT_ORIGIN_LAT_E7 = -76181431;
const DEFAULT_ORIGIN_LON_E7 = 1128460063;

function makeRingMesh(innerR, outerR, color, opacity = 0.85, renderOrder = 25) {
  const geo = new THREE.RingGeometry(innerR, outerR, 48);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity,
    side: THREE.DoubleSide
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = renderOrder;
  return mesh;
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
  sprite.renderOrder = 30;
  return sprite;
}

export class DropScene3D {
  constructor(container, config) {
    this.container = container;
    this.config = config;
    this.originLatE7 = DEFAULT_ORIGIN_LAT_E7;
    this.originLonE7 = DEFAULT_ORIGIN_LON_E7;

    this.targetNed = null;
    this.targetAltRelHomeM = 0.0;
    this.lastTargetData = null;
    this.lastMissionData = null;
    this.trueScale = false;
    this.cameraMode = "orbit";

    this.playbackMode = "live";
    this.replayPlaying = true;
    this.replaySpeed = 1.0;
    this.replayDurationS = 0;
    this.replayLastEmittedIdx = -1;
    this.replayLastHudEmitMs = 0;
    this.onReplayFrame = null;

    this.motion = new MotionEngine({ maxRingSamples: 64 });

    this.maxTrailPoints = 3000;
    this.trailCount = 0;
    this.dropEvent = null;
    this.lastServo8 = 1100;
    this._lastIsReleasedNow = false;
    this._releaseAwaitingReset = false;
    this.lastFrameT = 0;
    this.renderSimTimeS = 0;
    this.hasTelemetry = false;
    this._lastFrameSpeed = 0;
    this._lastFrameVd = 0;

    this.renderPos = new THREE.Vector3();
    this.prevRenderPos = new THREE.Vector3();
    this.renderQuat = new THREE.Quaternion();
    this._frameDelta = new THREE.Vector3();
    this._chaseOffset = new THREE.Vector3(0, 18, 52);
    this._chaseDesired = new THREE.Vector3();
    this._windDir = new THREE.Vector3(1, 0, 0);

    this._lastAnimMs = 0;
    this._lastLodCheckMs = 0;
    this._fpsEma = 0;
    this._lastPerfEmitMs = 0;
    this.onPerfStats = null;

    this._initScene();
    this.mapManager = new MapTileManager(this.scene, this.renderer, {
      originLatE7: this.originLatE7,
      originLonE7: this.originLonE7,
      layer: "satellite"
    });
    this._initEnvironment();
    this._initDynamicMarkers();
    this._loadAircraftModel();
    this.mapManager.rebuild(true, this.camera, this.controls.target);
    this._setupResizeObserver();
    this._rafId = requestAnimationFrame((t) => this._animate(t));
  }

  _initScene() {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color("#0c1a2a");
    this.scene.fog = null;

    const w = this.container.clientWidth || 1280;
    const h = this.container.clientHeight || 720;
    this.camera = new THREE.PerspectiveCamera(50, w / h, 0.5, 80000);
    this.camera.position.set(170, 150, 210);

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
    this.controls.minDistance = 12;
    this.controls.maxDistance = 5500000;
    this.controls.target.set(15, 12, -140);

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

  _initEnvironment() {
    const hemi = new THREE.HemisphereLight("#dbeafe", "#1c1f24", 1.25);
    this.scene.add(hemi);

    const sun = new THREE.DirectionalLight("#fff7ed", 1.4);
    sun.position.set(360, 520, -240);
    this.scene.add(sun);

    const rim = new THREE.DirectionalLight("#93c5fd", 0.4);
    rim.position.set(-280, 180, 320);
    this.scene.add(rim);

    const northLbl = makeTextSprite("N (Utara)", "#cbd5e1", 16);
    northLbl.position.set(0, 16, -1500);
    northLbl.renderOrder = 26;
    this.scene.add(northLbl);

    const eastLbl = makeTextSprite("E (Timur)", "#cbd5e1", 16);
    eastLbl.position.set(1500, 16, 0);
    eastLbl.renderOrder = 26;
    this.scene.add(eastLbl);

    this.missionGroup = new THREE.Group();
    this.scene.add(this.missionGroup);

    this.targetGroup = new THREE.Group();
    this.scene.add(this.targetGroup);
  }

  setMapLayer(layer) {
    if (!this.mapManager.setLayer(layer, this.camera, this.controls.target)) return;
    if (this.lastMissionData) {
      this.setMission(this.lastMissionData);
    }
  }

  setOrigin(latE7, lonE7) {
    if (!latE7 && !lonE7) return;
    this.originLatE7 = latE7;
    this.originLonE7 = lonE7;
    if (this.mapManager.setOrigin(latE7, lonE7, this.camera, this.controls.target)) {
      if (this.lastTargetData) {
        this.setTarget(this.lastTargetData);
      }
    }
  }

  _initDynamicMarkers() {
    this.aircraftGroup = new THREE.Group();
    this.aircraftVisualGroup = new THREE.Group();
    this.aircraftGroup.add(this.aircraftVisualGroup);
    this.aircraftGroup.position.set(0, 0.4, 0);
    nedEulerToThreeQuaternion(0, 0, THREE.MathUtils.degToRad(10.0), this.aircraftGroup.quaternion);
    this.aircraftGroup.renderOrder = 36;
    this.scene.add(this.aircraftGroup);

    this.groundShadowGroup = new THREE.Group();
    const shadowDisc = new THREE.Mesh(
      new THREE.CircleGeometry(3.2, 24),
      new THREE.MeshBasicMaterial({
        color: "#090b0d",
        transparent: true,
        opacity: 0.65,
        depthWrite: false
      })
    );
    shadowDisc.rotation.x = -Math.PI / 2;
    shadowDisc.renderOrder = 25;
    const shadowRing = makeRingMesh(3.25, 3.85, "#eceef2", 0.72, 25);
    this.groundShadowGroup.add(shadowDisc, shadowRing);
    this.groundShadowGroup.position.set(0, 0.08, 0);
    this.groundShadowGroup.visible = true;
    this.scene.add(this.groundShadowGroup);

    this.stemPositions = new Float32Array(6);
    this.stemAttr = new THREE.BufferAttribute(this.stemPositions, 3);
    this.stemAttr.setUsage(THREE.DynamicDrawUsage);
    const stemGeo = new THREE.BufferGeometry();
    stemGeo.setAttribute("position", this.stemAttr);
    this.aircraftStem = new THREE.Line(
      stemGeo,
      new THREE.LineBasicMaterial({ color: "#e2e8f0", transparent: true, opacity: 0.82 })
    );
    this.aircraftStem.frustumCulled = false;
    this.aircraftStem.renderOrder = 30;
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
    this.trailLine.renderOrder = 29;
    this.scene.add(this.trailLine);

    this.windArrow = new THREE.ArrowHelper(
      new THREE.Vector3(1, 0, 0),
      new THREE.Vector3(0, 70, 0),
      18,
      0x38bdf8,
      4.2,
      2.4
    );
    this.windArrow.line.renderOrder = 38;
    this.windArrow.cone.renderOrder = 38;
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
    relMesh.renderOrder = 31;
    this.releaseGroup.add(relMesh);
    const relPoleGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, -1, 0)
    ]);
    this.releasePole = new THREE.Line(
      relPoleGeo,
      new THREE.LineBasicMaterial({ color: "#98a0ad", transparent: true, opacity: 0.6 })
    );
    this.releasePole.renderOrder = 31;
    this.releaseGroup.add(this.releasePole);
    this.releaseGroup.visible = false;
    this.scene.add(this.releaseGroup);

    this.predImpactRing = makeRingMesh(1.2, 2.2, "#d29922", 0.95, 28);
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
    const ps = p.visualScale || 11.0;
    this.payloadMesh.scale.setScalar(ps);
    this.payloadMesh.renderOrder = 34;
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
    this.dropArcLine.renderOrder = 32;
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
    impPin.renderOrder = 33;
    this.simImpactGroup.add(impPin);
    this.simImpactGroup.add(makeRingMesh(1.4, 2.4, "#f0b429", 0.95, 33));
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
    this.missLine.renderOrder = 33;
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
          color: "#f8fafc",
          emissive: "#334155",
          emissiveIntensity: 0.35,
          metalness: 0.12,
          roughness: 0.32
        });
        const mesh = new THREE.Mesh(geometry, mat);
        mesh.renderOrder = 36;
        const outline = new THREE.LineSegments(
          new THREE.EdgesGeometry(geometry, 28),
          new THREE.LineBasicMaterial({ color: "#0f172a", transparent: true, opacity: 0.5 })
        );
        outline.renderOrder = 37;

        const [cx, cy, cz] = ac.cgOffsetMm || [0, 0, 0];
        geometry.translate(-cx, -cy, -cz);
        outline.geometry.translate(-cx, -cy, -cz);

        const pivot = new THREE.Group();
        pivot.add(mesh, outline);
        const [rx, ry, rz] = ac.rotationOffsetDeg || [0, -90, 0];
        pivot.rotation.set(
          THREE.MathUtils.degToRad(rx),
          THREE.MathUtils.degToRad(ry),
          THREE.MathUtils.degToRad(rz)
        );
        pivot.scale.setScalar(ac.unitScale || 0.001);

        const navL = new THREE.Mesh(
          new THREE.SphereGeometry(0.08, 10, 10),
          new THREE.MeshBasicMaterial({ color: "#ef4444" })
        );
        navL.position.set(-1.01, 0.02, 0.05);
        navL.renderOrder = 37;
        const navR = new THREE.Mesh(
          new THREE.SphereGeometry(0.08, 10, 10),
          new THREE.MeshBasicMaterial({ color: "#22c55e" })
        );
        navR.position.set(1.01, 0.02, 0.05);
        navR.renderOrder = 37;

        const noseAxis = new THREE.Line(
          new THREE.BufferGeometry().setFromPoints([
            new THREE.Vector3(0, 0.02, -0.55),
            new THREE.Vector3(0, 0.02, -2.6)
          ]),
          new THREE.LineBasicMaterial({ color: "#38bdf8", transparent: true, opacity: 0.9 })
        );
        noseAxis.renderOrder = 37;

        this.aircraftVisualGroup.add(pivot, navL, navR, noseAxis);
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
        fallback.renderOrder = 36;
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
    if (!this.motion.replayFrames.length) return;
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
    const frames = this.motion.replayFrames;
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
    this.motion.setReplayTimeline([], 0);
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

    const duration = Number(
      tlData.duration_s || (prepared.length ? prepared[prepared.length - 1].t_rel_s : 0)
    );
    this.motion.setReplayTimeline(prepared, duration);
    this.replayDurationS = duration;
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
    const acScale = this.trueScale ? 1.0 : (this.config.aircraft.visualScale || 10.0);
    const pScale = this.trueScale ? 1.0 : (this.config.payload.visualScale || 11.0);
    this.aircraftVisualGroup.scale.setScalar(acScale);
    this.payloadMesh.scale.setScalar(pScale);
  }

  setCameraMode(mode) {
    this.cameraMode = mode;
    this.controls.enableDamping = mode !== "chase";
    if (mode === "target" && this.targetNed) {
      const tp = nedToThree(this.targetNed.n, this.targetNed.e, -this.targetAltRelHomeM);
      this.controls.target.copy(tp);
      this.camera.position.set(tp.x - 55, tp.y + 42, tp.z + 55);
    } else if (mode === "top") {
      const tp = this.targetNed
        ? nedToThree(this.targetNed.n, this.targetNed.e, 0)
        : this.renderPos;
      this.controls.target.set(tp.x * 0.6, 0, tp.z * 0.6);
      this.camera.position.set(tp.x * 0.6, 550, tp.z * 0.6 + 10);
    } else if (mode === "follow" && this.hasTelemetry) {
      if (this.controls.target.distanceTo(this.renderPos) > 160) {
        this.focusAircraft();
      } else {
        const offset = this.camera.position.clone().sub(this.controls.target);
        this.controls.target.copy(this.renderPos);
        this.camera.position.copy(this.renderPos).add(offset);
      }
    } else if (mode === "orbit" && this.hasTelemetry) {
      this.focusAircraft();
    }
    this.mapManager.updateLOD(this.camera, this.controls.target, true);
  }

  focusAircraft() {
    if (this.hasTelemetry) {
      this.controls.target.copy(this.renderPos);
      this.camera.position.set(
        this.renderPos.x - 55,
        Math.max(30, this.renderPos.y + 38),
        this.renderPos.z + 75
      );
    } else if (this.targetNed) {
      const tp = nedToThree(this.targetNed.n, this.targetNed.e, 0);
      this.controls.target.set(tp.x * 0.5, 10, tp.z * 0.5);
      this.camera.position.set(tp.x * 0.5 + 140, 180, tp.z * 0.5 + 240);
    } else {
      this.controls.target.set(15, 12, -140);
      this.camera.position.set(170, 150, 210);
    }
    this.mapManager.updateLOD(this.camera, this.controls.target, true);
  }

  setMission(missionData) {
    if (!missionData) return;
    this.lastMissionData = missionData;
    clearThreeGroup(this.missionGroup);

    const home = missionData.home || (missionData.waypoints && missionData.waypoints[0]);
    if (home && (home.lat_e7 !== 0 || home.lon_e7 !== 0)) {
      if (this.playbackMode !== "replay" || this.motion.replayFrames.length === 0) {
        this.setOrigin(home.lat_e7, home.lon_e7);
      }
    }

    if (this.mapManager.layer === "grid") {
      const rwy = new THREE.Mesh(
        new THREE.PlaneGeometry(12, 85),
        new THREE.MeshStandardMaterial({ color: "#272b33", roughness: 0.92 })
      );
      rwy.rotation.x = -Math.PI / 2;
      rwy.rotation.z = -THREE.MathUtils.degToRad(10.0);
      rwy.position.set(4, 0.04, -22);
      rwy.renderOrder = 24;
      this.missionGroup.add(rwy);
    } else {
      const homeRing = makeRingMesh(3.2, 4.0, "#38bdf8", 0.78, 26);
      homeRing.position.set(0, 0.1, 0);
      this.missionGroup.add(homeRing);
    }

    const homeLbl = makeTextSprite("HOME", "#cbd5e1", 9);
    homeLbl.position.set(0, 14, 0);
    this.missionGroup.add(homeLbl);

    const wps = missionData.waypoints || [];
    const wpPts = [];
    for (const wp of wps) {
      if (wp.seq === 0 || (wp.lat_e7 === 0 && wp.lon_e7 === 0)) continue;
      const ned = degE7ToNED(wp.lat_e7, wp.lon_e7, wp.alt_m, this.originLatE7, this.originLonE7);
      if (Math.hypot(ned.n, ned.e) > 25000) continue;
      const pos = nedToThree(ned.n, ned.e, ned.d);
      wpPts.push(pos);

      const wpPin = new THREE.Mesh(
        new THREE.SphereGeometry(1.75, 12, 12),
        new THREE.MeshBasicMaterial({ color: "#94a3b8" })
      );
      wpPin.position.copy(pos);
      wpPin.renderOrder = 27;
      this.missionGroup.add(wpPin);

      const lbl = makeTextSprite(`WP${wp.seq}`, "#cbd5e1", 6.8);
      lbl.position.set(pos.x, pos.y + 6.5, pos.z);
      this.missionGroup.add(lbl);
    }

    if (wpPts.length > 1) {
      const mLine = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(wpPts),
        new THREE.LineBasicMaterial({ color: "#94a3b8", transparent: true, opacity: 0.72 })
      );
      mLine.renderOrder = 26;
      this.missionGroup.add(mLine);
    }
  }

  setTarget(targetData) {
    this.lastTargetData = targetData;
    clearThreeGroup(this.targetGroup);
    if (!targetData || (targetData.lat_e7 === 0 && targetData.lon_e7 === 0)) {
      this.targetNed = null;
      this.targetAltRelHomeM = 0.0;
      return;
    }

    const altRel = Number(targetData.alt_rel_home_m || 0);
    this.targetAltRelHomeM = altRel;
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

    this.targetGroup.add(makeRingMesh(0.0, 1.1, "#e5534b", 0.95, 27));
    this.targetGroup.add(makeRingMesh(2.8, 3.4, "#e5534b", 0.78, 27));
    this.targetGroup.add(makeRingMesh(4.8, 5.3, "#a14646", 0.65, 27));
    this.targetGroup.add(makeRingMesh(9.7, 10.2, "#94a3b8", 0.55, 27));

    const tgtPole = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(0, 62, 0)
      ]),
      new THREE.LineBasicMaterial({ color: "#e5534b", transparent: true, opacity: 0.88 })
    );
    tgtPole.renderOrder = 28;
    this.targetGroup.add(tgtPole);

    const tgtLbl = makeTextSprite("TARGET DROP", "#fca5a5", 9.5);
    tgtLbl.position.set(0, 68, 0);
    this.targetGroup.add(tgtLbl);
  }

  setReplayReleaseEvents(events) {
    if (!Array.isArray(events) || events.length === 0) return;
    const ev = events[0];
    if (!ev || ev.lat_e7 === 0 || ev.alt_agl_m <= 30.0) return;
    const acNed = degE7ToNED(
      ev.lat_e7,
      ev.lon_e7,
      ev.alt_agl_m,
      this.originLatE7,
      this.originLonE7
    );
    this._triggerDropFromFrame(ev, acNed, { releaseClockMs: null });
  }

  _triggerDropFromFrame(frame, acNed, { releaseClockMs = null } = {}) {
    const n0 = acNed.n;
    const e0 = acNed.e;
    const hAgl0 = frame.alt_agl_m;

    const drp = frame.drop || {};
    const rho =
      drp.DRP_RHO > 0.5 && drp.DRP_RHO < 2.0
        ? drp.DRP_RHO
        : (this.config.payload.rho || 1.225);
    const servoDelayS = this.config.payload.servo_delay_s ?? 0.15;

    const sim = simulateDropTrajectory({
      n0,
      e0,
      hAgl0,
      vn0: frame.vn || 0,
      ve0: frame.ve || 0,
      vd0: frame.vd || 0,
      wn: frame.wind_n || 0,
      we: frame.wind_e || 0,
      wd: 0,
      payloadCfg: this.config.payload,
      rho,
      servoDelayS,
      groundAltM: this.targetAltRelHomeM
    });

    let simMissTotal = null;
    let simMissAlong = null;
    let simMissCross = null;
    if (this.targetNed) {
      const dn = sim.impactN - this.targetNed.n;
      const de = sim.impactE - this.targetNed.e;
      if (Math.hypot(dn, de) < 15000) {
        simMissTotal = Math.hypot(dn, de);
        const vg = Math.hypot(frame.vn || 0, frame.ve || 0);
        if (vg > 0.5) {
          const uGn = (frame.vn || 0) / vg;
          const uGe = (frame.ve || 0) / vg;
          simMissAlong = dn * uGn + de * uGe;
          simMissCross = -dn * uGe + de * uGn;
        } else {
          simMissAlong = dn;
          simMissCross = de;
        }
      }
    }

    this.dropEvent = {
      tReleaseS: frame.t_rel_s,
      releaseClockMs,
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
      const impY = Math.max(0.08, this.targetAltRelHomeM + 0.08);
      const tgtX = this.targetNed.e;
      const tgtZ = -this.targetNed.n;
      const missY = Math.max(0.28, this.targetAltRelHomeM + 0.28);
      this.simImpactGroup.position.set(impX, impY, impZ);

      this.missLinePositions[0] = tgtX;
      this.missLinePositions[1] = missY;
      this.missLinePositions[2] = tgtZ;
      this.missLinePositions[3] = impX;
      this.missLinePositions[4] = missY;
      this.missLinePositions[5] = impZ;
      this.missLineAttr.needsUpdate = true;
    }
  }

  resetDropVisuals() {
    this.dropEvent = null;
    this.lastServo8 = 1100;
    this._releaseAwaitingReset = this._lastIsReleasedNow;
    this.payloadMesh.visible = false;
    this.dropArcLine.visible = false;
    this.simImpactGroup.visible = false;
    this.missLine.visible = false;
    this.predImpactRing.visible = false;
    this.releaseGroup.visible = false;
  }

  resetFlightVisuals() {
    this.trailCount = 0;
    this.trailGeo.setDrawRange(0, 0);
    this.resetDropVisuals();
    this._releaseAwaitingReset = false;
    this.lastFrameT = 0;
    this.renderSimTimeS = 0;
    this.hasTelemetry = false;
    this.motion.resetLive();
    this.replayLastEmittedIdx = -1;

    this.aircraftGroup.position.set(0, 0.4, 0);
    nedEulerToThreeQuaternion(0, 0, THREE.MathUtils.degToRad(10.0), this.aircraftGroup.quaternion);
    this.groundShadowGroup.position.set(0, 0.08, 0);
    this.groundShadowGroup.scale.setScalar(1.0);
    this.groundShadowGroup.visible = true;
    this.aircraftStem.visible = false;
    this.windArrow.visible = false;
  }

  updateTelemetry(frame) {
    if (!frame || frame.lat_e7 === 0) return null;

    const nowMs = performance.now();
    const posBoot = Number(frame.pos_boot_ms || 0);
    const attBoot = Number(frame.att_boot_ms || 0);

    if (posBoot > 0 && this.motion.lastPosBootMs > 0 && posBoot < this.motion.lastPosBootMs - 1000) {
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

    const rawSig = `${frame.lat_e7}|${frame.lon_e7}|${(frame.alt_agl_m || 0).toFixed(3)}|${(frame.vn || 0).toFixed(3)}|${(frame.ve || 0).toFixed(3)}`;
    const attSig = `${(frame.roll || 0).toFixed(4)}|${(frame.pitch || 0).toFixed(4)}|${(frame.yaw || 0).toFixed(4)}`;

    this.motion.pushLiveSample({
      posBoot,
      attBoot,
      tRelS: frame.t_rel_s,
      wallMs: nowMs,
      pos: nedToThree(acNed.n, acNed.e, acNed.d),
      vel: nedToThree(frame.vn || 0, frame.ve || 0, frame.vd || 0),
      quat: nedEulerToThreeQuaternion(frame.roll || 0, frame.pitch || 0, frame.yaw || 0),
      rawSig,
      attSig
    });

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

    const threshold = this.config.payload.releasePwmThreshold || 1700;
    const s8 = frame.servo8_pwm || 1100;
    const drp = frame.drop || {};
    const isReleasedNow = s8 >= threshold || (drp.DRP_STAT ?? 0) >= 3;
    this._lastIsReleasedNow = isReleasedNow;
    if (!isReleasedNow) {
      this._releaseAwaitingReset = false;
    }
    if (
      isReleasedNow &&
      !this.dropEvent &&
      !this._releaseAwaitingReset &&
      frame.armed &&
      frame.alt_agl_m > 30.0
    ) {
      const releaseClockMs =
        this.playbackMode !== "replay" && this.motion.lastPosClockBootMs > 0
          ? this.motion.lastPosClockBootMs
          : null;
      this._triggerDropFromFrame(frame, acNed, { releaseClockMs });
    }
    this.lastServo8 = s8;

    return this.dropEvent;
  }

  _applyAncillaryTelemetry(frame, acNed) {
    const wSpd = frame.wind_speed || 0;
    if (wSpd > 0.2) {
      nedToThree(frame.wind_n, frame.wind_e, 0, this._windDir).normalize();
      this.windArrow.setDirection(this._windDir);
      this.windArrow.setLength(Math.min(48, 10 + wSpd * 4.5), 4.2, 2.4);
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
      this.releasePole.scale.y = Math.max(0.1, relY - this.targetAltRelHomeM);
      this.releaseGroup.visible = true;

      if (drp.DRP_IMPN !== undefined && drp.DRP_IMPE !== undefined) {
        this.predImpactRing.position.set(
          this.targetNed.e + drp.DRP_IMPE,
          Math.max(0.18, this.targetAltRelHomeM + 0.18),
          -(this.targetNed.n + drp.DRP_IMPN)
        );
        this.predImpactRing.visible = true;
      }
    }
  }

  _stepReplayAtTime(timeS, forceEmit = false) {
    const sample = this.motion.sampleReplayAtTime(timeS, this.renderPos, this.renderQuat);
    if (!sample) return;
    const { idx, f0 } = sample;
    const frames = this.motion.replayFrames;

    this.hasTelemetry = true;
    this.groundShadowGroup.visible = true;
    this.aircraftStem.visible = true;

    if (idx !== this.replayLastEmittedIdx || forceEmit) {
      this._applyAncillaryTelemetry(f0, f0._ned);
      if (idx > this.replayLastEmittedIdx && this.replayLastEmittedIdx >= 0 && this.onReplayFrame) {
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
    const useLiveClock =
      this.playbackMode !== "replay" &&
      this.dropEvent.releaseClockMs != null &&
      this.motion.liveClockMs != null;
    const elapsed = useLiveClock
      ? (this.motion.liveClockMs - this.dropEvent.releaseClockMs) / 1000
      : simTimeS - this.dropEvent.tReleaseS;
    if (elapsed < 0) {
      this.payloadMesh.visible = false;
      this.dropArcLine.visible = false;
      this.simImpactGroup.visible = false;
      this.missLine.visible = false;
      return;
    }
    const sample = sampleDropTrajectory(this.dropEvent.sim, elapsed);
    if (!sample) return;

    const minY = Math.max(0.25, this.targetAltRelHomeM + 0.25);
    this.payloadMesh.position.set(sample.e, Math.max(minY, -sample.d), -sample.n);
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

    if (this.playbackMode === "replay" && this.motion.replayFrames.length > 0) {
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
      const isMoving = this._lastFrameSpeed > 0.4 || Math.abs(this._lastFrameVd) > 0.3;
      this.motion.sampleLive(dt, isMoving, this.renderPos, this.renderQuat);
      this.renderSimTimeS += dt * (isMoving ? this.motion.liveSimRate : 0);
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
        this.windArrow.position.set(this.renderPos.x, this.renderPos.y + 18, this.renderPos.z);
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

    const camDist = this.camera.position.distanceTo(this.controls.target);
    const targetNear = Math.max(0.5, Math.min(5000, camDist * 0.002));
    const targetFar = Math.max(80000, camDist * 25);
    if (
      Math.abs(targetNear - this.camera.near) / this.camera.near > 0.15 ||
      Math.abs(targetFar - this.camera.far) / this.camera.far > 0.15
    ) {
      this.camera.near = targetNear;
      this.camera.far = targetFar;
      this.camera.updateProjectionMatrix();
    }

    if (nowMs - this._lastLodCheckMs >= 120) {
      this._lastLodCheckMs = nowMs;
      this.mapManager.updateLOD(this.camera, this.controls.target, false);
    }

    this.renderer.render(this.scene, this.camera);
  }
}
