/**
 * src/main.js — 司令塔専有：初期化・タブ切替・モジュール結線
 * 結線方針: UI は store と actions のみを知る。解析・物理は main.js からのみ呼ぶ。
 */
import { store, TABS, REPLAY_PATTERN } from './core/state.js';
import { runFullAnalysis } from './analysis/biasEngine.js';
import {
  SAMPLE_RACE_META,
  SAMPLE_ENTRIES_TEXT,
  SAMPLE_TRACK_RESULTS_TEXT,
  SAMPLE_JOCKEY_RESULTS_TEXT,
} from './parser/sampleData.js';
import { runMonteCarloAsync, cancelMonteCarlo } from './sim/mcClient.js';
import { listCourseVenues } from './sim/coursePresets.js';
import { mountInputTab } from './ui/tabInput.js';
import { mountAnalysisTab } from './ui/tabAnalysis.js';
import { mountRaceViewTab } from './ui/tabRaceView.js';
import { mountVerifyStorageTab } from './ui/tabVerifyStorage.js';
import { showToast } from './ui/toast.js';

const nextFrame = () => new Promise((r) => setTimeout(r, 0));

// ───────────────────────── actions ─────────────────────────

function toast(msg, kind = 'info') {
  try {
    showToast(msg, kind);
  } catch (err) {
    console.warn('[toast]', msg, err);
  }
}

function loadSamples() {
  store.patch({
    inputs: {
      rawEntries: SAMPLE_ENTRIES_TEXT,
      rawTrackResults: SAMPLE_TRACK_RESULTS_TEXT,
      rawJockeyResults: SAMPLE_JOCKEY_RESULTS_TEXT,
      venue: SAMPLE_RACE_META.venue,
      surface: SAMPLE_RACE_META.surface,
      distance: SAMPLE_RACE_META.distance,
      going: SAMPLE_RACE_META.going,
    },
  });
  toast('サンプルデータを読み込みました', 'success');
}

let analysisSeq = 0;
async function runAnalysis() {
  const seq = ++analysisSeq;
  await nextFrame();
  if (seq !== analysisSeq) return null; // 連打・スライダー連続操作は最新のみ
  try {
    const { biasProfile, raceInput, warnings } = runFullAnalysis(store.getState('inputs'), store.getState('settings'));
    store.set('biasProfile', biasProfile);
    store.set('raceInput', raceInput);
    store.set('inputs.parseWarnings', warnings || []);
    // 入力が変わったので過去のシミュレーション結果は無効化
    store.set('simulation', { ...store.getState('simulation'), status: 'idle', progress: 0, stats: null, statsOff: null, replays: { MOST_LIKELY: null, UPSET: null, TARGET_WIN: null }, error: null });
    const horses = raceInput.horses.length;
    if (!horses) toast('出馬表から馬を読み取れませんでした', 'error');
    return { biasProfile, raceInput, warnings };
  } catch (err) {
    console.error(err);
    toast(`解析に失敗しました: ${err.message}`, 'error');
    return null;
  }
}

function pickTargetHorseId(raceInput) {
  const chosen = store.getState('settings.targetHorseId');
  if (chosen && raceInput.horses.some((h) => h.horseId === chosen)) return chosen;
  const dark = raceInput.horses.filter((h) => h.analytics?.isDarkhorse).sort((a, b) => a.analytics.darkhorseRank - b.analytics.darkhorseRank)[0];
  if (dark) return dark.horseId;
  const byEv = [...raceInput.horses].sort((a, b) => (b.analytics?.evOn ?? 0) - (a.analytics?.evOn ?? 0))[0];
  return byEv?.horseId ?? null;
}

