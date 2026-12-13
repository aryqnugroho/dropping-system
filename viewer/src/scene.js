import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { STLLoader } from "three/examples/jsm/loaders/STLLoader.js";
import { degE7ToNED, nedEulerToThreeQuaternion, nedToThree } from "./coords.js";
import { sampleDropTrajectory, simulateDropTrajectory } from "./physics.js";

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
  ctx.fillStyle = "rgba(22, 24, 28, 0.88)";
  ctx.strokeStyle = "rgba(56, 62, 74, 0.9)";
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
    this.originLatE7 = -79770000;
    this.originLonE7 = 1105640000;
    this.targetNed = null;
    this.trueScale = false;
    this.cameraMode = "orbit";

    this.playbackMode = "live";
    this.replayPlaying = true;
    this.replaySpeed = 1.0;
    this.liveSimRate = 1.0;

    this.maxTrailPoints = 3000;
    this.trailCount = 0;
    this.dropEvent = null;
    this.lastServo8 = 1100;
    this.lastFrameT = 0;
    this.lastFrameWallMs = 0;
    this.lastSamplePerfMs = 0;
    this.renderSimTimeS = 0;
    this.hasTelemetry = false;
    this._snapNextPose = true;
    this._lastFrameSpeed = 0;
    this._lastFrameVd = 0;

    // Pre-allocated state & scratch vectors (zero per-frame GC)
    this.targetPos = new THREE.Vector3();
    this.targetVel = new THREE.Vector3();
    this.targetQuat = new THREE.Quaternion();
    this.renderPos = new THREE.Vector3();
    this.renderQuat = new THREE.Quaternion();
    this._predPos = new THREE.Vector3();
    this._chaseOffset = new THREE.Vector3(0, 13, 38);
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
    this._setupResizeObserver();
    this._rafId = requestAnimationFrame((t) => this._animate(t));
  }

  _initScene() {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color("#111316");
    this.scene.fog = new THREE.FogExp2("#111316", 0.00038);

    const w = this.container.clientWidth || 1280;
    const h = this.container.clientHeight || 720;
    this.camera = new THREE.PerspectiveCamera(50, w / h, 0.5, 6000);
    this.camera.position.set(420, 180, 260);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: "high-performance",
      stencil: false
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.setSize(w, h);
    this.renderer.shadowMap.enabled = false;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.container.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.09;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.target.set(350, 20, 0);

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

    const sun = new THREE.DirectionalLight("#fff7ed", 1.5);
    sun.position.set(360, 520, -240);
    this.scene.add(sun);

    const rim = new THREE.DirectionalLight("#93c5fd", 0.45);
    rim.position.set(-280, 180, 320);
    this.scene.add(rim);

    const groundGeo = new THREE.PlaneGeometry(3600, 3600);
    groundGeo.rotateX(-Math.PI / 2);
    const groundMat = new THREE.MeshStandardMaterial({
      color: "#16191f",
      roughness: 0.96,
      metalness: 0.04
    });
    const ground = new THREE.Mesh(groundGeo, groundMat);
    ground.position.set(250, -0.05, -150);
    this.scene.add(ground);

    const grid = new THREE.GridHelper(2400, 60, "#2c323d", "#1d2129");
    grid.position.set(250, 0, -150);
    this.scene.add(grid);

    const northLbl = makeTextSprite("N (Utara)", "#98a0ad", 14);
    northLbl.position.set(250, 10, -950);
    this.scene.add(northLbl);

    const eastLbl = makeTextSprite("E (Timur)", "#98a0ad", 14);
    eastLbl.position.set(1150, 10, -150);
    this.scene.add(eastLbl);

    this.missionGroup = new THREE.Group();
    this.scene.add(this.missionGroup);

    this.targetGroup = new THREE.Group();
    this.scene.add(this.targetGroup);
  }

  _initDynamicMarkers() {
    // Aircraft group (smooth interpolated pose)
    this.aircraftGroup = new THREE.Group();
    this.aircraftVisualGroup = new THREE.Group();
    this.aircraftGroup.add(this.aircraftVisualGroup);
    this.scene.add(this.aircraftGroup);

    // Lightweight analytical ground shadow marker (replaces costly 2048px ShadowMap)
    this.groundShadowGroup = new THREE.Group();
    const shadowDisc = new THREE.Mesh(
      new THREE.CircleGeometry(2.2, 24),
      new THREE.MeshBasicMaterial({
        color: "#090b0d",
        transparent: true,
        opacity: 0.52,
        depthWrite: false
      })
    );
    shadowDisc.rotation.x = -Math.PI / 2;
    const shadowRing = makeRingMesh(2.25, 2.55, "#2f81f7", 0.35);
    this.groundShadowGroup.add(shadowDisc, shadowRing);
    this.groundShadowGroup.position.set(0, 0.06, 0);
    this.groundShadowGroup.visible = false;
    this.scene.add(this.groundShadowGroup);

    // Garis proyeksi vertikal pesawat ke tanah (pre-allocated 2-vertex DynamicDrawUsage)
    this.stemPositions = new Float32Array(6);
    this.stemAttr = new THREE.BufferAttribute(this.stemPositions, 3);
    this.stemAttr.setUsage(THREE.DynamicDrawUsage);
    const stemGeo = new THREE.BufferGeometry();
    stemGeo.setAttribute("position", this.stemAttr);
    this.aircraftStem = new THREE.Line(
      stemGeo,
      new THREE.LineBasicMaterial({ color: "#475569", transparent: true, opacity: 0.55 })
    );
    this.aircraftStem.frustumCulled = false;
    this.aircraftStem.visible = false;
    this.scene.add(this.aircraftStem);

    // Jejak lintasan pesawat (pre-allocated Float32Array ring buffer)
    this.trailPositions = new Float32Array(this.maxTrailPoints * 3);
    this.trailAttr = new THREE.BufferAttribute(this.trailPositions, 3);
    this.trailAttr.setUsage(THREE.DynamicDrawUsage);
    this.trailGeo = new THREE.BufferGeometry();
    this.trailGeo.setAttribute("position", this.trailAttr);
    this.trailGeo.setDrawRange(0, 0);
    this.trailLine = new THREE.Line(
      this.trailGeo,
      new THREE.LineBasicMaterial({ color: "#2f81f7", transparent: true, opacity: 0.9 })
    );
    this.trailLine.frustumCulled = false;
    this.scene.add(this.trailLine);

    // Panah vektor angin 3D di dekat pesawat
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

    // Penanda titik lepas optimal hasil hitung Lua (putih-perak teknis)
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
      new THREE.LineBasicMaterial({ color: "#98a0ad", transparent: true, opacity: 0.55 })
    );
    this.releaseGroup.add(this.releasePole);
    this.releaseGroup.visible = false;
    this.scene.add(this.releaseGroup);

    // Cincin prediksi titik jatuh dari Lua (amber)
    this.predImpactRing = makeRingMesh(1.2, 2.2, "#d29922", 0.95);
    this.predImpactRing.position.y = 0.16;
    this.predImpactRing.visible = false;
    this.scene.add(this.predImpactRing);

    // Objek paket balok 3D (14.5 x 6.5 x 7.0 cm) saat dijatuhkan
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

    // Kurva lintasan jatuh paket (pre-allocated buffer)
    this.maxDropArcPoints = 1600;
    this.dropArcPositions = new Float32Array(this.maxDropArcPoints * 3);
    this.dropArcAttr = new THREE.BufferAttribute(this.dropArcPositions, 3);
    this.dropArcAttr.setUsage(THREE.DynamicDrawUsage);
    this.dropArcGeo = new THREE.BufferGeometry();
    this.dropArcGeo.setAttribute("position", this.dropArcAttr);
    this.dropArcGeo.setDrawRange(0, 0);
    this.dropArcLine = new THREE.Line(
      this.dropArcGeo,
      new THREE.LineBasicMaterial({ color: "#e5a00d", transparent: true, opacity: 0.9 })
    );
    this.dropArcLine.frustumCulled = false;
    this.dropArcLine.visible = false;
    this.scene.add(this.dropArcLine);

    // Pin titik jatuh simulasi aktual (gold-amber) + garis miss distance ke target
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
    this.simImpactGroup.add(makeRingMesh(1.4, 2.4, "#f0b429", 0.9));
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

        // Lampu navigasi ujung sayap (kiri merah, kanan hijau)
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
      if (dx * dx + dy * dy + dz * dz < 1.44) return;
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

  setPlaybackState({ mode, playing, speed }) {
    if (mode) this.playbackMode = mode;
    if (playing !== undefined) this.replayPlaying = Boolean(playing);
    if (speed !== undefined && speed > 0) this.replaySpeed = Number(speed);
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
    } else if (mode === "orbit" && this.hasTelemetry) {
      this.focusAircraft();
    }
  }

  focusAircraft() {
    if (this.hasTelemetry) {
      this.controls.target.copy(this.renderPos);
      this.camera.position.set(
        this.renderPos.x - 45,
        Math.max(25, this.renderPos.y + 30),
        this.renderPos.z + 55
      );
    } else if (this.targetNed) {
      const tp = nedToThree(this.targetNed.n, this.targetNed.e, 0);
      this.controls.target.set(tp.x * 0.5, 20, tp.z * 0.5);
      this.camera.position.set(tp.x * 0.5 + 140, 180, tp.z * 0.5 + 240);
    }
  }

  setMission(missionData) {
    if (!missionData) return;
    this._clearGroup(this.missionGroup);

    const home = missionData.home || (missionData.waypoints && missionData.waypoints[0]);
    if (home && (home.lat_e7 !== 0 || home.lon_e7 !== 0)) {
      this.originLatE7 = home.lat_e7;
      this.originLonE7 = home.lon_e7;
    }

    const rwy = new THREE.Mesh(
      new THREE.PlaneGeometry(75, 10),
      new THREE.MeshStandardMaterial({ color: "#272b33", roughness: 0.92 })
    );
    rwy.rotation.x = -Math.PI / 2;
    rwy.position.set(25, 0.02, 0);
    this.missionGroup.add(rwy);

    const homeLbl = makeTextSprite("HOME", "#98a0ad", 8);
    homeLbl.position.set(0, 9, 0);
    this.missionGroup.add(homeLbl);

    const wps = missionData.waypoints || [];
    const wpPts = [];
    for (const wp of wps) {
      if (wp.seq === 0 || (wp.lat_e7 === 0 && wp.lon_e7 === 0)) continue;
      const ned = degE7ToNED(wp.lat_e7, wp.lon_e7, wp.alt_m, this.originLatE7, this.originLonE7);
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
        new THREE.LineBasicMaterial({ color: "#4b5563", transparent: true, opacity: 0.78 })
      );
      this.missionGroup.add(mLine);
    }
  }

  setTarget(targetData) {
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
    this.targetGroup.position.copy(gPos);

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
      simMissTotal = Math.hypot(dn, de);
      simMissAlong = de;
      simMissCross = dn;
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
      this.simImpactGroup.position.set(impX, 0, impZ);

      this.missLinePositions[0] = tgtX;
      this.missLinePositions[1] = 0.25;
      this.missLinePositions[2] = tgtZ;
      this.missLinePositions[3] = impX;
      this.missLinePositions[4] = 0.25;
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
    this.lastFrameWallMs = 0;
    this.renderSimTimeS = 0;
    this._snapNextPose = true;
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
    const isScrubBack = frame.t_rel_s < this.lastFrameT - 0.35;
    if (isScrubBack) {
      this.trailCount = 0;
      this.trailGeo.setDrawRange(0, 0);
      if (this.dropEvent && frame.t_rel_s < this.dropEvent.tReleaseS) {
        this.payloadMesh.visible = false;
        this.dropArcLine.visible = false;
        this.simImpactGroup.visible = false;
        this.missLine.visible = false;
      }
      this._snapNextPose = true;
    }

    if (this.playbackMode === "live" && this.lastFrameWallMs > 0 && frame.t_rel_s > this.lastFrameT) {
      const dtWall = (nowMs - this.lastFrameWallMs) / 1000;
      if (dtWall > 0.005 && dtWall < 0.6) {
        const instRate = (frame.t_rel_s - this.lastFrameT) / dtWall;
        this.liveSimRate = THREE.MathUtils.clamp(
          this.liveSimRate * 0.8 + instRate * 0.2,
          0.25,
          8.0
        );
      }
    }

    this.lastFrameT = frame.t_rel_s;
    this.lastFrameWallMs = nowMs;
    this.lastSamplePerfMs = nowMs;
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

    nedToThree(acNed.n, acNed.e, acNed.d, this.targetPos);
    nedToThree(frame.vn || 0, frame.ve || 0, frame.vd || 0, this.targetVel);
    nedEulerToThreeQuaternion(frame.roll || 0, frame.pitch || 0, frame.yaw || 0, this.targetQuat);

    if (!this.hasTelemetry || this._snapNextPose || (this.playbackMode === "replay" && !this.replayPlaying)) {
      this.renderPos.copy(this.targetPos);
      this.renderQuat.copy(this.targetQuat);
      this.renderSimTimeS = frame.t_rel_s;
      this._snapNextPose = false;
      this.hasTelemetry = true;
    } else if (Math.abs(frame.t_rel_s - this.renderSimTimeS) > 0.45) {
      this.renderSimTimeS = frame.t_rel_s;
    } else {
      // Gentle phase alignment with authoritative MAVLink clock
      this.renderSimTimeS += (frame.t_rel_s - this.renderSimTimeS) * 0.28;
    }

    this.groundShadowGroup.visible = true;
    this.aircraftStem.visible = true;

    // Panah vektor angin 3D di dekat pesawat
    const wSpd = frame.wind_speed || 0;
    if (wSpd > 0.2) {
      nedToThree(frame.wind_n, frame.wind_e, 0, this._windDir).normalize();
      this.windArrow.setDirection(this._windDir);
      this.windArrow.setLength(Math.min(45, 8 + wSpd * 4.5), 3.8, 2.0);
      this.windArrow.visible = true;
    } else {
      this.windArrow.visible = false;
    }

    // Marker titik lepas & prediksi jatuh dari Lua NAMED_VALUE_FLOAT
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
          0.16,
          -(this.targetNed.n + drp.DRP_IMPN)
        );
        this.predImpactRing.visible = true;
      }
    }

    // Deteksi event pelepasan servo
    const threshold = this.config.payload.releasePwmThreshold || 1700;
    const s8 = frame.servo8_pwm || 1100;
    const isReleasedNow = s8 >= threshold || (drp.DRP_STAT ?? 0) >= 3;
    if (isReleasedNow && !this.dropEvent && frame.alt_agl_m > 2.0) {
      this._triggerDropFromFrame(frame, acNed);
    }
    this.lastServo8 = s8;

    return this.dropEvent;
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

    if (this.hasTelemetry) {
      const isLiveMoving = this._lastFrameSpeed > 0.4 || Math.abs(this._lastFrameVd) > 0.3;
      const activeRate = this.playbackMode === "replay"
        ? (this.replayPlaying ? this.replaySpeed : 0)
        : (isLiveMoving ? this.liveSimRate : 0);

      const ageS = Math.min(0.16, Math.max(0, (nowMs - this.lastSamplePerfMs) / 1000)) * activeRate;
      this._predPos.copy(this.targetPos).addScaledVector(this.targetVel, ageS);

      if (this.renderPos.distanceToSquared(this._predPos) > 6400) {
        this.renderPos.copy(this._predPos);
        this.renderQuat.copy(this.targetQuat);
      } else {
        const alphaPos = 1 - Math.exp(-16 * dt);
        const alphaRot = 1 - Math.exp(-14 * dt);
        this.renderPos.lerp(this._predPos, alphaPos);
        this.renderQuat.slerp(this.targetQuat, alphaRot);
      }

      this.aircraftGroup.position.copy(this.renderPos);
      this.aircraftGroup.quaternion.copy(this.renderQuat);

      // Ground projection shadow marker
      this.groundShadowGroup.position.set(this.renderPos.x, 0.05, this.renderPos.z);
      const shadowScale = THREE.MathUtils.clamp(1.0 + this.renderPos.y * 0.014, 1.0, 2.5);
      this.groundShadowGroup.scale.setScalar(shadowScale);

      // Vertical stem line buffer update in-place
      this.stemPositions[0] = this.renderPos.x;
      this.stemPositions[1] = this.renderPos.y;
      this.stemPositions[2] = this.renderPos.z;
      this.stemPositions[3] = this.renderPos.x;
      this.stemPositions[4] = 0.06;
      this.stemPositions[5] = this.renderPos.z;
      this.stemAttr.needsUpdate = true;

      if (this.windArrow.visible) {
        this.windArrow.position.set(this.renderPos.x, this.renderPos.y + 14, this.renderPos.z);
      }

      this._appendTrailPoint(this.renderPos);

      // Advance continuous drop animation clock at display refresh rate
      this.renderSimTimeS += dt * activeRate;
      this._updateDropVisualsAtTime(this.renderSimTimeS);

      if (this.cameraMode === "chase") {
        const alphaCam = 1 - Math.exp(-7 * dt);
        this._chaseDesired
          .copy(this._chaseOffset)
          .applyQuaternion(this.renderQuat)
          .add(this.renderPos);
        this.controls.target.lerp(this.renderPos, alphaCam);
        this.camera.position.lerp(this._chaseDesired, alphaCam);
      }
    }

    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }
}
