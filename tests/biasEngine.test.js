import { describe, it, expect } from 'vitest';
import { parseEntries, parseTrackResults, parseJockeyResults, aggregateJockeyStats, normalizeJockeyName } from '../src/parser/inputParser.js';
import { buildBiasProfile, analyzeRace, runFullAnalysis } from '../src/analysis/biasEngine.js';
import { SAMPLE_ENTRIES_TEXT, SAMPLE_TRACK_RESULTS_TEXT, SAMPLE_JOCKEY_RESULTS_TEXT, SAMPLE_RACE_META } from '../src/parser/sampleData.js';
import { createInitialState, validateBiasProfile, validateRaceInput, createBiasProfile, MODEL_CONSTANTS as MC } from '../src/core/state.js';

const T = (...c) => c.join('\t');
const sampleInputs = () => {
  const st = createInitialState();
  Object.assign(st.inputs, {
    rawEntries: SAMPLE_ENTRIES_TEXT,
    rawTrackResults: SAMPLE_TRACK_RESULTS_TEXT,
    rawJockeyResults: SAMPLE_JOCKEY_RESULTS_TEXT,
    venue: SAMPLE_RACE_META.venue,
    distance: SAMPLE_RACE_META.distance,
    going: SAMPLE_RACE_META.going,
    surface: SAMPLE_RACE_META.surface,
  });
  return st;
};
const noNaN = (o) => !JSON.stringify(o, (k, v) => (typeof v === 'number' && !Number.isFinite(v) ? '__NaN__' : v)).includes('__NaN__');

describe('parser: malformed / noisy input', () => {
  it('empty and whitespace-only text yields warnings, no exception', () => {
    for (const fn of [parseEntries, parseTrackResults, parseJockeyResults]) {
      for (const input of ['', '   \n\n  ', null, undefined, 123]) {
        expect(() => fn(input)).not.toThrow();
      }
    }
    expect(parseEntries('').entries).toEqual([]);
    expect(parseEntries('').warnings.length).toBeGreaterThan(0);
  });

  it('handles full-width digits, header variants, blank lines, missing columns', () => {
    const text = ['', T('枠', '馬番', '馬名', '騎手', '単勝'), '', T('１', '１', 'アルファ', '▲田中（栗東）', '３．５'), T('2', '2', 'ベータ'), T('3', 'x', 'ガンマ', '山田', '5.0'), ''].join('\n');
    const { entries, warnings } = parseEntries(text);
    expect(entries.map((e) => e.horseNumber)).toEqual([1, 2]);
    expect(entries[0].odds).toBe(3.5);
    expect(entries[0].jockeyName).toBe('田中');
    expect(entries[1].odds).toBeNull();
    expect(entries[1].runningStyle).toBe('先行');
    expect(warnings.some((w) => w.includes('馬番が不正'))).toBe(true);
  });

  it('skips 取消/除外/中止 rows and fills gates with JRA scheme', () => {
    const text = [T('馬番', '馬名', '騎手'), T('1', 'A', 'x'), T('2', '取消', 'x'), T('3', 'C', 'x'), T('4', 'D', '除外')].join('\n');
    const { entries, warnings } = parseEntries(text);
    expect(entries.map((e) => e.horseNumber)).toEqual([1, 3]);
    expect(warnings.filter((w) => w.includes('取消/除外')).length).toBe(2);
    expect(entries.every((e) => e.gateNumber >= 1 && e.gateNumber <= 8)).toBe(true);
  });

  it('auto-detects comma and space delimiters', () => {
    const csv = parseEntries('馬番,馬名,騎手,脚質\n1,アルファ,☆田中,逃\n2,ベータ,山田,差').entries;
    expect(csv.length).toBe(2);
    expect(csv[0].runningStyle).toBe('逃げ');
    const sp = parseEntries('馬番  馬名  騎手\n1  アルファ  田中\n2  ベータ  山田').entries;
    expect(sp.length).toBe(2);
  });

  it('normalizes jockey names (allowance marks, affiliation, initials)', () => {
    expect(normalizeJockeyName('▲田中')).toBe('田中');
    expect(normalizeJockeyName('☆　山田 太郎 (美浦)')).toBe('山田太郎');
    expect(normalizeJockeyName('Ｃ．ルメール')).toBe('ルメール');
    expect(normalizeJockeyName('◇鳳')).toBe('鳳');
  });

  it('track rows: splits 芝1600 / ダ1800, extracts corner4Pos, drops non-numeric ranks', () => {
    const text = [T('日別', 'R', 'コース', '着順', '通過順', '上がり3F', '騎手'), T('前日', '1', '芝1600', '1', '3-3-2-2', '34.5', '▲田中'), T('当日', '2', 'ダ1800', '２', '5-5', '37.9', '山田'), T('当日', '2', 'ダ1800', '中止', '', '', '山田'), T('当日', '3', '障害', '1', '', '', 'x')].join('\n');
    const { rows, warnings } = parseTrackResults(text);
    expect(rows.length).toBe(2);
    expect(rows[0]).toMatchObject({ day: 'prev', surface: 'turf', distance: 1600, corner4Pos: 2, jockey: '田中' });
    expect(rows[1]).toMatchObject({ day: 'today', surface: 'dirt', distance: 1800, rank: 2, corner4Pos: 5 });
    expect(warnings.length).toBeGreaterThan(0);
  });

  it('jockey results: detail rows + summary rows (2-1-0-5)', () => {
    const { rows, aggregates } = parseJockeyResults([T('騎手', '着順', '人気'), T('山田', '1', '3'), T('朝倉', '2-1-0-5'), T('朝倉', '1-0-0-0'), '柊\t0-1-1-9'].join('\n'));
    expect(rows.length).toBe(1);
    expect(aggregates['朝倉']).toEqual([3, 1, 0, 5]);
    expect(aggregates['柊']).toEqual([0, 1, 1, 9]);
  });

  it('garbage text never throws or yields NaN through runFullAnalysis', () => {
    const st = createInitialState();
    st.inputs.rawEntries = 'あいう\n!!!\t\t\n1 2 3';
    st.inputs.rawTrackResults = '???\n着順\n';
    st.inputs.rawJockeyResults = '2-1-0-5\n';
    const r = runFullAnalysis(st.inputs, st.settings);
    expect(validateBiasProfile(r.biasProfile).ok).toBe(true);
    expect(validateRaceInput(r.raceInput).ok).toBe(true);
    expect(r.warnings.length).toBeGreaterThan(0);
    expect(noNaN(r)).toBe(true);
  });
});

