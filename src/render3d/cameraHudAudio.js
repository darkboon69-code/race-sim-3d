import { CAMERA_MODE, GATE_COLORS } from '../core/state.js';

export const CAMERA_LABELS = {
  [CAMERA_MODE.OVERHEAD]: '俯瞰',
  [CAMERA_MODE.LEADER]: '先頭追走',
  [CAMERA_MODE.FAVORITE]: '推し馬',
  [CAMERA_MODE.PHOTO_FINISH]: '写真判定',
  [CAMERA_MODE.JOCKEY_POV]: '騎手視点',
};

const damp = (k, dt) => 1 - Math.exp(-k * Math.max(0, dt));

// ───────────────────────────────────────────────────────────────
// カメラコントローラ
// ───────────────────────────────────────────────────────────────
export class CameraController {
  constructor() {
    this.pos = { x: 0, y: 100, z: 0 };
    this.look = { x: 0, y: 0, z: 100 };
    this.fov = 50;
    this.mode = null;
  }

  /**
   * @param camera THREE.PerspectiveCamera
   * @param snap  { horses:[{id,x,y,z,hx,hz,rank,s}], leaderIdx }
   * @param env   { goal:{x,z,hx,hz,nx,nz}, trackWidth, targetId }
   */
  update(camera, snap, mode, env, dt) {
    const hs = snap.horses;
    if (!hs.length) return;
    const leader = hs.find((x) => x.rank === 1) || hs[0];
    const target = hs.find((x) => x.id === env.targetId) || leader;
    let dp; let dl; let fov = 50; let k = 4;
    if (mode === CAMERA_MODE.LEADER || mode === CAMERA_MODE.FAVORITE) {
      const t = mode === CAMERA_MODE.LEADER ? leader : target;
      const side = 5;
      dp = { x: t.x - t.hx * 20 + t.hz * side, y: 6.5, z: t.z - t.hz * 20 - t.hx * side };
      dl = { x: t.x + t.hx * 14, y: 1.6, z: t.z + t.hz * 14 };
      fov = 55; k = 5;
    } else if (mode === CAMERA_MODE.JOCKEY_POV) {
      const t = target;
      dp = { x: t.x + t.hx * 0.2, y: 2.9 + (t.bob || 0), z: t.z + t.hz * 0.2 };
      dl = { x: t.x + t.hx * 60, y: 1.4, z: t.z + t.hz * 60 };
      fov = 72; k = 14;
    } else if (mode === CAMERA_MODE.PHOTO_FINISH) {
      const g = env.goal;
      // 内ラチ側の低い位置からゴール線を望遠で捉える
      const back = -(env.trackWidth * 0.5 + 16);
      dp = { x: g.x + g.nx * back - g.hx * 14, y: 2.6, z: g.z + g.nz * back - g.hz * 14 };
      dl = { x: g.x + g.nx * (env.trackWidth * 0.5), y: 1.3, z: g.z + g.nz * (env.trackWidth * 0.5) };
      fov = 24; k = 8;
    } else {
      // 俯瞰：馬群中心を上空から追う
      let cx = 0; let cz = 0; let minS = Infinity; let maxS = -Infinity;
      for (const h of hs) { cx += h.x; cz += h.z; minS = Math.min(minS, h.s); maxS = Math.max(maxS, h.s); }
      cx /= hs.length; cz /= hs.length;
      const spread = maxS - minS;
      const height = Math.min(260, 60 + spread * 0.9);
      dp = { x: cx - leader.hx * height * 0.55, y: height, z: cz - leader.hz * height * 0.55 };
      dl = { x: cx, y: 0, z: cz };
      fov = 55; k = 2.5;
    }
    if (this.mode !== mode) { this.pos = { ...dp }; this.look = { ...dl }; this.fov = fov; this.mode = mode; }
    else {
      const a = damp(k, dt || 0.016);
      for (const q of ['x', 'y', 'z']) { this.pos[q] += (dp[q] - this.pos[q]) * a; this.look[q] += (dl[q] - this.look[q]) * a; }
      this.fov += (fov - this.fov) * damp(4, dt || 0.016);
    }
    camera.position.set(this.pos.x, this.pos.y, this.pos.z);
    camera.lookAt(this.look.x, this.look.y, this.look.z);
    if (Math.abs(camera.fov - this.fov) > 0.01) { camera.fov = this.fov; camera.updateProjectionMatrix(); }
  }
}

