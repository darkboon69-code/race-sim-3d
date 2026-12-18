/**
 * src/core/state.js — 司令塔専有：共通JSON契約 & 共有ストアAPI
 *
 * 全部署（data-bias / race-physics / threejs-ui / qa）はこのモジュールの
 * 定数・ファクトリ・バリデータ・ストアAPIのみを介してデータをやり取りする。
 * DOM / Three.js 非依存（Node・Vitest・Web Worker から import 可能）。
 *
 * 符号系（CLAUDE.md 共通技術制約 1）:
 *   railBias   ∈ [-1, 1]  負＝内枠有利 / 正＝外枠有利
 *   paceBias   ∈ [-1, 1]  負＝前残り有利 / 正＝差し・追込有利
 *   clockIndex ∈ [-1, 1]  正＝高速・キレ重視 / 負＝タフ・パワー
 */

// ───────────────────────────────────────────────────────────────
// 1. スキーマバージョン & 列挙定数
// ───────────────────────────────────────────────────────────────

export const SCHEMA_VERSION = Object.freeze({
  BIAS_PROFILE: '1.0.0',
  RACE_INPUT: '1.0.0',
  RACE_REPLAY: '1.0.0',
  APP_STATE: '1.0.0',
});

export const SURFACE = Object.freeze({ TURF: 'turf', DIRT: 'dirt' });

/** 馬場状態（JRA表記） */
export const GOING = Object.freeze({ FIRM: '良', GOOD: '稍重', YIELDING: '重', SOFT: '不良' });

/** 日別区分と重み w_day */
export const DAY = Object.freeze({ PREV: 'prev', TODAY: 'today' });

/** 脚質と脚質係数 s_i（B_style 用） */
export const RUNNING_STYLE = Object.freeze({
  NIGE: '逃げ',
  SENKO: '先行',
  MAKURI: 'マクリ',
  SASHI: '差し',
  OIKOMI: '追込',
});
export const RUNNING_STYLE_COEF = Object.freeze({
  逃げ: 1.0,
  先行: 0.5,
  マクリ: -0.2,
  差し: -0.5,
  追込: -1.0,
});

export const SIMULATION_MODE = Object.freeze({
  BIAS_ON: 'BIAS_ON',
  BIAS_OFF: 'BIAS_OFF',
  COMPARE: 'COMPARE', // ON/OFF 両方を試行して比較
});

/** 物理6段階フェーズ */
export const PHASE = Object.freeze({
  START: 'START',
  POSITIONING: 'POSITIONING',
  CRUISE: 'CRUISE',
  CORNER_MOVE: 'CORNER_MOVE',
  SPURT: 'SPURT',
  FINISH: 'FINISH',
});
export const PHASE_ORDER = Object.freeze([
  PHASE.START,
  PHASE.POSITIONING,
  PHASE.CRUISE,
  PHASE.CORNER_MOVE,
  PHASE.SPURT,
  PHASE.FINISH,
]);

/** 描画側アニメーション状態 */
export const ANIM_STATE = Object.freeze({
  IDLE: 'idle',
  TROT: 'trot',
  CANTER: 'canter',
  GALLOP: 'gallop',
  SPRINT: 'sprint',
  EASE: 'ease', // ゴール後の流し
});

/** 代表レース3パターン */
export const REPLAY_PATTERN = Object.freeze({
  MOST_LIKELY: 'MOST_LIKELY',
  UPSET: 'UPSET',
  TARGET_WIN: 'TARGET_WIN',
});

export const COMMENTARY_TYPE = Object.freeze({
  START: 'START',
  LEAD_CHANGE: 'LEAD_CHANGE',
  PACE_CALL: 'PACE_CALL',
  CORNER: 'CORNER',
  BLOCKED: 'BLOCKED',
  MOVE_UP: 'MOVE_UP',
  SPURT: 'SPURT',
  DUEL: 'DUEL',
  FINISH: 'FINISH',
  PHOTO: 'PHOTO',
});

/** 5種カメラ */
export const CAMERA_MODE = Object.freeze({
  OVERHEAD: 'OVERHEAD', // 俯瞰
  LEADER: 'LEADER', // 先頭追走
  FAVORITE: 'FAVORITE', // 推し馬追走
  PHOTO_FINISH: 'PHOTO_FINISH', // ゴール前写真判定
  JOCKEY_POV: 'JOCKEY_POV', // 騎手視点
});

export const TABS = Object.freeze({
  INPUT: 'input',
  ANALYSIS: 'analysis',
  RACE_VIEW: 'raceView',
  VERIFY: 'verify',
});

