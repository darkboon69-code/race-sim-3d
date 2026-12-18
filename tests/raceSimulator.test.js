import { describe, it, expect } from 'vitest';
import { createRaceInput, createBiasProfile, validateRaceReplay, PHASE_ORDER } from '../src/core/state.js';
import { mulberry32, simulateRace, runMonteCarlo, runTrials, mergeTrialResults, buildReplays, trialSeed } from '../src/sim/raceSimulator.js';
import { resolveCourse, COURSE_PRESETS, listCourseVenues } from '../src/sim/coursePresets.js';

const STYLES = ['逃げ', '先行', '先行', '差し', '差し', '追込'];
const AFF = { 逃げ: 1.0, 先行: 0.5, 差し: -0.5, 追込: -1.0 };

/** 能力値 z に応じた架空フィールド（odds は z 順） */
function makeField(n, { seed = 10, style = null, pref = null } = {}) {
  const rng = mulberry32(seed);
  const gauss = () => Math.sqrt(-2 * Math.log(rng() + 1e-12)) * Math.cos(2 * Math.PI * rng());
  const zs = Array.from({ length: n }, () => Math.max(-1.6, Math.min(1.6, gauss())));
  const rank = zs.map((z, i) => ({ z, i })).sort((a, b) => b.z - a.z).map((o) => o.i);
  const horses = zs.map((z, i) => {
    const st = style ? style(i) : STYLES[i % STYLES.length];
    const c = (x) => Math.min(1, Math.max(0, x));
    return {
      horseNumber: i + 1,
      gateNumber: Math.min(8, Math.ceil(((i + 1) / n) * 8)),
      horseName: `テスト${i + 1}`,
      jockeyName: `騎手${i + 1}`,
      runningStyle: st,
      odds: 2 + rank.indexOf(i) * 3,
      popularity: rank.indexOf(i) + 1,
      physicsParams: {
        baseSpeed: Math.min(17.5, Math.max(15.5, 16.5 + 0.45 * z)),
        acceleration: c(0.5 + 0.1 * gauss()) * 0.8 + 0.6,
        stamina: c(0.5 + 0.2 * z + 0.08 * gauss()),
        closingKick: c(0.5 + 0.2 * z + 0.08 * gauss()),
        gateSkill: c(0.5 + 0.2 * gauss()),
        guts: c(0.5 + 0.2 * gauss()),
        preferredLane: pref ? pref(i) : c(0.2 + 0.1 * gauss()),
        jockeyMomentum: Math.max(-1, Math.min(1, 0.3 * gauss())),
        paceAffinity: AFF[st],
      },
      analytics: i === 3 ? { raw: {}, evOn: 1.8 } : { raw: {} },
    };
  });
  const input = createRaceInput({
    raceMeta: { venue: '東京', surface: 'turf', distance: 1600, going: '良', courseId: '東京_turf', direction: 'left' },
    horses,
  });
  return { input, favId: input.horses[rank[0]].horseId };
}

const bias = (o = {}) => createBiasProfile({ trackBias: { railBias: 0, paceBias: 0, clockIndex: 0, ...o } });

describe('coursePresets', () => {
  it('has required presets and fallback', () => {
    for (const id of ['東京_turf', '東京_dirt', '中山_turf', '中山_dirt', '阪神_turf', '京都_turf']) expect(COURSE_PRESETS[id]).toBeTruthy();
    expect(resolveCourse('東京競馬場', 'turf', 1600).courseId).toBe('東京_turf');
    expect(resolveCourse('中山', 'ダ', 1800).courseId).toBe('中山_dirt');
    const g = resolveCourse('未知競馬場', 'dirt', 1200);
    expect(g.courseId).toBe('GENERIC_dirt');
    expect(g.course.lapLength).toBeGreaterThan(1000);
  });
});

