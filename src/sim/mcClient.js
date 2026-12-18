/**
 * src/sim/mcClient.js — モンテカルロの Worker 並列実行クライアント（Vitest からは import しない）。
 * Pass 1 を最大4本の Worker に試行範囲で分割し、親スレッドで統合 → Pass 2。失敗時は同期版へフォールバック。
 */
import McWorker from './monteCarlo.worker.js?worker&inline';
import { runMonteCarlo, mergeTrialResults, buildReplays, emptyMonteCarloResult } from './raceSimulator.js';
import { MODEL_CONSTANTS } from '../core/state.js';

let activeJob = null;

export function cancelMonteCarlo() {
  const job = activeJob;
  if (!job) return;
  activeJob = null;
  job.workers.forEach((w) => { try { w.terminate(); } catch { /* ignore */ } });
  job.reject({ cancelled: true });
}

function fallbackSync(raceInput, biasProfile, opts, onProgress) {
  return runMonteCarlo(raceInput, biasProfile, { ...opts, onProgress });
}

export function runMonteCarloAsync(raceInput, biasProfile, opts = {}) {
  const trials = Math.max(1, Math.trunc(opts.trials ?? MODEL_CONSTANTS.monteCarlo.defaultTrials));
  const seed = (opts.seed ?? 1) >>> 0;
  const biasEnabled = opts.biasEnabled !== false;
  const { targetHorseId = null, onProgress } = opts;
  if (activeJob) cancelMonteCarlo();
  if (!raceInput || !Array.isArray(raceInput.horses) || raceInput.horses.length === 0) {
    return Promise.resolve(emptyMonteCarloResult({ trials, seed, biasEnabled }));
  }
  const baseOpts = { trials, seed, biasEnabled, targetHorseId };

  return new Promise((resolve, reject) => {
    let workers = [];
    let settled = false;
    const job = { workers, reject: (e) => { if (!settled) { settled = true; reject(e); } } };
    const fail = () => {
      if (settled) return;
      settled = true;
      if (activeJob === job) activeJob = null;
      workers.forEach((w) => { try { w.terminate(); } catch { /* ignore */ } });
      try { resolve(fallbackSync(raceInput, biasProfile, baseOpts, onProgress)); } catch (e) { reject(e); }
    };
    try {
      if (typeof Worker === 'undefined') throw new Error('no Worker');
      const nW = Math.max(1, Math.min(4, (typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 2, trials));
      const per = Math.ceil(trials / nW);
      const done = new Array(nW).fill(0);
      const parts = [];
      let finished = 0;
      let ranges = 0;
      activeJob = job;
      for (let i = 0; i < nW; i += 1) {
        const from = i * per;
        const to = Math.min(trials, from + per);
        if (from >= to) continue;
        ranges += 1;
        const w = new McWorker();
        workers.push(w);
        w.onmessage = (ev) => {
          if (settled) return;
          const m = ev.data;
          if (m.type === 'progress') {
            done[i] = m.done;
            if (onProgress) onProgress(Math.min(1, done.reduce((a, b) => a + b, 0) / trials));
          } else if (m.type === 'result') {
            parts.push(m.part);
            done[i] = to - from;
            w.terminate();
            finished += 1;
            if (finished === ranges) {
              try {
                const out = buildReplays(raceInput, biasProfile, mergeTrialResults(parts), { seed, biasEnabled, targetHorseId });
                settled = true;
                if (activeJob === job) activeJob = null;
                if (onProgress) onProgress(1);
                resolve(out);
              } catch (e) { settled = true; if (activeJob === job) activeJob = null; reject(e); }
            }
          } else if (m.type === 'error') {
            fail();
          }
        };
        w.onerror = () => fail();
        w.postMessage({ type: 'run', raceInput, biasProfile, seed, biasEnabled, from, to });
      }
    } catch (e) {
      fail();
    }
  });
}
