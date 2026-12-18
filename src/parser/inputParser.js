/**
 * src/parser/inputParser.js — 3種コピペ入力のパーサー（部署1）
 * 純粋関数のみ。DOM非依存。不正入力は例外ではなく warnings で返す。
 */
import { createHorseEntry, jraGateNumber, RUNNING_STYLE, SURFACE } from '../core/state.js';

// ───────────── 共通ユーティリティ ─────────────

const nfkc = (s) => String(s ?? '').normalize('NFKC');
const headKey = (s) => nfkc(s).replace(/\s+/g, '').toLowerCase();

/** 数値抽出（最初に現れる数値。なければ null） */
function toNum(s) {
  if (s === undefined || s === null) return null;
  const m = nfkc(s).replace(/,/g, '').match(/-?\d+(?:\.\d+)?/);
  if (!m) return null;
  const v = Number(m[0]);
  return Number.isFinite(v) ? v : null;
}
const toInt = (s) => {
  const v = toNum(s);
  return v === null ? null : Math.trunc(v);
};

const CANCEL_RE = /(取消|除外|中止|出走取消|競走除外)/;

/** 騎手名の正規化（減量記号・所属括弧・イニシャル・斤量数字を除去） */
export function normalizeJockeyName(name) {
  let s = nfkc(name);
  s = s.replace(/[★▲△☆◇◆▽]/g, '');
  s = s.replace(/[(\[【][^)\]】]*[)\]】]/g, '');
  s = s.replace(/^[A-Za-z]{1,2}\.\s*/, '');
  s = s.replace(/\s+/g, '');
  s = s.replace(/[0-9.]+$/, '');
  return s;
}

function splitLines(text) {
  return nfkc(text)
    .replace(/^\uFEFF/, '')
    .split(/\r\n|\r|\n/)
    .map((l) => l.replace(/\s+$/, ''))
    .map((l, i) => ({ text: l, lineNo: i + 1 }))
    .filter((l) => l.text.trim() !== '');
}

/** 区切り判定: \t ＞ , ＞ 連続空白 */
function detectDelimiter(lines) {
  if (lines.some((l) => l.text.includes('\t'))) return 'tab';
  if (lines.some((l) => l.text.includes(','))) return 'comma';
  return 'space';
}

function splitRow(line, delim, spaceRe) {
  let cells;
  if (delim === 'tab') cells = line.split('\t');
  else if (delim === 'comma') cells = line.split(',');
  else cells = line.trim().split(spaceRe);
  return cells.map((c) => c.trim());
}

/**
 * 汎用テーブル分解。
 * @param {string} text
 * @param {Array<[string, RegExp]>} patterns
 * @param {number} minMatch ヘッダーとみなす最小一致数
 */
function parseTable(text, patterns, minMatch = 2) {
  const lines = splitLines(typeof text === 'string' ? text : '');
  const delim = detectDelimiter(lines);
  const spaceRe = lines.some((l) => /\s{2,}/.test(l.text)) ? /\s{2,}/ : /\s+/;
  const table = lines.map((l) => ({ lineNo: l.lineNo, cells: splitRow(l.text, delim, spaceRe) }));
  let headerIdx = -1;
  let header = {};
  let rawHeader = [];
  for (let i = 0; i < table.length; i += 1) {
    const map = {};
    table[i].cells.forEach((c, ci) => {
      const k = headKey(c);
      for (const [field, re] of patterns) {
        if (re.test(k)) {
          if (!(field in map)) map[field] = ci;
          break;
        }
      }
    });
    if (Object.keys(map).length >= minMatch) {
      headerIdx = i;
      header = map;
      rawHeader = table[i].cells;
      break;
    }
  }
  return { lines, delim, table, headerIdx, header, rawHeader };
}

// ───────────── (A) 出馬表 ─────────────