/** JRA 枠色（1〜8枠：帽色） */
export const GATE_COLORS = Object.freeze([
  null,
  '#ffffff',
  '#111111',
  '#e60012',
  '#0068b7',
  '#f6d000',
  '#009944',
  '#f08300',
  '#f19ec2',
]);

// ───────────────────────────────────────────────────────────────
// 2. 仕様定数（docs/SPEC.md 4.2 / 4.3）— 各部署はハードコードせずここを参照
// ───────────────────────────────────────────────────────────────

export const MODEL_CONSTANTS = Object.freeze({
  // 基礎能力
  tScoreClip: [20, 80],
  defaultBaseWeights: Object.freeze({ speed: 0.4, recent: 0.25, last3f: 0.2, course: 0.15, extra: 0.2 }),
  // 当週バイアス
  dayWeight: Object.freeze({ today: 1.0, prev: 0.6 }),
  distWeight: Object.freeze({ nearRangeM: 400, near: 1.0, far: 0.6 }),
  rankWeight: Object.freeze({ 1: 1.0, 2: 0.65, 3: 0.4 }),
  lambdaSampleK: 4.0, // λ = N_eff / (N_eff + 4.0)
  gate: Object.freeze({ center: 4.5, scale: 3.5, topNorm: 0.35, scoreCoef: 3.5 }),
  style: Object.freeze({ cRef: 0.45, cScale: 0.25, scoreCoef: 4.0 }),
  pace: Object.freeze({ l3fStd: Object.freeze({ turf: 34.8, dirt: 37.5 }), scoreCoef: 2.5, tClip: 1.5 }),
  pedigree: Object.freeze({ p0: 0.25, m: 3.0, sireW: 0.65, damSireW: 0.35, maxWeight: 2.5 }),
  // 騎手モメンタム
  jockey: Object.freeze({ mu0: 0.25, M: 6.0, Mu: 5.0, rateCoef: 2.0, upsetCoef: 2.5, upsetClip: [-1.0, 1.5], clip: [-4.0, 5.0], physNorm: 5.0 }),
  // 直前補正
  quick: Object.freeze({ bodyWeightThresholdKg: 8, maxPenalty: -5.0, rainLevels: [0, 1, 2, 3] }),
  // ON/OFF 比較・特注穴馬
  softmaxTau: 6.5,
  darkhorse: Object.freeze({ minOdds: 10.0, minPopularity: 5, minEv: 1.15, minDeltaS: 2.5, minDeltaP: 0.02, minRatio: 1.35, minBase: 43.0, maxPicks: 2 }),
  // 物理
  physics: Object.freeze({
    dt: 0.1,
    clockSpeedCoef: 0.025, // v_eff = v_base(1 + 0.025 I_clk)
    railDragCoef: 0.035, // C_drag 内外項
    greenBeltDragCoef: 0.015, // C_drag グリーンベルト項
    frontLoadCoef: 0.12, // K_front = 1 + 0.12 B_pace
    closeCoef: 0.02, // K_close = 1 + 0.020 B_pace
    slipstreamReduction: 0.1,
    jockeyLaneNoiseCoef: 0.55,
    jockeySpurtErrCoef: 0.5,
    reactionBaseSec: 0.4,
    jockeyReactionCoef: 0.25,
  }),
  monteCarlo: Object.freeze({ minTrials: 100, maxTrials: 1000, defaultTrials: 300 }),
});

// ───────────────────────────────────────────────────────────────
// 3. 共通ユーティリティ
// ───────────────────────────────────────────────────────────────

export const clamp = (x, lo, hi) => (Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : lo <= 0 && hi >= 0 ? 0 : lo);
/** 符号系 [-1, 1] へ安全クリップ（NaN → 0） */
export const clampSigned = (x) => clamp(Number(x), -1, 1);

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const deepClone = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

// ───────────────────────────────────────────────────────────────
// 4. JSON契約（JSDoc 型定義）
// ───────────────────────────────────────────────────────────────