let simRunning = false;
async function runSimulation() {
  if (simRunning) {
    toast('シミュレーション実行中です', 'info');
    return null;
  }
  let raceInput = store.getState('raceInput');
  if (!raceInput?.horses?.length) {
    await runAnalysis();
    raceInput = store.getState('raceInput');
    if (!raceInput?.horses?.length) return null;
  }
  const biasProfile = store.getState('biasProfile');
  const { trials, seed } = store.getState('settings');
  const targetHorseId = pickTargetHorseId(raceInput);
  simRunning = true;
  store.update('simulation', (s) => ({ ...s, status: 'running', progress: 0, error: null }));
  await nextFrame();
  try {
    const t0 = performance.now();
    const on = await runMonteCarloAsync(raceInput, biasProfile, {
      trials,
      seed,
      biasEnabled: true,
      targetHorseId,
      onProgress: (p) => store.set('simulation.progress', p * 0.5),
    });
    store.set('simulation.progress', 0.5);
    await nextFrame();
    const off = await runMonteCarloAsync(raceInput, biasProfile, {
      trials,
      seed,
      biasEnabled: false,
      targetHorseId,
      onProgress: (p) => store.set('simulation.progress', 0.5 + p * 0.5),
    });
    store.update('simulation', (s) => ({
      ...s,
      status: 'done',
      progress: 1,
      stats: on.stats,
      statsOff: off.stats,
      replays: on.replays,
      error: null,
    }));
    if (!store.getState('settings.targetHorseId')) store.set('settings.targetHorseId', targetHorseId);
    if (!on.replays[store.getState('view.activePattern')]) store.set('view.activePattern', REPLAY_PATTERN.MOST_LIKELY);
    toast(`${trials}回×2（バイアスON/OFF）の試行が完了しました（${((performance.now() - t0) / 1000).toFixed(1)}秒）`, 'success');
    return on;
  } catch (err) {
    if (err && err.cancelled) {
      store.update('simulation', (s) => ({ ...s, status: 'idle', progress: 0, error: null }));
      toast('シミュレーションを中断しました', 'info');
      return null;
    }
    console.error(err);
    store.update('simulation', (s) => ({ ...s, status: 'error', error: String(err?.message || err) }));
    toast(`シミュレーションに失敗しました: ${err.message}`, 'error');
    return null;
  } finally {
    simRunning = false;
  }
}

function cancelSimulation() {
  if (!simRunning) return;
  try {
    cancelMonteCarlo();
  } catch (err) {
    console.warn('[cancel]', err);
  }
}

const actions = { loadSamples, runAnalysis, runSimulation, cancelSimulation, toast };

// ───────────────────────── tabs ─────────────────────────

const TAB_MOUNTERS = {
  [TABS.INPUT]: mountInputTab,
  [TABS.ANALYSIS]: mountAnalysisTab,
  [TABS.RACE_VIEW]: mountRaceViewTab,
  [TABS.VERIFY]: mountVerifyStorageTab,
};
const tabControllers = {};

function switchTab(name) {
  if (!TAB_MOUNTERS[name]) return;
  const prev = store.getState('view.activeTab');
  document.querySelectorAll('.tabbar [data-tab]').forEach((b) => {
    const active = b.dataset.tab === name;
    b.classList.toggle('is-active', active);
    b.setAttribute('aria-selected', String(active));
  });
  document.querySelectorAll('.tab-panel').forEach((sec) => sec.classList.toggle('is-active', sec.id === `tab-${name}`));
  if (prev !== name) tabControllers[prev]?.onHide?.();
  store.set('view.activeTab', name);
  tabControllers[name]?.onShow?.();
}

// ───────────────────────── persistence ─────────────────────────

let persistTimer = null;
function schedulePersist() {
  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    if (store.persist()) store.set('meta.lastPersistAt', Date.now());
  }, 600);
}

// ───────────────────────── boot ─────────────────────────

async function boot() {
  const restored = store.restore();
  if (restored) store.set('meta.restoredAt', Date.now());
  let venues = [];
  try {
    venues = listCourseVenues();
  } catch (err) {
    console.warn('[main] listCourseVenues failed', err);
  }
  const ctx = { store, actions, catalog: { venues } };
  for (const [name, mount] of Object.entries(TAB_MOUNTERS)) {
    const root = document.getElementById(`tab-${name}`);
    if (!root) {
      console.warn(`[main] #tab-${name} が見つかりません`);
      continue;
    }
    try {
      tabControllers[name] = mount(root, ctx) || {};
    } catch (err) {
      console.error(`[main] ${name} タブのマウントに失敗`, err);
      toast(`${name} タブの初期化に失敗しました`, 'error');
    }
  }
  document.querySelectorAll('.tabbar [data-tab]').forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.tab)));

  store.subscribe('inputs', schedulePersist);
  store.subscribe('settings', schedulePersist);
  store.subscribe('verifyLog', schedulePersist);
  store.subscribe('view', schedulePersist);
  window.addEventListener('pagehide', () => store.persist());

  // 初回は架空サンプル（12頭＋当週結果）を自動ロード
  if (!restored || !store.getState('inputs.rawEntries')) loadSamples();
  switchTab(TAB_MOUNTERS[store.getState('view.activeTab')] ? store.getState('view.activeTab') : TABS.INPUT);

  const result = await runAnalysis();
  if (result?.raceInput?.horses?.length) await runSimulation();
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();

// デバッグ用（コンソールから参照）
if (typeof window !== 'undefined') window.__raceSim = { store, actions, switchTab };
