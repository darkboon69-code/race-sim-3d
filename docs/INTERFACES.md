# Phase 1 モジュール間インターフェース（司令塔確定・各部署はこの署名を厳守）

データ型はすべて `src/core/state.js` の JSDoc 契約に従う。係数は `MODEL_CONSTANTS` を参照し、ハードコードしない。

## 部署1 data-bias-engineer
### src/parser/sampleData.js
- `SAMPLE_RACE_META` = `{ venue:'東京', raceNumber:11, raceName:'架空ステークス', surface:'turf', distance:1600, going:'良' }`
- `SAMPLE_ENTRIES_TEXT` (A) 架空12頭（TSV、ヘッダー付き、減量記号・全角混在を含める）
- `SAMPLE_TRACK_RESULTS_TEXT` (B) 前日・当日の当該場の芝/ダ結果（騎手・父・母父・通過順・上がり3F含む）
- `SAMPLE_JOCKEY_RESULTS_TEXT` (C) 騎手明細＋集計行 `2-1-0-5` 混在
### src/parser/inputParser.js
- `parseEntries(text, { fieldSizeHint? }) → { entries: HorseEntry[]（analytics.raw に指数列, physicsParams は既定値）, warnings: string[] }`
- `parseTrackResults(text) → { rows: TrackResultRow[], warnings }`
- `parseJockeyResults(text) → { rows: JockeyResultRow[], aggregates: { [jockey]: [w,s,t,o] }, warnings }`
- `aggregateJockeyStats(trackRows, jockeyParsed, { autoAggregate:boolean, surface? }) → { [normalizedJockey]: { jockeyName, rows, record:[1着,2着,3着,着外], source:'B'|'C'|'B+C' } }`
- `normalizeJockeyName(name) → string`
### src/analysis/biasEngine.js
- `buildBiasProfile({ trackRows, jockeyStats, surface, venue, going, distance, rainDelta }) → BiasProfileJSON`
- `analyzeRace({ entries, biasProfile, raceMeta, weights, rainDelta }) → RaceInputJSON`（analytics 全項目・physicsParams 充填済み）
- `runFullAnalysis(inputs, settings) → { biasProfile, raceInput, warnings }`  ※ inputs/settings は state の `inputs` / `settings` そのもの。main.js はこれだけを呼ぶ。
- physicsParams は **バイアス非依存**（基礎能力・脚質・騎手 M_j のみ）で決める。範囲: baseSpeed 15.5–17.5 m/s, acceleration 0.6–1.4, stamina/closingKick/gateSkill/guts 0–1, preferredLane 0–1, jockeyMomentum = M_j ∈[-1,1], paceAffinity = RUNNING_STYLE_COEF。

## 部署2 race-physics-engineer
### src/sim/coursePresets.js
- `COURSE_PRESETS: { [courseId]: { courseId, venue, surface, direction, course: CourseGeometry, distances:number[] } }`（Phase 1 は最低 東京芝/東京ダ/中山芝/中山ダ/阪神芝/京都芝）
- `resolveCourse(venue, surface, distance) → { courseId, course: CourseGeometry }`（未知の場は汎用プリセットにフォールバック）
### src/sim/raceSimulator.js
- `mulberry32(seed) → () => number`
- `simulateRace(raceInput, biasProfile, { seed, biasEnabled=true, recordReplay=false, pattern?, trialIndex? }) → { finishOrder: [{id, rank, time}], replay: RaceReplayJSON|null }`
- `runMonteCarlo(raceInput, biasProfile, { trials=300, seed, biasEnabled=true, targetHorseId=null, onProgress? }) → { stats, replays: { MOST_LIKELY, UPSET, TARGET_WIN } }`（同期）
  - `stats = { trials, seed, biasEnabled, perHorse: { [horseId]: { winRate, top2Rate, placeRate, avgRank } } }`
  - biasEnabled=false のとき trackBias を中立（rail/pace/clock=0、グリーンベルトなし）、jockeyMomentum=0 として扱う。
  - replay.meta.course に CourseGeometry を必ず格納。keyframeInterval=0.2s 推奨。commentaryEvents には日本語 `text` を付ける。
  - TARGET_WIN は targetHorseId（無ければ最高EV馬→なければ2番人気相当）が勝つ試行のシード。該当試行が無ければ最も着順が良かった試行。

