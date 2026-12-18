import { showModal } from './modal.js';

export const TSV_HEADER = ['馬番', '馬名', '騎手', '脚質', 'オッズ', '人気', 'S_base', 'S_bias', 'S_jockey', 'S_quick', 'P_off', 'P_on', 'ΔP', 'EV_on', 'MC勝率ON', 'MC勝率OFF', 'MC複勝率ON', '特注'];

/** 数値は素の数値（% なし・桁区切りなし）。欠損は空欄。 */
function num(v, d) {
  return Number.isFinite(v) ? String(Number(Number(v).toFixed(d))) : '';
}

/** Excel 貼り付け用 TSV（ヘッダー行付き） */
export function buildFullTsv(raceInput, simulation) {
  const hs = raceInput?.horses || [];
  const on = simulation?.stats?.perHorse; const off = simulation?.statsOff?.perHorse;
  const rows = [...hs].sort((a, b) => (a.horseNumber ?? 0) - (b.horseNumber ?? 0)).map((x) => {
    const a = x.analytics || {};
    const mo = on?.[x.horseId]; const mf = off?.[x.horseId];
    return [
      num(x.horseNumber, 0), x.horseName ?? '', x.jockeyName ?? '', x.runningStyle ?? '', num(x.odds, 1), num(x.popularity, 0),
      num(a.sBase, 3), num(a.sBias?.total, 3), num(a.sJockey, 3), num(a.sQuick, 3),
      num(a.pOff, 5), num(a.pOn, 5), num(a.deltaP, 5), num(a.evOn, 4),
      num(mo?.winRate, 5), num(mf?.winRate, 5), num(mo?.placeRate, 5),
      a.isDarkhorse ? `穴${a.darkhorseRank || ''}` : '',
    ];
  });
  return [TSV_HEADER, ...rows].map((r) => r.map((c) => String(c).replace(/[\t\r\n]+/g, ' ')).join('\t')).join('\n');
}

export async function copyText(text) {
  try {
    if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); return true; }
  } catch { /* フォールバックへ */ }
  let ta = null;
  try {
    ta = document.createElement('textarea');
    ta.value = text; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;opacity:0';
    document.body.appendChild(ta); ta.focus(); ta.select(); ta.setSelectionRange(0, text.length);
    return !!document.execCommand('copy');
  } catch { return false; } finally { try { ta?.remove(); } catch { /* noop */ } }
}

/** コピー実行。失敗時は選択可能テキストのモーダルを表示。 */
export async function copyTableToClipboard(store, actions) {
  const ri = store.getState('raceInput');
  if (!(ri?.horses || []).length) { actions.toast('コピーするデータがありません。先に解析を実行してください', 'error'); return false; }
  const tsv = buildFullTsv(ri, store.getState('simulation'));
  if (await copyText(tsv)) { actions.toast(`解析表（${ri.horses.length}頭）をコピーしました。Excelに貼り付けてください`, 'success'); return true; }
  actions.toast('自動コピーできませんでした。表示されたテキストを手動でコピーしてください', 'error');
  showModal({ title: 'Excel用TSV（全選択済み。Ctrl/Cmd+C でコピー）', text: tsv });
  return false;
}
