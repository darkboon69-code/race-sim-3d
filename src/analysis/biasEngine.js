/**
 * src/analysis/biasEngine.js — 指数・当週バイアス・騎手モメンタム・EV・特注穴馬（部署1）
 * 純粋関数のみ。係数は MODEL_CONSTANTS を参照。NaN を出さない。
 */
import {
  MODEL_CONSTANTS as MC,
  RUNNING_STYLE_COEF,
  SIMULATION_MODE,
  SURFACE,
  clamp,
  clampSigned,
  createBiasProfile,
  createRaceInput,
  createPhysicsParams,
} from '../core/state.js';
import { parseEntries, parseTrackResults, parseJockeyResults, aggregateJockeyStats, normalizeJockeyName } from '../parser/inputParser.js';

const fin = (x, d = 0) => (typeof x === 'number' && Number.isFinite(x) ? x : d);
const clip = (x, lo, hi) => Math.min(hi, Math.max(lo, fin(x, 0)));
const round = (x, n = 4) => Number(fin(x).toFixed(n));
const DEFAULT_FIELD_SIZE = 14;
const BASE_KEYS = ['speed', 'recent', 'last3f', 'course'];

const LEFT_VENUES = ['東京', '中京', '新潟'];

// ───────────── 当週バイアス ─────────────

function rowWeights(row, targetDistance) {
  const wDay = row.day === 'prev' ? MC.dayWeight.prev : MC.dayWeight.today;
  const near = Number.isFinite(row.distance) && Number.isFinite(targetDistance) ? Math.abs(row.distance - targetDistance) <= MC.distWeight.nearRangeM : true;
  return { wDay, wDist: near ? MC.distWeight.near : MC.distWeight.far };
}

function labelOf(tb, venue, surface, nRaces) {
  const lv = (x) => {
    const v = Math.round((Number.isFinite(x) ? x : 0) * 100) / 100;
    const a = Math.abs(v);
    return { v, lv: a < 0.15 ? 0 : a < 0.45 ? 1 : 2 };
  };
  const R = lv(tb.railBias);
  const P = lv(tb.paceBias);
  const C = lv(tb.clockIndex);
  const rail = R.lv === 0 ? 'フラット' : R.v < 0 ? (R.lv === 2 ? '内枠有利（強）' : '内枠やや有利') : R.lv === 2 ? '外枠有利（強）' : '外枠やや有利';
  const pace = P.lv === 0 ? 'フラット' : P.v < 0 ? (P.lv === 2 ? '前残り（強）' : '前残り傾向') : P.lv === 2 ? '差し・追込有利（強）' : '差し・追込有利';
  const clock = C.lv === 0 ? '標準' : C.v > 0 ? '高速・キレ重視' : 'タフ・パワー重視';
  const sName = surface === SURFACE.TURF ? '芝' : 'ダート';
  const summary = nRaces > 0 ? `${venue || '当該場'}${sName}: ${rail} / ${pace} / ${clock}（${nRaces}レース）` : `${venue || '当該場'}${sName}: サンプルなし（バイアスなし）`;
  return { rail, pace, clock, summary };
}

/**
 * @param {{ trackRows:object[], jockeyStats:object, surface:string, venue?:string, going?:string, distance?:number, rainDelta?:number }} p
 */
