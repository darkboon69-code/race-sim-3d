import * as THREE from 'three';
import { CAMERA_MODE, GATE_COLORS, courseGoalP, courseLapPosition } from '../core/state.js';
import { poseAt, samplePs } from './courseGeometry.js';
import { CameraController } from './cameraHudAudio.js';

const COAT_COLORS = ['#5a3a22', '#3b2616', '#7a4a2a', '#2a1c14', '#8a5a34', '#4a2e1c', '#6b4a38', '#222018'];
const SILK_COLORS = ['#c0392b', '#2e86c1', '#27ae60', '#f1c40f', '#8e44ad', '#e67e22', '#16a085', '#d81b60', '#34495e', '#7f8c8d'];

function hash(str) { let h = 2166136261; for (let i = 0; i < str.length; i += 1) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }

function canvasTex(w, h, draw, { repeat = false, aniso = 4, srgb = true } = {}) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) { t.wrapS = THREE.RepeatWrapping; t.wrapT = THREE.RepeatWrapping; }
  t.anisotropy = aniso;
  return t;
}

function turfTexture() {
  return canvasTex(64, 128, (g, w, h) => {
    g.fillStyle = '#3f9a45'; g.fillRect(0, 0, w, h / 2);
    g.fillStyle = '#48a84e'; g.fillRect(0, h / 2, w, h / 2);
    for (let i = 0; i < 500; i += 1) { g.fillStyle = `rgba(20,70,20,${Math.random() * 0.12})`; g.fillRect(Math.random() * w, Math.random() * h, 1, 2); }
  }, { repeat: true });
}
function dirtTexture() {
  return canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = '#a9835a'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 5000; i += 1) {
      const v = 120 + Math.random() * 80;
      g.fillStyle = `rgba(${v},${v * 0.78},${v * 0.52},${0.25 + Math.random() * 0.4})`;
      g.fillRect(Math.random() * w, Math.random() * h, 1 + Math.random() * 1.5, 1 + Math.random() * 1.5);
    }
  }, { repeat: true });
}
function crowdTexture() {
  return canvasTex(256, 64, (g, w, h) => {
    g.fillStyle = '#4a4f58'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 700; i += 1) { g.fillStyle = `hsl(${Math.random() * 360},45%,${45 + Math.random() * 25}%)`; g.fillRect(Math.random() * w, 4 + Math.random() * (h - 8), 2, 3); }
  }, { repeat: true });
}
/** 半透明ヒートマップ用テクスチャ（横断方向 u=0 内ラチ … 1 外ラチ）。railBias 勾配 + グリーンベルト帯 + 時計/展開の薄い色味 */
export function heatTexture(tb0) {
  const tb = tb0 || {};
  const rail = Number.isFinite(tb.railBias) ? tb.railBias : 0;
  const pace = Number.isFinite(tb.paceBias) ? tb.paceBias : 0;
  const clock = Number.isFinite(tb.clockIndex) ? tb.clockIndex : 0;
  const gbC = Number.isFinite(tb.greenBeltCenter) ? tb.greenBeltCenter : 0.5;
  const gbW = Number.isFinite(tb.greenBeltWidth) ? tb.greenBeltWidth : 0.15;
  const W = 256;
  // 下層→上層の順に over 合成
  const over = (d, r, g, b, a) => {
    const oa = a + d[3] * (1 - a);
    if (oa <= 0) return;
    d[0] = (r * a + d[0] * d[3] * (1 - a)) / oa; d[1] = (g * a + d[1] * d[3] * (1 - a)) / oa; d[2] = (b * a + d[2] * d[3] * (1 - a)) / oa; d[3] = oa;
  };
  return canvasTex(W, 4, (g, w, h) => {
    const img = g.createImageData(w, h);
    const sg = Math.max(0.03, gbW / 2.4);
    for (let x = 0; x < w; x += 1) {
      const u = x / (w - 1);
      const px = [0, 0, 0, 0];
      // 1) 時計（高速=青緑 / タフ=橙茶）＋展開（差し=紫 / 前残り=ティール）の薄い全面色味
      const mc = Math.abs(clock); const mp = Math.abs(pace);
      if (mc + mp > 0.02) {
        const c1 = clock >= 0 ? [70, 170, 255] : [200, 130, 60];
        const c2 = pace >= 0 ? [170, 100, 230] : [60, 200, 190];
        const t = mp / (mc + mp);
        over(px, c1[0] * (1 - t) + c2[0] * t, c1[1] * (1 - t) + c2[1] * t, c1[2] * (1 - t) + c2[2] * t, 0.05 + 0.1 * Math.min(1, Math.max(mc, mp)));
      } else over(px, 200, 210, 220, 0.04);
      // 2) 内外有利度グラデーション（有利=緑 / 不利=赤）
      const adv = -rail * (1 - 2 * u);
      if (Math.abs(adv) > 0.005) over(px, adv >= 0 ? 60 : 235, adv >= 0 ? 220 : 80, adv >= 0 ? 120 : 60, Math.min(1, Math.abs(adv)) * 0.42);
      // 3) グリーンベルト帯（中心・幅）
      const gb = Math.exp(-0.5 * ((u - gbC) / sg) ** 2) * Math.min(1, Math.abs(rail) + 0.35);
      over(px, 250, 215, 50, gb * 0.5);
      for (let y = 0; y < h; y += 1) {
        const i = (y * w + x) * 4;
        img.data[i] = Math.round(px[0]); img.data[i + 1] = Math.round(px[1]); img.data[i + 2] = Math.round(px[2]); img.data[i + 3] = Math.round(Math.min(0.75, px[3]) * 255);
      }
    }
    g.putImageData(img, 0, 0);
  }, { srgb: true });
}
function bibAtlas(horses) {
  const cols = 6; const cell = 64;
  const rows = Math.max(1, Math.ceil(horses.length / cols));
  const tex = canvasTex(cols * cell, rows * cell, (g) => {
    horses.forEach((hh, i) => {
      const x = (i % cols) * cell; const y = Math.floor(i / cols) * cell;
      const bg = hh.capColor || GATE_COLORS[hh.gateNumber] || '#fff';
      g.fillStyle = bg; g.fillRect(x, y, cell, cell);
      g.strokeStyle = '#000'; g.lineWidth = 3; g.strokeRect(x + 1.5, y + 1.5, cell - 3, cell - 3);
      const dark = ['#111111', '#e60012', '#0068b7', '#009944'].includes(bg);
      g.fillStyle = dark ? '#fff' : '#111'; g.font = 'bold 40px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(String(hh.horseNumber), x + cell / 2, y + cell / 2 + 2);
    });
  });
  return { tex, cols, rows };
}