// ───────────────────────────────────────────────────────────────
// HUD（DOM オーバーレイ）
// ───────────────────────────────────────────────────────────────
const TYPE_LABEL = { START: 'スタート', LEAD_CHANGE: '先頭交代', PACE_CALL: 'ペース', CORNER: 'コーナー', BLOCKED: '包まれる', MOVE_UP: '進出', SPURT: '追い出し', DUEL: '叩き合い', FINISH: 'ゴール', PHOTO: '写真判定' };

export const CLOSE_MARGINS = ['ハナ', 'アタマ', 'クビ'];

export function createHud(root) {
  const el = (cls, tag = 'div') => { const e = document.createElement(tag); e.className = cls; return e; };
  const hud = el('hud');
  const rank = el('hud-rank');
  const info = el('hud-info');
  const ticker = el('hud-ticker');
  const tickerText = document.createElement('span');
  ticker.appendChild(tickerText);
  const legend = el('hud-legend');
  legend.hidden = true;
  const flash = el('hud-flash');
  const slowBadge = el('hud-slow');
  slowBadge.hidden = true;
  const result = el('hud-result');
  result.hidden = true;
  hud.append(rank, info, legend, ticker, flash, slowBadge, result);
  root.appendChild(hud);

  let replay = null;
  let names = new Map();
  let numbers = new Map();
  let caps = new Map();
  let events = [];
  let lastRank = '';
  let lastInfo = '';
  let lastTick = '';
  let resultShown = false;
  let still = null;
  let stillTaken = false;
  let crossT = null;
  let flashTimer = 0;

  const chip = (id) => `<span class="chip" style="background:${caps.get(id) || '#fff'};color:${isDark(caps.get(id)) ? '#fff' : '#111'}">${numbers.get(id) ?? ''}</span>`;
  const isDark = (c) => !c || ['#111111', '#e60012', '#0068b7', '#009944'].includes(c);
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const clock = (t) => { const m = Math.floor(t / 60); return `${m}:${(t - m * 60).toFixed(1).padStart(4, '0')}`; };

  function buildResult() {
    const fo = [...(replay?.meta?.finishOrder || [])].sort((a, b) => a.rank - b.rank).slice(0, 5);
    const close = CLOSE_MARGINS.includes(fo[1]?.margin);
    const rows = fo.map((f) => `<div><span>${f.rank}着</span>${chip(f.id)}<span>${esc(names.get(f.id) || '')}</span><span class="pf-tm">${Number.isFinite(f.time) ? f.time.toFixed(1) : ''} ${esc(f.margin || '')}</span></div>`).join('');
    result.innerHTML = `<h4>${close ? '写真判定　' : ''}着順</h4><div class="pf-body">${still ? `<div class="pf-still"><img alt="ゴール写真" src="${still}"><span>PHOTO FINISH</span></div>` : ''}<div class="pf-rows">${rows}</div></div>`;
  }

  return {
    setReplay(rp) {
      replay = rp;
      names = new Map(); numbers = new Map(); caps = new Map();
      for (const hh of rp?.horses || []) {
        names.set(hh.id, hh.horseName); numbers.set(hh.id, hh.horseNumber);
        caps.set(hh.id, hh.capColor || GATE_COLORS[hh.gateNumber] || '#fff');
      }
      events = [...(rp?.commentaryEvents || [])].sort((a, b) => a.t - b.t);
      const w = [...(rp?.meta?.finishOrder || [])].sort((a, b) => a.rank - b.rank)[0];
      crossT = Number.isFinite(w?.time) ? w.time : null;
      lastRank = lastInfo = lastTick = '';
      resultShown = false; result.hidden = true; tickerText.textContent = '';
      still = null; stillTaken = false; slowBadge.hidden = true;
    },
    /** ヒートマップ凡例。tb=trackBias */
    setHeatLegend(visible, tb) {
      legend.hidden = !visible || !tb;
      if (legend.hidden) return;
      const rail = Number.isFinite(tb.railBias) ? tb.railBias : 0;
      const stops = [];
      for (let i = 0; i <= 4; i += 1) {
        const u = i / 4; const adv = -rail * (1 - 2 * u);
        stops.push(`${adv >= 0 ? `rgba(60,220,120,${(0.25 + Math.min(1, adv) * 0.7).toFixed(2)})` : `rgba(235,80,60,${(0.25 + Math.min(1, -adv) * 0.7).toFixed(2)})`} ${i * 25}%`);
      }
      const gc = Math.round((Number.isFinite(tb.greenBeltCenter) ? tb.greenBeltCenter : 0.5) * 100);
      const gw = Math.round((Number.isFinite(tb.greenBeltWidth) ? tb.greenBeltWidth : 0.15) * 100);
      const sgn = (v, a, b) => (v > 0.15 ? a : v < -0.15 ? b : '中立');
      legend.innerHTML = `<div class="lg-t">トラックバイアス</div><div class="lg-bar" style="background:linear-gradient(90deg,${stops.join(',')})"><i style="left:${gc}%;width:${gw}%"></i></div><div class="lg-l"><span>内ラチ</span><span>外ラチ</span></div><div class="lg-n"><b class="g">有利</b><b class="r">不利</b><b class="y">グリーンベルト</b></div><div class="lg-s">内外:${sgn(rail, '外有利', '内有利')} 展開:${sgn(tb.paceBias, '差し', '前残り')} 時計:${sgn(tb.clockIndex, '高速', 'タフ')}</div>`;
    },
    setSlow(on, factor) {
      slowBadge.hidden = !on;
      if (on) slowBadge.textContent = `SLOW ×${factor.toFixed(2)}`;
    },
    update(snap, t, duration, opts = {}) {
      if (!replay || !snap) return;
      const sorted = [...snap.horses].sort((a, b) => a.rank - b.rank);
      const top = sorted.slice(0, 8);
      const rk = top.map((x) => `${x.id}${x.rank}`).join(',');
      if (rk !== lastRank) {
        lastRank = rk;
        rank.innerHTML = top.map((x) => `<div><span class="rk">${x.rank}</span>${chip(x.id)}<span>${esc(names.get(x.id) || '')}</span></div>`).join('');
      }
      const rem = Math.max(0, Math.round(snap.leaderRemaining));
      const lapIdx = Math.max(0, Math.floor((replay.meta.distance - snap.leaderRemaining) / 200) - 1);
      const lapT = replay.meta.lapTimes?.[lapIdx];
      const infoHtml = `<div class="small">残り</div><div class="big">${rem}m</div><div>${clock(t)}</div>${Number.isFinite(lapT) ? `<div class="small">${(lapIdx + 1) * 200}m通過 LAP ${lapT.toFixed(1)}</div>` : ''}`;
      if (infoHtml !== lastInfo) { lastInfo = infoHtml; info.innerHTML = infoHtml; }
      let cur = '';
      for (let i = events.length - 1; i >= 0; i -= 1) {
        if (events[i].t <= t) { if (t - events[i].t < 6) cur = events[i].text || TYPE_LABEL[events[i].type] || ''; break; }
      }
      if (cur !== lastTick) { lastTick = cur; tickerText.textContent = cur; }
      // 写真判定スチル：勝ち馬がゴールを通過した瞬間に1枚撮る
      const crossed = crossT != null ? t >= crossT : snap.leaderRemaining <= 0;
      if (!crossed && stillTaken) { stillTaken = false; still = null; }
      if (crossed && !stillTaken) {
        stillTaken = true;
        try { still = opts.captureStill ? opts.captureStill() : null; } catch { still = null; }
        flash.classList.remove('go'); void flash.offsetWidth; flash.classList.add('go');
        clearTimeout(flashTimer); flashTimer = setTimeout(() => flash.classList.remove('go'), 700);
      }
      const finished = duration > 0 && (t >= duration - 0.01 || (crossed && (crossT != null ? t >= crossT + 1.8 : snap.leaderRemaining < -20)));
      if (finished !== resultShown) {
        resultShown = finished;
        result.hidden = !finished;
        if (finished) buildResult();
      }
    },
    destroy() { clearTimeout(flashTimer); hud.remove(); },
  };
}

