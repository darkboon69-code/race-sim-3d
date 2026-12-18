import { CAMERA_MODE, REPLAY_PATTERN } from '../core/state.js';
import { createSceneManager } from '../render3d/sceneManager.js';
import { CAMERA_LABELS, CLOSE_MARGINS, createHud, createAudioEngine } from '../render3d/cameraHudAudio.js';
import { h, clear } from './dom.js';

const PATTERN_LABELS = { [REPLAY_PATTERN.MOST_LIKELY]: '本命決着', [REPLAY_PATTERN.UPSET]: '波乱', [REPLAY_PATTERN.TARGET_WIN]: '推し馬勝利' };
const SPEEDS = [0.25, 0.5, 1, 2, 4];

export function mountRaceViewTab(root, ctx) {
  const { store, actions } = ctx;
  const unsub = [];
  clear(root);

  const stage = h('div', { class: 'rv-stage' });
  const empty = h('div', { class: 'rv-empty' }, h('div', {}, h('div', { style: { fontSize: '16px', marginBottom: '6px' } }, 'レース映像がありません'), h('div', { class: 'small' }, 'タブ②で「シミュレーション実行」を押すと、代表3パターンのレースを観戦できます。')));
  const simProg = h('div', { class: 'progress', style: { width: '220px', margin: '10px auto 0' }, hidden: true }, h('i', {}));
  const simProgTxt = h('div', { class: 'small', style: { marginTop: '6px' }, hidden: true });
  const btnCancelSim = h('button', { type: 'button', class: 'btn', style: { marginTop: '8px' }, hidden: true }, 'シミュレーションを中断');
  btnCancelSim.addEventListener('click', () => { try { actions.cancelSimulation?.(); } catch (e) { actions.toast(`中断に失敗: ${e?.message || e}`, 'error'); } });
  empty.firstChild.append(simProg, simProgTxt, btnCancelSim);
  stage.appendChild(empty);
  function renderSimProgress() {
    const sim = store.getState('simulation') || {};
    const running = sim.status === 'running';
    simProg.hidden = simProgTxt.hidden = !running;
    btnCancelSim.hidden = !(running && typeof actions.cancelSimulation === 'function');
    if (running) { const pr = Math.round((sim.progress || 0) * 100); simProg.firstChild.style.width = `${pr}%`; simProgTxt.textContent = `シミュレーション実行中 ${pr}%`; }
  }
  const stageBox = h('div', { class: 'rv-stagebox' }, stage);

  const btnPlay = h('button', { type: 'button', class: 'btn primary' }, '▶ 再生');
  const seek = h('input', { type: 'range', class: 'rv-seek', min: 0, max: 1, step: 0.01, value: 0 });
  const timeLbl = h('span', { class: 'rv-time' }, '0.0 / 0.0 s');
  const patBtns = {}; const camBtns = {};
  const patSeg = h('div', { class: 'seg' }, ...Object.values(REPLAY_PATTERN).map((p) => (patBtns[p] = h('button', { type: 'button', onClick: () => store.set('view.activePattern', p) }, PATTERN_LABELS[p]))));
  const camSeg = h('div', { class: 'seg' }, ...Object.values(CAMERA_MODE).map((m) => (camBtns[m] = h('button', { type: 'button', onClick: () => { userCam = true; camOverride = null; store.set('view.cameraMode', m); applyView(); } }, CAMERA_LABELS[m]))));
  const speedSel = h('select', {}, ...SPEEDS.map((s) => h('option', { value: s }, `×${s}`)));
  speedSel.addEventListener('change', () => store.set('view.playbackSpeed', Number(speedSel.value)));
  const autoSlow = h('input', { type: 'checkbox' });
  autoSlow.addEventListener('change', () => store.set('view.autoSlow', autoSlow.checked));
  const heat = h('input', { type: 'checkbox' });
  heat.addEventListener('change', () => store.set('view.showHeatmap', heat.checked));
  const btnSound = h('button', { type: 'button', class: 'btn' }, '🔇 音OFF');
  const volume = h('input', { type: 'range', min: 0, max: 1, step: 0.05, value: 0.6, class: 'rv-vol', title: '音量' });
  volume.addEventListener('input', () => { store.set('view.volume', Number(volume.value)); });

  const controls = h('div', { class: 'rv-controls' },
    h('div', { class: 'row' }, btnPlay, seek, timeLbl),
    h('div', { class: 'row' }, patSeg, camSeg),
    h('div', { class: 'row' },
      h('label', { class: 'small' }, '速度 ', speedSel),
      h('label', { class: 'small' }, autoSlow, ' ゴール前スロー'),
      h('label', { class: 'small' }, heat, ' バイアス表示'),
      btnSound, h('label', { class: 'small' }, '音量 ', volume)));
  root.append(h('div', { class: 'rv-wrap' }, stageBox, controls));

  let manager = null; let hud = null; let audio = createAudioEngine();
  let raf = 0; let last = 0; let t = 0; let playing = false; let shown = false; let slow = 1;
  let loadedReplay = null; let webglFailed = false;
  let seeking = false;
  let userCam = false; let camOverride = null; let crossedFlag = false; let legendKey = '';

  const getReplay = () => store.getState(`simulation.replays.${store.getState('view.activePattern')}`) || null;

  function ensureScene() {
    if (manager || webglFailed) return;
    try {
      manager = createSceneManager(stage);
      hud = createHud(stage);
    } catch (e) {
      webglFailed = true;
      empty.firstChild.firstChild.textContent = '3D描画を初期化できませんでした';
      empty.firstChild.lastChild.textContent = `この端末では WebGL が使えない可能性があります（${e?.message || e}）`;
      empty.hidden = false;
    }
  }
  let resizeObs = null;

  function applyView() {
    const v = store.getState('view') || {};
    for (const [p, b] of Object.entries(patBtns)) b.classList.toggle('on', p === v.activePattern);
    const effCam = camOverride || v.cameraMode;
    for (const [m, b] of Object.entries(camBtns)) b.classList.toggle('on', m === effCam);
    const vol = Number.isFinite(v.volume) ? v.volume : 0.6;
    if (document.activeElement !== volume) volume.value = vol;
    audio.setVolume(vol);
    speedSel.value = String(v.playbackSpeed ?? 1);
    autoSlow.checked = !!v.autoSlow; heat.checked = !!v.showHeatmap;
    btnSound.textContent = v.soundEnabled && audio.isEnabled() ? '🔊 音ON' : '🔇 音OFF';
    btnSound.classList.toggle('on', !!v.soundEnabled && audio.isEnabled());
    if (manager) { manager.setCameraMode(effCam); manager.setHeatmapVisible(!!v.showHeatmap); manager.setTargetHorse(targetId()); }
    refreshLegend();
  }
  function refreshLegend() {
    if (!hud) return;
    const tb = store.getState('biasProfile.trackBias');
    const on = !!store.getState('view.showHeatmap') && !!manager?.hasReplay();
    const key = on ? JSON.stringify(tb) : 'off';
    if (key === legendKey) return;
    legendKey = key; hud.setHeatLegend(on, tb);
  }
  const targetId = () => store.getState('settings.targetHorseId') || bestEvId();
  function bestEvId() {
    const hs = store.getState('raceInput.horses') || [];
    let best = null;
    for (const x of hs) if (Number.isFinite(x.analytics?.evOn) && (!best || x.analytics.evOn > best.analytics.evOn)) best = x;
    return best?.horseId || null;
  }

  function loadIfNeeded(force = false) {
    const rp = getReplay();
    if (!shown) return;
    ensureScene();
    if (!manager) return;
    if (rp === loadedReplay && !force) return;
    loadedReplay = rp;
    t = 0; playing = false; resetAuto();
    if (rp && rp.keyframes?.length) {
      manager.loadReplay(rp, { biasProfile: store.getState('biasProfile'), raceInput: store.getState('raceInput'), targetHorseId: targetId() });
      hud.setReplay(rp);
      empty.hidden = true;
      seek.max = manager.getDuration(); seek.value = 0;
    } else {
      manager.loadReplay(null);
      hud.setReplay(null);
      empty.hidden = false;
    }
    applyView(); updateUi();
  }

  function resetAuto() { userCam = false; camOverride = null; crossedFlag = false; slow = 1; hud?.setSlow(false, 1); manager?.setCameraMode(store.getState('view.cameraMode')); }
  const isClose = (rp) => {
    const fo = [...(rp?.meta?.finishOrder || [])].sort((a, b) => a.rank - b.rank);
    return CLOSE_MARGINS.includes(fo[1]?.margin);
  };
  /** 残り距離 → スロー倍率（距離ベースで滑らか） */
  function slowFactor(rem, close) {
    const zone = close ? 230 : 150; const lo = close ? 0.2 : 0.25;
    const ss = (x) => { const q = Math.min(1, Math.max(0, x)); return q * q * (3 - 2 * q); };
    if (rem >= zone + 40) return 1;
    if (rem > zone) return 1 - (1 - lo) * ss((zone + 40 - rem) / 40);
    if (rem >= -15) return lo;
    return lo + (1 - lo) * ss((-15 - rem) / 25);
  }

  function updateUi() {
    const dur = manager?.getDuration() || 0;
    btnPlay.textContent = playing ? '⏸ 一時停止' : (t >= dur - 0.01 && dur > 0 ? '↺ もう一度' : '▶ 再生');
    btnPlay.disabled = !dur;
    seek.disabled = !dur;
    timeLbl.textContent = `${t.toFixed(1)} / ${dur.toFixed(1)} s`;
    if (!seeking) seek.value = t;
  }

  function tick(now) {
    raf = requestAnimationFrame(tick);
    const dtReal = Math.min(0.1, Math.max(0, (now - last) / 1000)); last = now;
    if (!manager || !manager.hasReplay()) return;
    const v = store.getState('view') || {};
    const snap = manager.getSnapshot();
    const dur = manager.getDuration();
    // ゴール前の自動スロー＋写真判定カメラ
    const close = isClose(loadedReplay);
    const rem = snap ? snap.leaderRemaining : Infinity;
    const target = v.autoSlow && snap ? slowFactor(rem, close) : 1;
    slow += (target - slow) * Math.min(1, dtReal * 8);
    const zone = close ? 230 : 150;
    if (v.autoSlow && !userCam) {
      if (rem < zone && rem > -200 && camOverride !== CAMERA_MODE.PHOTO_FINISH && v.cameraMode !== CAMERA_MODE.PHOTO_FINISH) { camOverride = CAMERA_MODE.PHOTO_FINISH; applyView(); }
      else if (camOverride && rem > zone + 60) { camOverride = null; applyView(); }
    } else if (camOverride) { camOverride = null; applyView(); }
    if (playing) {
      t += dtReal * (v.playbackSpeed || 1) * slow;
      if (t >= dur) { t = dur; playing = false; updateUi(); }
    }
    manager.setTime(t, playing ? dtReal * (v.playbackSpeed || 1) * slow : 0);
    const s2 = manager.getSnapshot();
    hud.update(s2, t, dur, { captureStill: () => manager.captureStill() });
    hud.setSlow(!!v.autoSlow && slow < 0.9 && (playing || slow < 0.9), slow);
    if (s2) {
      const crossed = s2.leaderRemaining <= 0;
      if (crossed && !crossedFlag && playing) audio.finishCheer();
      crossedFlag = crossed;
      audio.update({ running: playing, speed: s2.avgSpeed / 17, crowd: Math.max(0, Math.min(1, 1 - s2.leaderRemaining / 400)), camDist: s2.camDist });
    }
    if (Math.floor(t * 10) !== Math.floor((t - dtReal) * 10) || !playing) updateUi();
  }

  function start() { if (!raf && shown) { last = performance.now(); raf = requestAnimationFrame(tick); } }
  function stop() { if (raf) cancelAnimationFrame(raf); raf = 0; }

  btnPlay.addEventListener('click', async () => {
    if (!manager?.hasReplay()) return;
    const dur = manager.getDuration();
    if (t >= dur - 0.01) t = 0;
    playing = !playing;
    if (playing && t < 0.05) resetAuto();
    if (playing && store.getState('view.soundEnabled')) {
      const ok = await audio.setEnabled(true);
      if (ok && t < 0.5) audio.fanfare();
    }
    updateUi();
  });
  seek.addEventListener('pointerdown', () => { seeking = true; });
  seek.addEventListener('input', () => { t = Number(seek.value); seeking = true; updateUi(); });
  const endSeek = () => { seeking = false; };
  seek.addEventListener('change', endSeek); seek.addEventListener('pointerup', endSeek);
  btnSound.addEventListener('click', async () => {
    const on = !(store.getState('view.soundEnabled') && audio.isEnabled());
    store.set('view.soundEnabled', on);
    const ok = await audio.setEnabled(on);
    if (on && !ok) { store.set('view.soundEnabled', false); actions.toast('この端末では音声を再生できません', 'error'); }
    else if (on) audio.fanfare();
    applyView();
  });

  const onVis = () => { if (document.visibilityState === 'hidden') stop(); else start(); };
  document.addEventListener('visibilitychange', onVis);
  unsub.push(store.subscribe('view', applyView));
  unsub.push(store.subscribe('simulation.replays', () => loadIfNeeded()));
  unsub.push(store.subscribe('view.activePattern', () => loadIfNeeded()));
  unsub.push(store.subscribe('settings.targetHorseId', applyView));
  unsub.push(store.subscribe('biasProfile', (bp) => { legendKey = ''; manager?.setBiasProfile(bp); refreshLegend(); }));
  unsub.push(store.subscribe('simulation', renderSimProgress));
  renderSimProgress();
  applyView(); updateUi();

  return {
    onShow() {
      shown = true;
      ensureScene();
      if (manager && !resizeObs) { resizeObs = new ResizeObserver(() => manager?.resize()); resizeObs.observe(stage); }
      manager?.resize();
      loadIfNeeded();
      applyView();
      start();
    },
    onHide() { shown = false; stop(); playing = false; updateUi(); },
    destroy() {
      stop(); shown = false;
      document.removeEventListener('visibilitychange', onVis);
      unsub.forEach((f) => f());
      resizeObs?.disconnect();
      hud?.destroy(); manager?.dispose(); audio.dispose();
      manager = null; hud = null; clear(root);
    },
  };
}