/**
 * @typedef {Object} TrackBias
 * @property {number} railBias         [-1,1] 負=内有利 / 正=外有利
 * @property {number} greenBeltCenter  [0,1]  グリーンベルト中心（0=内ラチ, 1=外ラチ の正規化レーン u_gb）
 * @property {number} greenBeltWidth   (0,1]  σ_gb（正規化レーン幅）
 * @property {number} paceBias         [-1,1] 負=前残り / 正=差し・追込
 * @property {number} clockIndex       [-1,1] 正=高速・キレ / 負=タフ・パワー
 * @property {{rail:string, pace:string, clock:string, summary:string}} labels  表示用ラベル
 *
 * @typedef {Object} BiasProfileJSON
 * @property {string} schemaVersion
 * @property {string} venue              競馬場名（例: '東京'）
 * @property {'turf'|'dirt'} surface
 * @property {string} going              馬場状態（'良'等）
 * @property {{ nRaces:number, nEff:number, lambdaSample:number, days:string[], rainDelta:number }} sampleMeta
 * @property {TrackBias} trackBias
 * @property {Array<{ name:string, role:'sire'|'damSire', rate:number, weight:number, n:number }>} pedigreeHotList
 * @property {Object<string, { jockeyName:string, starts:number, record:[number,number,number,number], placeRate:number, mRate:number, upset:number, score:number, momentum:number, source:'B'|'C'|'B+C' }>} jockeyMomentum
 *   key=正規化騎手名。score=S_jockey ∈ [-4,5], momentum=M_j ∈ [-1,1]
 *
 * @typedef {Object} HorseAnalytics
 * @property {Object<string,number>} tScores   指数項目ごとの偏差値
 * @property {number} sBase
 * @property {{gate:number, style:number, pace:number, pedigree:number, total:number}} sBias
 * @property {number} sJockey
 * @property {number} sQuick
 * @property {number} scoreOff   バイアスOFF総合スコア
 * @property {number} scoreOn    バイアスON総合スコア
 * @property {number} deltaS     scoreOn - scoreOff
 * @property {number} pOff
 * @property {number} pOn
 * @property {number} deltaP     pOn - pOff
 * @property {number} ratio      R_i = pOn / pOff
 * @property {number} evOn       pOn * odds
 * @property {boolean} isDarkhorse
 * @property {number} darkhorseRank  0=非該当, 1..2=優先順位
 *
 * @typedef {Object} PhysicsParams
 * @property {number} baseSpeed        v_base [m/s]
 * @property {number} acceleration     [m/s^2]
 * @property {number} stamina          [0,1] スタミナ容量
 * @property {number} closingKick      末脚係数 [0,1]
 * @property {number} gateSkill        スタート巧拙 [0,1]
 * @property {number} guts             並走根性 [0,1]
 * @property {number} preferredLane    希望レーン u [0,1]
 * @property {number} jockeyMomentum   M_j ∈ [-1,1]
 * @property {number} paceAffinity     脚質由来（RUNNING_STYLE_COEF） [-1,1]
 *
 * @typedef {Object} HorseEntry
 * @property {string} horseId          'h01' 形式（馬番2桁）
 * @property {number} horseNumber
 * @property {number} gateNumber       1..8
 * @property {string} horseName
 * @property {string} jockeyName
 * @property {string} runningStyle     RUNNING_STYLE の値
 * @property {number|null} odds
 * @property {number|null} popularity
 * @property {number|null} bodyWeightDiff
 * @property {{ sire:string, damSire:string }} pedigree
 * @property {{ raw:Object<string,number> } & Partial<HorseAnalytics>} analytics
 * @property {PhysicsParams} physicsParams
 *
 * @typedef {Object} RaceInputJSON
 * @property {string} schemaVersion
 * @property {{ venue:string, raceNumber:number|null, raceName:string, surface:'turf'|'dirt', distance:number, going:string, courseId:string, fieldSize:number, direction:'right'|'left' }} raceMeta
 * @property {'BIAS_ON'|'BIAS_OFF'|'COMPARE'} simulationMode
 * @property {HorseEntry[]} horses
 *
 * @typedef {Object} ReplayHorseState
 * @property {string} id           horseId
 * @property {number} s            スタートからの走行距離 [m]
 * @property {number} w            内ラチからの横位置 [m]
 * @property {number} v            速度 [m/s]
 * @property {number} staminaPct   残スタミナ [0,100]
 * @property {string} phase        PHASE
 * @property {string} animState    ANIM_STATE
 * @property {boolean} isBlocked
 *
 * @typedef {Object} CourseGeometry  スタジアム型オーバル（直線2本＋半円コーナー2つ）
 *   周回座標 p ∈ [0, lapLength)、レース進行方向に増加。区間:
 *     [0, πR)                : コーナーA（1-2角）
 *     [πR, πR+L)             : 向正面
 *     [πR+L, 2πR+L)          : コーナーB（3-4角）
 *     [2πR+L, 2πR+2L)        : ホームストレッチ（終端で p=lapLength≡0 → コーナーAへ）
 *   ゴール板 pGoal = 2πR + L + homeStretchToGoal（homeStretchToGoal ≤ L）
 *   走行距離 s の馬の周回座標 p = mod(pGoal − distance + s, lapLength)  → courseLapPosition()
 *   コーナー上で横位置 w[m] の実半径は R + w（距離ロス R/(R+w) の根拠）
 * @property {number} lapLength          2L + 2πR [m]
 * @property {number} straightLength     L [m]
 * @property {number} cornerRadius       R [m]（内ラチ基準）
 * @property {number} trackWidth         コース幅 [m]（w の上限）
 * @property {number} homeStretchToGoal  4角出口→ゴール板の距離（=直線の長さ表示）[m]
 * @property {'left'|'right'} direction  左回り/右回り（描画のミラー用）
 *
 * @typedef {Object} RaceReplayJSON
 * @property {string} schemaVersion
 * @property {{ pattern:string, seed:number, trialIndex:number, biasEnabled:boolean, courseId:string, surface:string, distance:number, trackWidth:number, dt:number, keyframeInterval:number, durationSec:number,
 *              course:CourseGeometry, finishOrder:Array<{ id:string, rank:number, time:number, margin:string }>, lapTimes:number[] }} meta
 *   finishOrder.time はゴール通過時刻 [s]（1/1000秒線形補間）, margin は着差表記（'ハナ','クビ','1/2','1','大差' 等）
 *   lapTimes は 200m ごとのラップ [s]（先頭馬基準）
 * @property {Array<{ id:string, horseNumber:number, gateNumber:number, horseName:string, jockeyName:string, capColor:string }>} horses
 * @property {Array<{ t:number, states:ReplayHorseState[] }>} keyframes
 * @property {Array<{ t:number, distRemaining:number, type:string, horseIds:string[], priority:number, cameraHint:string|null, text?:string }>} commentaryEvents
 */

