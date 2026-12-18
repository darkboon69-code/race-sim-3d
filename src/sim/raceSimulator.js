/**
 * src/sim/raceSimulator.js — レース物理 & 2パス・モンテカルロ（Pure JS, DOM/Three.js 非依存）
 *
 * 固定 Δt=0.1s・6段階（START→POSITIONING→CRUISE→CORNER_MOVE→SPURT→FINISH）。
 * 係数は MODEL_CONSTANTS.physics を参照。モデル内部のチューニング値のみ TUNE に集約。
 */
import {
  MODEL_CONSTANTS,
  PHASE,
  ANIM_STATE,
  REPLAY_PATTERN,
  COMMENTARY_TYPE,
  CAMERA_MODE,
  GATE_COLORS,
  createRaceReplay,
  courseLapPosition,
} from '../core/state.js';
import { resolveCourse } from './coursePresets.js';

const PH = MODEL_CONSTANTS.physics;
const KEYFRAME_INTERVAL = 0.2;
const LENGTH_M = 2.4; // 1馬身

/** モデル内部チューニング（仕様係数ではない定数） */
const TUNE = {
  abilityCompress: 0.3, // 頭数平均からの能力差の圧縮率（接戦化）
  speedScale: 0.982,
  dirtFactor: 0.975,
  cruiseBase: 1.0,
  cruiseAff: 0.003, // 脚質による巡航速度差（逃げ+ / 追込−）
  formSigma: 0.035, // 当日の調子ブレ
  stamSigma: 0.12,
  capScale: 1.0,
  capStamina: 0.35,
  kickBase: 0.04,
  kickScale: 0.06,
  spurtCapBase: 380,
  spurtCapKick: 200,
  spurtErrSigma: 0.12,
  tiredFactor: 0.9,
  laneNoiseSigma: 1.6,
  laneNoiseTau: 3.0,
  maxLatSpeed: 1.6,
  bodyW: 1.3, // 馬の横幅（反発・前詰まり判定）
};

// ───────────────────────────────────────────────────────────────
// PRNG
// ───────────────────────────────────────────────────────────────
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function rng() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clampN = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);
const num = (x, d) => (Number.isFinite(x) ? x : d);

// ───────────────────────────────────────────────────────────────
// 準備（静的設定）
// ───────────────────────────────────────────────────────────────
function prepare(raceInput, biasProfile, biasEnabled) {
  const meta = raceInput.raceMeta || {};
  const D = num(meta.distance, 1600);
  const { courseId, course } = resolveCourse(meta.venue, meta.surface, D);
  const tbSrc = (biasProfile && biasProfile.trackBias) || {};
  const bias = biasEnabled
    ? {
        rail: clampN(num(tbSrc.railBias, 0), -1, 1),
        pace: clampN(num(tbSrc.paceBias, 0), -1, 1),
        clock: clampN(num(tbSrc.clockIndex, 0), -1, 1),
        gbOn: true,
        gbCenter: clampN(num(tbSrc.greenBeltCenter, 0.5), 0, 1),
        gbSigma: clampN(num(tbSrc.greenBeltWidth, 0.15), 0.02, 1),
      }
    : { rail: 0, pace: 0, clock: 0, gbOn: false, gbCenter: 0.5, gbSigma: 0.15 };
  // GB項の振れ幅は rail 項の振れ幅の 1/2 以下
  bias.gbAmp = Math.min(PH.greenBeltDragCoef, 0.5 * PH.railDragCoef * Math.abs(bias.rail));
  let cs = 0;
  for (let k = 0; k < 101; k += 1) cs += cDragRaw(k / 100, { ...bias, cMean: 1 });
  bias.cMean = cs / 101;

  const horsesIn = raceInput.horses || [];
  const n = horsesIn.length;
  let meanV = 0;
  for (const h of horsesIn) meanV += num(h.physicsParams?.baseSpeed, 16.5);
  meanV = n ? meanV / n : 16.5;

  const spacing = Math.min(1.7, (course.trackWidth - 3) / Math.max(1, n));
  const startSpan = spacing * n;
  const w0 = (course.trackWidth - startSpan) > 4 ? 1.5 : 1.2;

  const surfaceFactor = meta.surface === 'dirt' ? TUNE.dirtFactor : 1;
  const horses = horsesIn.map((h, idx) => {
    const pp = h.physicsParams || {};
    const M = biasEnabled ? clampN(num(pp.jockeyMomentum, 0), -1, 1) : 0;
    const aff = clampN(num(pp.paceAffinity, 0), -1, 1);
    const vBase = meanV + TUNE.abilityCompress * (num(pp.baseSpeed, 16.5) - meanV);
    let uBase = clampN(num(pp.preferredLane, 0.2), 0.02, 0.98);
    if (biasEnabled && M > 0) {
      // 騎手モメンタム：グリーンベルト選択・外有利/内有利への進路取り
      if (bias.gbOn) uBase += (bias.gbCenter - uBase) * 0.55 * M;
      uBase += 0.3 * M * bias.rail;
    }
    uBase = clampN(uBase, 0.03, 0.97);
    return {
      idx,
      id: h.horseId,
      number: h.horseNumber,
      gate: h.gateNumber,
      name: h.horseName || h.horseId,
      jockey: h.jockeyName || '',
      M,
      aff,
      vEff: vBase * (1 + PH.clockSpeedCoef * bias.clock) * TUNE.speedScale * surfaceFactor,
      stamina: clampN(num(pp.stamina, 0.5), 0, 1),
      kick: clampN(num(pp.closingKick, 0.5), 0, 1),
      gate0: clampN(num(pp.gateSkill, 0.5), 0, 1),
      guts: clampN(num(pp.guts, 0.5), 0, 1),
      accel: Math.max(0.3, num(pp.acceleration, 1.0)),
      uBase,
      startW: w0 + (idx + 0.5) * spacing,
      reaction: PH.reactionBaseSec * (1 - PH.jockeyReactionCoef * M),
    };
  });
  return { meta, D, courseId, course, bias, horses, nominalT: D / 16.5 };
}