const ENTRY_PATTERNS = [
  ['horseNumber', /^(馬番|馬番号|umaban|no\.?|番)$/],
  ['gate', /^(枠番|枠|wakuban|gate)$/],
  ['horseName', /^(馬名|名前|horse|horsename|name)$/],
  ['jockey', /^(騎手|騎手名|jockey)$/],
  ['style', /^(脚質|脚|style|runningstyle)$/],
  ['odds', /^(単勝|単勝オッズ|予想オッズ|オッズ|odds)$/],
  ['popularity', /^(人気|単勝人気|予想人気|popularity|pop)$/],
  ['sire', /^(父|種牡馬|父馬|sire)$/],
  ['damSire', /^(母父|母の父|母父馬|母父名|damsire|bms)$/],
  ['bodyWeightDiff', /^(馬体重増減|体重増減|馬体重差|増減|馬体重)$/],
  ['speed', /^(スピード|speed|sp)(指数)?$/],
  ['recent', /^(近走|recent)(指数|成績|評価)?$/],
  ['last3f', /^(上がり|上り|末脚|l3f|last3f)(3f)?(指数|評価)?$/],
  ['course', /^(コース|course)(適性|指数|実績)?$/],
];
const ENTRY_KNOWN = new Set(['speed', 'recent', 'last3f', 'course']);
const EXTRA_HEADER_RE = /(指数|スコア|評価|偏差|index|score|追加|extra)/i;

function normalizeStyle(s) {
  const t = nfkc(s);
  if (!t) return null;
  if (/逃/.test(t)) return RUNNING_STYLE.NIGE;
  if (/先/.test(t)) return RUNNING_STYLE.SENKO;
  if (/マクリ|捲|^マ/.test(t)) return RUNNING_STYLE.MAKURI;
  if (/差/.test(t)) return RUNNING_STYLE.SASHI;
  if (/追/.test(t)) return RUNNING_STYLE.OIKOMI;
  return null;
}

function parseBodyWeightDiff(cell) {
  if (cell === undefined || cell === '') return null;
  const t = nfkc(cell).replace(/[▲]/g, '-').replace(/[△]/g, '+');
  const paren = t.match(/\(\s*([+-]?\d+)\s*\)/);
  if (paren) return Number(paren[1]);
  const m = t.match(/^[+-]?\d+(?:\.\d+)?/);
  if (!m) return null;
  const v = Number(m[0]);
  if (!Number.isFinite(v)) return null;
  // 絶対体重（例: 484）は増減が不明
  return Math.abs(v) > 100 ? null : v;
}

/**
 * @param {string} text
 * @param {{ fieldSizeHint?: number }} [opts]
 */