describe('simulateRace', () => {
  const { input } = makeField(12);
  const b = bias();

  it('is reproducible for the same seed (finish order and replay)', () => {
    const a = simulateRace(input, b, { seed: 42, recordReplay: true });
    const c = simulateRace(input, b, { seed: 42, recordReplay: true });
    expect(c.finishOrder).toEqual(a.finishOrder);
    expect(JSON.stringify(c.replay)).toBe(JSON.stringify(a.replay));
    const d = simulateRace(input, b, { seed: 42 });
    expect(d.finishOrder).toEqual(a.finishOrder); // 記録有無で着順不変
    const e = simulateRace(input, b, { seed: 43 });
    expect(e.finishOrder.map((f) => f.time)).not.toEqual(a.finishOrder.map((f) => f.time));
  });

  it('produces plausible 1600m turf times and valid replay', () => {
    const { finishOrder, replay } = simulateRace(input, b, { seed: 1, recordReplay: true });
    expect(finishOrder).toHaveLength(12);
    expect(finishOrder[0].time).toBeGreaterThan(89);
    expect(finishOrder[0].time).toBeLessThan(99);
    const v = validateRaceReplay(replay);
    expect(v.errors).toEqual([]);
    expect(replay.meta.course.lapLength).toBeGreaterThan(0);
    expect(replay.meta.keyframeInterval).toBe(0.2);
    expect(replay.meta.finishOrder[0].margin).toBe('');
    expect(replay.meta.lapTimes.length).toBe(8);
    expect(replay.commentaryEvents.length).toBeGreaterThan(3);
    expect(replay.commentaryEvents.every((e) => typeof e.text === 'string' && e.text)).toBe(true);
    const lastT = replay.keyframes.at(-1).t;
    expect(lastT).toBeGreaterThanOrEqual(finishOrder.at(-1).time + 2.9);
    const phases = new Set();
    for (const kf of replay.keyframes) for (const s of kf.states) phases.add(s.phase);
    for (const p of PHASE_ORDER) expect(phases.has(p)).toBe(true);
  });

  it('has no NaN anywhere in keyframes', () => {
    const { replay } = simulateRace(input, b, { seed: 5, recordReplay: true });
    for (const kf of replay.keyframes) {
      expect(Number.isFinite(kf.t)).toBe(true);
      for (const s of kf.states) for (const k of ['s', 'w', 'v', 'staminaPct']) expect(Number.isFinite(s[k])).toBe(true);
    }
    for (const f of replay.meta.finishOrder) expect(Number.isFinite(f.time)).toBe(true);
  });

  it('supports an 18-horse field', () => {
    const f = makeField(18, { seed: 11 });
    const { finishOrder, replay } = simulateRace(f.input, b, { seed: 9, recordReplay: true });
    expect(finishOrder).toHaveLength(18);
    expect(validateRaceReplay(replay).ok).toBe(true);
    expect(new Set(finishOrder.map((x) => x.id)).size).toBe(18);
  });
});