function cDragRaw(u, bias) {
  let c = 1 + PH.railDragCoef * bias.rail * (0.5 - u);
  if (bias.gbOn) {
    const d = u - bias.gbCenter;
    c -= bias.gbAmp * Math.exp(-(d * d) / (2 * bias.gbSigma * bias.gbSigma));
  }
  return c;
}
/** レーン平均が1.0になるよう正規化（バイアスは速度の再配分であり全体加速ではない） */
function cDrag(u, bias) {
  return cDragRaw(u, bias) / bias.cMean;
}

// ───────────────────────────────────────────────────────────────
// 着差表記
// ───────────────────────────────────────────────────────────────
export function marginString(lengths) {
  if (!(lengths >= 0)) return '';
  if (lengths < 0.1) return 'ハナ';
  if (lengths < 0.2) return 'アタマ';
  if (lengths < 0.4) return 'クビ';
  if (lengths < 0.75) return '1/2';
  if (lengths >= 10) return '大差';
  const r = Math.round(lengths * 2) / 2;
  if (r < 1) return '1/2';
  return Number.isInteger(r) ? String(r) : `${Math.floor(r)} 1/2`;
}

const r2 = (x) => Math.round(x * 100) / 100;
const r3 = (x) => Math.round(x * 1000) / 1000;