export function parseEntries(text, opts = {}) {
  const warnings = [];
  const entries = [];
  try {
    const t = parseTable(text, ENTRY_PATTERNS, 2);
    if (!t.lines.length) return { entries, warnings: ['(A) 出馬表が空です'] };
    if (t.headerIdx < 0 || !('horseNumber' in t.header) || !('horseName' in t.header)) {
      warnings.push('(A) ヘッダー行（馬番・馬名）を認識できませんでした');
      return { entries, warnings };
    }
    const h = t.header;
    const mapped = new Set(Object.values(h));
    const extraCols = [];
    t.rawHeader.forEach((c, i) => {
      if (mapped.has(i)) return;
      if (EXTRA_HEADER_RE.test(nfkc(c))) extraCols.push({ idx: i, name: nfkc(c).replace(/\s+/g, '') });
    });
    const seen = new Set();
    let noStyle = 0;
    let noOdds = 0;
    for (const row of t.table.slice(t.headerIdx + 1)) {
      const c = row.cells;
      if (c.every((x) => x === '')) continue;
      if (c.some((x) => CANCEL_RE.test(x))) {
        warnings.push(`(A) ${row.lineNo}行目: 取消/除外のためスキップしました`);
        continue;
      }
      const horseNumber = toInt(c[h.horseNumber]);
      if (!(horseNumber >= 1)) {
        warnings.push(`(A) ${row.lineNo}行目: 馬番が不正のためスキップしました`);
        continue;
      }
      if (seen.has(horseNumber)) {
        warnings.push(`(A) ${row.lineNo}行目: 馬番${horseNumber}が重複のためスキップしました`);
        continue;
      }
      seen.add(horseNumber);
      let horseName = (c[h.horseName] ?? '').trim();
      if (!horseName) {
        horseName = `馬${horseNumber}`;
        warnings.push(`(A) ${row.lineNo}行目: 馬名が空のため「${horseName}」で補完しました`);
      }
      let gate = 'gate' in h ? toInt(c[h.gate]) : null;
      if (gate !== null && (gate < 1 || gate > 8)) {
        warnings.push(`(A) ${row.lineNo}行目: 枠番${gate}が範囲外のため補完します`);
        gate = null;
      }
      let odds = 'odds' in h ? toNum(c[h.odds]) : null;
      if (odds !== null && odds < 1) {
        warnings.push(`(A) ${row.lineNo}行目: 単勝オッズ${odds}が1.0未満のため無視しました`);
        odds = null;
      }
      if (odds === null) noOdds += 1;
      let style = 'style' in h ? normalizeStyle(c[h.style]) : null;
      if (!style) {
        style = RUNNING_STYLE.SENKO;
        noStyle += 1;
      }
      const raw = {};
      for (const k of ENTRY_KNOWN) {
        if (k in h) {
          const v = toNum(c[h[k]]);
          if (v !== null) raw[k] = v;
        }
      }
      for (const ex of extraCols) {
        const v = toNum(c[ex.idx]);
        if (v !== null) raw[ex.name] = v;
      }
      const entry = createHorseEntry({
        horseNumber,
        gateNumber: gate ?? 0,
        horseName,
        jockeyName: 'jockey' in h ? normalizeJockeyName(c[h.jockey] ?? '') : '',
        runningStyle: style,
        odds,
        popularity: 'popularity' in h ? toInt(c[h.popularity]) : null,
        bodyWeightDiff: 'bodyWeightDiff' in h ? parseBodyWeightDiff(c[h.bodyWeightDiff]) : null,
        pedigree: {
          sire: 'sire' in h ? nfkc(c[h.sire] ?? '').replace(/\s+/g, '') : '',
          damSire: 'damSire' in h ? nfkc(c[h.damSire] ?? '').replace(/\s+/g, '') : '',
        },
        analytics: { raw },
      });
      entries.push(entry);
    }
    entries.sort((a, b) => a.horseNumber - b.horseNumber);
    // 枠番補完（JRA標準枠割り。馬番に欠番があっても出走順位置で計算）
    const N = Math.max(entries.length, Math.trunc(opts.fieldSizeHint) || 0);
    let filled = 0;
    entries.forEach((e, i) => {
      if (e.gateNumber >= 1 && e.gateNumber <= 8) return;
      e.gateNumber = jraGateNumber(i + 1, N) ?? 1;
      filled += 1;
    });
    if (filled) warnings.push(`(A) 枠番${filled}頭分をJRA標準枠割りで補完しました`);
    if (noStyle) warnings.push(`(A) 脚質が未入力/不明の${noStyle}頭を「先行」で補完しました`);
    // 人気補完
    if (entries.some((e) => e.popularity === null && e.odds !== null)) {
      const sorted = entries.filter((e) => e.odds !== null).map((e) => e.odds).sort((a, b) => a - b);
      for (const e of entries) {
        if (e.popularity === null && e.odds !== null) e.popularity = sorted.findIndex((o) => o === e.odds) + 1;
      }
    }
    if (noOdds && noOdds < entries.length) warnings.push(`(A) 単勝オッズ未入力が${noOdds}頭あります（EV=0扱い）`);
    if (!entries.length) warnings.push('(A) 有効な出走馬がありません');
  } catch (err) {
    warnings.push(`(A) 解析中にエラー: ${err?.message ?? err}`);
  }
  return { entries, warnings };
}

// ───────────── (B) 当週競馬場結果 ─────────────