// ───────────────────────────────────────────────────────────────
// 5. ファクトリ（空テンプレート生成）
// ───────────────────────────────────────────────────────────────

/** @returns {BiasProfileJSON} */
export function createBiasProfile(overrides = {}) {
  const base = {
    schemaVersion: SCHEMA_VERSION.BIAS_PROFILE,
    venue: '',
    surface: SURFACE.TURF,
    going: GOING.FIRM,
    sampleMeta: { nRaces: 0, nEff: 0, lambdaSample: 0, days: [], rainDelta: 0 },
    trackBias: {
      railBias: 0,
      greenBeltCenter: 0.5,
      greenBeltWidth: 0.15,
      paceBias: 0,
      clockIndex: 0,
      labels: { rail: 'フラット', pace: 'フラット', clock: '標準', summary: 'バイアスなし' },
    },
    pedigreeHotList: [],
    jockeyMomentum: {},
  };
  return mergeDeep(base, overrides);
}

/** @returns {PhysicsParams} */
export function createPhysicsParams(overrides = {}) {
  return {
    baseSpeed: 16.5,
    acceleration: 1.0,
    stamina: 0.5,
    closingKick: 0.5,
    gateSkill: 0.5,
    guts: 0.5,
    preferredLane: 0.2,
    jockeyMomentum: 0,
    paceAffinity: 0,
    ...overrides,
  };
}

/** @returns {HorseEntry} */
export function createHorseEntry(overrides = {}) {
  const n = Number(overrides.horseNumber) || 1;
  const base = {
    horseId: makeHorseId(n),
    horseNumber: n,
    gateNumber: 1,
    horseName: '',
    jockeyName: '',
    runningStyle: RUNNING_STYLE.SENKO,
    odds: null,
    popularity: null,
    bodyWeightDiff: null,
    pedigree: { sire: '', damSire: '' },
    analytics: { raw: {} },
    physicsParams: createPhysicsParams(),
  };
  return mergeDeep(base, overrides);
}

/** @returns {RaceInputJSON} */
export function createRaceInput(overrides = {}) {
  const base = {
    schemaVersion: SCHEMA_VERSION.RACE_INPUT,
    raceMeta: {
      venue: '',
      raceNumber: null,
      raceName: '',
      surface: SURFACE.TURF,
      distance: 1600,
      going: GOING.FIRM,
      courseId: '',
      fieldSize: 0,
      direction: 'left',
    },
    simulationMode: SIMULATION_MODE.COMPARE,
    horses: [],
  };
  const out = mergeDeep(base, { ...overrides, horses: undefined });
  out.horses = (overrides.horses || []).map((h) => createHorseEntry(h));
  out.raceMeta.fieldSize = out.horses.length || out.raceMeta.fieldSize;
  return out;
}