describe('runMonteCarlo', () => {
  const { input, favId } = makeField(12);
  const b = bias();

  it('100 trials run fast, stats are sane and 3 patterns are valid', () => {
    const t0 = performance.now();
    const { stats, replays } = runMonteCarlo(input, b, { trials: 100, seed: 123 });
    const ms = performance.now() - t0;
    console.log(`[perf] 100 trials: ${ms.toFixed(0)} ms (incl. 3 replays)`);
    expect(ms).toBeLessThan(2000 * 2.5);
    const wins = Object.values(stats.perHorse).reduce((a, h) => a + h.winRate, 0);
    expect(wins).toBeCloseTo(1, 6);
    for (const key of ['MOST_LIKELY', 'UPSET', 'TARGET_WIN']) {
      expect(replays[key]).toBeTruthy();
      expect(replays[key].meta.pattern).toBe(key);
      expect(validateRaceReplay(replays[key]).errors).toEqual([]);
      // シードから同一着順を再現
      const again = simulateRace(input, b, { seed: replays[key].meta.seed });
      expect(again.finishOrder.map((f) => f.id)).toEqual(replays[key].meta.finishOrder.map((f) => f.id));
    }
    const target = input.horses[3].horseId; // evOn 最大（analytics.evOn=1.8）
    if (stats.perHorse[target].winRate > 0) expect(replays.TARGET_WIN.meta.finishOrder[0].id).toBe(target);
  });

  it('is deterministic and respects targetHorseId', () => {
    const a = runMonteCarlo(input, b, { trials: 60, seed: 5, targetHorseId: 'h07' });
    const c = runMonteCarlo(input, b, { trials: 60, seed: 5, targetHorseId: 'h07' });
    expect(c.stats).toEqual(a.stats);
    expect(c.replays.TARGET_WIN.meta.seed).toBe(a.replays.TARGET_WIN.meta.seed);
    const wr = a.stats.perHorse.h07.winRate;
    if (wr > 0) expect(a.replays.TARGET_WIN.meta.finishOrder[0].id).toBe('h07');
  });

  it('stronger horses win more but upsets happen (favourite 20-45%)', () => {
    const t0 = performance.now();
    let favSum = 0; let topRank = 0; let botRank = 0; let winners = 0;
    const seeds = [10, 3, 21, 5, 8, 14];
    for (const sd of seeds) {
      const f = makeField(12, { seed: sd });
      const { stats } = runMonteCarlo(f.input, b, { trials: 150, seed: 77 + sd });
      favSum += stats.perHorse[f.favId].winRate;
      const byOdds = [...f.input.horses].sort((x, y) => x.odds - y.odds).map((h) => stats.perHorse[h.horseId]);
      topRank += byOdds.slice(0, 3).reduce((a, h) => a + h.avgRank, 0) / 3;
      botRank += byOdds.slice(-3).reduce((a, h) => a + h.avgRank, 0) / 3;
      winners += Object.values(stats.perHorse).filter((h) => h.winRate > 0).length;
    }
    const fav = favSum / seeds.length;
    console.log(`[perf] ${seeds.length}x150 trials: ${(performance.now() - t0).toFixed(0)} ms; mean favourite win rate ${fav.toFixed(3)}; top3 avgRank ${(topRank / seeds.length).toFixed(2)} vs bottom3 ${(botRank / seeds.length).toFixed(2)}`);
    expect(fav).toBeGreaterThan(0.2);
    expect(fav).toBeLessThan(0.45);
    expect(topRank).toBeLessThan(botRank);
    expect(winners / seeds.length).toBeGreaterThanOrEqual(6); // 番狂わせの余地
  }, 60000);

  it('paceBias < 0 helps front runners; railBias < 0 helps inner lanes', () => {
    const f = makeField(12, { seed: 3, pref: (i) => (i < 6 ? 0.1 : 0.55) });
    const front = (h) => h.physicsParams.paceAffinity > 0.4;
    const avgRankOf = (stats, pred) => {
      const hs = f.input.horses.filter(pred);
      return hs.reduce((a, h) => a + stats.perHorse[h.horseId].avgRank, 0) / hs.length;
    };
    const kw = { trials: 200, seed: 99 };
    const pf = runMonteCarlo(f.input, bias({ paceBias: -1 }), kw).stats;
    const pb = runMonteCarlo(f.input, bias({ paceBias: 1 }), kw).stats;
    expect(avgRankOf(pf, front)).toBeLessThan(avgRankOf(pb, front));
    const inner = (h) => h.physicsParams.preferredLane < 0.3;
    const ri = runMonteCarlo(f.input, bias({ railBias: -1 }), kw).stats;
    const ro = runMonteCarlo(f.input, bias({ railBias: 1 }), kw).stats;
    expect(avgRankOf(ri, inner)).toBeLessThan(avgRankOf(ro, inner));
  }, 60000);

  it('bias ON vs OFF changes the outcome distribution; OFF ignores bias profile', () => {
    const strong = bias({ railBias: -1, paceBias: -1 });
    const kw = { trials: 200, seed: 31 };
    const on = runMonteCarlo(input, strong, { ...kw, biasEnabled: true }).stats;
    const off = runMonteCarlo(input, strong, { ...kw, biasEnabled: false }).stats;
    const neutralOff = runMonteCarlo(input, bias(), { ...kw, biasEnabled: false }).stats;
    expect(off.perHorse).toEqual(neutralOff.perHorse);
    const diff = Object.keys(on.perHorse).reduce((a, id) => a + Math.abs(on.perHorse[id].avgRank - off.perHorse[id].avgRank), 0);
    expect(diff).toBeGreaterThan(0.5);
  }, 60000);

  it('strong inner/front bias helps inner front runners (C_drag normalised)', () => {
    const f = makeField(12, { seed: 5, pref: (i) => (i < 6 ? 0.1 : 0.55) });
    const strong = bias({ railBias: -1, paceBias: -1 });
    const kw = { trials: 300, seed: 12 };
    const on = runMonteCarlo(f.input, strong, { ...kw, biasEnabled: true }).stats;
    const off = runMonteCarlo(f.input, strong, { ...kw, biasEnabled: false }).stats;
    const hs = f.input.horses.filter((h) => h.physicsParams.preferredLane < 0.3 && h.physicsParams.paceAffinity > 0.4);
    expect(hs.length).toBeGreaterThan(0);
    const mean = (st) => hs.reduce((a, h) => a + st.perHorse[h.horseId].avgRank, 0) / hs.length;
    expect(mean(on)).toBeLessThan(mean(off));
  }, 60000);

  it('median winning time on the 1600m turf fixture is 92-98 s (OFF and ON), MOST_LIKELY too', () => {
    const f = makeField(12, { seed: 7 });
    for (const be of [false, true]) {
      const ts = [];
      for (let k = 1; k <= 40; k += 1) ts.push(simulateRace(f.input, bias({ railBias: -0.3, paceBias: -0.25, clockIndex: 0.25 }), { seed: k, biasEnabled: be }).finishOrder[0].time);
      ts.sort((a, b) => a - b);
      expect(ts[20]).toBeGreaterThan(92);
      expect(ts[20]).toBeLessThan(98);
    }
    const ml = runMonteCarlo(f.input, bias(), { trials: 60, seed: 4 }).replays.MOST_LIKELY;
    expect(ml.meta.finishOrder[0].time).toBeGreaterThan(92);
    expect(ml.meta.finishOrder[0].time).toBeLessThan(98);
  }, 60000);

  it('handles an empty field without crashing', () => {
    const empty = createRaceInput({ raceMeta: { venue: '東京', surface: 'turf', distance: 1600, going: '良' }, horses: [] });
    const r = runMonteCarlo(empty, bias(), { trials: 10, seed: 1 });
    expect(r.stats.perHorse).toEqual({});
    expect(r.replays.MOST_LIKELY).toBeNull();
    expect(simulateRace(empty, bias(), { seed: 1 }).finishOrder).toEqual([]);
  });
});