const TRACK_PATTERNS = [
  ['day', /^(日別|日|開催日|開催|日付|day)$/],
  ['race', /^(r|r番号|rno|レース|レース番号|race|番組)$/],
  ['surface', /^(芝ダ|芝\/ダ|芝・ダ|芝ダート|種別|トラック|馬場種別|コース種別|surface)$/],
  ['surfaceOrGoing', /^(馬場|コース)$/],
  ['distance', /^(距離|dist|distance|m)$/],
  ['going', /^(馬場状態|状態|going|馬場情報)$/],
  ['rank', /^(着順|着|順位|rank|finish)$/],
  ['fieldSize', /^(頭数|出走頭数|fieldsize)$/],
  ['gate', /^(枠番|枠|wakuban|gate)$/],
  ['horseNumber', /^(馬番|番|umaban)$/],
  ['passing', /^(通過順?|通過|コーナー通過|コーナー通過順|4角|passing)$/],
  ['l3f', /^(上がり3f|上がり|上り3f|上り|3f|l3f|ラスト3f)$/],
  ['popularity', /^(人気|単勝人気|popularity)$/],
  ['jockey', /^(騎手|騎手名|jockey)$/],
  ['sire', /^(父|種牡馬|sire)$/],
  ['damSire', /^(母父|母の父|母父馬|damsire)$/],
];

export function normalizeDay(s) {
  const t = nfkc(s);
  if (!t) return null;
  if (/前|prev|昨|土|1日目/i.test(t)) return 'prev';
  if (/当|today|今|日曜|日$|2日目/i.test(t)) return 'today';
  return null;
}

function normalizeSurface(s) {
  const t = nfkc(s);
  if (/^(芝|turf)/i.test(t)) return SURFACE.TURF;
  if (/^(ダ|dirt)/i.test(t)) return SURFACE.DIRT;
  return null;
}

/** 'ダ1800' 'ダート1800m' → { surface, distance } */
function splitSurfaceDistance(s) {
  const m = nfkc(s).match(/^(芝|ダート|ダ|障)\s*(\d{3,4})/);
  if (!m) return null;
  return { surface: m[1] === '芝' ? SURFACE.TURF : m[1] === '障' ? null : SURFACE.DIRT, distance: Number(m[2]) };
}

export function parseTrackResults(text) {
  const warnings = [];
  const rows = [];
  try {
    const t = parseTable(text, TRACK_PATTERNS, 2);
    if (!t.lines.length) return { rows, warnings: ['(B) 競馬場結果が空です（バイアスなしで計算します）'] };
    const h = t.header;
    if (t.headerIdx < 0 || !('rank' in h)) {
      warnings.push('(B) ヘッダー行（着順）を認識できませんでした');
      return { rows, warnings };
    }
    if (!('day' in h)) warnings.push('(B) 日別列がないため全て当日扱いにしました');
    if (!('fieldSize' in h)) warnings.push('(B) 頭数列がないため頭数14頭を仮定します');
    let autoN = 0;
    let prevKey = '';
    let prevRank = Infinity;
    let skipped = 0;
    for (const row of t.table.slice(t.headerIdx + 1)) {
      const c = row.cells;
      if (c.every((x) => x === '')) continue;
      const rank = toInt(c[h.rank]);
      if (rank === null || rank < 1 || c.some((x, i) => i === h.rank && CANCEL_RE.test(x))) {
        skipped += 1;
        continue;
      }
      // 芝/ダ・距離
      let surface = null;
      let distance = null;
      let going = 'going' in h ? nfkc(c[h.going] ?? '') : '';
      const sdCells = [c[h.surface], c[h.surfaceOrGoing], c[h.distance]];
      for (const cell of sdCells) {
        if (cell === undefined || cell === '') continue;
        const sd = splitSurfaceDistance(cell);
        if (sd) {
          surface = surface || sd.surface;
          distance = distance || sd.distance;
          continue;
        }
        const sf = normalizeSurface(cell);
        if (sf && !surface) surface = sf;
        else if (/^(良|稍重|稍|重|不良)$/.test(nfkc(cell)) && !going) going = nfkc(cell);
      }
      if (distance === null && 'distance' in h) distance = toInt(c[h.distance]);
      if (!surface) {
        warnings.push(`(B) ${row.lineNo}行目: 芝/ダ不明のためスキップしました`);
        continue;
      }
      const day = ('day' in h ? normalizeDay(c[h.day] ?? '') : null) || 'today';
      const raceNo = 'race' in h ? toInt(c[h.race]) : null;
      let raceKey;
      if (raceNo !== null) raceKey = `${day}|${surface}|R${raceNo}`;
      else {
        const gk = `${day}|${surface}`;
        if (gk !== prevKey || rank <= prevRank) autoN += 1;
        prevKey = gk;
        prevRank = rank;
        raceKey = `${gk}|auto${autoN}`;
      }
      let corner4Pos = null;
      if ('passing' in h && c[h.passing]) {
        const nums = nfkc(c[h.passing]).match(/\d+/g);
        if (nums && nums.length) corner4Pos = Number(nums[nums.length - 1]);
      }
      const gate = 'gate' in h ? toInt(c[h.gate]) : null;
      rows.push({
        day,
        race: raceNo,
        raceKey,
        surface,
        distance,
        going,
        rank,
        fieldSize: 'fieldSize' in h ? toInt(c[h.fieldSize]) : null,
        gate: gate >= 1 && gate <= 8 ? gate : null,
        horseNumber: 'horseNumber' in h ? toInt(c[h.horseNumber]) : null,
        corner4Pos: corner4Pos >= 1 ? corner4Pos : null,
        l3f: 'l3f' in h ? toNum(c[h.l3f]) : null,
        popularity: 'popularity' in h ? toInt(c[h.popularity]) : null,
        jockey: 'jockey' in h ? normalizeJockeyName(c[h.jockey] ?? '') : '',
        sire: 'sire' in h ? nfkc(c[h.sire] ?? '').replace(/\s+/g, '') : '',
        damSire: 'damSire' in h ? nfkc(c[h.damSire] ?? '').replace(/\s+/g, '') : '',
      });
    }
    if (skipped) warnings.push(`(B) 着順が数値でない/取消の${skipped}行をスキップしました`);
    if (!rows.length) warnings.push('(B) 有効な結果行がありません');
  } catch (err) {
    warnings.push(`(B) 解析中にエラー: ${err?.message ?? err}`);
  }
  return { rows, warnings };
}

