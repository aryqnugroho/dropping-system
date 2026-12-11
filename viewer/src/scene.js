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

function makeTextSprite(text, color = "#cbd5e1", scale = 18) {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 96;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "rgba(15, 23, 42, 0.72)";
  ctx.beginPath();
  ctx.roundRect(8, 12, 240, 72, 14);
  ctx.fill();
  ctx.font = "bold 36px Bahnschrift, Segoe UI, sans-serif";
  ctx.fillStyle = color;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, 128, 48);

  const tex = new THREE.CanvasTexture(canvas);
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(scale * 2.2, scale * 0.82, 1);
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

    this.trailPoints = [];
    this.maxTrailPoints = 2500;
    this.dropEvent = null;
    this.lastServo8 = 1100;
    this.lastT = 0;

    this._initScene();
    this._initEnvironment();
    this._initDynamicMarkers();
    this._loadAircraftModel();
    this._animate();
  }

  _initScene() {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color("#0b1220");
    this.scene.fog = new THREE.FogExp2("#0b1220", 0.00045);

    const w = this.container.clientWidth || 1280;
    const h = this.container.clientHeight || 720;
    this.camera = new THREE.PerspectiveCamera(52, w / h, 0.5, 6000);
    this.camera.position.set(420, 180, 260);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(w, h);
    this.renderer.shadowMap.enabled = true;
    this.container.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.target.set(350, 20, 0);

    window.addEventListener("resize", () => this.resize());
  }

  resize() {
    const w = this.container.clientWidth || 1280;
    const h = this.container.clientHeight || 720;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  _initEnvironment() {
    const hemi = new THREE.HemisphereLight("#bae6fd", "#1e293b", 1.15);
    this.scene.add(hemi);

    const sun = new THREE.DirectionalLight("#fffbeb", 1.55);
    sun.position.set(350, 550, -250);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.near = 50;
    sun.shadow.camera.far = 1600;
    const d = 700;
    sun.shadow.camera.left = -d;
    sun.shadow.camera.right = d;
    sun.shadow.camera.top = d;
    sun.shadow.camera.bottom = -d;
    this.scene.add(sun);

    const groundGeo = new THREE.PlaneGeometry(3600, 3600);
    groundGeo.rotateX(-Math.PI / 2);
    const groundMat = new THREE.MeshStandardMaterial({
      color: "#111a2e",
      roughness: 0.95,
      metalness: 0.05
    });
    const ground = new THREE.Mesh(groundGeo, groundMat);
    ground.position.set(250, -0.05, -150);
    ground.receiveShadow = true;
    this.scene.add(ground);

    const grid = new THREE.GridHelper(2400, 60, "#334155", "#1e293b");
    grid.position.set(250, 0, -150);
    this.scene.add(grid);

    // Label arah mata angin di perimeter
    const northLbl = makeTextSprite("N (Utara)", "#38bdf8", 16);
    northLbl.position.set(250, 12, -950);
    this.scene.add(northLbl);

    const eastLbl = makeTextSprite("E (Timur)", "#34d399", 16);
    eastLbl.position.set(1150, 12, -150);
    this.scene.add(eastLbl);

    this.missionGroup = new THREE.Group();
    this.scene.add(this.missionGroup);

    this.targetGroup = new THREE.Group();
    this.scene.add(this.targetGroup);
  }

  _initDynamicMarkers() {
    // Aircraft group (attitude diterapkan di sini)
    this.aircraftGroup = new THREE.Group();
    this.aircraftVisualGroup = new THREE.Group();
    this.aircraftGroup.add(this.aircraftVisualGroup);
    this.scene.add(this.aircraftGroup);

    // Garis proyeksi vertikal pesawat ke tanah
    const dropStemGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, -1, 0)
    ]);
    this.aircraftStem = new THREE.Line(
      dropStemGeo,
      new THREE.LineDashedMaterial({ color: "#475569", dashSize: 3, gapSize: 3 })
    );
    this.scene.add(this.aircraftStem);

    // Jejak lintasan pesawat
    this.trailGeo = new THREE.BufferGeometry();
    this.trailLine = new THREE.Line(
      this.trailGeo,
      new THREE.LineBasicMaterial({ color: "#38bdf8", transparent: true, opacity: 0.9 })
    );
    this.scene.add(this.trailLine);

    // Panah vektor angin 3D
    this.windArrow = new THREE.ArrowHelper(
      new THREE.Vector3(1, 0, 0),
      new THREE.Vector3(0, 70, 0),
      15,
      0x22d3ee,
      4,
      2.2
    );
    this.windArrow.visible = false;
    this.scene.add(this.windArrow);

    // Penanda titik lepas optimal hasil hitung Lua
    this.releaseGroup = new THREE.Group();
    const relMesh = new THREE.Mesh(
      new THREE.OctahedronGeometry(2.6, 0),
      new THREE.MeshStandardMaterial({ color: "#06b6d4", emissive: "#0891b2", emissiveIntensity: 0.7 })
    );
    this.releaseGroup.add(relMesh);
    const relPole = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, -1, 0)]),
      new THREE.LineBasicMaterial({ color: "#06b6d4", transparent: true, opacity: 0.55 })
    );
    this.releasePole = relPole;
    this.releaseGroup.add(relPole);
    this.releaseGroup.visible = false;
    this.scene.add(this.releaseGroup);

    // Cincin prediksi titik jatuh dari Lua (amber)
    this.predImpactRing = makeRingMesh(1.2, 2.2, "#f59e0b", 0.95);
    this.predImpactRing.position.y = 0.15;
    this.predImpactRing.visible = false;
    this.scene.add(this.predImpactRing);

    // Objek paket balok 3D (14.5 x 6.5 x 7.0 cm) saat dijatuhkan
    const p = this.config.payload;
    const boxGeo = new THREE.BoxGeometry(p.length_m, p.height_m, p.width_m);
    const boxMat = new THREE.MeshStandardMaterial({
      color: "#f97316",
      emissive: "#9a3412",
      emissiveIntensity: 0.35,
      roughness: 0.4
    });
    this.payloadMesh = new THREE.Mesh(boxGeo, boxMat);
    this.payloadMesh.castShadow = true;
    const ps = p.visualScale || 8.0;
    this.payloadMesh.scale.setScalar(ps);
    this.payloadMesh.visible = false;
    this.scene.add(this.payloadMesh);

    // Kurva lintasan jatuh paket
    this.dropArcGeo = new THREE.BufferGeometry();
    this.dropArcLine = new THREE.Line(
      this.dropArcGeo,
      new THREE.LineBasicMaterial({ color: "#fb923c", transparent: true, opacity: 0.95 })
    );
    this.dropArcLine.visible = false;
    this.scene.add(this.dropArcLine);

    // Pin titik jatuh simulasi aktual (magenta) + garis miss distance ke target
    this.simImpactGroup = new THREE.Group();
    const impPin = new THREE.Mesh(
      new THREE.CylinderGeometry(0.4, 1.4, 4.5, 16),
      new THREE.MeshStandardMaterial({ color: "#ec4899", emissive: "#be185d", emissiveIntensity: 0.6 })
    );
    impPin.position.y = 2.25;
    this.simImpactGroup.add(impPin);
    this.simImpactGroup.add(makeRingMesh(1.4, 2.5, "#ec4899", 0.9));
    this.simImpactGroup.visible = false;
    this.scene.add(this.simImpactGroup);

    this.missLineGeo = new THREE.BufferGeometry();
    this.missLine = new THREE.Line(
      this.missLineGeo,
      new THREE.LineBasicMaterial({ color: "#f43f5e" })
    );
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
          color: ac.color || "#e2e8f0",
          metalness: 0.25,
          roughness: 0.45
        });
        const mesh = new THREE.Mesh(geometry, mat);
        mesh.castShadow = true;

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
          new THREE.SphereGeometry(0.06, 12, 12),
          new THREE.MeshBasicMaterial({ color: "#ef4444" })
        );
        navL.position.set(-1.01, 0.02, 0.05);
        const navR = new THREE.Mesh(
          new THREE.SphereGeometry(0.06, 12, 12),
          new THREE.MeshBasicMaterial({ color: "#22c55e" })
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
          new THREE.MeshStandardMaterial({ color: "#38bdf8" })
        );
        fallback.rotation.x = -Math.PI / 2;
        this.aircraftVisualGroup.add(fallback);
        this.applyVisualScale();
      }
    );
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
    } else if (mode === "top" && this.targetNed) {
      const tp = nedToThree(this.targetNed.n, this.targetNed.e, 0);
      this.controls.target.set(tp.x * 0.6, 0, tp.z * 0.6);
      this.camera.position.set(tp.x * 0.6, 550, tp.z * 0.6 + 10);
    }
  }

  setMission(missionData) {
    if (!missionData) return;
    while (this.missionGroup.children.length > 0) {
      this.missionGroup.remove(this.missionGroup.children[0]);
    }

    const home = missionData.home || (missionData.waypoints && missionData.waypoints[0]);
    if (home && (home.lat_e7 !== 0 || home.lon_e7 !== 0)) {
      this.originLatE7 = home.lat_e7;
      this.originLonE7 = home.lon_e7;
    }

    // Landasan Home
    const rwy = new THREE.Mesh(
      new THREE.PlaneGeometry(75, 10),
      new THREE.MeshStandardMaterial({ color: "#334155", roughness: 0.9 })
    );
    rwy.rotation.x = -Math.PI / 2;
    rwy.position.set(25, 0.02, 0);
    this.missionGroup.add(rwy);
    const homeLbl = makeTextSprite("HOME", "#94a3b8", 8);
    homeLbl.position.set(0, 10, 0);
    this.missionGroup.add(homeLbl);

    const wps = missionData.waypoints || [];
    const wpPts = [];
    for (const wp of wps) {
      if (wp.seq === 0 || (wp.lat_e7 === 0 && wp.lon_e7 === 0)) continue;
      const ned = degE7ToNED(wp.lat_e7, wp.lon_e7, wp.alt_m, this.originLatE7, this.originLonE7);
      const pos = nedToThree(ned.n, ned.e, ned.d);
      wpPts.push(pos);

      const wpPin = new THREE.Mesh(
        new THREE.SphereGeometry(1.9, 12, 12),
        new THREE.MeshBasicMaterial({ color: "#60a5fa" })
      );
      wpPin.position.copy(pos);
      this.missionGroup.add(wpPin);

      const lbl = makeTextSprite(`WP${wp.seq}`, "#bfdbfe", 7);
      lbl.position.set(pos.x, pos.y + 7, pos.z);
      this.missionGroup.add(lbl);
    }

    if (wpPts.length > 1) {
      const mLine = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(wpPts),
        new THREE.LineBasicMaterial({ color: "#475569", transparent: true, opacity: 0.75 })
      );
      this.missionGroup.add(mLine);
    }
  }

  setTarget(targetData) {
    while (this.targetGroup.children.length > 0) {
      this.targetGroup.remove(this.targetGroup.children[0]);
    }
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

    this.targetGroup.add(makeRingMesh(0.0, 1.0, "#ef4444", 0.95));
    this.targetGroup.add(makeRingMesh(2.8, 3.3, "#f97316", 0.85));
    this.targetGroup.add(makeRingMesh(4.8, 5.3, "#eab308", 0.75));
    this.targetGroup.add(makeRingMesh(9.7, 10.2, "#94a3b8", 0.55));

    const tgtPole = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 62, 0)]),
      new THREE.LineDashedMaterial({ color: "#ef4444", dashSize: 2, gapSize: 2 })
    );
    tgtPole.computeLineDistances();
    this.targetGroup.add(tgtPole);

    const tgtLbl = makeTextSprite("TARGET DROP", "#fca5a5", 10);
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

    const arcPts = sim.trajectory.map((pt) => nedToThree(pt.n, pt.e, pt.d));
    this.dropArcGeo.setFromPoints(arcPts);

    if (this.targetNed) {
      const imp3 = nedToThree(sim.impactN, sim.impactE, 0);
      const tgt3 = nedToThree(this.targetNed.n, this.targetNed.e, 0);
      this.simImpactGroup.position.copy(imp3);
      this.missLineGeo.setFromPoints([
        new THREE.Vector3(tgt3.x, 0.3, tgt3.z),
        new THREE.Vector3(imp3.x, 0.3, imp3.z)
      ]);
    }
  }

  resetFlightVisuals() {
    this.trailPoints = [];
    this.trailGeo.setFromPoints([]);
    this.dropEvent = null;
    this.lastServo8 = 1100;
    this.lastT = 0;
    this.payloadMesh.visible = false;
    this.dropArcLine.visible = false;
    this.simImpactGroup.visible = false;
    this.missLine.visible = false;
    this.predImpactRing.visible = false;
    this.releaseGroup.visible = false;
  }

  updateTelemetry(frame) {
    if (!frame || frame.lat_e7 === 0) return null;

    // Deteksi mundur waktu saat scrub/restart di REPLAY
    if (frame.t_rel_s < this.lastT - 0.5) {
      this.trailPoints = [];
      if (this.dropEvent && frame.t_rel_s < this.dropEvent.tReleaseS) {
        this.payloadMesh.visible = false;
        this.dropArcLine.visible = false;
        this.simImpactGroup.visible = false;
        this.missLine.visible = false;
      }
    }
    this.lastT = frame.t_rel_s;

    const acNed = degE7ToNED(
      frame.lat_e7,
      frame.lon_e7,
      frame.alt_agl_m,
      this.originLatE7,
      this.originLonE7
    );
    const acThree = nedToThree(acNed.n, acNed.e, acNed.d);
    this.aircraftGroup.position.copy(acThree);
    this.aircraftGroup.quaternion.copy(
      nedEulerToThreeQuaternion(frame.roll, frame.pitch, frame.yaw)
    );

    // Stem vertikal ke tanah
    const stemPts = [acThree.clone(), new THREE.Vector3(acThree.x, 0, acThree.z)];
    this.aircraftStem.geometry.setFromPoints(stemPts);
    this.aircraftStem.computeLineDistances();

    // Jejak lintasan
    const lastPt = this.trailPoints[this.trailPoints.length - 1];
    if (!lastPt || lastPt.distanceToSquared(acThree) > 0.6) {
      this.trailPoints.push(acThree.clone());
      if (this.trailPoints.length > this.maxTrailPoints) {
        this.trailPoints.shift();
      }
      this.trailGeo.setFromPoints(this.trailPoints);
    }

    // Panah angin 3D di dekat pesawat
    const wSpd = frame.wind_speed || 0;
    if (wSpd > 0.2) {
      const wDirVec = nedToThree(frame.wind_n, frame.wind_e, 0).normalize();
      this.windArrow.position.set(acThree.x, acThree.y + 16, acThree.z);
      this.windArrow.setDirection(wDirVec);
      this.windArrow.setLength(Math.min(45, 8 + wSpd * 4.5), 4.5, 2.4);
      this.windArrow.visible = true;
    } else {
      this.windArrow.visible = false;
    }

    // Marker titik lepas & prediksi jatuh dari Lua NAMED_VALUE_FLOAT
    const drp = frame.drop || {};
    if (this.targetNed && drp.DRP_OFFN !== undefined && drp.DRP_OFFE !== undefined && (drp.DRP_STAT ?? 0) >= 1) {
      const relPos = nedToThree(
        this.targetNed.n - drp.DRP_OFFN,
        this.targetNed.e - drp.DRP_OFFE,
        acNed.d
      );
      this.releaseGroup.position.copy(relPos);
      this.releasePole.geometry.setFromPoints([
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(0, -relPos.y, 0)
      ]);
      this.releaseGroup.visible = true;

      if (drp.DRP_IMPN !== undefined && drp.DRP_IMPE !== undefined) {
        const impPos = nedToThree(
          this.targetNed.n + drp.DRP_IMPN,
          this.targetNed.e + drp.DRP_IMPE,
          0
        );
        this.predImpactRing.position.set(impPos.x, 0.18, impPos.z);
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

    // Animasi paket jatuh berdasar waktu sejak rilis (sinkron untuk LIVE dan REPLAY seek!)
    if (this.dropEvent && frame.t_rel_s >= this.dropEvent.tReleaseS) {
      const elapsed = frame.t_rel_s - this.dropEvent.tReleaseS;
      const sample = sampleDropTrajectory(this.dropEvent.sim, elapsed);
      if (sample) {
        const boxPos = nedToThree(sample.n, sample.e, sample.d);
        this.payloadMesh.position.set(boxPos.x, Math.max(0.25, boxPos.y), boxPos.z);
        if (elapsed < this.dropEvent.sim.tFall) {
          this.payloadMesh.rotation.set(elapsed * 2.1, elapsed * 1.4, elapsed * 0.9);
        } else {
          this.payloadMesh.rotation.set(0, 0, 0);
        }
        this.payloadMesh.visible = true;
        this.dropArcLine.visible = true;
        this.simImpactGroup.visible = elapsed >= this.dropEvent.sim.tFall * 0.95;
        this.missLine.visible = this.simImpactGroup.visible && Boolean(this.targetNed);
      }
    }

    // Kamera chase mengikuti pesawat
    if (this.cameraMode === "chase") {
      const back = new THREE.Vector3(0, 14, 38).applyQuaternion(this.aircraftGroup.quaternion);
      this.controls.target.copy(acThree);
      this.camera.position.lerp(acThree.clone().add(back), 0.15);
    }

    return this.dropEvent;
  }

  _animate() {
    requestAnimationFrame(() => this._animate());
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }
}