/** @returns {RaceReplayJSON} */
export function createRaceReplay(overrides = {}) {
  const base = {
    schemaVersion: SCHEMA_VERSION.RACE_REPLAY,
    meta: {
      pattern: REPLAY_PATTERN.MOST_LIKELY,
      seed: 0,
      trialIndex: 0,
      biasEnabled: true,
      courseId: '',
      surface: SURFACE.TURF,
      distance: 1600,
      trackWidth: 25,
      course: createCourseGeometry(),
      dt: MODEL_CONSTANTS.physics.dt,
      keyframeInterval: MODEL_CONSTANTS.physics.dt,
      durationSec: 0,
      finishOrder: [],
      lapTimes: [],
    },
    horses: [],
    keyframes: [],
    commentaryEvents: [],
  };
  const out = mergeDeep(base, { ...overrides, horses: undefined, keyframes: undefined, commentaryEvents: undefined });
  out.horses = overrides.horses ? deepClone(overrides.horses) : [];
  out.keyframes = overrides.keyframes ? deepClone(overrides.keyframes) : [];
  out.commentaryEvents = overrides.commentaryEvents ? deepClone(overrides.commentaryEvents) : [];
  return out;
}

/** @returns {CourseGeometry} 東京芝相当の既定値 */
export function createCourseGeometry(overrides = {}) {
  return {
    lapLength: 0, // 下で算出
    straightLength: 525,
    cornerRadius: 130,
    trackWidth: 25,
    homeStretchToGoal: 525,
    direction: 'left',
    ...overrides,
    ...(() => {
      const L = overrides.straightLength ?? 525;
      const R = overrides.cornerRadius ?? 130;
      return { lapLength: overrides.lapLength ?? 2 * L + 2 * Math.PI * R };
    })(),
  };
}

/** ゴール板の周回座標 pGoal */
export function courseGoalP(course) {
  return 2 * Math.PI * course.cornerRadius + course.straightLength + course.homeStretchToGoal;
}

/** 走行距離 s → 周回座標 p */
export function courseLapPosition(course, distance, s) {
  const L = course.lapLength;
  return ((((courseGoalP(course) - distance + s) % L) + L) % L);
}

/**
 * 周回座標 p の区間判定。
 * @returns {{ segment:'cornerA'|'backstretch'|'cornerB'|'homestretch', along:number, isCorner:boolean }}
 *   along = 区間先頭からの距離（内ラチ基準）
 */
export function courseSegmentAt(course, p) {
  const R = course.cornerRadius;
  const L = course.straightLength;
  const c = Math.PI * R;
  const q = ((p % course.lapLength) + course.lapLength) % course.lapLength;
  if (q < c) return { segment: 'cornerA', along: q, isCorner: true };
  if (q < c + L) return { segment: 'backstretch', along: q - c, isCorner: false };
  if (q < 2 * c + L) return { segment: 'cornerB', along: q - c - L, isCorner: true };
  return { segment: 'homestretch', along: q - 2 * c - L, isCorner: false };
}

/** 馬番→horseId（'h01'〜'h18'） */
export function makeHorseId(horseNumber) {
  return `h${String(Math.max(0, Math.trunc(Number(horseNumber) || 0))).padStart(2, '0')}`;
}

/**
 * JRA 標準枠割り（欠損時の枠番補完）: 頭数 fieldSize, 馬番 n → 枠番 1..8
 * 8頭以下は馬番=枠番。9頭以上は外枠から2頭ずつ（16頭超は外枠3頭）。
 */
export function jraGateNumber(horseNumber, fieldSize) {
  const n = Math.trunc(horseNumber);
  const N = Math.trunc(fieldSize);
  if (!(n >= 1) || !(N >= 1) || n > N) return null;
  if (N <= 8) return n;
  const sizes = new Array(8).fill(1);
  let extra = N - 8;
  for (let g = 7; g >= 0 && extra > 0; g -= 1) { sizes[g] += 1; extra -= 1; }
  for (let g = 7; g >= 0 && extra > 0; g -= 1) { sizes[g] += 1; extra -= 1; }
  let acc = 0;
  for (let g = 0; g < 8; g += 1) {
    acc += sizes[g];
    if (n <= acc) return g + 1;
  }
  return 8;
}

// ───────────────────────────────────────────────────────────────
// 6. バリデータ（{ ok, errors } を返す。例外は投げない）
// ───────────────────────────────────────────────────────────────

function checkSigned(errors, path, v) {
  if (!isNum(v) || v < -1 || v > 1) errors.push(`${path} must be a finite number in [-1, 1] (got ${v})`);
}