// ───────────────────────────────────────────────────────────────
// 1レース本体
// ───────────────────────────────────────────────────────────────
function runRace(cfg, seed, record, pattern, trialIndex, biasEnabled) {
  const { D, course, bias, horses: HC } = cfg;
  const dt = PH.dt;
  const rng = mulberry32(seed);
  let spare = null;
  const gauss = () => {
    if (spare !== null) { const v = spare; spare = null; return v; }
    let u = 0;
    while (u < 1e-12) u = rng();
    const v = rng();
    const m = Math.sqrt(-2 * Math.log(u));
    spare = m * Math.sin(2 * Math.PI * v);
    return m * Math.cos(2 * Math.PI * v);
  };

  const N = HC.length;
  const W = course.trackWidth;
  const H = new Array(N);
  for (let i = 0; i < N; i += 1) {
    const c = HC[i];
    const form = 1 + TUNE.formSigma * gauss();
    const stamNoise = 1 + TUNE.stamSigma * gauss();
    const startDelay = 0.15 + (1 - c.gate0) * 0.5 + rng() * 0.25;
    const err = clampN(gauss() * TUNE.spurtErrSigma * (1 - PH.jockeySpurtErrCoef * c.M), -0.45, 0.45);
    const vEff = c.vEff * form;
    const tcap = cfg.nominalT * TUNE.capScale * (1 + TUNE.capStamina * (c.stamina - 0.5)) * stamNoise;
    const kfront = 1 + PH.frontLoadCoef * bias.pace * Math.max(0, c.aff);
    const kclose = 1 + PH.closeCoef * bias.pace * Math.max(0, -c.aff);
    const kickGain = (TUNE.kickBase + TUNE.kickScale * c.kick) * kclose;
    H[i] = {
      c, s: 0, w: c.startW, v: 0, S: 1, ns: 0, nw: 0, nv: 0,
      vEff, vref: vEff * TUNE.cruiseBase, tcap, kfront, kickGain, err,
      vSpurt: vEff * (1 + kickGain),
      spurtDrain: (((vEff * (1 + kickGain)) / (vEff * TUNE.cruiseBase)) ** 3 * kfront) / tcap,
      startDelay, started: false, spurting: false, spurtAt: -1,
      noise: 0, avoid: 0, avoidUntil: -1, blockedT: 0, blocked: false,
      fin: false, finT: 0, finV: 0, phase: PHASE.START, anim: ANIM_STATE.IDLE, rank: 0, dueled: false,
      prevRank: 0,
    };
  }

  const cornerEnd1 = Math.PI * course.cornerRadius;
  const cornerStart2 = cornerEnd1 + course.straightLength;
  const cornerEnd2 = cornerStart2 + cornerEnd1;
  const maxT = D / 8 + 30;
  const keyframes = record ? [] : null;
  const events = record ? [] : null;
  const lapMarks = []; // 200m ごとの先頭通過時刻
  let nextMark = 200;
  let maxS = 0;
  let finCount = 0;
  let lastFinT = 0;
  const finishRows = [];
  const cornerEntryRem = Math.min(course.homeStretchToGoal + Math.PI * course.cornerRadius + 100, D - 260);
  const cornerMoveRem = Math.max(cornerEntryRem, 0);

  // 実況用状態
  const ev = {
    started: false, leader: -1, lastLeadT: -9, pace: false, turn3: false, straight: false,
    blockedN: 0, spurtN: 0, duel: false, finish: false, moveN: 0, lastMoveT: -9,
  };
  const pushEvent = (t, dist, type, ids, priority, cam, text) => {
    events.push({ t: r3(t), distRemaining: r2(Math.max(0, dist)), type, horseIds: ids, priority, cameraHint: cam, text });
  };

  const snapshot = (t) => {
    const states = new Array(N);
    for (let i = 0; i < N; i += 1) {
      const h = H[i];
      states[i] = {
        id: h.c.id, s: r2(h.s), w: r2(h.w), v: r2(h.v), staminaPct: r2(clampN(h.S, 0, 1) * 100),
        phase: h.phase, animState: h.anim, isBlocked: h.blocked,
      };
    }
    keyframes.push({ t: r3(t), states });
  };
  if (record) snapshot(0);

  let step = 0;
  const maxSteps = Math.ceil(maxT / dt);
  while (step < maxSteps) {
    const t = step * dt;
    const tn = (step + 1) * dt;
    // ── Phase A: 近傍評価と目標値算出（旧状態のみ参照）
    for (let i = 0; i < N; i += 1) {
      const h = H[i];
      if (h.fin) continue;
      const c = h.c;
      const rem = D - h.s;
      if (!h.started) {
        if (t >= h.startDelay) h.started = true;
        else { h.ns = h.s; h.nw = h.w; h.nv = 0; h.phase = PHASE.START; h.anim = ANIM_STATE.IDLE; h.blocked = false; continue; }
      }

      // 近傍走査
      let aheadGap = 1e9; let aheadV = 0; let slip = false; let duel = false; let push = 0;
      for (let j = 0; j < N; j += 1) {
        if (j === i) continue;
        const o = H[j];
        if (o.fin) continue;
        const dS = o.s - h.s;
        if (dS > 30 || dS < -30) continue;
        const dW = o.w - h.w;
        const aW = dW < 0 ? -dW : dW;
        if (dS > 0) {
          if (aW < TUNE.bodyW && dS < aheadGap) { aheadGap = dS; aheadV = o.v; }
          if (dS < 10 && aW < 2.4) slip = true;
        }
        const aS = dS < 0 ? -dS : dS;
        if (aS < 2.5 && aW < TUNE.bodyW) {
          const dir = h.w > o.w || (h.w === o.w && i > j) ? 1 : -1;
          push += dir * (TUNE.bodyW - aW);
        }
        if (h.spurting && aS < 1.2 && aW > 0.7 && aW < 2.6) duel = true;
      }

      // 位置・区間
      const p = courseLapPosition(course, D, h.s);
      const isCorner = p < cornerEnd1 || (p >= cornerStart2 && p < cornerEnd2);

      // フェーズ判定
      let phase;
      if (rem <= 60) phase = PHASE.FINISH;
      else if (h.spurting) phase = PHASE.SPURT;
      else if (h.s < 60) phase = PHASE.START;
      else if (h.s < 260) phase = PHASE.POSITIONING;
      else if (rem <= cornerMoveRem) phase = PHASE.CORNER_MOVE;
      else phase = PHASE.CRUISE;

      // 仕掛け判定（最適仕掛け地点を逆算 + 騎手誤差）
      if (!h.spurting && h.s >= 260) {
        const dr = h.spurtDrain;
        let remStar = (Math.max(h.S, 0) / dr) * h.vSpurt;
        const cap = TUNE.spurtCapBase + TUNE.spurtCapKick * c.kick + 280 * Math.max(0, -c.aff);
        remStar = clampN(remStar, 120, cap) * (1 + h.err);
        if (rem <= remStar) { h.spurting = true; h.spurtAt = h.s; phase = rem <= 60 ? PHASE.FINISH : PHASE.SPURT; }
      }
      h.phase = phase;

      // 目標速度
      const aff = c.aff;
      const front = aff > 0 ? aff : 0;
      const back = aff < 0 ? -aff : 0;
      const paceFrac = TUNE.cruiseBase + TUNE.cruiseAff * aff;
      let vt;
      switch (phase) {
        case PHASE.START: vt = h.vEff * (paceFrac + 0.02); break;
        case PHASE.POSITIONING: vt = h.vEff * (paceFrac + 0.015 * front - 0.008 * back); break;
        case PHASE.CORNER_MOVE: vt = h.vEff * (paceFrac + 0.01 + 0.015 * back); break;
        case PHASE.SPURT:
        case PHASE.FINISH: vt = h.vSpurt; break;
        default: vt = h.vEff * paceFrac;
      }
      const u = clampN(h.w / W, 0, 1);
      vt /= cDrag(u, bias); // レーン別走行抵抗
      if (duel) { vt *= 1 + 0.03 * (c.guts - 0.5); h.dueled = true; }
      if (h.S <= 0) vt = Math.min(vt, h.vEff * TUNE.tiredFactor);

      // 前詰まり・回避
      let blocked = false;
      if (aheadGap < 2.5) {
        const vcap = aheadV + 0.8 * (aheadGap - 1.2);
        if (vt > vcap + 0.05) { blocked = true; vt = Math.max(vcap, 0); }
      }
      if (blocked) h.blockedT += dt; else h.blockedT = Math.max(0, h.blockedT - dt * 2);
      h.blocked = blocked;
      if (blocked && h.blockedT >= c.reaction && t >= h.avoidUntil) {
        // 外/内の空きを評価
        const side = outFree(H, i, W) ? 1 : inFree(H, i) ? -1 : 0;
        h.avoid = side * 1.9;
        h.avoidUntil = t + 1.5;
        h.blockedT = 0;
      } else if (t > h.avoidUntil) h.avoid = 0;

      // 加減速
      const lim = phase === PHASE.START ? 5.0 * c.accel : 1.5 * c.accel + 0.5;
      let v = h.v;
      if (vt > v) v = Math.min(vt, v + lim * dt);
      else v = Math.max(vt, v - 3.0 * dt);

      // 横位置目標
      let uT = c.uBase;
      if (phase === PHASE.POSITIONING || phase === PHASE.CRUISE) uT = c.uBase * (1 - 0.4 * front);
      else if (phase === PHASE.CORNER_MOVE) uT = c.uBase * (1 - 0.4 * front) + 0.05 * back;
      else if (phase === PHASE.SPURT || phase === PHASE.FINISH) uT = c.uBase + 0.06 + 0.05 * back;
      uT = clampN(uT, 0.03, 0.97);
      // 進路選択ノイズ（OU）
      const sig = TUNE.laneNoiseSigma * (1 - PH.jockeyLaneNoiseCoef * c.M);
      h.noise += (-h.noise / TUNE.laneNoiseTau) * dt + sig * Math.sqrt(dt) * gauss();
      const wT = clampN(uT * W + h.noise + h.avoid, 0.8, W - 0.8);
      let lat = (wT - h.w) * 1.2 + push * 1.5;
      lat = clampN(lat, -TUNE.maxLatSpeed, TUNE.maxLatSpeed);
      const nw = clampN(h.w + lat * dt, 0.5, W - 0.5);

      // 距離ロス R/(R+w)
      const ground = isCorner ? course.cornerRadius / (course.cornerRadius + h.w) : 1;
      const ns = h.s + v * ground * dt;

      // スタミナ消費
      const rel = v / h.vref;
      let drain = (dt / h.tcap) * rel * rel * rel * h.kfront;
      if (slip && phase !== PHASE.SPURT && phase !== PHASE.FINISH) drain *= 1 - PH.slipstreamReduction;
      if (duel) drain *= 1.05;
      h.S = Math.max(0, h.S - drain);

      h.nv = v; h.nw = nw; h.ns = ns;
    }

    // ── Phase B: コミット
    for (let i = 0; i < N; i += 1) {
      const h = H[i];
      if (h.fin) {
        // 流し
        h.v = Math.max(8, h.v - 1.5 * dt);
        h.s += h.v * dt;
        h.anim = ANIM_STATE.EASE;
        h.phase = PHASE.FINISH;
        continue;
      }
      const prevS = h.s;
      h.s = h.ns; h.w = h.nw; h.v = h.nv;
      if (h.started) {
        if (h.phase === PHASE.SPURT || h.phase === PHASE.FINISH) h.anim = ANIM_STATE.SPRINT;
        else if (h.v < 8) h.anim = ANIM_STATE.TROT;
        else if (h.v < 13) h.anim = ANIM_STATE.CANTER;
        else h.anim = ANIM_STATE.GALLOP;
      }
      if (h.s >= D) {
        const frac = (D - prevS) / (h.s - prevS);
        h.finT = r3(t + frac * dt);
        h.finV = h.v;
        h.fin = true;
        finCount += 1;
        lastFinT = Math.max(lastFinT, h.finT);
        finishRows.push(h);
        h.phase = PHASE.FINISH;
        h.anim = ANIM_STATE.EASE;
      }
    }
    // 先頭のラップ通過
    let newMax = maxS;
    let leaderIdx = -1;
    for (let i = 0; i < N; i += 1) { if (H[i].s > newMax) { newMax = H[i].s; leaderIdx = i; } }
    while (nextMark <= D && newMax >= nextMark) {
      lapMarks.push(r3(t + ((nextMark - maxS) / Math.max(newMax - maxS, 1e-9)) * dt));
      nextMark += 200;
    }
    if (leaderIdx >= 0) maxS = newMax;

    if (record) {
      recordEvents(tn);
      if ((step + 1) % 2 === 0) snapshot(tn);
    }
    step += 1;
    if (finCount === N && (!record || tn >= lastFinT + 3)) break;
  }

  // 未着順馬（上限到達時の保険）
  for (let i = 0; i < N; i += 1) {
    const h = H[i];
    if (!h.fin) { h.finT = r3(step * dt + (D - h.s) / Math.max(h.v, 5)); h.finV = Math.max(h.v, 5); h.fin = true; finishRows.push(h); }
  }
  finishRows.sort((a, b) => a.finT - b.finT || a.c.number - b.c.number);
  const finishOrder = finishRows.map((h, k) => ({ id: h.c.id, rank: k + 1, time: h.finT }));
  if (!record) return { finishOrder, replay: null };

  // ── Replay 組み立て
  const margins = finishRows.map((h, k) => {
    if (k === 0) return '';
    const gapM = (h.finT - finishRows[k - 1].finT) * h.finV;
    return marginString(gapM / LENGTH_M);
  });
  if (keyframes[keyframes.length - 1].t < r3(step * dt)) snapshot(step * dt);
  const lapTimes = [];
  const winnerT = finishRows[0].finT;
  const marks = lapMarks.slice();
  if (D % 200 !== 0 || marks.length === 0) marks.push(winnerT);
  else marks[marks.length - 1] = Math.min(marks[marks.length - 1], winnerT);
  for (let k = 0; k < marks.length; k += 1) lapTimes.push(r3(marks[k] - (k ? marks[k - 1] : 0)));

  const replay = createRaceReplay({
    meta: {
      pattern: pattern || REPLAY_PATTERN.MOST_LIKELY,
      seed: seed >>> 0,
      trialIndex: trialIndex ?? 0,
      biasEnabled,
      courseId: cfg.courseId,
      surface: cfg.meta.surface,
      distance: D,
      trackWidth: W,
      dt,
      keyframeInterval: KEYFRAME_INTERVAL,
      durationSec: keyframes[keyframes.length - 1].t,
      course: { ...course },
      finishOrder: finishRows.map((h, k) => ({ id: h.c.id, rank: k + 1, time: h.finT, margin: margins[k] })),
      lapTimes,
    },
  });
  replay.horses = HC.map((c) => ({
    id: c.id, horseNumber: c.number, gateNumber: c.gate, horseName: c.name, jockeyName: c.jockey,
    capColor: GATE_COLORS[c.gate] || '#ffffff',
  }));
  replay.keyframes = keyframes;
  events.sort((a, b) => a.t - b.t);
  replay.commentaryEvents = events;
  return { finishOrder, replay };

  // ── 実況イベント生成（記録時のみ・乱数非消費）
  function nameOf(i) { return H[i].c.name; }
  function recordEvents(tn2) {
    // スタート
    if (!ev.started) {
      let any = false;
      for (let i = 0; i < N; i += 1) if (H[i].started) any = true;
      if (any) { ev.started = true; pushEvent(tn2, D, COMMENTARY_TYPE.START, [], 3, CAMERA_MODE.OVERHEAD, 'ゲートが開いた！各馬一斉にスタートしました'); }
    }
    let li = 0;
    for (let i = 1; i < N; i += 1) if (H[i].s > H[li].s) li = i;
    const lead = H[li];
    const rem = D - lead.s;
    const markDist = D >= 1200 ? 600 : 400;
    if (!ev.pace && lead.s >= markDist && lapMarks.length >= markDist / 200) {
      ev.pace = true;
      const mark = lapMarks[markDist / 200 - 1];
      pushEvent(tn2, rem, COMMENTARY_TYPE.PACE_CALL, [lead.c.id], 2, CAMERA_MODE.LEADER, `${nameOf(li)}が先頭、前半${markDist}mの通過は${mark.toFixed(1)}秒`);
    }
    if (ev.leader !== li && lead.s > 150 && tn2 - ev.lastLeadT >= 2.0) {
      if (ev.leader !== -1) pushEvent(tn2, rem, COMMENTARY_TYPE.LEAD_CHANGE, [lead.c.id], 3, CAMERA_MODE.LEADER, `${nameOf(li)}が先頭に立ちました`);
      ev.leader = li; ev.lastLeadT = tn2;
    } else if (ev.leader === -1 && lead.s > 150) { ev.leader = li; ev.lastLeadT = tn2; }
    if (!ev.turn3 && rem <= course.homeStretchToGoal + Math.PI * course.cornerRadius) {
      ev.turn3 = true;
      pushEvent(tn2, rem, COMMENTARY_TYPE.CORNER, [lead.c.id], 2, CAMERA_MODE.OVERHEAD, `3コーナーから4コーナーへ、先頭は${nameOf(li)}`);
    }
    if (!ev.straight && rem <= course.homeStretchToGoal) {
      ev.straight = true;
      pushEvent(tn2, rem, COMMENTARY_TYPE.CORNER, [lead.c.id], 4, CAMERA_MODE.LEADER, `直線に向いた！先頭は${nameOf(li)}、後続も追い上げる`);
    }
    for (let i = 0; i < N; i += 1) {
      const h = H[i];
      if (h.fin) continue;
      if (h.spurting && !h.spurtLogged) {
        h.spurtLogged = true;
        if (ev.spurtN < 3) { ev.spurtN += 1; pushEvent(tn2, D - h.s, COMMENTARY_TYPE.SPURT, [h.c.id], 3, CAMERA_MODE.FAVORITE, `${nameOf(i)}、ここでスパート開始！`); }
      }
      if (h.blocked && h.blockedT >= h.c.reaction * 0.99 && D - h.s < 700 && D - h.s > 80 && !h.blockLogged && ev.blockedN < 3) {
        h.blockLogged = true; ev.blockedN += 1;
        pushEvent(tn2, D - h.s, COMMENTARY_TYPE.BLOCKED, [h.c.id], 3, CAMERA_MODE.JOCKEY_POV, `${nameOf(i)}、前が壁になって進路を探します`);
      }
    }
    // 順位変動（2秒ごと）
    if (Math.abs(tn2 / 2 - Math.round(tn2 / 2)) < 1e-6) {
      const order = H.map((h, i) => i).sort((a, b) => H[b].s - H[a].s);
      order.forEach((hi, k) => { H[hi].rank = k + 1; });
      for (let i = 0; i < N; i += 1) {
        const h = H[i];
        if (h.prevRank && h.prevRank - h.rank >= 3 && D - h.s < 900 && D - h.s > 100 && ev.moveN < 4 && tn2 - ev.lastMoveT > 3) {
          ev.moveN += 1; ev.lastMoveT = tn2;
          pushEvent(tn2, D - h.s, COMMENTARY_TYPE.MOVE_UP, [h.c.id], 3, CAMERA_MODE.FAVORITE, `${nameOf(i)}、一気に位置を上げてきた`);
        }
        h.prevRank = h.rank;
      }
    }
    if (!ev.duel && rem <= 250 && rem > 30) {
      let second = -1;
      for (let i = 0; i < N; i += 1) if (i !== li && (second < 0 || H[i].s > H[second].s)) second = i;
      if (second >= 0 && lead.s - H[second].s < 1.0) {
        ev.duel = true;
        pushEvent(tn2, rem, COMMENTARY_TYPE.DUEL, [lead.c.id, H[second].c.id], 4, CAMERA_MODE.PHOTO_FINISH, `${nameOf(li)}と${nameOf(second)}、並んで叩き合い！`);
      }
    }
    if (!ev.finish && finCount > 0) {
      ev.finish = true;
      const w = finishRows[0];
      pushEvent(w.finT, 0, COMMENTARY_TYPE.FINISH, [w.c.id], 5, CAMERA_MODE.PHOTO_FINISH, `${w.c.name}、ゴールイン！`);
    }
    if (ev.finish && !ev.photo && finCount >= 2) {
      ev.photo = true;
      const a = finishRows[0]; const b = finishRows[1];
      const lens = ((b.finT - a.finT) * b.finV) / LENGTH_M;
      if (lens < 0.2) pushEvent(b.finT, 0, COMMENTARY_TYPE.PHOTO, [a.c.id, b.c.id], 5, CAMERA_MODE.PHOTO_FINISH, `写真判定！${marginString(lens)}差の接戦です`);
    }
  }
}