export function buildBiasProfile({ trackRows = [], jockeyStats = {}, surface = SURFACE.TURF, venue = '', going = '良', distance = 1600, rainDelta = 0 } = {}) {
  const surf = surface === SURFACE.DIRT ? SURFACE.DIRT : SURFACE.TURF;
  const rows = (Array.isArray(trackRows) ? trackRows : []).filter((r) => r && r.surface === surf);
  const dG = Math.min(3, Math.max(0, Math.round(fin(rainDelta))));

  // レース単位の重みと N_eff
  const races = new Map();
  for (const r of rows) {
    if (!races.has(r.raceKey)) {
      const w = rowWeights(r, distance);
      races.set(r.raceKey, w.wDay * w.wDist);
    }
  }
  const nRaces = races.size;
  const nEff = [...races.values()].reduce((a, b) => a + b, 0);
  const lambda = nEff / (nEff + MC.lambdaSampleK);

  const top = rows.filter((r) => r.rank >= 1 && r.rank <= 3).map((r) => {
    const w = rowWeights(r, distance);
    return { r, w: w.wDay * w.wDist * MC.rankWeight[r.rank] };
  });

  // 枠順
  let sw = 0;
  let sg = 0;
  for (const { r, w } of top) {
    if (!r.gate) continue;
    sw += w;
    sg += w * ((r.gate - MC.gate.center) / MC.gate.scale);
  }
  const gBar = sw > 0 ? sg / sw : 0;
  const betaGate = lambda * clip(gBar / MC.gate.topNorm, -1, 1);

  // 脚質・4角
  sw = 0;
  let sc = 0;
  for (const { r, w } of top) {
    if (!r.corner4Pos) continue;
    const fs = Math.max(r.fieldSize || DEFAULT_FIELD_SIZE, r.corner4Pos);
    sw += w;
    sc += w * ((r.corner4Pos - 1) / Math.max(fs - 1, 1));
  }
  const betaFront = sw > 0 ? lambda * clip((MC.style.cRef - sc / sw) / MC.style.cScale, -1, 1) : 0;

  // 上がり・時計
  const l3fStd = MC.pace.l3fStd[surf];
  let lw = 0;
  let ls = 0;
  for (const r of rows) {
    if (!Number.isFinite(r.l3f) || r.l3f <= 0) continue;
    const w = rowWeights(r, distance);
    lw += w.wDay * w.wDist;
    ls += w.wDay * w.wDist * r.l3f;
  }
  const diffScore = lw > 0 ? clip((l3fStd - ls / lw) / 0.8, -1, 1) : 0;
  // 上がり3位以内占有率（上位3着馬のうち上がり3位以内の割合）
  const byRace = new Map();
  for (const r of rows) {
    if (!Number.isFinite(r.l3f) || r.l3f <= 0) continue;
    if (!byRace.has(r.raceKey)) byRace.set(r.raceKey, []);
    byRace.get(r.raceKey).push(r);
  }
  let ow = 0;
  let oi = 0;
  let ob = 0;
  for (const list of byRace.values()) {
    if (list.length < 6) continue;
    const sorted = [...list].sort((a, b) => a.l3f - b.l3f);
    const w = rowWeights(list[0], distance);
    const rw = w.wDay * w.wDist;
    for (const r of list) {
      if (r.rank > 3) continue;
      ow += rw;
      oi += rw * (sorted.indexOf(r) < 3 ? 1 : 0);
      ob += rw * (3 / list.length);
    }
  }
  const shareScore = ow > 0 ? clip((oi / ow - ob / ow) / 0.3, -1, 1) : null;
  const kire = shareScore === null ? diffScore : 0.6 * diffScore + 0.4 * shareScore;
  const betaKire = lambda * clip(kire, -1, 1);

  let rail = betaGate;
  let pace = -betaFront;
  let clock = betaKire;

  // 降雨シフト ΔG（芝: 外差し・パワー寄り / ダート: 前残り・高速寄り）
  if (dG > 0) {
    if (surf === SURFACE.TURF) {
      rail += 0.08 * dG;
      pace += 0.1 * dG;
      clock -= 0.12 * dG;
    } else {
      pace -= 0.1 * dG;
      clock += 0.08 * dG;
    }
  }
  rail = clampSigned(rail);
  pace = clampSigned(pace);
  clock = clampSigned(clock);

  // 血統
  const pedigreeHotList = [];
  const P = MC.pedigree;
  for (const role of ['sire', 'damSire']) {
    const stats = new Map();
    for (const r of rows) {
      const name = r[role];
      if (!name) continue;
      const w = rowWeights(r, distance).wDay;
      const s = stats.get(name) || { n: 0, k: 0, cnt: 0 };
      s.n += w;
      s.k += r.rank <= 3 ? w : 0;
      s.cnt += 1;
      stats.set(name, s);
    }
    for (const [name, s] of stats) {
      const rate = (s.k + P.p0 * P.m) / (s.n + P.m);
      const diff = rate - P.p0;
      if (diff <= 0) continue;
      pedigreeHotList.push({ name, role, rate: round(rate), weight: round(P.maxWeight * lambda * clip(diff / 0.25, 0, 1)), n: s.cnt });
    }
  }
  pedigreeHotList.sort((a, b) => b.weight - a.weight);
  pedigreeHotList.length = Math.min(pedigreeHotList.length, 10);

  // 騎手モメンタム
  const J = MC.jockey;
  const jockeyMomentum = {};
  for (const [key, js] of Object.entries(jockeyStats || {})) {
    if (!js) continue;
    const rec = Array.isArray(js.record) ? js.record.map((v) => Math.max(0, fin(v))) : [0, 0, 0, 0];
    const jrows = Array.isArray(js.rows) ? js.rows : [];
    const useRowsForRate = js.source !== 'B+C' && jrows.length > 0;
    let n = 0;
    let k = 0;
    if (useRowsForRate) {
      const rr = [0, 0, 0, 0];
      for (const r of jrows) {
        const w = r.day === 'prev' ? MC.dayWeight.prev : MC.dayWeight.today;
        n += w;
        if (r.rank <= 3) k += w;
        rr[r.rank === 1 ? 0 : r.rank === 2 ? 1 : r.rank === 3 ? 2 : 3] += 1;
      }
      for (let i = 0; i < 4; i += 1) {
        const rest = Math.max(0, rec[i] - rr[i]);
        n += rest;
        if (i < 3) k += rest;
      }
    } else {
      n = rec[0] + rec[1] + rec[2] + rec[3];
      k = rec[0] + rec[1] + rec[2];
    }
    const starts = rec[0] + rec[1] + rec[2] + rec[3];
    const pHat = (k + J.mu0 * J.M) / (n + J.M);
    const mRate = clip((pHat - J.mu0) / 0.25, -2, 2);
    let un = 0;
    let us = 0;
    for (const r of jrows) {
      if (!r.popularity || r.popularity < 1 || !r.rank) continue;
      const w = r.day === 'prev' ? MC.dayWeight.prev : MC.dayWeight.today;
      const lnr = Math.log(r.popularity / r.rank);
      let u;
      if (r.popularity > r.rank) u = r.rank <= 5 ? lnr : 0.3 * lnr;
      else u = 0.5 * lnr;
      us += w * clip(u, -1.5, 2.0);
      un += w;
    }
    const upset = us / (un + J.Mu);
    const score = clip(J.rateCoef * mRate + J.upsetCoef * clip(upset, J.upsetClip[0], J.upsetClip[1]), J.clip[0], J.clip[1]);
    jockeyMomentum[key] = {
      jockeyName: js.jockeyName || key,
      starts,
      record: rec,
      placeRate: round(starts > 0 ? (rec[0] + rec[1] + rec[2]) / starts : 0),
      mRate: round(mRate),
      upset: round(upset),
      score: round(score),
      momentum: round(clampSigned(score / J.physNorm)),
      source: js.source || 'B',
    };
  }

  const trackBias = {
    railBias: round(rail),
    greenBeltCenter: round(clip(0.5 + 1.0 * rail, 0.05, 0.95)),
    greenBeltWidth: round(clip(0.15 + 0.1 * (1 - lambda), 0.1, 0.25)),
    paceBias: round(pace),
    clockIndex: round(clock),
    labels: labelOf({ railBias: rail, paceBias: pace, clockIndex: clock }, venue, surf, nRaces),
  };
  const days = [...new Set(rows.map((r) => r.day))].sort();
  return createBiasProfile({
    venue: venue || '',
    surface: surf,
    going: going || '良',
    sampleMeta: { nRaces, nEff: round(nEff), lambdaSample: round(lambda), days, rainDelta: dG },
    trackBias,
    pedigreeHotList,
    jockeyMomentum,
  });
}