/**
 * @param {HTMLElement} container
 */
export function createSceneManager(container) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(globalThis.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  container.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x9fd0f0);
  scene.fog = new THREE.Fog(0x9fd0f0, 500, 2600);
  const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.5, 4000);
  camera.position.set(0, 300, 300); camera.lookAt(0, 0, 0);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x4a6a40, 1.0));
  const sun = new THREE.DirectionalLight(0xfff2d8, 1.6); sun.position.set(-300, 500, 200); scene.add(sun);

  const camCtl = new CameraController();
  let content = null; // { group, disposables, ... }
  let cameraMode = CAMERA_MODE.OVERHEAD;
  let heatVisible = true;
  let heatOpacity = 0; let heatPrev = 0;
  let targetId = null;
  let disposed = false;
  let snapshot = null;
  const dummy = new THREE.Object3D();
  const mH = new THREE.Matrix4(); const mL = new THREE.Matrix4(); const mI = new THREE.Matrix4();
  const color = new THREE.Color();

  function resize() {
    const w = Math.max(2, container.clientWidth); const h = Math.max(2, container.clientHeight);
    renderer.setPixelRatio(Math.min(globalThis.devicePixelRatio || 1, 2));
    renderer.setSize(w, h, false);
    camera.aspect = w / h; camera.updateProjectionMatrix();
  }

  function disposeContent() {
    if (!content) return;
    scene.remove(content.group);
    content.group.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
      mats.forEach((m) => { for (const v of Object.values(m)) if (v && v.isTexture) v.dispose(); m.dispose(); });
      if (o.isInstancedMesh) o.dispose();
    });
    content = null; snapshot = null;
  }

  function ribbon(course, w0, w1, y, vScale, uScale, mat) {
    const ps = samplePs(course, 4);
    const pos = []; const uv = []; const idx = [];
    ps.forEach((p, i) => {
      const a = poseAt(course, p, w0); const b = poseAt(course, p, w1);
      pos.push(a.x, y, a.z, b.x, y, b.z);
      uv.push(0, p / vScale, uScale, p / vScale);
      if (i < ps.length - 1) { const k = i * 2; idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3); }
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx); g.computeVertexNormals();
    mat.side = THREE.DoubleSide;
    return new THREE.Mesh(g, mat);
  }

  function makeHeat(course, W, tb) {
    const mat = new THREE.MeshBasicMaterial({
      map: heatTexture(tb), transparent: true, opacity: heatOpacity, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    });
    const m = ribbon(course, 0, W, 0.07, 100, 1, mat);
    m.renderOrder = 2; m.visible = heatOpacity > 0.01; m.userData.isHeat = true;
    return m;
  }

  function disposeMesh(m) {
    m.geometry?.dispose();
    const mats = Array.isArray(m.material) ? m.material : [m.material];
    mats.forEach((q) => { if (!q) return; for (const v of Object.values(q)) if (v && v.isTexture) v.dispose(); q.dispose(); });
  }

  function buildCourse(group, replay, biasProfile) {
    const course = replay.meta.course;
    const W = replay.meta.trackWidth || course.trackWidth || 25;
    const surface = replay.meta.surface;
    // 地面
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(6000, 6000), new THREE.MeshLambertMaterial({ color: 0x3d8a45 }));
    ground.rotation.x = -Math.PI / 2; ground.position.y = -0.05; group.add(ground);
    // コース面
    const isTurf = surface !== 'dirt';
    const tex = isTurf ? turfTexture() : dirtTexture();
    if (isTurf) tex.repeat.set(1, 1); else tex.repeat.set(1, 1);
    const surf = ribbon(course, 0, W, 0.03, isTurf ? 40 : 24, isTurf ? 1 : W / 24, new THREE.MeshLambertMaterial({ map: tex }));
    group.add(surf);
    // 外側の芝帯（ダートの時の外周）
    if (!isTurf) {
      const edge = ribbon(course, -6, 0, 0.02, 40, 1, new THREE.MeshLambertMaterial({ map: turfTexture() }));
      const edge2 = ribbon(course, W, W + 8, 0.02, 40, 1, new THREE.MeshLambertMaterial({ map: turfTexture() }));
      group.add(edge, edge2);
    }
    // ヒートマップ（フェードのため opacity で制御）
    const heat = makeHeat(course, W, biasProfile?.trackBias);
    group.add(heat);
    // ラチ（InstancedMesh）
    const step = 6;
    const railSegs = [];
    for (const w of [-0.4, W + 0.4]) {
      for (let p = 0; p < course.lapLength; p += step) {
        const a = poseAt(course, p, w); const b = poseAt(course, p + step, w);
        railSegs.push([a, b]);
      }
    }
    const rail = new THREE.InstancedMesh(new THREE.BoxGeometry(0.12, 0.12, 1), new THREE.MeshLambertMaterial({ color: 0xffffff }), railSegs.length);
    const post = new THREE.InstancedMesh(new THREE.BoxGeometry(0.16, 1.1, 0.16), new THREE.MeshLambertMaterial({ color: 0xdddddd }), railSegs.length);
    railSegs.forEach(([a, b], i) => {
      const len = Math.hypot(b.x - a.x, b.z - a.z);
      dummy.position.set((a.x + b.x) / 2, 1.0, (a.z + b.z) / 2);
      dummy.rotation.set(0, Math.atan2(b.x - a.x, b.z - a.z), 0);
      dummy.scale.set(1, 1, len * 1.01); dummy.updateMatrix(); rail.setMatrixAt(i, dummy.matrix);
      dummy.position.set(a.x, 0.55, a.z); dummy.rotation.set(0, 0, 0); dummy.scale.set(1, 1, 1); dummy.updateMatrix(); post.setMatrixAt(i, dummy.matrix);
    });
    rail.frustumCulled = false; post.frustumCulled = false;
    group.add(rail, post);
    // ハロン棒（200m ごと、内ラチ沿い）
    const pGoal = courseGoalP(course);
    const nPole = Math.floor(course.lapLength / 200);
    const poles = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.15, 0.15, 3.2, 8), new THREE.MeshLambertMaterial({ color: 0xffffff }), nPole);
    for (let k = 0; k < nPole; k += 1) {
      const pp = poseAt(course, pGoal - k * 200 - 200, -1.2);
      dummy.position.set(pp.x, 1.6, pp.z); dummy.rotation.set(0, 0, 0); dummy.scale.set(1, 1, 1); dummy.updateMatrix();
      poles.setMatrixAt(k, dummy.matrix); poles.setColorAt(k, color.set(k % 2 ? '#e60012' : '#ffffff'));
    }
    poles.frustumCulled = false; group.add(poles);
    // ゴール板
    const g = poseAt(course, pGoal, 0); const gi = poseAt(course, pGoal, -1.5); const go = poseAt(course, pGoal, W + 1.5);
    const gMat = new THREE.MeshLambertMaterial({ color: 0xf6f6f6 });
    const gy = Math.atan2(g.hx, g.hz);
    for (const q of [gi, go]) { const m = new THREE.Mesh(new THREE.BoxGeometry(0.35, 5.5, 0.35), gMat); m.position.set(q.x, 2.75, q.z); group.add(m); }
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.6, Math.hypot(go.x - gi.x, go.z - gi.z)), new THREE.MeshLambertMaterial({ color: 0xe60012 }));
    bar.position.set((gi.x + go.x) / 2, 5.3, (gi.z + go.z) / 2); bar.rotation.y = Math.atan2(go.x - gi.x, go.z - gi.z); group.add(bar);
    // ゴールライン
    const gm = poseAt(course, pGoal, W / 2);
    const lineMesh = new THREE.Mesh(new THREE.PlaneGeometry(W, 0.6), new THREE.MeshBasicMaterial({ color: 0xffffff, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }));
    lineMesh.rotation.order = 'YXZ'; lineMesh.rotation.set(-Math.PI / 2, gy, 0);
    lineMesh.position.set(gm.x, 0.05, gm.z); lineMesh.renderOrder = 1;
    group.add(lineMesh);
    // スタンド（ゴール前の外側）
    const stand = poseAt(course, pGoal - 60, W + 38);
    const crowd = crowdTexture(); crowd.repeat.set(8, 1);
    const standGroup = new THREE.Group();
    const sgn = Math.sign(stand.hz * stand.nx - stand.hx * stand.nz) || 1; // 局所+X が外向きか
    for (let i = 0; i < 3; i += 1) {
      const box = new THREE.Mesh(new THREE.BoxGeometry(46 - i * 8, 7, 300 - i * 20), new THREE.MeshLambertMaterial({ map: crowd }));
      box.position.set(sgn * i * 8, 3.5 + i * 7, 0); standGroup.add(box);
    }
    const roof = new THREE.Mesh(new THREE.BoxGeometry(30, 1, 310), new THREE.MeshLambertMaterial({ color: 0xd9d9d9 }));
    roof.position.set(sgn * 14, 27, 0); standGroup.add(roof);
    standGroup.position.set(stand.x, 0, stand.z);
    standGroup.rotation.y = Math.atan2(stand.hx, stand.hz);
    group.add(standGroup);
    return { course, W, goal: poseAt(course, pGoal, 0), pGoal, heat };
  }

  function buildHorses(group, replay) {
    const hs = replay.horses;
    const H = hs.length;
    const mk = (geo, count = H) => {
      const m = new THREE.InstancedMesh(geo, new THREE.MeshLambertMaterial({ color: 0xffffff }), count);
      m.frustumCulled = false; group.add(m); return m;
    };
    const bodyG = new THREE.CapsuleGeometry(0.34, 1.1, 2, 6); bodyG.rotateX(Math.PI / 2);
    const neckG = new THREE.BoxGeometry(0.24, 0.8, 0.3); neckG.translate(0, 0.35, 0);
    const headG = new THREE.BoxGeometry(0.2, 0.22, 0.55); headG.translate(0, 0, 0.22);
    const legG = new THREE.BoxGeometry(0.12, 0.95, 0.12); legG.translate(0, -0.47, 0);
    const jockG = new THREE.BoxGeometry(0.36, 0.55, 0.36);
    const capG = new THREE.SphereGeometry(0.19, 8, 6);
    const parts = {
      body: mk(bodyG), neck: mk(neckG), head: mk(headG), legs: mk(legG, H * 4), jockey: mk(jockG), cap: mk(capG),
    };
    const L = {
      body: new THREE.Matrix4().makeTranslation(0, 1.4, 0),
      neck: new THREE.Matrix4().compose(new THREE.Vector3(0, 1.55, 0.7), new THREE.Quaternion().setFromEuler(new THREE.Euler(0.7, 0, 0)), new THREE.Vector3(1, 1, 1)),
      head: new THREE.Matrix4().compose(new THREE.Vector3(0, 2.15, 1.05), new THREE.Quaternion().setFromEuler(new THREE.Euler(0.55, 0, 0)), new THREE.Vector3(1, 1, 1)),
      jockey: new THREE.Matrix4().compose(new THREE.Vector3(0, 2.0, 0.1), new THREE.Quaternion().setFromEuler(new THREE.Euler(0.8, 0, 0)), new THREE.Vector3(1, 1, 1)),
      cap: new THREE.Matrix4().makeTranslation(0, 2.45, 0.42),
    };
    const hips = [[-0.2, 1.15, 0.6], [0.2, 1.15, 0.6], [-0.2, 1.15, -0.6], [0.2, 1.15, -0.6]];
    hs.forEach((hh, i) => {
      const coat = COAT_COLORS[hash(hh.id + hh.horseName) % COAT_COLORS.length];
      const silk = SILK_COLORS[hash(hh.jockeyName || hh.id) % SILK_COLORS.length];
      const cap = hh.capColor || GATE_COLORS[hh.gateNumber] || '#ffffff';
      for (const k of ['body', 'neck', 'head']) parts[k].setColorAt(i, color.set(coat));
      for (let l = 0; l < 4; l += 1) parts.legs.setColorAt(i * 4 + l, color.set(coat));
      parts.jockey.setColorAt(i, color.set(silk));
      parts.cap.setColorAt(i, color.set(cap));
    });
    // ゼッケン（両面）
    const atlas = bibAtlas(hs);
    const bibMat = new THREE.MeshBasicMaterial({ map: atlas.tex, side: THREE.DoubleSide });
    const bibs = hs.map((hh, i) => {
      const cx = (i % atlas.cols) / atlas.cols; const cy = 1 - (Math.floor(i / atlas.cols) + 1) / atlas.rows;
      const du = 1 / atlas.cols; const dv = 1 / atlas.rows;
      const hw = 0.28;
      const pos = [
        0.37, 1.2, -hw, 0.37, 1.2, hw, 0.37, 1.8, hw, 0.37, 1.8, -hw,
        -0.37, 1.2, hw, -0.37, 1.2, -hw, -0.37, 1.8, -hw, -0.37, 1.8, hw,
      ];
      // +X 側は -Z が視認者の右 → u は -Z 方向へ増加。-X 側は +Z 方向へ増加。
      const u0 = cx; const u1 = cx + du; const v0 = cy; const v1 = cy + dv;
      const uv = [u1, v0, u0, v0, u0, v1, u1, v1, u1, v0, u0, v0, u0, v1, u1, v1];
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      geo.setIndex([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]);
      const m = new THREE.Mesh(geo, bibMat);
      m.matrixAutoUpdate = false; m.frustumCulled = false; group.add(m);
      return m;
    });
    return { parts, L, hips, bibs, phase: new Float32Array(H).map((_, i) => i * 0.7) };
  }

  /** replay を表示用に配列化 */
  function prepareKeyframes(replay) {
    const ids = replay.horses.map((x) => x.id);
    const H = ids.length; const K = replay.keyframes.length;
    const idIndex = new Map(ids.map((id, i) => [id, i]));
    const S = new Float32Array(K * H); const Wd = new Float32Array(K * H); const V = new Float32Array(K * H); const ST = new Float32Array(K * H);
    const anim = new Array(K * H).fill('idle'); const blocked = new Uint8Array(K * H);
    const T = new Float32Array(K);
    const has = new Uint8Array(K * H);
    replay.keyframes.forEach((kf, k) => {
      T[k] = kf.t;
      for (const st of kf.states) {
        const h = idIndex.get(st.id); if (h == null) continue;
        const o = k * H + h;
        S[o] = st.s; Wd[o] = st.w; V[o] = st.v; ST[o] = st.staminaPct; anim[o] = st.animState || 'gallop'; blocked[o] = st.isBlocked ? 1 : 0; has[o] = 1;
      }
    });
    // 欠損は前フレームを引き継ぎ
    for (let k = 1; k < K; k += 1) for (let h = 0; h < H; h += 1) {
      const o = k * H + h;
      if (!has[o]) { const q = o - H; S[o] = S[q]; Wd[o] = Wd[q]; V[o] = V[q]; ST[o] = ST[q]; anim[o] = anim[q]; }
    }
    return { ids, H, K, T, S, W: Wd, V, ST, anim, blocked };
  }

  function loadReplay(replay, { biasProfile, raceInput, targetHorseId } = {}) {
    disposeContent();
    if (!replay || !replay.keyframes?.length) return;
    heatOpacity = heatVisible ? 1 : 0;
    const group = new THREE.Group();
    const env = buildCourse(group, replay, biasProfile);
    const horses = buildHorses(group, replay);
    const kf = prepareKeyframes(replay);
    scene.add(group);
    if (targetHorseId !== undefined) targetId = targetHorseId;
    content = { group, env, horses, kf, replay, duration: kf.T[kf.K - 1] || replay.meta.durationSec || 0, cursor: 0, raceInput };
    resize();
    setTime(0, 0);
  }

  function setTime(t, dtReal = 0.016) {
    if (disposed) return;
    if (!content) { renderer.render(scene, camera); return; }
    const { kf, horses, replay, env } = content;
    const { H, K, T } = kf;
    // ヒートマップのフェード（実時間基準）
    const nowMs = performance.now(); const dtf = Math.min(0.1, Math.max(0, (nowMs - heatPrev) / 1000)); heatPrev = nowMs;
    const goalOp = heatVisible ? 1 : 0;
    if (heatOpacity !== goalOp) {
      heatOpacity += Math.sign(goalOp - heatOpacity) * Math.min(Math.abs(goalOp - heatOpacity), dtf / 0.35);
      const hm = env.heat;
      if (hm) { hm.material.opacity = heatOpacity; hm.visible = heatOpacity > 0.01; }
    }
    const tt = Math.min(Math.max(0, t), content.duration);
    // 二分探索
    let lo = 0; let hi = K - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (T[mid] <= tt) lo = mid; else hi = mid - 1; }
    const k0 = lo; const k1 = Math.min(K - 1, lo + 1);
    const a = k1 > k0 ? (tt - T[k0]) / Math.max(1e-6, T[k1] - T[k0]) : 0;
    const course = env.course;
    const dist = replay.meta.distance;
    const hsnap = [];
    for (let h = 0; h < H; h += 1) {
      const o0 = k0 * H + h; const o1 = k1 * H + h;
      const s = kf.S[o0] + (kf.S[o1] - kf.S[o0]) * a;
      const w = kf.W[o0] + (kf.W[o1] - kf.W[o0]) * a;
      const v = kf.V[o0] + (kf.V[o1] - kf.V[o0]) * a;
      const anim = kf.anim[o0];
      const p = courseLapPosition(course, dist, s);
      const pose = poseAt(course, p, w);
      const moving = anim !== 'idle' && v > 0.5;
      const freq = moving ? 1.6 + v * 0.14 : 0;
      horses.phase[h] += dtReal * freq * Math.PI * 2;
      const ph = horses.phase[h];
      const amp = moving ? Math.min(1, v / 17) : 0;
      const bob = 0.14 * amp * Math.abs(Math.sin(ph));
      const yaw = Math.atan2(pose.hx, pose.hz);
      dummy.position.set(pose.x, bob, pose.z);
      dummy.rotation.set(0.04 * amp * Math.sin(ph * 2), yaw, 0, 'YXZ');
      dummy.scale.set(1, 1, 1); dummy.updateMatrix(); mH.copy(dummy.matrix);
      const P = horses.parts;
      for (const key of ['body', 'neck', 'head', 'jockey', 'cap']) { mI.multiplyMatrices(mH, horses.L[key]); P[key].setMatrixAt(h, mI); }
      for (let l = 0; l < 4; l += 1) {
        const hip = horses.hips[l];
        const front = l < 2;
        const ang = amp * 0.85 * Math.sin(ph + (front ? 0 : Math.PI) + (l % 2) * 0.7);
        dummy.position.set(hip[0], hip[1], hip[2]); dummy.rotation.set(ang, 0, 0, 'XYZ'); dummy.scale.set(1, 1, 1); dummy.updateMatrix();
        mI.multiplyMatrices(mH, dummy.matrix); P.legs.setMatrixAt(h * 4 + l, mI);
      }
      horses.bibs[h].matrix.copy(mH); horses.bibs[h].matrixWorldNeedsUpdate = true; horses.bibs[h].matrixWorld.copy(mH);
      hsnap.push({ id: kf.ids[h], index: h, x: pose.x, y: bob, z: pose.z, hx: pose.hx, hz: pose.hz, s, w, v, bob, stamina: kf.ST[o0], blocked: !!kf.blocked[o0], rank: 0 });
    }
    for (const m of Object.values(horses.parts)) { m.instanceMatrix.needsUpdate = true; }
    const order = [...hsnap].sort((x, y) => y.s - x.s);
    order.forEach((x, i) => { x.rank = i + 1; });
    const leader = order[0];
    snapshot = { t: tt, horses: hsnap, leaderRemaining: dist - leader.s, leaderSpeed: leader.v, avgSpeed: hsnap.reduce((q, x) => q + x.v, 0) / hsnap.length };
    camCtl.update(camera, snapshot, cameraMode, { goal: env.goal, trackWidth: env.W, targetId }, dtReal);
    // カメラと馬群の最短距離（音量減衰用）
    let dmin = Infinity;
    for (const x of hsnap) { const d = Math.hypot(x.x - camera.position.x, x.y - camera.position.y, x.z - camera.position.z); if (d < dmin) dmin = d; }
    snapshot.camDist = dmin;
    snapshot.cameraMode = cameraMode;
    renderer.render(scene, camera);
  }

  return {
    loadReplay,
    setHeatmapVisible(b) {
      heatVisible = !!b; // 実際の表示は setTime 内でフェード
    },
    /** biasProfile が変わった時にヒートマップだけを作り直す */
    setBiasProfile(bp) {
      if (!content) return;
      const old = content.env.heat;
      const fresh = makeHeat(content.env.course, content.env.W, bp?.trackBias);
      content.group.add(fresh);
      if (old) { content.group.remove(old); disposeMesh(old); }
      content.env.heat = fresh;
    },
    /** 現在フレームを描画して JPEG data URL を返す（写真判定スチル用） */
    captureStill(quality = 0.72) {
      try { renderer.render(scene, camera); return renderer.domElement.toDataURL('image/jpeg', quality); } catch { return null; }
    },
    setCameraMode(m) { cameraMode = m; },
    setTargetHorse(id) { targetId = id; },
    setTime,
    getDuration: () => content?.duration || 0,
    getSnapshot: () => snapshot,
    hasReplay: () => !!content,
    resize,
    dispose() {
      disposed = true;
      disposeContent();
      renderer.dispose();
      renderer.forceContextLoss?.();
      renderer.domElement.remove();
    },
  };
}