describe('bias: turf/dirt separation, sample size shrinkage', () => {
  const header = T('日別', 'R', '芝ダ', '着順', '頭数', '枠番', '通過順', '上がり3F', '人気', '騎手');
  const mk = (surface, gates, nRaces) => {
    const lines = [header];
    for (let r = 1; r <= nRaces; r += 1) gates.forEach((g, i) => lines.push(T('当日', r, surface, i + 1, 16, g, `${i + 1}-${i + 1}`, 35, i + 1, `J${i}`)));
    return lines.join('\n');
  };
  const build = (text, surface, extra = {}) => {
    const { rows } = parseTrackResults(text);
    return buildBiasProfile({ trackRows: rows, jockeyStats: {}, surface, venue: '東京', ...extra });
  };

  it('turf rows do not leak into dirt profile (and vice versa)', () => {
    const text = `${mk('芝', [1, 1, 2], 10)}\n${mk('ダ', [8, 8, 7], 10).split('\n').slice(1).join('\n')}`;
    const turf = build(text, 'turf');
    const dirt = build(text, 'dirt');
    expect(turf.trackBias.railBias).toBeLessThan(-0.3);
    expect(dirt.trackBias.railBias).toBeGreaterThan(0.3);
    expect(build(mk('芝', [1, 1, 2], 10), 'dirt').sampleMeta.nRaces).toBe(0);
    expect(build(mk('芝', [1, 1, 2], 10), 'dirt').trackBias.railBias).toBe(0);
  });

  it('λ_sample shrinks small samples: more races => stronger bias, nEff weights prev day 0.6', () => {
    const few = build(mk('芝', [1, 1, 1], 1), 'turf');
    const many = build(mk('芝', [1, 1, 1], 20), 'turf');
    expect(few.sampleMeta.lambdaSample).toBeCloseTo(1 / (1 + MC.lambdaSampleK), 3);
    expect(Math.abs(many.trackBias.railBias)).toBeGreaterThan(Math.abs(few.trackBias.railBias));
    const prev = build(mk('芝', [1, 1, 1], 5).replaceAll('当日', '前日'), 'turf');
    expect(prev.sampleMeta.nEff).toBeCloseTo(5 * 0.6, 3);
    expect(prev.sampleMeta.days).toEqual(['prev']);
  });

  it('distance proximity weight: far races count 0.6', () => {
    const lines = [T('日別', 'R', '芝ダ', '距離', '着順', '枠番')];
    for (let r = 1; r <= 2; r += 1) for (let i = 1; i <= 3; i += 1) lines.push(T('当日', r, '芝', 3000, i, 1));
    const p = build(lines.join('\n'), 'turf', { distance: 1600 });
    expect(p.sampleMeta.nEff).toBeCloseTo(2 * 0.6, 3);
  });

  it('rain delta shifts turf outward/power and dirt front/fast, recorded in sampleMeta', () => {
    const text = mk('芝', [4, 5, 4], 6) + '\n' + mk('ダ', [4, 5, 4], 6).split('\n').slice(1).join('\n');
    const t0 = build(text, 'turf', { rainDelta: 0 });
    const t3 = build(text, 'turf', { rainDelta: 3 });
    expect(t3.trackBias.railBias).toBeGreaterThan(t0.trackBias.railBias);
    expect(t3.trackBias.paceBias).toBeGreaterThan(t0.trackBias.paceBias);
    expect(t3.trackBias.clockIndex).toBeLessThan(t0.trackBias.clockIndex);
    const d0 = build(text, 'dirt', { rainDelta: 0 });
    const d3 = build(text, 'dirt', { rainDelta: 3 });
    expect(d3.trackBias.paceBias).toBeLessThan(d0.trackBias.paceBias);
    expect(d3.trackBias.clockIndex).toBeGreaterThan(d0.trackBias.clockIndex);
    expect(t3.sampleMeta.rainDelta).toBe(3);
  });
});

