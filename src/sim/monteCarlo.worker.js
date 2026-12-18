/**
 * Monte Carlo Pass 1 ワーカー。メッセージ: { type:'run', raceInput, biasProfile, seed, biasEnabled, from, to }
 * 応答: { type:'progress', done, total } / { type:'result', part } / { type:'error', message }
 */
import { runTrials } from './raceSimulator.js';

self.onmessage = (ev) => {
  const m = ev.data || {};
  if (m.type !== 'run') return;
  try {
    const total = m.to - m.from;
    let last = 0;
    const part = runTrials(m.raceInput, m.biasProfile, {
      seed: m.seed,
      biasEnabled: m.biasEnabled,
      from: m.from,
      to: m.to,
      onProgress: (frac) => {
        const done = Math.round(frac * total);
        if (done !== last) { last = done; self.postMessage({ type: 'progress', done, total }); }
      },
    });
    self.postMessage({ type: 'result', part });
  } catch (e) {
    self.postMessage({ type: 'error', message: String(e && e.message ? e.message : e) });
  }
};
