// 開発用ハーネス：モックストアで 4 タブを結線する（本番では未使用）
import { createStore, createBiasProfile, createRaceInput, createRaceReplay, createCourseGeometry, courseLapPosition } from '../core/state.js';
import { mountInputTab } from './tabInput.js';
import { mountAnalysisTab } from './tabAnalysis.js';
import { mountRaceViewTab } from './tabRaceView.js';
import { mountVerifyStorageTab } from './tabVerifyStorage.js';
import { showToast } from './toast.js';

const store = createStore();
const names = ['アルファ', 'ブラボー', 'チャーリー', 'デルタ'];
const horses = names.map((n, i) => ({
  horseNumber: i + 1, gateNumber: [1, 3, 5, 8][i], horseName: n, jockeyName: `騎手${i + 1}`, odds: 3 + i * 4, popularity: i + 1, runningStyle: ['逃げ', '先行', '差し', '追込'][i],
  analytics: { raw: {}, sBase: 50 + i, sBias: { total: 0.5 - i * 0.3 }, sJockey: 0.2, sQuick: 0, pOff: 0.3 - i * 0.05, pOn: 0.28 - i * 0.04 + (i === 3 ? 0.06 : 0), deltaP: i === 3 ? 0.06 : -0.02, evOn: 0.9 + i * 0.15, isDarkhorse: i === 3, darkhorseRank: i === 3 ? 1 : 0, ratio: 1.4, deltaS: 2.6 },
}));
const course = createCourseGeometry();
const distance = 1000;
const keyframes = [];
const base = [16.4, 16.8, 17.0, 17.3];
for (let t = 0; t <= 62; t += 0.2) {
  keyframes.push({ t, states: horses.map((hh, i) => {
    const v = t < 2 ? base[i] * (t / 2) : base[i]; const s = t < 2 ? base[i] * t / 4 : base[i] * (t - 1);
    return { id: `h0${i + 1}`, s: Math.min(s, distance + 40), w: 3 + i * 4 + Math.sin(t / 3 + i) * 1.2, v, staminaPct: 100 - t, phase: 'CRUISE', animState: 'gallop', isBlocked: false };
  }) });
}
const replay = createRaceReplay({
  meta: { pattern: 'MOST_LIKELY', seed: 1, surface: 'turf', distance, course, trackWidth: 25, durationSec: 62, finishOrder: [4, 3, 2, 1].map((n, r) => ({ id: `h0${n}`, rank: r + 1, time: 58 + r * 0.2, margin: 'クビ' })), lapTimes: [12.4, 11.8, 11.5, 11.6, 11.9] },
  horses: horses.map((hh, i) => ({ id: `h0${i + 1}`, horseNumber: i + 1, gateNumber: hh.gateNumber, horseName: hh.horseName, jockeyName: hh.jockeyName, capColor: ['#ffffff', '#e60012', '#f6d000', '#f19ec2'][i] })),
  keyframes,
  commentaryEvents: [{ t: 0.5, distRemaining: 1000, type: 'START', horseIds: [], priority: 1, cameraHint: null, text: '各馬一斉にスタートしました' }, { t: 20, distRemaining: 600, type: 'CORNER', horseIds: [], priority: 1, cameraHint: null, text: '先頭はデルタ、向正面を通過' }],
});
store.set('raceInput', createRaceInput({ raceMeta: { venue: '東京', distance, surface: 'turf' }, horses }));
store.set('biasProfile', createBiasProfile({ venue: '東京', sampleMeta: { nRaces: 12, nEff: 9.5, lambdaSample: 0.7, days: ['前日', '当日'], rainDelta: 0 }, trackBias: { railBias: -0.5, paceBias: 0.2, clockIndex: 0.3, greenBeltCenter: 0.3, greenBeltWidth: 0.15, labels: { rail: '内有利', pace: 'やや差し', clock: '高速', summary: '内有利・高速馬場' } },
  pedigreeHotList: [{ name: 'テスト父', role: 'sire', rate: 0.4, weight: 1.2, n: 5 }], jockeyMomentum: { 騎手1: { jockeyName: '騎手1', starts: 6, record: [2, 1, 0, 3], placeRate: 0.5, mRate: 0.3, upset: 0.1, score: 2.2, momentum: 0.6, source: 'B' } } }));
store.set('simulation', { status: 'done', progress: 1, stats: { trials: 300, perHorse: Object.fromEntries(horses.map((x, i) => [`h0${i + 1}`, { winRate: 0.4 - i * 0.1 }])) }, statsOff: null, replays: { MOST_LIKELY: replay, UPSET: null, TARGET_WIN: null }, error: null });

const actions = { toast: showToast, loadSamples: async () => showToast('sample', 'info'), runAnalysis: async () => showToast('analysis', 'info'), runSimulation: async () => showToast('sim', 'info') };
const ctx = { store, actions };
const tabs = {
  input: mountInputTab(document.getElementById('tab-input'), ctx),
  analysis: mountAnalysisTab(document.getElementById('tab-analysis'), ctx),
  raceView: mountRaceViewTab(document.getElementById('tab-raceView'), ctx),
  verify: mountVerifyStorageTab(document.getElementById('tab-verify'), ctx),
};
let cur = 'input';
document.querySelectorAll('.tabbar button').forEach((b) => b.addEventListener('click', () => {
  tabs[cur].onHide?.(); cur = b.dataset.tab;
  document.querySelectorAll('.tab-panel').forEach((s) => s.classList.toggle('is-active', s.id === `tab-${cur}`));
  document.querySelectorAll('.tabbar button').forEach((x) => x.classList.toggle('is-active', x === b));
  tabs[cur].onShow?.();
}));
window.__h = { store, tabs, replay };