function outFree(H, i, W) {
  const h = H[i];
  const tw = h.w + 2.2;
  if (tw > W - 0.8) return false;
  for (let j = 0; j < H.length; j += 1) {
    if (j === i || H[j].fin) continue;
    if (Math.abs(H[j].s - h.s) < 4 && Math.abs(H[j].w - tw) < TUNE.bodyW) return false;
  }
  return true;
}
function inFree(H, i) {
  const h = H[i];
  const tw = h.w - 2.2;
  if (tw < 0.8) return false;
  for (let j = 0; j < H.length; j += 1) {
    if (j === i || H[j].fin) continue;
    if (Math.abs(H[j].s - h.s) < 4 && Math.abs(H[j].w - tw) < TUNE.bodyW) return false;
  }
  return true;
}

// ───────────────────────────────────────────────────────────────
// 公開API
// ───────────────────────────────────────────────────────────────
/**
 * 1レースをシミュレート。
 * @returns {{ finishOrder: Array<{id:string, rank:number, time:number}>, replay: object|null }}
 */
export function simulateRace(raceInput, biasProfile, opts = {}) {
  const { seed = 1, biasEnabled = true, recordReplay = false, pattern, trialIndex } = opts;
  if (!raceInput || !Array.isArray(raceInput.horses)) return { finishOrder: [], replay: null };
  const cfg = prepare(raceInput, biasProfile, biasEnabled);
  if (cfg.horses.length === 0) return { finishOrder: [], replay: null };
  return runRace(cfg, seed >>> 0, recordReplay, pattern, trialIndex, biasEnabled);
}