// ───────────── (C) 当週騎手結果 ─────────────

const JOCKEY_PATTERNS = [
  ['jockey', /^(騎手|騎手名|jockey)$/],
  ['rank', /^(着順|着|順位|rank)$/],
  ['popularity', /^(人気|単勝人気|popularity)$/],
  ['day', /^(日別|日|開催日|開催|日付|day)$/],
  ['race', /^(r|r番号|レース|レース番号|race)$/],
  ['w1', /^(1着|勝|勝利|1st)$/],
  ['w2', /^(2着|2nd)$/],
  ['w3', /^(3着|3rd)$/],
  ['w4', /^(着外|4着以下|out)$/],
];
const AGG_RE = /^(\d+)\s*[-/]\s*(\d+)\s*[-/]\s*(\d+)\s*[-/]\s*(\d+)$/;

export function parseJockeyResults(text) {
  const warnings = [];
  const rows = [];
  const aggregates = {};
  try {
    const t = parseTable(text, JOCKEY_PATTERNS, 2);
    if (!t.lines.length) return { rows, aggregates, warnings: [] };
    const h = t.header;
    const hasHeader = t.headerIdx >= 0 && 'jockey' in h;
    const addAgg = (name, arr) => {
      const k = normalizeJockeyName(name);
      if (!k) return false;
      const cur = aggregates[k] || [0, 0, 0, 0];
      aggregates[k] = cur.map((v, i) => v + arr[i]);
      return true;
    };
    const start = hasHeader ? t.headerIdx + 1 : 0;
    if (!hasHeader) warnings.push('(C) ヘッダー行がないため、集計行（例: 騎手名 2-1-0-5）のみ解析します');
    for (const row of t.table.slice(start)) {
      const c = row.cells;
      if (c.every((x) => x === '')) continue;
      const aggIdx = c.findIndex((x) => AGG_RE.test(x));
      if (aggIdx >= 0) {
        const m = c[aggIdx].match(AGG_RE);
        const nameCell = hasHeader && c[h.jockey] && !AGG_RE.test(c[h.jockey]) ? c[h.jockey] : c.find((x, i) => i !== aggIdx && x && !/^\d+$/.test(x));
        if (!addAgg(nameCell ?? '', [1, 2, 3, 4].map((i) => Number(m[i])))) warnings.push(`(C) ${row.lineNo}行目: 集計行の騎手名が不明のためスキップしました`);
        continue;
      }
      if (!hasHeader) {
        warnings.push(`(C) ${row.lineNo}行目: 解析できない行をスキップしました`);
        continue;
      }
      if (c.some((x) => CANCEL_RE.test(x))) {
        warnings.push(`(C) ${row.lineNo}行目: 取消/除外のためスキップしました`);
        continue;
      }
      const jockey = normalizeJockeyName(c[h.jockey] ?? '');
      if (!jockey) {
        warnings.push(`(C) ${row.lineNo}行目: 騎手名が空のためスキップしました`);
        continue;
      }
      if ('w1' in h || 'w2' in h || 'w3' in h || 'w4' in h) {
        const arr = ['w1', 'w2', 'w3', 'w4'].map((k) => (k in h ? Math.max(0, toInt(c[h[k]]) ?? 0) : 0));
        if (arr.some((v) => v > 0)) {
          addAgg(jockey, arr);
          continue;
        }
      }
      const rank = 'rank' in h ? toInt(c[h.rank]) : null;
      if (rank === null || rank < 1) {
        warnings.push(`(C) ${row.lineNo}行目: 着順が不正のためスキップしました`);
        continue;
      }
      rows.push({
        jockey,
        day: ('day' in h ? normalizeDay(c[h.day] ?? '') : null) || 'today',
        race: 'race' in h ? toInt(c[h.race]) : null,
        rank,
        popularity: 'popularity' in h ? toInt(c[h.popularity]) : null,
      });
    }
  } catch (err) {
    warnings.push(`(C) 解析中にエラー: ${err?.message ?? err}`);
  }
  return { rows, aggregates, warnings };
}

