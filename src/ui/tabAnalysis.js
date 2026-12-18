import { GATE_COLORS, MODEL_CONSTANTS } from '../core/state.js';
import { h, clear, fmt, pct, signed, debounce } from './dom.js';
import { copyTableToClipboard } from './tsv.js';

const WEIGHT_LABELS = { speed: 'スピード', recent: '近走', last3f: '上がり3F', course: 'コース適性', extra: 'その他' };

function gaugeBlock(title, value, label, left, right) {
  const v = Number.isFinite(value) ? Math.max(-1, Math.min(1, value)) : 0;
  return h('div', { style: { marginBottom: '10px' } },
    h('div', { class: 'row', style: { justifyContent: 'space-between' } }, h('b', {}, title), h('span', { class: 'small' }, `${signed(v, 2)}　${label || ''}`)),
    h('div', { class: 'gauge' }, h('i', { style: { left: `${(v + 1) * 50}%` } })),
    h('div', { class: 'gauge-labels' }, h('span', {}, left), h('span', {}, right)));
}

export function mountAnalysisTab(root, ctx) {
  const { store, actions } = ctx;
  const unsub = [];
  clear(root);
  let sortKey = 'horseNumber'; let sortDir = 1;

  // ── 操作パネル（一度だけ構築） ──
  const sliders = {};
  const weightBox = h('div', {});
  const rerun = debounce(async () => {
    try { await actions.runAnalysis(); } catch (e) { actions.toast(`解析エラー: ${e?.message || e}`, 'error'); }
  }, 450);
  for (const key of Object.keys(WEIGHT_LABELS)) {
    const val = h('span', { class: 'small' });
    const rg = h('input', { type: 'range', min: 0, max: 1, step: 0.05 });
    rg.addEventListener('input', () => {
      val.textContent = Number(rg.value).toFixed(2);
      store.set('settings.baseWeights', { ...store.getState('settings.baseWeights'), [key]: Number(rg.value) });
      rerun();
    });
    sliders[key] = { rg, val };
    weightBox.appendChild(h('div', { class: 'slider-row' }, h('span', {}, WEIGHT_LABELS[key]), rg, val));
  }
  const rainVal = h('span', { class: 'small' });
  const rain = h('input', { type: 'range', min: 0, max: 3, step: 1 });
  rain.addEventListener('input', () => { rainVal.textContent = `ΔG ${rain.value}`; store.set('settings.rainDelta', Number(rain.value)); rerun(); });
  const trials = h('input', { type: 'number', min: MODEL_CONSTANTS.monteCarlo.minTrials, max: MODEL_CONSTANTS.monteCarlo.maxTrials, step: 50 });
  trials.addEventListener('change', () => {
    const v = Math.round(Math.min(MODEL_CONSTANTS.monteCarlo.maxTrials, Math.max(MODEL_CONSTANTS.monteCarlo.minTrials, Number(trials.value) || MODEL_CONSTANTS.monteCarlo.defaultTrials)));
    trials.value = v; store.set('settings.trials', v);
  });
  const target = h('select', {});
  target.addEventListener('change', () => store.set('settings.targetHorseId', target.value || null));
  const progressBar = h('i', {});
  const simStatus = h('span', { class: 'small muted' });
  const btnSim = h('button', { type: 'button', class: 'btn accent' }, 'シミュレーション実行');
  btnSim.addEventListener('click', async () => {
    btnSim.disabled = true;
    try { await actions.runSimulation(); } catch (e) { actions.toast(`シミュレーションエラー: ${e?.message || e}`, 'error'); } finally { renderSim(); }
  });

  const btnCancel = h('button', { type: 'button', class: 'btn' }, '中断');
  btnCancel.hidden = true;
  btnCancel.addEventListener('click', () => {
    if (typeof actions.cancelSimulation === 'function') { try { actions.cancelSimulation(); actions.toast('シミュレーションを中断しています…', 'info'); } catch (e) { actions.toast(`中断に失敗: ${e?.message || e}`, 'error'); } }
  });
  const btnCopy = h('button', { type: 'button', class: 'btn' }, '解析表をExcel用にコピー');
  btnCopy.addEventListener('click', () => copyTableToClipboard(store, actions));

  const controls = h('div', { class: 'grid2' },
    h('div', { class: 'card' }, h('h3', {}, '基礎能力の重み'), weightBox,
      h('h3', { style: { marginTop: '10px' } }, '直前補正（降雨・馬場悪化）'),
      h('div', { class: 'slider-row' }, h('span', {}, '悪化段階'), rain, rainVal),
      h('div', { class: 'small muted' }, '変更すると自動で再解析します。')),
    h('div', { class: 'card' }, h('h3', {}, 'モンテカルロ'),
      h('div', { class: 'row' },
        h('label', { class: 'field' }, '試行回数(100–1000)', trials),
        h('label', { class: 'field' }, '推し馬', target)),
      h('div', { class: 'row', style: { margin: '10px 0 6px' } }, btnSim, btnCancel, simStatus),
      h('div', { class: 'progress' }, progressBar)));

  const diagBox = h('div', { class: 'card' });
  const darkBox = h('div', { class: 'card' });
  const evBox = h('div', { class: 'card' });
  const tableBox = h('div', { class: 'card' });
  root.append(controls, diagBox, tableBox, darkBox, evBox);

  // ── 描画 ──
  function renderDiag() {
    clear(diagBox);
    const bp = store.getState('biasProfile');
    const tb = bp?.trackBias;
    diagBox.appendChild(h('h2', {}, 'トラックバイアス診断'));
    if (!tb || !bp.sampleMeta || !bp.sampleMeta.nRaces) {
      diagBox.appendChild(h('div', { class: 'placeholder' }, 'まだ解析されていません。タブ①で結果を貼り付け、「解析実行」を押してください。'));
      return;
    }
    const sm = bp.sampleMeta; const lb = tb.labels || {};
    diagBox.appendChild(h('div', { class: 'small muted', style: { marginBottom: '8px' } },
      `${bp.venue || ''} ${bp.surface === 'dirt' ? 'ダート' : '芝'} ${bp.going || ''}　サンプル ${sm.nRaces}R／有効 ${fmt(sm.nEff, 1)}／信頼係数 λ=${fmt(sm.lambdaSample, 2)}${sm.days?.length ? `／${sm.days.join('・')}` : ''}${sm.rainDelta ? `／直前補正ΔG=${sm.rainDelta}` : ''}`));
    diagBox.appendChild(h('div', { style: { fontWeight: 700, marginBottom: '8px' } }, lb.summary || ''));
    diagBox.appendChild(h('div', { class: 'grid2' },
      h('div', {},
        gaugeBlock('馬場の内外', tb.railBias, lb.rail, '内有利', '外有利'),
        gaugeBlock('展開（脚質）', tb.paceBias, lb.pace, '前残り', '差し・追込'),
        gaugeBlock('時計傾向', tb.clockIndex, lb.clock, 'タフ・パワー', '高速・キレ'),
        h('div', { class: 'small muted' }, `グリーンベルト中心 ${fmt(tb.greenBeltCenter, 2)}／幅 ${fmt(tb.greenBeltWidth, 2)}（0=内ラチ 1=外ラチ）`)),
      h('div', {},
        h('h3', {}, '血統ホットリスト'),
        (bp.pedigreeHotList || []).length
          ? h('div', { class: 'row' }, ...bp.pedigreeHotList.slice(0, 10).map((p) => h('span', { class: 'badge' }, `${p.name}（${p.role === 'damSire' ? '母父' : '父'}）${pct(p.rate, 0)} n=${p.n}`)))
          : h('div', { class: 'small muted' }, '該当なし'),
        h('h3', { style: { marginTop: '10px' } }, '騎手モメンタム 上位'),
        jockeyTable(bp.jockeyMomentum))));
  }
  function jockeyTable(jm) {
    const list = Object.values(jm || {}).sort((a, b) => b.momentum - a.momentum).slice(0, 8);
    if (!list.length) return h('div', { class: 'small muted' }, 'データなし');
    return h('div', { class: 'table-wrap' }, h('table', { class: 'tbl' },
      h('thead', {}, h('tr', {}, h('th', { class: 'l' }, '騎手'), h('th', {}, '成績'), h('th', {}, 'S'), h('th', {}, 'M'))),
      h('tbody', {}, ...list.map((j) => h('tr', {}, h('td', { class: 'l' }, j.jockeyName), h('td', {}, (j.record || []).join('-')), h('td', { class: j.score >= 0 ? 'pos' : 'neg' }, signed(j.score, 2)), h('td', { class: j.momentum >= 0 ? 'pos' : 'neg' }, signed(j.momentum, 2)))))));
  }

  const COLS = [
    ['horseNumber', '馬番', (x) => x.horseNumber, (x) => String(x.horseNumber)],
    ['name', '馬名', (x) => x.horseName, (x) => x.horseName],
    ['jockey', '騎手', (x) => x.jockeyName, (x) => x.jockeyName],
    ['odds', 'オッズ', (x) => x.odds ?? 999, (x) => fmt(x.odds, 1)],
    ['sBase', 'S基礎', (x) => x.analytics?.sBase, (x) => fmt(x.analytics?.sBase, 1)],
    ['sBias', 'Sバイアス', (x) => x.analytics?.sBias?.total, (x) => signed(x.analytics?.sBias?.total, 2)],
    ['sJockey', 'S騎手', (x) => x.analytics?.sJockey, (x) => signed(x.analytics?.sJockey, 2)],
    ['sQuick', 'S直前', (x) => x.analytics?.sQuick, (x) => signed(x.analytics?.sQuick, 2)],
    ['pOff', 'P(OFF)', (x) => x.analytics?.pOff, (x) => pct(x.analytics?.pOff)],
    ['pOn', 'P(ON)', (x) => x.analytics?.pOn, (x) => pct(x.analytics?.pOn)],
    ['deltaP', 'ΔP', (x) => x.analytics?.deltaP, (x) => (Number.isFinite(x.analytics?.deltaP) ? `${x.analytics.deltaP >= 0 ? '+' : ''}${(x.analytics.deltaP * 100).toFixed(1)}pt` : '–')],
    ['evOn', 'EV(ON)', (x) => x.analytics?.evOn, (x) => fmt(x.analytics?.evOn, 2)],
  ];

  function renderTable() {
    clear(tableBox);
    const ri = store.getState('raceInput');
    const sim = store.getState('simulation');
    tableBox.appendChild(h('div', { class: 'row', style: { justifyContent: 'space-between' } }, h('h2', {}, 'バイアス ON / OFF 比較'), btnCopy));
    if (!ri?.horses?.length) {
      tableBox.appendChild(h('div', { class: 'placeholder' }, '出走馬データがありません。'));
      return;
    }
    const mcOn = sim?.stats?.perHorse; const mcOff = sim?.statsOff?.perHorse;
    const hasMc = !!(mcOn || mcOff);
    const rows = [...ri.horses];
    const col = COLS.find((c) => c[0] === sortKey) || COLS[0];
    rows.sort((a, b) => {
      const x = col[2](a); const y = col[2](b);
      if (typeof x === 'string' || typeof y === 'string') return String(x).localeCompare(String(y), 'ja') * sortDir;
      return ((Number.isFinite(x) ? x : -Infinity) - (Number.isFinite(y) ? y : -Infinity)) * sortDir;
    });
    const head = h('tr', {}, ...COLS.map((c) => {
      const th = h('th', { class: c[0] === 'name' || c[0] === 'jockey' ? 'l' : '' }, c[1] + (sortKey === c[0] ? (sortDir > 0 ? ' ▲' : ' ▼') : ''));
      th.addEventListener('click', () => { if (sortKey === c[0]) sortDir = -sortDir; else { sortKey = c[0]; sortDir = c[0] === 'horseNumber' || c[0] === 'name' || c[0] === 'jockey' || c[0] === 'odds' ? 1 : -1; } renderTable(); });
      return th;
    }), h('th', {}, '穴馬'), hasMc ? h('th', {}, 'MC勝率ON') : null, hasMc ? h('th', {}, 'MC勝率OFF') : null);
    const body = rows.map((x) => {
      const a = x.analytics || {};
      return h('tr', { class: a.isDarkhorse ? 'dark' : '' },
        ...COLS.map((c, i) => {
          if (c[0] === 'horseNumber') return h('td', {}, h('span', { class: 'chip', style: { background: GATE_COLORS[x.gateNumber] || '#fff', color: [1, 5, 8].includes(x.gateNumber) ? '#111' : '#fff' } }, x.horseNumber));
          const cls = c[0] === 'deltaP' ? (a.deltaP >= 0 ? 'pos' : 'neg') : '';
          return h('td', { class: [cls, i === 1 || i === 2 ? 'l' : ''].join(' ') }, c[3](x));
        }),
        h('td', {}, a.isDarkhorse ? h('span', { class: 'badge dark' }, `穴${a.darkhorseRank || ''}`) : ''),
        hasMc ? h('td', {}, pct(mcOn?.[x.horseId]?.winRate)) : null,
        hasMc ? h('td', {}, pct(mcOff?.[x.horseId]?.winRate)) : null);
    });
    tableBox.appendChild(h('div', { class: 'table-wrap' }, h('table', { class: 'tbl' }, h('thead', {}, head), h('tbody', {}, ...body))));
    if (!hasMc) tableBox.appendChild(h('div', { class: 'small muted', style: { marginTop: '6px' } }, '「シミュレーション実行」でモンテカルロ勝率（ON/OFF）が追加されます。見出しクリックで並べ替え。'));
  }

  function renderDark() {
    clear(darkBox);
    darkBox.appendChild(h('h2', {}, '特注穴馬'));
    const hs = (store.getState('raceInput.horses') || []).filter((x) => x.analytics?.isDarkhorse).sort((a, b) => (a.analytics.darkhorseRank || 9) - (b.analytics.darkhorseRank || 9));
    if (!hs.length) { darkBox.appendChild(h('div', { class: 'small muted' }, '条件を満たす穴馬は検出されませんでした。')); return; }
    darkBox.appendChild(h('div', { class: 'cards' }, ...hs.map((x) => {
      const a = x.analytics;
      return h('div', { class: 'dcard' },
        h('div', {}, h('span', { class: 'badge dark' }, `穴${a.darkhorseRank || ''}`), ' ', h('b', {}, `${x.horseNumber} ${x.horseName}`)),
        h('div', { class: 'small' }, `${x.jockeyName}／${x.runningStyle}／${fmt(x.odds, 1)}倍（${x.popularity ?? '–'}人気）`),
        h('div', { style: { marginTop: '6px' } }, `勝率 ${pct(a.pOff)} → ${pct(a.pOn)}（×${fmt(a.ratio, 2)}）`),
        h('div', {}, `EV ${fmt(a.evOn, 2)}　ΔS ${signed(a.deltaS, 2)}`));
    })));
  }

  function renderEv() {
    clear(evBox);
    evBox.appendChild(h('h2', {}, 'EVランキング（P(ON)×オッズ）'));
    const hs = (store.getState('raceInput.horses') || []).filter((x) => Number.isFinite(x.analytics?.evOn)).sort((a, b) => b.analytics.evOn - a.analytics.evOn).slice(0, 10);
    if (!hs.length) { evBox.appendChild(h('div', { class: 'small muted' }, 'データなし')); return; }
    const max = Math.max(1.5, hs[0].analytics.evOn);
    hs.forEach((x, i) => {
      const ev = x.analytics.evOn;
      evBox.appendChild(h('div', { class: 'bar-row' },
        h('span', {}, `${i + 1}. ${x.horseNumber} ${x.horseName}`),
        h('div', { class: 'bar-track' }, h('div', { class: 'bar', style: { width: `${Math.min(100, (ev / max) * 100)}%`, background: ev >= 1 ? 'var(--good)' : 'var(--muted)' } })),
        h('span', { class: ev >= 1 ? 'pos' : '' }, `EV ${fmt(ev, 2)}`)));
    });
    evBox.appendChild(h('div', { class: 'small muted' }, 'EV 1.0 以上（緑）が期待値プラスの目安です。')); 
  }

  function renderSim() {
    const sim = store.getState('simulation') || {};
    const running = sim.status === 'running';
    btnSim.disabled = running;
    btnCancel.hidden = !(running && typeof actions.cancelSimulation === 'function');
    progressBar.style.width = `${Math.round((sim.progress || 0) * (sim.progress > 1 ? 1 : 100))}%`;
    const txt = { idle: '待機中', running: `実行中 ${Math.round((sim.progress || 0) * (sim.progress > 1 ? 1 : 100))}%`, done: `完了（${sim.stats?.trials ?? ''}試行）`, error: `エラー: ${sim.error || ''}`, cancelled: '中断しました' }[sim.status] || '';
    simStatus.textContent = txt;
  }

  function syncControls() {
    const st = store.getState('settings'); if (!st) return;
    for (const [k, o] of Object.entries(sliders)) {
      const v = st.baseWeights?.[k] ?? 0;
      if (document.activeElement !== o.rg) o.rg.value = v;
      o.val.textContent = Number(v).toFixed(2);
    }
    if (document.activeElement !== rain) rain.value = st.rainDelta ?? 0;
    rainVal.textContent = `ΔG ${st.rainDelta ?? 0}`;
    if (document.activeElement !== trials) trials.value = st.trials;
    target.value = st.targetHorseId || '';
  }
  function syncTargets() {
    const hs = store.getState('raceInput.horses') || [];
    const cur = store.getState('settings.targetHorseId') || '';
    clear(target);
    target.appendChild(h('option', { value: '' }, '自動（最高EV）'));
    hs.forEach((x) => target.appendChild(h('option', { value: x.horseId }, `${x.horseNumber} ${x.horseName}`)));
    target.value = cur;
  }

  const renderAll = () => { syncTargets(); syncControls(); renderDiag(); renderTable(); renderDark(); renderEv(); renderSim(); };
  renderAll();
  unsub.push(store.subscribe('biasProfile', renderDiag));
  unsub.push(store.subscribe('raceInput', () => { syncTargets(); renderTable(); renderDark(); renderEv(); }));
  unsub.push(store.subscribe('simulation', () => { renderSim(); renderTable(); }));
  unsub.push(store.subscribe('settings', syncControls));

  return { onShow() { renderAll(); }, onHide() {}, destroy() { rerun.cancel(); unsub.forEach((f) => f()); clear(root); } };
}