function footrule(ranksOfTrial, expectedPos) {
  let s = 0;
  for (let i = 0; i < ranksOfTrial.length; i += 1) s += Math.abs(ranksOfTrial[i] - expectedPos[i]);
  return s;
}

/** 試行インデックスからの決定的シード導出（分割・並列実行でも同一） */
export function trialSeed(seed, k) {
  const r = mulberry32((((seed >>> 0) + Math.imul((k >>> 0) + 1, 0x9e3779b1)) ^ 0x85ebca6b) >>> 0);
  r();
  return (r() * 4294967296) >>> 0;
}

const EMPTY_REPLAYS = () => ({ MOST_LIKELY: null, UPSET: null, TARGET_WIN: null });

/**
 * Pass 1 の部分実行（試行 [from, to)）。Worker 分割用。
 * @returns {{ from:number, to:number, ranks:number[][] }} ranks[k-from][馬index]=着順
 */
export function runTrials(raceInput, biasProfile, opts = {}) {
  const seed = (opts.seed ?? 1) >>> 0;
  const biasEnabled = opts.biasEnabled !== false;
  const from = Math.max(0, Math.trunc(opts.from ?? 0));
  const to = Math.max(from, Math.trunc(opts.to ?? from));
  if (!raceInput || !Array.isArray(raceInput.horses) || raceInput.horses.length === 0) return { from, to, ranks: [] };
  const cfg = prepare(raceInput, biasProfile, biasEnabled);
  const N = cfg.horses.length;
  const idIndex = new Map(cfg.horses.map((h, i) => [h.id, i]));
  const ranks = [];
  for (let k = from; k < to; k += 1) {
    const { finishOrder } = runRace(cfg, trialSeed(seed, k), false, null, k, biasEnabled);
    const r = new Array(N).fill(0);
    for (const f of finishOrder) r[idIndex.get(f.id)] = f.rank;
    ranks.push(r);
    if (opts.onProgress && ((k - from + 1) % 10 === 0 || k + 1 === to)) opts.onProgress((k - from + 1) / (to - from));
  }
  return { from, to, ranks };
}