/** @param {BiasProfileJSON} p */
export function validateBiasProfile(p) {
  const errors = [];
  if (!isObj(p)) return { ok: false, errors: ['BiasProfileJSON must be an object'] };
  if (typeof p.schemaVersion !== 'string') errors.push('schemaVersion missing');
  if (!Object.values(SURFACE).includes(p.surface)) errors.push(`surface must be one of ${Object.values(SURFACE)}`);
  if (!isObj(p.sampleMeta)) errors.push('sampleMeta missing');
  const tb = p.trackBias;
  if (!isObj(tb)) errors.push('trackBias missing');
  else {
    checkSigned(errors, 'trackBias.railBias', tb.railBias);
    checkSigned(errors, 'trackBias.paceBias', tb.paceBias);
    checkSigned(errors, 'trackBias.clockIndex', tb.clockIndex);
    if (!isNum(tb.greenBeltCenter) || tb.greenBeltCenter < 0 || tb.greenBeltCenter > 1) errors.push('trackBias.greenBeltCenter must be in [0, 1]');
    if (!isNum(tb.greenBeltWidth) || tb.greenBeltWidth <= 0 || tb.greenBeltWidth > 1) errors.push('trackBias.greenBeltWidth must be in (0, 1]');
  }
  if (!Array.isArray(p.pedigreeHotList)) errors.push('pedigreeHotList must be an array');
  if (!isObj(p.jockeyMomentum)) errors.push('jockeyMomentum must be an object');
  else {
    for (const [k, j] of Object.entries(p.jockeyMomentum)) {
      if (!isObj(j)) { errors.push(`jockeyMomentum.${k} must be an object`); continue; }
      checkSigned(errors, `jockeyMomentum.${k}.momentum`, j.momentum);
      if (!isNum(j.score)) errors.push(`jockeyMomentum.${k}.score must be finite`);
    }
  }
  return { ok: errors.length === 0, errors };
}

/** @param {RaceInputJSON} r */
export function validateRaceInput(r) {
  const errors = [];
  if (!isObj(r)) return { ok: false, errors: ['RaceInputJSON must be an object'] };
  if (typeof r.schemaVersion !== 'string') errors.push('schemaVersion missing');
  if (!isObj(r.raceMeta)) errors.push('raceMeta missing');
  else {
    if (!Object.values(SURFACE).includes(r.raceMeta.surface)) errors.push('raceMeta.surface invalid');
    if (!isNum(r.raceMeta.distance) || r.raceMeta.distance <= 0) errors.push('raceMeta.distance must be > 0');
  }
  if (!Object.values(SIMULATION_MODE).includes(r.simulationMode)) errors.push('simulationMode invalid');
  if (!Array.isArray(r.horses)) errors.push('horses must be an array');
  else {
    const ids = new Set();
    r.horses.forEach((h, i) => {
      const p = `horses[${i}]`;
      if (!isObj(h)) { errors.push(`${p} must be an object`); return; }
      if (typeof h.horseId !== 'string' || !h.horseId) errors.push(`${p}.horseId missing`);
      else if (ids.has(h.horseId)) errors.push(`${p}.horseId duplicated: ${h.horseId}`);
      else ids.add(h.horseId);
      if (!isNum(h.horseNumber) || h.horseNumber < 1) errors.push(`${p}.horseNumber invalid`);
      if (!isNum(h.gateNumber) || h.gateNumber < 1 || h.gateNumber > 8) errors.push(`${p}.gateNumber must be 1..8`);
      if (typeof h.horseName !== 'string' || !h.horseName) errors.push(`${p}.horseName missing`);
      if (h.odds != null && (!isNum(h.odds) || h.odds < 1)) errors.push(`${p}.odds must be >= 1 or null`);
      if (!isObj(h.physicsParams)) errors.push(`${p}.physicsParams missing`);
      else {
        for (const [k, v] of Object.entries(h.physicsParams)) if (!isNum(v)) errors.push(`${p}.physicsParams.${k} must be finite`);
        checkSigned(errors, `${p}.physicsParams.jockeyMomentum`, h.physicsParams.jockeyMomentum);
      }
    });
  }
  return { ok: errors.length === 0, errors };
}