describe('Bayesian jockey momentum', () => {
  const profileFor = (record, rows = []) =>
    buildBiasProfile({ trackRows: [], jockeyStats: { A: { jockeyName: 'A', rows, record, source: 'C' } }, surface: 'turf' }).jockeyMomentum.A;

  it('smooths small samples toward the prior (3 starts, 3 wins is not extreme)', () => {
    const small = profileFor([3, 0, 0, 0]);
    const big = profileFor([30, 0, 0, 0]);
    expect(small.momentum).toBeGreaterThan(0);
    expect(small.mRate).toBeLessThan(big.mRate);
    // (3 + 0.25*6)/(3+6) = 0.5 => mRate = 1.0
    expect(small.mRate).toBeCloseTo((0.5 - MC.jockey.mu0) / 0.25, 3);
  });

  it('zero starts gives neutral momentum; momentum in [-1,1], score in [-4,5]', () => {
    const z = profileFor([0, 0, 0, 0]);
    expect(z.momentum).toBe(0);
    const bad = profileFor([0, 0, 0, 200]);
    const good = profileFor([200, 0, 0, 0], Array.from({ length: 50 }, () => ({ rank: 1, popularity: 12, day: 'today' })));
    expect(bad.momentum).toBeGreaterThanOrEqual(-1);
    expect(good.momentum).toBeLessThanOrEqual(1);
    expect(good.score).toBeLessThanOrEqual(5);
    expect(bad.score).toBeGreaterThanOrEqual(-4);
  });

  it('upset (beating popularity) raises score', () => {
    const base = profileFor([1, 0, 0, 3], [{ rank: 1, popularity: 1, day: 'today' }, { rank: 5, popularity: 5, day: 'today' }]);
    const up = profileFor([1, 0, 0, 3], [{ rank: 1, popularity: 9, day: 'today' }, { rank: 5, popularity: 5, day: 'today' }]);
    expect(up.score).toBeGreaterThan(base.score);
  });

  it('C overrides B, B auto-aggregation switch respected', () => {
    const { rows } = parseTrackResults([T('日別', 'R', '芝ダ', '着順', '騎手'), T('当日', 1, '芝', 1, '山田'), T('当日', 2, '芝', 2, '山田'), T('当日', 3, '芝', 9, '佐藤')].join('\n'));
    const c = parseJockeyResults('山田 0-0-0-10\n');
    const on = aggregateJockeyStats(rows, c, { autoAggregate: true, surface: 'turf' });
    expect(on['山田'].record).toEqual([0, 0, 0, 10]);
    expect(on['山田'].source).toBe('B+C');
    expect(on['佐藤'].source).toBe('B');
    const off = aggregateJockeyStats(rows, c, { autoAggregate: false, surface: 'turf' });
    expect(off['佐藤']).toBeUndefined();
    expect(off['山田'].source).toBe('C');
    expect(aggregateJockeyStats(rows, { rows: [], aggregates: {} }, { autoAggregate: true, surface: 'dirt' })).toEqual({});
  });
});