## 部署3 threejs-ui-engineer
- `index.html`: `<nav class="tabbar">` に `button[data-tab="input|analysis|raceView|verify"]`、各 `<section class="tab-panel" id="tab-input|tab-analysis|tab-raceView|tab-verify">`。`<script type="module" src="/src/main.js">`。トースト用 `<div id="toast-root">`。
- 各タブ: `mountInputTab(root, ctx)`, `mountAnalysisTab(root, ctx)`, `mountRaceViewTab(root, ctx)`, `mountVerifyStorageTab(root, ctx)` → `{ onShow?(), onHide?(), destroy() }`
  - `ctx = { store, actions }`、`actions = { loadSamples(), runAnalysis(), runSimulation(), toast(msg, kind='info'|'success'|'error') }`（いずれも main.js が提供、run* は Promise を返す）
  - UI は parser/analysis/sim を直接 import しない。store（`src/core/state.js`）と ctx.actions のみ。
- `src/ui/toast.js`: `showToast(msg, kind)`（main.js が actions.toast に使う）
- タブ切替は main.js が担当: `.is-active` クラスを section と button に付け替え、`store.set('view.activeTab', ...)`、onShow/onHide を呼ぶ。
- 3D: `src/render3d/sceneManager.js` `createSceneManager(container) → { loadReplay(replay, { biasProfile, raceInput }), setHeatmapVisible(b), setCameraMode(mode), setTime(t), getDuration(), resize(), dispose() }`（内部構成は部署3の裁量）
- `src/render3d/cameraHudAudio.js` は部署3の裁量で設計（5カメラ・HUD・Web Audio）。
- 3D配置は `replay.meta.course` と state の `courseLapPosition` / `courseSegmentAt` で s,w → 平面座標へ変換。

## Phase 1 QA修正で確定した追加取り決め
- **グリーンベルト中心**（data-bias 担当）: `greenBeltCenter = clip(0.5 + 1.0 · railBias, 0.05, 0.95)`（有利側へ寄せる）。`greenBeltWidth ∈ [0.10, 0.25]`。
- **C_drag のレーン平均正規化**（physics 担当）: 仕様式 C_drag(u) を u∈[0,1] の平均で割り、平均 1.0 に正規化して適用する（バイアスは速度の「再配分」であり全体の加速にしない）。GB項の振れ幅は rail 項の振れ幅の 1/2 以下に抑える。
- **校正目標**（physics 担当）: 東京芝1600 勝ち時計中央値 ≈ 95 s（92–98 s）。バイアスOFFのシム勝率は analytics.pOff と順位相関が正、上位4頭シェア ≈ 75–85%、明確な人気薄でも勝率 0 に張り付かない。

## Phase 2 追加インターフェース（司令塔確定）

### 部署2 race-physics-engineer
- `src/sim/coursePresets.js`: JRA主要6場（東京・中山・阪神・京都・中京・新潟）の芝/ダ＋**門別（ダート・右回り）**。追加 export:
  `listCourseVenues() → Array<{ venue:string, surfaces:('turf'|'dirt')[], org:'JRA'|'NAR' }>`
- `src/sim/raceSimulator.js`: 既存 `runMonteCarlo` の結果は不変。並列化のため Pass 1 を分割可能にする（例: `runTrials(raceInput, biasProfile, { seed, biasEnabled, from, to })` と `mergeTrialResults(...)`、`buildReplays(...)`）。各試行のシードは試行インデックスから決定的に導出し、**分割・並列実行しても同期版 runMonteCarlo と stats・replays が完全一致**すること。
- `src/sim/monteCarlo.worker.js`（Worker 本体）と `src/sim/mcClient.js`:
  `runMonteCarloAsync(raceInput, biasProfile, { trials, seed, biasEnabled, targetHorseId, onProgress }) → Promise<{ stats, replays }>`
  - Worker は `import McWorker from './monteCarlo.worker.js?worker&inline'` で生成（単一HTMLビルドでもインライン化されるため）。
  - 試行を `min(4, navigator.hardwareConcurrency||2)` 本の Worker に分割して Pass 1、親スレッドで統合後 Pass 2（代表3レース）。
  - Worker 生成失敗・エラー時は同期 runMonteCarlo へ自動フォールバック。
  - `cancelMonteCarlo()` で実行中ジョブを中断できる（Promise は `{ cancelled:true }` で reject）。
  - mcClient.js / worker は Vitest から import しない（テストは runTrials/mergeTrialResults 経由で一致性を検証）。

### 部署3 threejs-ui-engineer
- `ctx.catalog = { venues: listCourseVenues() の結果 }` を main.js が渡す。入力タブの競馬場欄は select（自由入力フォールバック可）、芝/ダ選択肢は venue.surfaces に合わせる。
- `ctx.actions` に `cancelSimulation()` を追加（main.js 提供）。シミュレーション中は進捗バー＋中断ボタン。
- 永続化: main.js が `inputs/settings/verifyLog/view` を localStorage へ自動退避（600ms デバウンス＋pagehide）。UI は起動時に「前回データを復元しました」表示（`store.getState('meta.restoredAt')` があれば。main.js が設定）。