// ───────────── 騎手集計（B→C 自動連動、C優先） ─────────────

function recordFromRows(rows) {
  const rec = [0, 0, 0, 0];
  for (const r of rows) rec[r.rank === 1 ? 0 : r.rank === 2 ? 1 : r.rank === 3 ? 2 : 3] += 1;
  return rec;
}

/**
 * @returns {{ [normalizedJockey]: { jockeyName, rows:{rank,popularity,day}[], record:[number,number,number,number], source:'B'|'C'|'B+C' } }}
 */
export function aggregateJockeyStats(trackRows, jockeyParsed, opts = {}) {
  const out = {};
  const { autoAggregate = true, surface } = opts;
  const bBy = {};
  if (autoAggregate && Array.isArray(trackRows)) {
    for (const r of trackRows) {
      if (!r || !r.jockey) continue;
      if (surface && r.surface !== surface) continue;
      (bBy[r.jockey] ||= []).push({ rank: r.rank, popularity: r.popularity ?? null, day: r.day || 'today' });
    }
  }
  const cDetail = {};
  for (const r of jockeyParsed?.rows ?? []) (cDetail[r.jockey] ||= []).push({ rank: r.rank, popularity: r.popularity ?? null, day: r.day || 'today' });
  const cAgg = jockeyParsed?.aggregates ?? {};
  const keys = new Set([...Object.keys(bBy), ...Object.keys(cDetail), ...Object.keys(cAgg)]);
  for (const k of keys) {
    const b = bBy[k];
    const cd = cDetail[k];
    const ca = cAgg[k];
    if (cd || ca) {
      if (cd) {
        const rec = recordFromRows(cd);
        if (ca) ca.forEach((v, i) => { rec[i] += v; });
        out[k] = { jockeyName: k, rows: cd, record: rec, source: 'C' };
      } else {
        out[k] = { jockeyName: k, rows: b ?? [], record: [...ca], source: b ? 'B+C' : 'C' };
      }
    } else if (b) {
      out[k] = { jockeyName: k, rows: b, record: recordFromRows(b), source: 'B' };
    }
  }
  return out;
}