// ───────────── 出走馬解析 ─────────────

function tScoresFor(entries, weights) {
  // 項目抽出: 標準4項目 + 追加列（標準以外の raw キー）
  const extraKeys = new Set();
  for (const e of entries) for (const k of Object.keys(e.analytics?.raw || {})) if (!BASE_KEYS.includes(k)) extraKeys.add(k);
  const stat = (key) => {
    const vals = entries.map((e) => e.analytics?.raw?.[key]).filter((v) => Number.isFinite(v));
    if (vals.length < 2) return vals.length ? { mu: vals[0], sd: 0, any: true } : { any: false };
    const mu = vals.reduce((a, b) => a + b, 0) / vals.length;
    const sd = Math.sqrt(vals.reduce((a, b) => a + (b - mu) ** 2, 0) / vals.length);
    return { mu, sd, any: true };
  };
  const T = (st, v) => (!st.any || !Number.isFinite(v) ? 50 : clip(50 + (10 * (v - st.mu)) / (st.sd + 1e-6), MC.tScoreClip[0], MC.tScoreClip[1]));
  const baseStats = Object.fromEntries(BASE_KEYS.map((k) => [k, stat(k)]));
  const extraStats = [...extraKeys].map((k) => [k, stat(k)]);
  return entries.map((e) => {
    const raw = e.analytics?.raw || {};
    const t = {};
    for (const k of BASE_KEYS) t[k] = T(baseStats[k], raw[k]);
    t.extra = extraStats.length ? extraStats.reduce((a, [k, st]) => a + T(st, raw[k]), 0) / extraStats.length : 50;
    const avail = { speed: baseStats.speed.any, recent: baseStats.recent.any, last3f: baseStats.last3f.any, course: baseStats.course.any, extra: extraStats.length > 0 };
    let ws = 0;
    let sum = 0;
    for (const k of Object.keys(avail)) {
      if (!avail[k]) continue;
      const w = Math.max(0, fin(weights[k], 0));
      ws += w;
      sum += w * t[k];
    }
    return { t, sBase: ws > 0 ? sum / ws : 50 };
  });
}