// ───────────────────────────────────────────────────────────────
// Web Audio 合成（蹄音・歓声・ファンファーレ）
// ───────────────────────────────────────────────────────────────
const clamp01 = (x) => Math.max(0, Math.min(1, Number.isFinite(x) ? x : 0));

export function createAudioEngine() {
  let ctx = null;
  let enabled = false;
  let nodes = null;
  let disposed = false;
  let volume = 0.6;
  let lastResumeTry = 0;
  let cheer = 0; // ゴール時の歓声バースト 0..1（減衰）
  let lastUpd = 0;
  const cleanups = [];

  const AC = () => globalThis.AudioContext || globalThis.webkitAudioContext;

  function noiseBuffer(c, seconds, pink) {
    const buf = c.createBuffer(1, Math.floor(c.sampleRate * seconds), c.sampleRate);
    const d = buf.getChannelData(0);
    let b0 = 0; let b1 = 0; let b2 = 0;
    for (let i = 0; i < d.length; i += 1) {
      const w = Math.random() * 2 - 1;
      if (pink) { b0 = 0.99765 * b0 + w * 0.099046; b1 = 0.963 * b1 + w * 0.2965164; b2 = 0.57 * b2 + w * 1.0526913; d[i] = (b0 + b1 + b2 + w * 0.1848) * 0.2; } else d[i] = w;
    }
    return buf;
  }

  /** 4拍の駆歩パターン（1ループ ≒ 0.62s）を合成：低域サイン＋短いノイズのクリック */
  function hoofLoop(c) {
    const dur = 0.62; const sr = c.sampleRate;
    const buf = c.createBuffer(1, Math.floor(sr * dur), sr);
    const d = buf.getChannelData(0);
    const beats = [[0.0, 1.0], [0.16, 0.7], [0.3, 0.85], [0.43, 0.6]]; // [時刻, 強さ]
    for (const [t0, amp] of beats) {
      const n0 = Math.floor(t0 * sr); const len = Math.floor(0.07 * sr);
      let lp = 0;
      for (let i = 0; i < len && n0 + i < d.length; i += 1) {
        const t = i / sr; const env = Math.exp(-t * 55);
        lp += 0.35 * ((Math.random() * 2 - 1) - lp);
        d[n0 + i] += amp * env * (0.7 * Math.sin(2 * Math.PI * (95 - 300 * t) * t) + 0.5 * lp);
      }
    }
    return buf;
  }

  function build() {
    const Ctor = AC();
    if (!Ctor) return false;
    try {
      ctx = new Ctor();
      const master = ctx.createGain(); master.gain.value = 0.0; master.connect(ctx.destination);
      const comp = ctx.createDynamicsCompressor();
      master.disconnect(); master.connect(comp); comp.connect(ctx.destination);
      // 蹄音：2 層（再生速度を僅かにずらして馬群の厚みを出す）
      const hoofBuf = hoofLoop(ctx);
      const hoofGain = ctx.createGain(); hoofGain.gain.value = 0; hoofGain.connect(master);
      const hoofLp = ctx.createBiquadFilter(); hoofLp.type = 'lowpass'; hoofLp.frequency.value = 900; hoofLp.connect(hoofGain);
      const hoofSrcs = [1, 1.07].map((k, i) => {
        const src = ctx.createBufferSource(); src.buffer = hoofBuf; src.loop = true; src.playbackRate.value = k;
        const g = ctx.createGain(); g.gain.value = i ? 0.55 : 1; src.connect(g); g.connect(hoofLp);
        src.start(0, i * 0.21); return { src, k };
      });
      // 歓声：ピンクノイズ→ローパス（＋ゆっくりした揺らぎ）
      const crowdSrc = ctx.createBufferSource(); crowdSrc.buffer = noiseBuffer(ctx, 3, true); crowdSrc.loop = true;
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 900;
      const crowdGain = ctx.createGain(); crowdGain.gain.value = 0;
      const swell = ctx.createOscillator(); swell.frequency.value = 0.7; const swellAmt = ctx.createGain(); swellAmt.gain.value = 0.0;
      swell.connect(swellAmt); swellAmt.connect(crowdGain.gain);
      crowdSrc.connect(lp); lp.connect(crowdGain); crowdGain.connect(master);
      crowdSrc.start(); swell.start();
      const fan = ctx.createGain(); fan.gain.value = 0.9; fan.connect(master);
      nodes = { master, hoofGain, hoofLp, hoofSrcs, crowdGain, lp, swellAmt, fan, srcs: [...hoofSrcs.map((x) => x.src), crowdSrc, swell] };
      ctx.onstatechange = () => { if (enabled && ctx && ctx.state !== 'running' && document.visibilityState === 'visible') resume(); };
      return true;
    } catch {
      try { ctx?.close(); } catch { /* noop */ }
      ctx = null; nodes = null;
      return false;
    }
  }

  /** iOS: ジェスチャ内で無音バッファを再生して AudioContext を解除 */
  function playSilent() {
    try {
      const b = ctx.createBuffer(1, 1, 22050);
      const s = ctx.createBufferSource(); s.buffer = b; s.connect(ctx.destination); s.start(0);
    } catch { /* noop */ }
  }

  async function resume() {
    if (!ctx || disposed) return false;
    try {
      // 'interrupted'（iOS の電話・Siri 等）や 'suspended' から復帰
      if (ctx.state !== 'running') await ctx.resume();
      if (ctx.state === 'running') playSilent();
    } catch { /* ジェスチャ待ち */ }
    return ctx?.state === 'running';
  }

  const gesture = () => { if (enabled && ctx) { resume(); } };
  const onVis = () => {
    if (!ctx) return;
    if (document.visibilityState === 'hidden') { try { ctx.suspend(); } catch { /* noop */ } } else if (enabled) resume();
  };
  const onPageHide = () => { if (ctx) { try { ctx.suspend(); } catch { /* noop */ } } };
  const onPageShow = () => { if (enabled) resume(); };
  document.addEventListener('visibilitychange', onVis);
  globalThis.addEventListener('pagehide', onPageHide);
  globalThis.addEventListener('pageshow', onPageShow);
  document.addEventListener('touchend', gesture, { passive: true });
  document.addEventListener('click', gesture);
  cleanups.push(() => {
    document.removeEventListener('visibilitychange', onVis);
    globalThis.removeEventListener('pagehide', onPageHide);
    globalThis.removeEventListener('pageshow', onPageShow);
    document.removeEventListener('touchend', gesture);
    document.removeEventListener('click', gesture);
  });

  function applyMaster() {
    if (!ctx || !nodes) return;
    try { nodes.master.gain.setTargetAtTime(enabled ? 0.9 * volume * volume + 0.02 * volume : 0, ctx.currentTime, 0.08); } catch { /* noop */ }
  }

  return {
    /** ユーザー操作内で呼ぶこと（iOS 解除）。AudioContext が無ければ false を返し throw しない */
    async setEnabled(on) {
      try {
        enabled = !!on;
        if (enabled) {
          if (!ctx && !build()) { enabled = false; return false; }
          playSilent();
          await resume();
          applyMaster();
        } else if (nodes) applyMaster();
        return enabled;
      } catch { enabled = false; return false; }
    },
    isEnabled: () => enabled,
    isRunning: () => !!ctx && ctx.state === 'running',
    getState: () => ctx?.state || 'none',
    setVolume(v) { volume = clamp01(v); applyMaster(); },
    getVolume: () => volume,
    /** スタート時の短いファンファーレ（トランペット風 saw+LP、5音） */
    fanfare() {
      if (!enabled || !ctx || !nodes || ctx.state !== 'running') return;
      try {
        const t0 = ctx.currentTime + 0.03;
        const seq = [[392, 0, 0.16], [392, 0.18, 0.12], [392, 0.32, 0.12], [523.25, 0.46, 0.34], [659.25, 0.84, 0.5]];
        for (const [f, at, len] of seq) {
          for (const det of [0, 4]) {
            const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f + det;
            const flt = ctx.createBiquadFilter(); flt.type = 'lowpass'; flt.frequency.value = 2400; flt.Q.value = 2;
            const g = ctx.createGain();
            g.gain.setValueAtTime(0.0001, t0 + at);
            g.gain.exponentialRampToValueAtTime(0.22, t0 + at + 0.02);
            g.gain.setValueAtTime(0.2, t0 + at + len * 0.7);
            g.gain.exponentialRampToValueAtTime(0.0001, t0 + at + len + 0.08);
            o.connect(flt); flt.connect(g); g.connect(nodes.fan);
            o.start(t0 + at); o.stop(t0 + at + len + 0.12);
            o.onended = () => { try { o.disconnect(); flt.disconnect(); g.disconnect(); } catch { /* noop */ } };
          }
        }
      } catch { /* noop */ }
    },
    /** ゴール通過の大歓声（減衰付きバースト） */
    finishCheer() { cheer = 1; },
    /** @param {{ running:boolean, speed:number, crowd:number, camDist?:number }} s speed: 0..1+, crowd: 0..1, camDist: カメラ〜馬群 [m] */
    update(s) {
      if (!enabled || !ctx || !nodes) return;
      try {
        if (ctx.state !== 'running') {
          // 'interrupted' / 'suspended' からの復帰を（可視時のみ）間欠的に試す
          const now0 = performance.now();
          if (document.visibilityState === 'visible' && now0 - lastResumeTry > 1500) { lastResumeTry = now0; resume(); }
          return;
        }
        const now = ctx.currentTime;
        const dtU = Math.min(0.2, Math.max(0, now - lastUpd)); lastUpd = now;
        cheer = Math.max(0, cheer - dtU / 5);
        const run = s.running ? Math.max(0, Math.min(1.3, s.speed)) : 0;
        const dist = Number.isFinite(s.camDist) ? s.camDist : 30;
        const near = 1 / (1 + (dist / 28) ** 1.6); // 近いほど大きい（馬に寄ると 1、上空 150m で ≈0.05）
        const rate = 0.55 + run * 0.75; // 速いほど拍が速い
        for (const { src, k } of nodes.hoofSrcs) src.playbackRate.setTargetAtTime(rate * k, now, 0.15);
        nodes.hoofGain.gain.setTargetAtTime(0.9 * Math.min(1, run) * (0.12 + 0.88 * near), now, 0.15);
        nodes.hoofLp.frequency.setTargetAtTime(500 + 1200 * near, now, 0.2);
        const crowd = clamp01(s.crowd);
        const swell = s.running || cheer > 0 ? 1 : 0.25;
        const level = (0.03 + 0.3 * crowd * crowd + 0.45 * cheer) * swell;
        nodes.crowdGain.gain.setTargetAtTime(level, now, 0.25);
        nodes.swellAmt.gain.setTargetAtTime(level * 0.25, now, 0.25);
        nodes.lp.frequency.setTargetAtTime(650 + 1700 * Math.max(crowd, cheer), now, 0.3);
      } catch { /* 音声の失敗で描画を止めない */ }
    },
    dispose() {
      disposed = true;
      cleanups.forEach((f) => f());
      try { nodes?.srcs.forEach((n) => n.stop()); } catch { /* noop */ }
      try { ctx?.close(); } catch { /* noop */ }
      ctx = null; nodes = null;
    },
  };
}