describe('analyzeRace: ON/OFF, quick adjustment, darkhorse', () => {
  const entries = (list) =>
    parseEntries([T('馬番', '馬名', '騎手', '脚質', '単勝', '人気', '馬体重増減', 'スピード指数'), ...list.map((r) => T(...r))].join('\n')).entries;

  it('bias OFF == neutral: with a neutral profile scoreOn equals scoreOff and pOn equals pOff', () => {
    const es = entries([[1, 'A', 'x', '逃げ', 3, 1, 0, 70], [2, 'B', 'y', '差し', 5, 2, 0, 60], [3, 'C', 'z', '追込', 20, 3, 0, 50]]);
    const r = analyzeRace({ entries: es, biasProfile: createBiasProfile({ surface: 'turf' }), raceMeta: { surface: 'turf', distance: 1600 } });
    for (const h of r.horses) {
      expect(h.analytics.deltaS).toBeCloseTo(0, 6);
      expect(h.analytics.pOn).toBeCloseTo(h.analytics.pOff, 6);
    }
    expect(r.horses.reduce((a, h) => a + h.analytics.pOn, 0)).toBeCloseTo(1, 3);
  });

  it('inner-gate/front bias increases ON score of an inner front-runner relative to OFF', () => {
    const es = entries([[1, 'A', 'x', '逃げ', 8, 4, 0, 60], [2, 'B', 'y', '追込', 8, 4, 0, 60]]);
    es[0].gateNumber = 1;
    es[1].gateNumber = 8;
    const bp = createBiasProfile({ trackBias: { railBias: -0.8, paceBias: -0.6 } });
    const r = analyzeRace({ entries: es, biasProfile: bp, raceMeta: {} });
    expect(r.horses[0].analytics.deltaS).toBeGreaterThan(0);
    expect(r.horses[1].analytics.deltaS).toBeLessThan(0);
    expect(r.horses[0].analytics.pOn).toBeGreaterThan(r.horses[0].analytics.pOff);
    expect(r.horses[0].analytics.sBias.gate).toBeCloseTo(3.5 * -0.8 * ((1 - 4.5) / 3.5), 3);
  });

  it('body weight penalty: >8kg stepwise, max -5', () => {
    const es = entries([[1, 'A', 'x', '先行', 3, 1, 8, 60], [2, 'B', 'y', '先行', 3, 1, 9, 60], [3, 'C', 'z', '先行', 3, 1, -17, 60], [4, 'D', 'w', '先行', 3, 1, 40, 60]]);
    const r = analyzeRace({ entries: es, biasProfile: createBiasProfile(), raceMeta: {} });
    expect(r.horses.map((h) => h.analytics.sQuick)).toEqual([0, -1, -3, -5]);
  });

  it('physicsParams are bias-independent and within contract ranges', () => {
    const es = entries([[1, 'A', 'x', '逃げ', 3, 1, 0, 80], [2, 'B', 'y', '追込', 9, 2, 0, 40]]);
    const a = analyzeRace({ entries: es, biasProfile: createBiasProfile(), raceMeta: {} });
    const b = analyzeRace({ entries: es, biasProfile: createBiasProfile({ trackBias: { railBias: -0.9, paceBias: -0.9, clockIndex: 0.9 } }), raceMeta: {} });
    for (let i = 0; i < 2; i += 1) {
      expect(a.horses[i].physicsParams).toEqual(b.horses[i].physicsParams);
      const p = a.horses[i].physicsParams;
      expect(p.baseSpeed).toBeGreaterThanOrEqual(15.5);
      expect(p.baseSpeed).toBeLessThanOrEqual(17.5);
      expect(p.acceleration).toBeGreaterThanOrEqual(0.6);
      expect(p.acceleration).toBeLessThanOrEqual(1.4);
    }
    expect(a.horses[0].physicsParams.baseSpeed).toBeGreaterThan(a.horses[1].physicsParams.baseSpeed);
    expect(a.horses[0].physicsParams.paceAffinity).toBe(1);
  });

  it('darkhorse: needs all 4 conditions, max 2, ordered by EV', () => {
    const rows = [];
    for (let n = 1; n <= 10; n += 1) rows.push([n, `H${n}`, '甲乙丙丁戊己庚辛壬癸'[n - 1], n <= 3 ? '逃げ' : '差し', n === 1 ? 2.0 : n <= 3 ? 40 : 15 + n, n === 1 ? 1 : n + 3, 0, [62, 56, 55, 54, 53, 52, 51, 50, 49, 48][n - 1]]);
    const es = entries(rows);
    es.forEach((e, i) => { e.gateNumber = Math.min(8, i + 1); });
    const bp = createBiasProfile({ trackBias: { railBias: -0.9, paceBias: -0.9, clockIndex: 0 }, jockeyMomentum: { 乙: { jockeyName: '乙', score: 4, momentum: 0.8 }, 丙: { jockeyName: '丙', score: 4, momentum: 0.8 } } });
    const r = analyzeRace({ entries: es, biasProfile: bp, raceMeta: {} });
    const picks = r.horses.filter((h) => h.analytics.isDarkhorse);
    expect(picks.length).toBeLessThanOrEqual(2);
    expect(picks.length).toBeGreaterThan(0);
    for (const h of picks) {
      expect(h.analytics.evOn).toBeGreaterThanOrEqual(MC.darkhorse.minEv);
      expect(h.analytics.deltaS).toBeGreaterThanOrEqual(MC.darkhorse.minDeltaS);
      expect(h.odds >= 10 || h.popularity >= 5).toBe(true);
      expect(h.analytics.sBase).toBeGreaterThanOrEqual(MC.darkhorse.minBase);
    }
    expect(picks.map((h) => h.analytics.darkhorseRank).sort()).toEqual(picks.map((_, i) => i + 1));
    // 条件④: 基礎力が低い馬は選ばれない
    const low = analyzeRace({ entries: es.map((e, i) => ({ ...e, analytics: { raw: { speed: i === 1 ? 0 : 100 } } })), biasProfile: bp, raceMeta: {} });
    expect(low.horses[1].analytics.isDarkhorse).toBe(false);
    // 条件②: オッズ欠損ならEV=0で非該当
    const noOdds = analyzeRace({ entries: es.map((e) => ({ ...e, odds: null })), biasProfile: bp, raceMeta: {} });
    expect(noOdds.horses.some((h) => h.analytics.isDarkhorse)).toBe(false);
  });
});