/** 部分結果を from 順に連結（全試行の ranks 配列を返す） */
export function mergeTrialResults(parts) {
  const sorted = [...parts].sort((a, b) => a.from - b.from);
  const ranks = [];
  for (const p of sorted) for (const r of p.ranks) ranks.push(r);
  return ranks;
}

/** ranks → stats 集計 */
export function buildStats(raceInput, ranks, { seed = 1, biasEnabled = true } = {}) {
  const horses = raceInput?.horses ?? [];
  const trials = ranks.length;
  const perHorse = {};
  horses.forEach((h, i) => {
    let w = 0; let t2 = 0; let t3 = 0; let sum = 0;
    for (let k = 0; k < trials; k += 1) {
      const r = ranks[k][i];
      sum += r;
      if (r === 1) w += 1;
      if (r <= 2) t2 += 1;
      if (r <= 3) t3 += 1;
    }
    perHorse[h.horseId] = { winRate: w / trials, top2Rate: t2 / trials, placeRate: t3 / trials, avgRank: sum / trials };
  });
  return { trials, seed: seed >>> 0, biasEnabled, perHorse };
}

/** Pass 2: 統計と代表3レースのリプレイ生成 */
export function buildReplays(raceInput, biasProfile, ranks, opts = {}) {
  const seed = (opts.seed ?? 1) >>> 0;
  const biasEnabled = opts.biasEnabled !== false;
  const { targetHorseId = null } = opts;
  const stats = buildStats(raceInput, ranks, { seed, biasEnabled });
  const trials = ranks.length;
  const cfg = prepare(raceInput, biasProfile, biasEnabled);
  const N = cfg.horses.length;
  const ids = cfg.horses.map((h) => h.id);
  const idIndex = new Map(ids.map((id, i) => [id, i]));
  const avg = ids.map((id) => stats.perHorse[id].avgRank);
  const win = ids.map((id) => stats.perHorse[id].winRate * trials);

  const order = avg.map((a, i) => i).sort((a, b) => avg[a] - avg[b] || a - b);
  const expectedPos = new Array(N);
  order.forEach((hi, k) => { expectedPos[hi] = k + 1; });
  const winnerOf = (k) => ranks[k].indexOf(1);
  let mlK = 0; let best = Infinity;
  for (let k = 0; k < trials; k += 1) {
    const d = footrule(ranks[k], expectedPos);
    if (d < best) { best = d; mlK = k; }
  }
  let upK = -1; let upRate = Infinity;
  for (let pass = 0; pass < 2 && upK < 0; pass += 1) {
    for (let k = 0; k < trials; k += 1) {
      if (pass === 0 && k === mlK) continue;
      const wr = win[winnerOf(k)];
      if (wr > 0 && wr < upRate) { upRate = wr; upK = k; }
    }
  }
  let tIdx = targetHorseId != null ? idIndex.get(targetHorseId) : undefined;
  if (tIdx === undefined) {
    let bestEv = -Infinity;
    raceInput.horses.forEach((h, i) => {
      const e = h.analytics?.evOn;
      if (Number.isFinite(e) && e > bestEv) { bestEv = e; tIdx = i; }
    });
    if (tIdx === undefined) {
      const pop2 = raceInput.horses.findIndex((h) => h.popularity === 2);
      tIdx = pop2 >= 0 ? pop2 : order[Math.min(1, N - 1)];
    }
  }
  let tgK = -1; best = Infinity;
  for (let k = 0; k < trials; k += 1) {
    if (ranks[k][tIdx] !== 1) continue;
    const d = footrule(ranks[k], expectedPos) + (k === mlK || k === upK ? 1000 : 0);
    if (d < best) { best = d; tgK = k; }
  }
  if (tgK < 0) {
    let br = Infinity;
    for (let k = 0; k < trials; k += 1) if (ranks[k][tIdx] < br) { br = ranks[k][tIdx]; tgK = k; }
  }
  const make = (k, pattern) => runRace(cfg, trialSeed(seed, k), true, pattern, k, biasEnabled).replay;
  return {
    stats,
    replays: {
      MOST_LIKELY: make(mlK, REPLAY_PATTERN.MOST_LIKELY),
      UPSET: make(upK < 0 ? mlK : upK, REPLAY_PATTERN.UPSET),
      TARGET_WIN: make(tgK, REPLAY_PATTERN.TARGET_WIN),
    },
  };
}