describe('Phase 2: venues and parallel-capable Monte Carlo', () => {
  it('lists JRA 6 venues + 門別 and resolves every preset', () => {
    const vs = listCourseVenues();
    expect(vs.map((v) => v.venue)).toEqual(['東京', '中山', '阪神', '京都', '中京', '新潟', '門別']);
    expect(vs.find((v) => v.venue === '門別')).toEqual({ venue: '門別', surfaces: ['dirt'], org: 'NAR' });
    expect(vs.filter((v) => v.org === 'JRA').every((v) => v.surfaces.length === 2)).toBe(true);
    const dir = { 東京: 'left', 中京: 'left', 新潟: 'left', 中山: 'right', 阪神: 'right', 京都: 'right', 門別: 'right' };
    for (const v of vs) for (const sf of v.surfaces) {
      const r = resolveCourse(v.venue, sf, 1600);
      expect(r.courseId).toBe(`${v.venue}_${sf}`);
      expect(r.course.direction).toBe(dir[v.venue]);
      expect(Number.isFinite(r.course.lapLength)).toBe(true);
    }
    expect(resolveCourse('新潟', 'turf', 1000).course.straightLength).toBeCloseTo(658.7, 1);
  });

  it('simulates every venue without NaN and with valid replays; dirt slower than turf', () => {
    const f = makeField(10, { seed: 4 });
    const times = {};
    for (const v of listCourseVenues()) for (const sf of v.surfaces) {
      const input = createRaceInput({ ...f.input, raceMeta: { ...f.input.raceMeta, venue: v.venue, surface: sf, distance: 1600, courseId: `${v.venue}_${sf}` } });
      const { finishOrder, replay } = simulateRace(input, bias(), { seed: 3, recordReplay: true });
      expect(finishOrder.length).toBe(10);
      expect(finishOrder.every((o) => Number.isFinite(o.time))).toBe(true);
      expect(validateRaceReplay(replay).ok).toBe(true);
      expect(replay.meta.course.direction).toBe(resolveCourse(v.venue, sf).course.direction);
      times[`${v.venue}_${sf}`] = finishOrder[0].time;
    }
    for (const v of ['東京', '中山', '阪神', '京都', '中京', '新潟']) expect(times[`${v}_dirt`]).toBeGreaterThan(times[`${v}_turf`]);
  });

  it('plausible times across distances', () => {
    const f = makeField(10, { seed: 4 });
    const t = (venue, sf, d) => simulateRace(createRaceInput({ ...f.input, raceMeta: { ...f.input.raceMeta, venue, surface: sf, distance: d } }), bias(), { seed: 2 }).finishOrder[0].time;
    let prev = 0;
    for (const d of [1200, 1800, 2000, 2400]) { const x = t('阪神', 'turf', d); expect(x).toBeGreaterThan(prev); prev = x; expect(x / d).toBeGreaterThan(0.055); expect(x / d).toBeLessThan(0.07); }
    expect(t('中山', 'dirt', 1800)).toBeGreaterThan(t('中山', 'turf', 1800));
  });

  it('trialSeed is index-based and deterministic', () => {
    expect(trialSeed(5, 7)).toBe(trialSeed(5, 7));
    expect(trialSeed(5, 7)).not.toBe(trialSeed(5, 8));
    expect(trialSeed(5, 7)).not.toBe(trialSeed(6, 7));
  });

  it('4 shards merged equal the unsplit runMonteCarlo (stats and replays)', () => {
    const f = makeField(12, { seed: 8 });
    const b = bias({ railBias: -0.3 });
    const opts = { seed: 21, biasEnabled: true, targetHorseId: 'h05' };
    const whole = runMonteCarlo(f.input, b, { ...opts, trials: 120 });
    const parts = [3, 1, 0, 2].map((i) => runTrials(f.input, b, { ...opts, from: i * 30, to: (i + 1) * 30 }));
    const split = buildReplays(f.input, b, mergeTrialResults(parts), opts);
    expect(JSON.stringify(split)).toBe(JSON.stringify(whole));
  });

  it('null/undefined raceInput returns an empty result', () => {
    for (const x of [null, undefined]) {
      const r = runMonteCarlo(x, bias(), { trials: 5, seed: 1 });
      expect(r.stats.perHorse).toEqual({});
      expect(r.replays.MOST_LIKELY).toBeNull();
    }
  });
});