/** @param {RaceReplayJSON} rp */
export function validateRaceReplay(rp) {
  const errors = [];
  if (!isObj(rp)) return { ok: false, errors: ['RaceReplayJSON must be an object'] };
  if (typeof rp.schemaVersion !== 'string') errors.push('schemaVersion missing');
  if (!isObj(rp.meta)) errors.push('meta missing');
  else {
    if (!Object.values(REPLAY_PATTERN).includes(rp.meta.pattern)) errors.push('meta.pattern invalid');
    if (!Number.isInteger(rp.meta.seed)) errors.push('meta.seed must be an integer');
    if (!Array.isArray(rp.meta.finishOrder)) errors.push('meta.finishOrder must be an array');
  }
  if (!Array.isArray(rp.horses)) errors.push('horses must be an array');
  if (!Array.isArray(rp.keyframes)) errors.push('keyframes must be an array');
  else {
    let prevT = -Infinity;
    rp.keyframes.forEach((kf, i) => {
      if (!isNum(kf?.t) || kf.t < prevT) { errors.push(`keyframes[${i}].t must be finite and non-decreasing`); return; }
      prevT = kf.t;
      if (!Array.isArray(kf.states)) { errors.push(`keyframes[${i}].states must be an array`); return; }
      kf.states.forEach((st, j) => {
        for (const k of ['s', 'w', 'v', 'staminaPct']) {
          if (!isNum(st?.[k])) { errors.push(`keyframes[${i}].states[${j}].${k} must be finite`); }
        }
        if (st && !PHASE_ORDER.includes(st.phase)) errors.push(`keyframes[${i}].states[${j}].phase invalid`);
      });
    });
  }
  if (!Array.isArray(rp.commentaryEvents)) errors.push('commentaryEvents must be an array');
  return { ok: errors.length === 0, errors };
}

// ───────────────────────────────────────────────────────────────
// 7. アプリ状態の初期形
// ───────────────────────────────────────────────────────────────

export function createInitialState() {
  return {
    schemaVersion: SCHEMA_VERSION.APP_STATE,
    /** タブ1：コピペ入力 */
    inputs: {
      rawEntries: '', // (A) 出馬表・基礎能力
      rawTrackResults: '', // (B) 当週競馬場結果
      rawJockeyResults: '', // (C) 当週騎手結果
      surface: SURFACE.TURF,
      autoAggregateJockey: true, // (B)→(C) 自動集計スイッチ
      venue: '',
      distance: 1600,
      going: GOING.FIRM,
      parseWarnings: [],
    },
    /** タブ2：重み・直前補正 */
    settings: {
      baseWeights: { ...MODEL_CONSTANTS.defaultBaseWeights },
      rainDelta: 0, // ΔG ∈ {0,1,2,3}
      trials: MODEL_CONSTANTS.monteCarlo.defaultTrials,
      seed: 20261218,
      targetHorseId: null, // 推し馬（TARGET_WIN / FAVORITE カメラ）
    },
    /** 部署1出力 */
    biasProfile: createBiasProfile(),
    raceInput: createRaceInput(),
    /** 部署2出力 */
    simulation: {
      status: 'idle', // 'idle' | 'running' | 'done' | 'error'
      progress: 0,
      stats: null, // { trials, seed, perHorse: { [horseId]: { winRate, top2Rate, placeRate, avgRank } }, biasEnabled }
      statsOff: null,
      replays: { MOST_LIKELY: null, UPSET: null, TARGET_WIN: null },
      error: null,
    },
    /** 部署3：表示状態 */
    view: {
      activeTab: TABS.INPUT,
      activePattern: REPLAY_PATTERN.MOST_LIKELY,
      cameraMode: CAMERA_MODE.OVERHEAD,
      showHeatmap: true,
      playbackSpeed: 1.0,
      autoSlow: true,
      soundEnabled: false,
    },
    /** 起動・永続化メタ（main.js が設定） */
    meta: { restoredAt: null, lastPersistAt: null },
    /** タブ4：答え合わせログ */
    verifyLog: [], // [{ id, savedAt, raceMeta, predicted: [...], actualOrder: [horseNumber...], note }]
  };
}

// ───────────────────────────────────────────────────────────────
// 8. ストアAPI（Pub/Sub, パス指定更新, localStorage 退避）
// ───────────────────────────────────────────────────────────────

export const STORAGE_KEY = 'raceSim3d.appState.v1';

/** 'a.b.c' 形式のパス取得 */
export function getAtPath(obj, path) {
  if (!path) return obj;
  return String(path).split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
}

function setAtPath(obj, path, value) {
  const keys = String(path).split('.');
  const root = Array.isArray(obj) ? [...obj] : { ...obj };
  let cur = root;
  for (let i = 0; i < keys.length - 1; i += 1) {
    const k = keys[i];
    const next = cur[k];
    cur[k] = Array.isArray(next) ? [...next] : isObj(next) ? { ...next } : {};
    cur = cur[k];
  }
  cur[keys[keys.length - 1]] = value;
  return root;
}