/** 空入力時の結果 */
export function emptyMonteCarloResult(opts = {}) {
  const trials = Math.max(1, Math.trunc(opts.trials ?? MODEL_CONSTANTS.monteCarlo.defaultTrials));
  return { stats: { trials, seed: (opts.seed ?? 1) >>> 0, biasEnabled: opts.biasEnabled !== false, perHorse: {} }, replays: EMPTY_REPLAYS() };
}

/** 2パス・モンテカルロ（同期）。runTrials → mergeTrialResults → buildReplays の合成。 */
export function runMonteCarlo(raceInput, biasProfile, opts = {}) {
  const trials = Math.max(1, Math.trunc(opts.trials ?? MODEL_CONSTANTS.monteCarlo.defaultTrials));
  const seed = (opts.seed ?? 1) >>> 0;
  const biasEnabled = opts.biasEnabled !== false;
  if (!raceInput || !Array.isArray(raceInput.horses) || raceInput.horses.length === 0) return emptyMonteCarloResult(opts);
  const part = runTrials(raceInput, biasProfile, { seed, biasEnabled, from: 0, to: trials, onProgress: opts.onProgress });
  return buildReplays(raceInput, biasProfile, mergeTrialResults([part]), { seed, biasEnabled, targetHorseId: opts.targetHorseId ?? null });
}