describe('runFullAnalysis on sample data', () => {
  it('produces valid contracts, no NaN, Japanese labels', () => {
    const st = sampleInputs();
    const { biasProfile, raceInput, warnings } = runFullAnalysis(st.inputs, st.settings);
    expect(validateBiasProfile(biasProfile)).toEqual({ ok: true, errors: [] });
    expect(validateRaceInput(raceInput)).toEqual({ ok: true, errors: [] });
    expect(noNaN({ biasProfile, raceInput })).toBe(true);
    expect(raceInput.horses.length).toBe(12);
    expect(raceInput.raceMeta).toMatchObject({ venue: '東京', surface: 'turf', distance: 1600, going: '良', fieldSize: 12 });
    expect(warnings.some((w) => w.includes('取消'))).toBe(true);
    expect(biasProfile.trackBias.labels.summary).toMatch(/東京芝/);
    expect(biasProfile.trackBias.railBias).toBeLessThan(-0.15);
    expect(biasProfile.trackBias.railBias).toBeGreaterThan(-0.9);
    expect(biasProfile.trackBias.paceBias).toBeLessThan(0);
    const tbx = biasProfile.trackBias;
    expect(tbx.greenBeltCenter).toBeCloseTo(Math.min(0.95, Math.max(0.05, 0.5 + tbx.railBias)), 2);
    expect(tbx.greenBeltCenter).toBeLessThan(0.3);
    expect(tbx.greenBeltWidth).toBeGreaterThanOrEqual(0.1);
    expect(tbx.greenBeltWidth).toBeLessThanOrEqual(0.25);
    const lab = (x) => (Math.abs(Math.round(x * 100) / 100) < 0.15 ? 'F' : 'T');
    expect(tbx.labels.rail === 'フラット').toBe(lab(tbx.railBias) === 'F');
    expect(tbx.labels.pace === 'フラット').toBe(lab(tbx.paceBias) === 'F');
    const bs = raceInput.horses.map((h) => h.physicsParams.baseSpeed);
    expect(Math.min(...bs)).toBeGreaterThanOrEqual(15.5);
    expect(Math.max(...bs)).toBeLessThanOrEqual(17.5);
    expect(biasProfile.sampleMeta.nRaces).toBeGreaterThanOrEqual(10);
    expect(Object.values(biasProfile.jockeyMomentum).some((j) => j.source === 'C')).toBe(true);
    expect(Object.values(biasProfile.jockeyMomentum).some((j) => j.source === 'B+C')).toBe(true);
    const sumOn = raceInput.horses.reduce((a, h) => a + h.analytics.pOn, 0);
    expect(sumOn).toBeCloseTo(1, 2);
    for (const h of raceInput.horses) {
      expect(h.analytics.tScores).toBeTruthy();
      expect(Object.keys(h.analytics.raw).length).toBeGreaterThanOrEqual(5);
    }
  });

  it('sample produces a darkhorse (ミッドナイトルビー) and 騎手 with marks are matched to B/C', () => {
    const st = sampleInputs();
    const { biasProfile, raceInput } = runFullAnalysis(st.inputs, st.settings);
    const dh = raceInput.horses.filter((h) => h.analytics.isDarkhorse);
    expect(dh.length).toBeGreaterThanOrEqual(1);
    expect(dh.length).toBeLessThanOrEqual(2);
    expect(dh[0].horseName).toBe('ミッドナイトルビー');
    expect(dh[0].jockeyName).toBe('宇佐美');
    expect(biasProfile.jockeyMomentum['宇佐美']).toBeTruthy();
    expect(dh[0].physicsParams.jockeyMomentum).toBe(biasProfile.jockeyMomentum['宇佐美'].momentum);
  });

  it('surface switch separates analysis; autoAggregate OFF drops B-only jockeys', () => {
    const st = sampleInputs();
    const turf = runFullAnalysis(st.inputs, st.settings).biasProfile;
    st.inputs.surface = 'dirt';
    const dirt = runFullAnalysis(st.inputs, st.settings);
    expect(dirt.biasProfile.surface).toBe('dirt');
    expect(dirt.biasProfile.trackBias.railBias).not.toBe(turf.trackBias.railBias);
    expect(validateRaceInput(dirt.raceInput).ok).toBe(true);
    st.inputs.surface = 'turf';
    st.inputs.autoAggregateJockey = false;
    const off = runFullAnalysis(st.inputs, st.settings).biasProfile;
    expect(Object.keys(off.jockeyMomentum).sort()).toEqual(['柊', '朝倉', '神楽', '紫藤'].sort());
  });

  it('rainDelta setting changes the profile; deterministic across runs', () => {
    const st = sampleInputs();
    const a = runFullAnalysis(st.inputs, st.settings);
    const b = runFullAnalysis(st.inputs, st.settings);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    st.settings.rainDelta = 3;
    const wet = runFullAnalysis(st.inputs, st.settings);
    expect(wet.biasProfile.sampleMeta.rainDelta).toBe(3);
    expect(wet.biasProfile.trackBias.clockIndex).toBeLessThan(a.biasProfile.trackBias.clockIndex);
  });
});