function bodyWeightPenalty(diff) {
  if (!Number.isFinite(diff)) return 0;
  const a = Math.abs(diff);
  if (a <= MC.quick.bodyWeightThresholdKg) return 0;
  return Math.max(MC.quick.maxPenalty, -Math.ceil((a - MC.quick.bodyWeightThresholdKg) / 4));
}

const softmax = (scores, tau) => {
  const m = Math.max(...scores);
  const ex = scores.map((s) => Math.exp((fin(s) - m) / tau));
  const z = ex.reduce((a, b) => a + b, 0) || 1;
  return ex.map((x) => x / z);
};

function physicsFor(entry, t, sBase, mj) {
  const z = (v) => (v - 50) / 10;
  const zb = clip(z(sBase), -2.5, 2.5);
  const sc = RUNNING_STYLE_COEF[entry.runningStyle] ?? 0;
  const style = { 逃げ: 0.15, 先行: 0.25, マクリ: 0.5, 差し: 0.45, 追込: 0.6 }[entry.runningStyle] ?? 0.3;
  return createPhysicsParams({
    baseSpeed: round(16.5 + 0.4 * zb),
    acceleration: round(1.0 + 0.25 * clip(z(t.speed), -1.6, 1.6)),
    stamina: round(clip(0.5 + 0.12 * z(t.recent) + 0.12 * z(t.course) - 0.04 * sc, 0, 1)),
    closingKick: round(clip(0.5 + 0.15 * z(t.last3f) - 0.12 * sc, 0, 1)),
    gateSkill: round(clip(0.5 + 0.1 * z(t.speed) + 0.1 * sc, 0, 1)),
    guts: round(clip(0.5 + 0.1 * zb + 0.05 * z(t.course), 0, 1)),
    preferredLane: round(clip(0.6 * style + 0.4 * ((entry.gateNumber - 1) / 7), 0, 1)),
    jockeyMomentum: round(clampSigned(mj)),
    paceAffinity: sc,
  });
}

/**
 * @param {{ entries:object[], biasProfile:object, raceMeta:object, weights?:object, rainDelta?:number }} p
 * @returns {import('../core/state.js').RaceInputJSON}
 */
