import { h, clear, pct, toHalfWidth, debounce } from './dom.js';

import { buildFullTsv, copyText, copyTableToClipboard } from './tsv.js';
import { showModal } from './modal.js';
import { STORAGE_KEY } from '../core/state.js';

// 互換 re-export
export const buildAnalysisTsv = buildFullTsv;
export { copyText };

export function mountVerifyStorageTab(root, ctx) {
  const { store, actions } = ctx;
  const unsub = [];
  clear(root);

  const orderIn = h('input', { type: 'text', placeholder: '例: 3 7 1 12 5（1着から順に馬番）', style: { flex: '1 1 260px' }, inputMode: 'numeric' });
  const noteIn = h('input', { type: 'text', placeholder: 'メモ（任意）', style: { flex: '1 1 160px' } });
  const btnAdd = h('button', { type: 'button', class: 'btn primary' }, '答え合わせを記録');
  const summary = h('div', { class: 'small muted' });
  const logBox = h('div', { class: 'table-wrap' });
  const btnClear = h('button', { type: 'button', class: 'btn' }, 'ログを全消去');
  let clearArmed = false; let clearTimer = null;

  function predictedPicks() {
    const hs = store.getState('raceInput.horses') || [];
    const mc = store.getState('simulation.stats.perHorse');
    return [...hs].map((x) => ({ horseNumber: x.horseNumber, horseName: x.horseName, pOn: x.analytics?.pOn ?? null, evOn: x.analytics?.evOn ?? null, mcWin: mc?.[x.horseId]?.winRate ?? null }))
      .sort((a, b) => (b.mcWin ?? b.pOn ?? -1) - (a.mcWin ?? a.pOn ?? -1)).slice(0, 5);
  }

  btnAdd.addEventListener('click', () => {
    const nums = toHalfWidth(orderIn.value).split(/[^0-9]+/).filter(Boolean).map(Number);
    if (nums.length < 3) { actions.toast('着順（馬番）を3頭以上入力してください', 'error'); return; }
    if (new Set(nums).size !== nums.length) { actions.toast('同じ馬番が重複しています', 'error'); return; }
    const picks = predictedPicks();
    if (!picks.length) { actions.toast('予想データがありません。先に解析を実行してください', 'error'); return; }
    const ri = store.getState('raceInput');
    const entry = {
      id: `v${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`,
      savedAt: new Date().toISOString(),
      raceMeta: { ...(ri?.raceMeta || {}) },
      predicted: picks, actualOrder: nums, note: noteIn.value.trim(),
    };
    store.set('verifyLog', [...(store.getState('verifyLog') || []), entry]);
    orderIn.value = ''; noteIn.value = '';
    actions.toast('答え合わせを記録しました', 'success');
  });

  btnClear.addEventListener('click', () => {
    if (!clearArmed) {
      clearArmed = true; btnClear.textContent = 'もう一度押すと全消去します'; btnClear.classList.add('on');
      clearTimer = setTimeout(disarm, 4000); return;
    }
    disarm(); store.set('verifyLog', []); actions.toast('ログを消去しました', 'info');
  });
  function disarm() { clearArmed = false; clearTimeout(clearTimer); btnClear.textContent = 'ログを全消去'; btnClear.classList.remove('on'); }

  function renderLog() {
    const log = store.getState('verifyLog') || [];
    clear(logBox);
    if (!log.length) { logBox.appendChild(h('div', { class: 'placeholder' }, 'ログはまだありません。')); summary.textContent = ''; return; }
    let win = 0; let top3 = 0;
    const rows = [...log].reverse().map((e) => {
      const top = e.predicted?.[0]?.horseNumber;
      const act = e.actualOrder || [];
      const pos = act.indexOf(top) + 1;
      const set3 = new Set(act.slice(0, 3));
      const hit3 = (e.predicted || []).slice(0, 3).filter((p) => set3.has(p.horseNumber)).length;
      if (pos === 1) win += 1; if (pos >= 1 && pos <= 3) top3 += 1;
      const rm = e.raceMeta || {};
      return h('tr', {},
        h('td', { class: 'l' }, (e.savedAt || '').slice(0, 16).replace('T', ' ')),
        h('td', { class: 'l' }, `${rm.venue || ''}${rm.raceNumber ? `${rm.raceNumber}R` : ''} ${rm.raceName || ''}`),
        h('td', { class: 'l' }, (e.predicted || []).slice(0, 5).map((p) => p.horseNumber).join('-')),
        h('td', { class: 'l' }, act.slice(0, 5).join('-')),
        h('td', {}, pos ? `${pos}着` : '圏外'),
        h('td', {}, h('span', { class: `badge ${pos === 1 ? 'ok' : hit3 >= 2 ? 'ok' : 'ng'}` }, pos === 1 ? '◎的中' : `3着内${hit3}/3`)),
        h('td', { class: 'l' }, e.note || ''),
        h('td', {}, h('button', { type: 'button', class: 'btn', onClick: () => store.set('verifyLog', (store.getState('verifyLog') || []).filter((x) => x.id !== e.id)) }, '削除')));
    });
    summary.textContent = `記録 ${log.length}件／◎勝率 ${pct(win / log.length, 0)}／◎3着内率 ${pct(top3 / log.length, 0)}`;
    logBox.appendChild(h('table', { class: 'tbl' },
      h('thead', {}, h('tr', {}, ...['日時', 'レース', '予想上位5', '実着順', '◎の着順', '判定', 'メモ', ''].map((x, i) => h('th', { class: i < 4 || i === 6 ? 'l' : '' }, x)))),
      h('tbody', {}, ...rows)));
  }

  // ── JSON / TSV / local ──
  const z2 = (n) => String(n).padStart(2, '0');
  const MAX_BYTES = 60 * 1024 * 1024;
  const KINDS = { inputs: '入力のみ', analysis: '入力＋解析', all: '全て（リプレイ含む）' };
  const kindSel = h('select', {}, ...Object.entries(KINDS).map(([v, l]) => h('option', { value: v }, l)));
  kindSel.value = 'analysis';
  const fileIn = h('input', { type: 'file', accept: 'application/json,.json', hidden: true });
  const btnSave = h('button', { type: 'button', class: 'btn primary' }, 'JSONを保存');
  const btnLoad = h('button', { type: 'button', class: 'btn' }, 'JSONを読込');
  const dropZone = h('div', { class: 'dropzone' }, 'ここにJSONファイルをドラッグ＆ドロップして読み込み');

  function buildPayload(kind) {
    const full = store.toJSON();
    let body;
    if (kind === 'inputs') body = { inputs: full.inputs, settings: full.settings, verifyLog: full.verifyLog };
    else if (kind === 'analysis') {
      body = { inputs: full.inputs, settings: full.settings, verifyLog: full.verifyLog, biasProfile: full.biasProfile, raceInput: full.raceInput, view: full.view,
        simulation: { ...full.simulation, replays: { MOST_LIKELY: null, UPSET: null, TARGET_WIN: null } } };
    } else body = full;
    delete body.meta;
    return { __raceSim3d: { kind, savedAt: new Date().toISOString(), app: 'race-sim-3d' }, ...body };
  }
  function fileName(kind) {
    const d = new Date();
    const rm = store.getState('raceInput.raceMeta') || {};
    const inp = store.getState('inputs') || {};
    const venue = String(rm.venue || inp.venue || 'race').replace(/[\\/:*?"<>|\s]+/g, '');
    const rn = rm.raceNumber ? `${rm.raceNumber}R` : '';
    return `race-sim-${venue}${rn}-${d.getFullYear()}${z2(d.getMonth() + 1)}${z2(d.getDate())}-${z2(d.getHours())}${z2(d.getMinutes())}-${kind}.json`;
  }
  btnSave.addEventListener('click', () => {
    let url = null;
    try {
      const kind = kindSel.value;
      const blob = new Blob([JSON.stringify(buildPayload(kind), null, kind === 'all' ? 0 : 1)], { type: 'application/json' });
      url = URL.createObjectURL(blob);
      const a = h('a', { href: url, download: fileName(kind) });
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      actions.toast(`JSONを保存しました（${KINDS[kind]}・${Math.round(blob.size / 1024)}KB）`, 'success');
    } catch (e) { actions.toast(`保存に失敗しました: ${e?.message || e}`, 'error'); }
  });

  function showErrors(title, errors) {
    const ul = h('ul', { class: 'warn-list' }, ...errors.slice(0, 30).map((e) => h('li', {}, String(e))));
    showModal({ title, body: ul });
  }
  /** 構造検証 → 問題があればエラー配列 */
  function precheck(obj) {
    const errs = [];
    if (obj == null || typeof obj !== 'object' || Array.isArray(obj)) return ['ルートがオブジェクトではありません（このアプリのセーブJSONではありません）'];
    const known = ['inputs', 'settings', 'biasProfile', 'raceInput', 'simulation', 'verifyLog', 'view', '__raceSim3d', 'schemaVersion', 'meta'];
    if (!Object.keys(obj).some((k) => known.includes(k))) errs.push('認識できるキー（inputs / settings / raceInput など）がありません');
    if (obj.inputs !== undefined && (typeof obj.inputs !== 'object' || obj.inputs === null)) errs.push('inputs はオブジェクトである必要があります');
    if (obj.settings !== undefined && (typeof obj.settings !== 'object' || obj.settings === null)) errs.push('settings はオブジェクトである必要があります');
    if (obj.verifyLog !== undefined && !Array.isArray(obj.verifyLog)) errs.push('verifyLog は配列である必要があります');
    if (obj.raceInput !== undefined && (obj.raceInput === null || !Array.isArray(obj.raceInput.horses))) errs.push('raceInput.horses が配列ではありません');
    if (obj.inputs && obj.inputs.distance !== undefined && !(Number(obj.inputs.distance) > 0)) errs.push('inputs.distance が不正です');
    return errs;
  }
  async function loadObject(obj, label) {
    const errs = precheck(obj);
    if (errs.length) { showErrors(`読み込めませんでした（${label}）`, errs); return false; }
    const prevView = store.getState('view');
    const prevTab = store.getState('view.activeTab');
    const copy = { ...obj }; delete copy.__raceSim3d; delete copy.meta;
    const r = store.loadJSON(copy);
    if (!r.ok) { showErrors(`データの検証に失敗しました（${label}）`, r.errors); return false; }
    if (!copy.view) store.set('view', prevView); else store.set('view.activeTab', prevTab);
    const hasInputsOnly = !(store.getState('raceInput.horses') || []).length && store.getState('inputs.rawEntries');
    if (hasInputsOnly) {
      try { await actions.runAnalysis(); actions.toast(`${label} を読み込み、解析を再実行しました（シミュレーションは②で実行）`, 'success'); } catch (e) { actions.toast(`読込後の解析に失敗: ${e?.message || e}`, 'error'); }
    } else actions.toast(`${label} を読み込みました`, 'success');
    return true;
  }
  async function loadFile(f) {
    if (!f) return;
    if (f.size > MAX_BYTES) { showErrors('読み込めませんでした', [`ファイルが大きすぎます（${Math.round(f.size / 1048576)}MB）`]); return; }
    let obj;
    try { obj = JSON.parse(await f.text()); } catch (e) { showErrors(`JSONを解釈できません（${f.name}）`, [String(e?.message || e)]); return; }
    await loadObject(obj, f.name);
  }
  btnLoad.addEventListener('click', () => fileIn.click());
  fileIn.addEventListener('change', async () => { const f = fileIn.files?.[0]; await loadFile(f); fileIn.value = ''; });
  let dragDepth = 0;
  const hasFiles = (e) => Array.from(e.dataTransfer?.types || []).includes('Files');
  const onDragEnter = (e) => { if (!hasFiles(e)) return; e.preventDefault(); dragDepth += 1; root.classList.add('is-dragover'); };
  const onDragOver = (e) => { if (!hasFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; };
  const onDragLeave = () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) root.classList.remove('is-dragover'); };
  const onDrop = async (e) => { if (!hasFiles(e)) return; e.preventDefault(); dragDepth = 0; root.classList.remove('is-dragover'); await loadFile(e.dataTransfer.files?.[0]); };
  root.addEventListener('dragenter', onDragEnter); root.addEventListener('dragover', onDragOver);
  root.addEventListener('dragleave', onDragLeave); root.addEventListener('drop', onDrop);

  const btnTsv = h('button', { type: 'button', class: 'btn accent' }, '解析表をExcel用にコピー');
  const tsvArea = h('textarea', { readOnly: true, style: { minHeight: '90px' }, wrap: 'off', placeholder: 'コピーしたTSVがここに表示されます' });
  btnTsv.addEventListener('click', async () => {
    tsvArea.value = buildFullTsv(store.getState('raceInput'), store.getState('simulation'));
    await copyTableToClipboard(store, actions);
  });

  // ── localStorage 退避状態 ──
  const lsStatus = h('div', { class: 'small', style: { marginTop: '6px' } });
  function refreshLs() {
    let txt = '退避データ：なし'; let ok = false;
    try {
      const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
      if (raw) {
        let at = ''; try { const d = JSON.parse(raw); if (d?.savedAt) { const t = new Date(d.savedAt); at = `${z2(t.getMonth() + 1)}/${z2(t.getDate())} ${z2(t.getHours())}:${z2(t.getMinutes())}:${z2(t.getSeconds())}`; } } catch { /* noop */ }
        txt = `退避データ：あり（${(raw.length / 1024).toFixed(1)}KB${at ? `・${at}` : ''}）`; ok = true;
      } else if (!globalThis.localStorage) txt = '退避データ：この環境では localStorage を使えません';
    } catch { txt = '退避データ：localStorage にアクセスできません（プライベートモード等）'; }
    lsStatus.textContent = txt;
    lsStatus.style.color = ok ? 'var(--good)' : 'var(--muted)';
  }
  const btnPersist = h('button', { type: 'button', class: 'btn' }, 'ローカルへ退避');
  const btnRestore = h('button', { type: 'button', class: 'btn' }, 'ローカルから復元');
  btnPersist.addEventListener('click', () => { const ok = store.persist(); refreshLs(); actions.toast(ok ? 'ブラウザに退避しました' : '退避できませんでした（容量・プライベートモード）', ok ? 'success' : 'error'); });
  btnRestore.addEventListener('click', () => { const ok = store.restore(); refreshLs(); actions.toast(ok ? '退避データから復元しました' : '復元できるデータがありません', ok ? 'success' : 'error'); });
  const refreshLsSoon = debounce(refreshLs, 800);

  // 起動時復元トースト
  let toastedRestore = null;
  const checkRestored = () => {
    const at = store.getState('meta.restoredAt');
    if (at && at !== toastedRestore) { toastedRestore = at; actions.toast('前回データを復元しました', 'success'); }
  };

  root.append(
    h('div', { class: 'card' }, h('h2', {}, '実着順の答え合わせ'),
      h('div', { class: 'row' }, orderIn, noteIn, btnAdd),
      h('div', { style: { margin: '8px 0' } }, summary),
      logBox, h('div', { style: { marginTop: '8px' } }, btnClear)),
    h('div', { class: 'grid2' },
      h('div', { class: 'card' }, h('h3', {}, 'セーブ / ロード'),
        h('div', { class: 'row' }, h('label', { class: 'small' }, '保存内容 ', kindSel), btnSave, btnLoad, fileIn),
        dropZone,
        h('h3', { style: { marginTop: '12px' } }, 'ブラウザ自動退避'),
        h('div', { class: 'row' }, btnPersist, btnRestore), lsStatus,
        h('div', { class: 'small muted', style: { marginTop: '6px' } }, '入力・設定・ログは自動で退避されます。リプレイ付きの「全て」は容量が大きくなります。')),
      h('div', { class: 'card' }, h('h3', {}, 'Excel用TSV（全項目）'), btnTsv, h('div', { style: { marginTop: '8px' } }, tsvArea))));

  renderLog(); refreshLs(); checkRestored();
  unsub.push(store.subscribe('verifyLog', renderLog));
  unsub.push(store.subscribe('inputs', refreshLsSoon));
  unsub.push(store.subscribe('meta', checkRestored));
  return {
    onShow() { renderLog(); refreshLs(); },
    onHide() {},
    destroy() {
      clearTimeout(clearTimer); refreshLsSoon.cancel(); unsub.forEach((f) => f());
      root.removeEventListener('dragenter', onDragEnter); root.removeEventListener('dragover', onDragOver);
      root.removeEventListener('dragleave', onDragLeave); root.removeEventListener('drop', onDrop);
      clear(root);
    },
  };
}
