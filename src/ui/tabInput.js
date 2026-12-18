import { GOING } from '../core/state.js';
import { h, clear } from './dom.js';

export function mountInputTab(root, ctx) {
  const { store, actions } = ctx;
  const unsub = [];
  clear(root);

  const areas = {};
  const mkArea = (key, title, hint, placeholder) => {
    const ta = h('textarea', { spellcheck: false, placeholder, wrap: 'off', autocomplete: 'off' });
    ta.addEventListener('input', () => store.set(`inputs.${key}`, ta.value));
    areas[key] = ta;
    return h('div', { class: 'card' }, h('h3', {}, title), h('div', { class: 'small muted', style: { marginBottom: '6px' } }, hint), ta);
  };

  const OTHER = '__other__';
  const venue = h('input', { type: 'text', placeholder: '例: 東京', size: 8 });
  venue.addEventListener('input', () => store.set('inputs.venue', venue.value.trim()));
  const venueSel = h('select', {});
  venueSel.addEventListener('change', () => {
    if (venueSel.value === OTHER) { forceOther = true; venue.hidden = false; venue.focus(); return; }
    forceOther = false; venue.hidden = true;
    store.set('inputs.venue', venueSel.value);
    const v = (ctx.catalog?.venues || []).find((x) => x.venue === venueSel.value);
    if (v?.surfaces?.length && !v.surfaces.includes(store.getState('inputs.surface'))) store.set('inputs.surface', v.surfaces[0]);
  });
  let venuesKey = ''; let forceOther = false;
  function buildVenueOptions() {
    const list = Array.isArray(ctx.catalog?.venues) ? ctx.catalog.venues : [];
    const key = JSON.stringify(list.map((v) => v.venue));
    if (key === venuesKey) return list;
    venuesKey = key;
    clear(venueSel);
    for (const org of ['JRA', 'NAR']) {
      const g = list.filter((v) => (v.org || 'JRA') === org);
      if (!g.length) continue;
      venueSel.appendChild(h('optgroup', { label: org === 'JRA' ? 'JRA' : '地方競馬' }, ...g.map((v) => h('option', { value: v.venue }, v.venue))));
    }
    venueSel.appendChild(h('option', { value: OTHER }, 'その他（自由入力）'));
    return list;
  }
  const distance = h('input', { type: 'number', min: 800, max: 4000, step: 100 });
  distance.addEventListener('input', () => { const v = Number(distance.value); if (v > 0) store.set('inputs.distance', v); });
  const going = h('select', {}, ...Object.values(GOING).map((g) => h('option', { value: g }, g)));
  going.addEventListener('change', () => store.set('inputs.going', going.value));
  const btnTurf = h('button', { type: 'button', onClick: () => store.set('inputs.surface', 'turf') }, '芝');
  const btnDirt = h('button', { type: 'button', onClick: () => store.set('inputs.surface', 'dirt') }, 'ダート');
  const auto = h('input', { type: 'checkbox' });
  auto.addEventListener('change', () => store.set('inputs.autoAggregateJockey', auto.checked));

  const warnBox = h('div', { class: 'card', hidden: true }, h('h3', {}, '解析時の警告'));
  const warnList = h('ul', { class: 'warn-list' });
  warnBox.appendChild(warnList);

  const busy = (btn, fn) => async () => {
    btn.disabled = true;
    try { await fn(); } catch (e) { actions.toast(`エラー: ${e?.message || e}`, 'error'); } finally { btn.disabled = false; }
  };
  const btnSample = h('button', { type: 'button', class: 'btn' }, 'サンプル読込');
  const btnRun = h('button', { type: 'button', class: 'btn primary' }, '解析実行');
  btnSample.addEventListener('click', busy(btnSample, () => actions.loadSamples()));
  btnRun.addEventListener('click', busy(btnRun, async () => {
    await actions.runAnalysis();
  }));

  root.append(
    h('div', { class: 'card' },
      h('h2', {}, 'レース設定'),
      h('div', { class: 'row' },
        h('label', { class: 'field' }, '競馬場', venueSel, venue),
        h('label', { class: 'field' }, '距離(m)', distance),
        h('label', { class: 'field' }, '馬場状態', going),
        h('div', { class: 'field' }, '路面', h('div', { class: 'seg' }, btnTurf, btnDirt)),
        h('label', { class: 'field', style: { flexDirection: 'row', alignItems: 'center', gap: '6px', marginTop: '16px' } }, auto, '騎手成績を競馬場結果から自動集計'),
      ),
      h('div', { class: 'row', style: { marginTop: '10px' } }, btnSample, btnRun,
        h('span', { class: 'small muted' }, 'Excel・JRA-VAN・netkeiba 等からコピーしたタブ区切りテキストをそのまま貼り付けできます。')),
    ),
    h('div', { class: 'grid2' },
      mkArea('rawEntries', '(A) 出馬表・基礎能力指数', '馬番・枠・馬名・騎手・オッズ・脚質・血統・各種指数', '出馬表をここに貼り付け'),
      mkArea('rawTrackResults', '(B) 当週 競馬場結果（前日・当日）', '着順・騎手・父・母父・通過順・上がり3F など', '競馬場の結果をここに貼り付け'),
      mkArea('rawJockeyResults', '(C) 当週 騎手結果', '騎手別の明細／集計行（例: 2-1-0-5）', '騎手結果をここに貼り付け'),
    ),
    warnBox,
  );

  function sync() {
    const s = store.getState('inputs');
    if (!s) return;
    for (const k of ['rawEntries', 'rawTrackResults', 'rawJockeyResults']) if (areas[k].value !== (s[k] ?? '')) areas[k].value = s[k] ?? '';
    const venues = buildVenueOptions();
    const hasCatalog = venues.length > 0;
    venueSel.hidden = !hasCatalog;
    const known = venues.find((x) => x.venue === s.venue);
    if (hasCatalog) {
      venueSel.value = known && !forceOther ? s.venue : OTHER;
      venue.hidden = venueSel.value !== OTHER;
    } else venue.hidden = false;
    if (venue.value !== (s.venue ?? '') && document.activeElement !== venue) venue.value = s.venue ?? '';
    const sf = known?.surfaces;
    btnTurf.disabled = !!sf && !sf.includes('turf');
    btnDirt.disabled = !!sf && !sf.includes('dirt');
    if (document.activeElement !== distance) distance.value = s.distance ?? '';
    going.value = s.going ?? GOING.FIRM;
    btnTurf.classList.toggle('on', s.surface !== 'dirt');
    btnDirt.classList.toggle('on', s.surface === 'dirt');
    auto.checked = !!s.autoAggregateJockey;
    const ws = s.parseWarnings || [];
    warnBox.hidden = ws.length === 0;
    clear(warnList);
    ws.slice(0, 80).forEach((w) => warnList.appendChild(h('li', {}, String(w))));
  }
  sync();
  unsub.push(store.subscribe('inputs', sync));

  return {
    onShow() { sync(); },
    onHide() {},
    destroy() { unsub.forEach((f) => f()); clear(root); },
  };
}