export function analyzeRace({ entries = [], biasProfile, raceMeta = {}, weights } = {}) {
  const w = { ...MC.defaultBaseWeights, ...(weights || {}) };
  const bp = biasProfile || createBiasProfile();
  const tb = bp.trackBias;
  const list = JSON.parse(JSON.stringify(entries));
  const ts = tScoresFor(list, w);
  const hot = { sire: new Map(), damSire: new Map() };
  for (const h of bp.pedigreeHotList || []) hot[h.role]?.set(h.name, h.weight);

  const calc = list.map((e, i) => {
    const { t, sBase } = ts[i];
    const g = (e.gateNumber - MC.gate.center) / MC.gate.scale;
    const sc = RUNNING_STYLE_COEF[e.runningStyle] ?? 0;
    const bGate = MC.gate.scoreCoef * tb.railBias * g;
    const bStyle = MC.style.scoreCoef * -tb.paceBias * sc;
    const bPace = MC.pace.scoreCoef * tb.clockIndex * clip((t.last3f - 50) / 10, -MC.pace.tClip, MC.pace.tClip);
    const bPed = clip(MC.pedigree.sireW * (hot.sire.get(e.pedigree?.sire) || 0) + MC.pedigree.damSireW * (hot.damSire.get(e.pedigree?.damSire) || 0), 0, MC.pedigree.maxWeight);
    const bias = { gate: round(bGate), style: round(bStyle), pace: round(bPace), pedigree: round(bPed), total: round(bGate + bStyle + bPace + bPed) };
    const jm = bp.jockeyMomentum?.[normalizeJockeyName(e.jockeyName)];
    const sJockey = fin(jm?.score);
    const mj = fin(jm?.momentum);
    const sQuick = bodyWeightPenalty(e.bodyWeightDiff);
    return { e, t, sBase, bias, sJockey, mj, sQuick, off: sBase + sQuick, on: sBase + bias.total + sJockey + sQuick };
  });

  const pOff = calc.length ? softmax(calc.map((c) => c.off), MC.softmaxTau) : [];
  const pOn = calc.length ? softmax(calc.map((c) => c.on), MC.softmaxTau) : [];
  const D = MC.darkhorse;
  const cands = [];
  calc.forEach((c, i) => {
    const e = c.e;
    const deltaS = c.on - c.off;
    const deltaP = pOn[i] - pOff[i];
    const ratio = pOn[i] / Math.max(pOff[i], 1e-9);
    const evOn = e.odds ? pOn[i] * e.odds : 0;
    const analytics = {
      raw: e.analytics?.raw || {},
      tScores: Object.fromEntries(Object.entries(c.t).map(([k, v]) => [k, round(v, 2)])),
      sBase: round(c.sBase, 3),
      sBias: c.bias,
      sJockey: round(c.sJockey),
      sQuick: c.sQuick,
      scoreOff: round(c.off, 3),
      scoreOn: round(c.on, 3),
      deltaS: round(deltaS, 3),
      pOff: round(pOff[i], 5),
      pOn: round(pOn[i], 5),
      deltaP: round(deltaP, 5),
      ratio: round(ratio, 4),
      evOn: round(evOn, 4),
      isDarkhorse: false,
      darkhorseRank: 0,
    };
    e.analytics = analytics;
    e.physicsParams = physicsFor(e, c.t, c.sBase, c.mj);
    const c1 = (e.odds !== null && e.odds >= D.minOdds) || (e.popularity !== null && e.popularity >= D.minPopularity);
    const c2 = evOn >= D.minEv;
    const c3 = deltaS >= D.minDeltaS && (deltaP >= D.minDeltaP || ratio >= D.minRatio);
    const c4 = c.sBase >= D.minBase;
    if (c1 && c2 && c3 && c4) cands.push({ e, evOn });
  });
  cands.sort((a, b) => b.evOn - a.evOn);
  cands.slice(0, D.maxPicks).forEach((c, i) => {
    c.e.analytics.isDarkhorse = true;
    c.e.analytics.darkhorseRank = i + 1;
  });

  const venue = raceMeta.venue || bp.venue || '';
  return createRaceInput({
    raceMeta: {
      venue,
      raceNumber: raceMeta.raceNumber ?? null,
      raceName: raceMeta.raceName || '',
      surface: raceMeta.surface === SURFACE.DIRT ? SURFACE.DIRT : SURFACE.TURF,
      distance: fin(raceMeta.distance) > 0 ? raceMeta.distance : 1600,
      going: raceMeta.going || bp.going || '良',
      courseId: raceMeta.courseId || '',
      direction: LEFT_VENUES.includes(venue) ? 'left' : 'right',
    },
    simulationMode: SIMULATION_MODE.COMPARE,
    horses: list,
  });
}

// ───────────── 一括実行 ─────────────

/**
 * @param {object} inputs  state.inputs
 * @param {object} settings state.settings
 * @returns {{ biasProfile:object, raceInput:object, warnings:string[] }}
 */
export function runFullAnalysis(inputs = {}, settings = {}) {
  const warnings = [];
  const surface = inputs.surface === SURFACE.DIRT ? SURFACE.DIRT : SURFACE.TURF;
  const A = parseEntries(inputs.rawEntries || '');
  const B = parseTrackResults(inputs.rawTrackResults || '');
  const C = parseJockeyResults(inputs.rawJockeyResults || '');
  warnings.push(...A.warnings, ...B.warnings, ...C.warnings);
  const jockeyStats = aggregateJockeyStats(B.rows, C, { autoAggregate: inputs.autoAggregateJockey !== false, surface });
  const rainDelta = settings.rainDelta ?? 0;
  const biasProfile = buildBiasProfile({ trackRows: B.rows, jockeyStats, surface, venue: inputs.venue || '', going: inputs.going || '良', distance: inputs.distance, rainDelta });
  const nSurf = B.rows.filter((r) => r.surface === surface).length;
  if (B.rows.length && !nSurf) warnings.push(`(B) 選択中の${surface === SURFACE.TURF ? '芝' : 'ダート'}の結果がないためバイアスなしで計算します`);
  if (biasProfile.sampleMeta.nEff > 0 && biasProfile.sampleMeta.nEff < 4) warnings.push('(B) サンプルが少ないためバイアスを弱めて算出しています');
  const raceInput = analyzeRace({
    entries: A.entries,
    biasProfile,
    raceMeta: { venue: inputs.venue || '', surface, distance: inputs.distance, going: inputs.going || '良', courseId: '' },
    weights: settings.baseWeights,
    rainDelta,
  });
  return { biasProfile, raceInput, warnings };
}