function mergeDeep(target, src) {
  const out = deepClone(target);
  if (!isObj(src)) return out;
  for (const [k, v] of Object.entries(src)) {
    if (v === undefined) continue;
    out[k] = isObj(v) && isObj(out[k]) ? mergeDeep(out[k], v) : deepClone(v);
  }
  return out;
}

function safeStorage() {
  try {
    if (typeof globalThis.localStorage === 'undefined') return null;
    return globalThis.localStorage;
  } catch {
    return null;
  }
}

/**
 * ストア生成。
 * - getState(path?)              : 状態（またはパス下の値）の読み取り専用スナップショット
 * - set(path, value)             : パス単位で不変更新し、購読者へ通知
 * - update(path, fn)             : set(path, fn(current))
 * - patch(partial)               : トップレベルを deep merge
 * - subscribe(path|null, fn)     : 変更購読（path 配下が変わった時のみ）。戻り値で解除
 * - reset()                      : 初期状態へ
 * - toJSON() / loadJSON(obj)     : セーブ／ロード（タブ4）
 * - persist() / restore()        : localStorage 自動退避（try/catch 保護）
 *
 * @param {{ initialState?: object, storageKey?: string, persistKeys?: string[] }} [opts]
 */
export function createStore(opts = {}) {
  const storageKey = opts.storageKey || STORAGE_KEY;
  const persistKeys = opts.persistKeys || ['inputs', 'settings', 'verifyLog', 'view'];
  let state = opts.initialState ? deepClone(opts.initialState) : createInitialState();
  /** @type {Set<{path:string|null, fn:Function}>} */
  const listeners = new Set();

  const affects = (subPath, changedPath) => {
    if (subPath == null || changedPath == null) return true;
    return subPath === changedPath || changedPath.startsWith(`${subPath}.`) || subPath.startsWith(`${changedPath}.`);
  };

  const emit = (changedPath, prev) => {
    for (const l of [...listeners]) {
      if (!affects(l.path, changedPath)) continue;
      try {
        l.fn(getAtPath(state, l.path), getAtPath(prev, l.path), changedPath);
      } catch (err) {
        // 購読者の例外でストアを止めない
        if (typeof console !== 'undefined') console.error('[store] listener error', err);
      }
    }
  };

  const api = {
    getState(path) {
      return getAtPath(state, path);
    },
    set(path, value) {
      const prev = state;
      state = setAtPath(state, path, value);
      emit(path, prev);
      return api;
    },
    update(path, fn) {
      return api.set(path, fn(getAtPath(state, path)));
    },
    patch(partial) {
      const prev = state;
      state = mergeDeep(state, partial);
      emit(null, prev);
      return api;
    },
    subscribe(path, fn) {
      const entry = { path: path ?? null, fn };
      listeners.add(entry);
      return () => listeners.delete(entry);
    },
    reset() {
      const prev = state;
      state = createInitialState();
      emit(null, prev);
      return api;
    },
    toJSON() {
      return deepClone(state);
    },
    /** @returns {{ ok:boolean, errors:string[] }} */
    loadJSON(obj) {
      if (!isObj(obj)) return { ok: false, errors: ['state JSON must be an object'] };
      const merged = mergeDeep(createInitialState(), obj);
      const errors = [];
      const b = validateBiasProfile(merged.biasProfile);
      const r = validateRaceInput(merged.raceInput);
      if (!b.ok) errors.push(...b.errors.map((e) => `biasProfile: ${e}`));
      if (!r.ok && merged.raceInput.horses.length) errors.push(...r.errors.map((e) => `raceInput: ${e}`));
      if (errors.length) return { ok: false, errors };
      const prev = state;
      state = merged;
      emit(null, prev);
      return { ok: true, errors: [] };
    },
    persist() {
      const ls = safeStorage();
      if (!ls) return false;
      try {
        const payload = { schemaVersion: SCHEMA_VERSION.APP_STATE, savedAt: Date.now() };
        for (const k of persistKeys) payload[k] = state[k];
        ls.setItem(storageKey, JSON.stringify(payload));
        return true;
      } catch {
        return false; // 容量超過・プライベートモード等
      }
    },
    restore() {
      const ls = safeStorage();
      if (!ls) return false;
      try {
        const raw = ls.getItem(storageKey);
        if (!raw) return false;
        const data = JSON.parse(raw);
        if (!isObj(data)) return false;
        const partial = {};
        for (const k of persistKeys) if (data[k] !== undefined) partial[k] = data[k];
        api.patch(partial);
        return true;
      } catch {
        return false;
      }
    },
  };
  return api;
}

/** アプリ全体で共有するシングルトンストア */
export const store = createStore();
