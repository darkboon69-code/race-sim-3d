import { courseSegmentAt } from '../core/state.js';

/**
 * 周回座標 p・横位置 w[m]（内ラチ基準）→ three.js ワールド座標（x, z）。
 * 左回り=反時計回り（上から見て）。右回りは X ミラー。
 * 戻り値 h*=進行方向, n*=外向き法線（いずれも xz 平面の単位ベクトル）
 */
export function poseAt(course, p, w = 0) {
  const R = course.cornerRadius;
  const L = course.straightLength;
  const r = R + w;
  const seg = courseSegmentAt(course, p);
  let X; let Y; let HX; let HY; let NX; let NY;
  switch (seg.segment) {
    case 'cornerA': {
      const th = -Math.PI / 2 + seg.along / R;
      X = L / 2 + r * Math.cos(th); Y = r * Math.sin(th);
      HX = -Math.sin(th); HY = Math.cos(th); NX = Math.cos(th); NY = Math.sin(th);
      break;
    }
    case 'backstretch':
      X = L / 2 - seg.along; Y = r; HX = -1; HY = 0; NX = 0; NY = 1;
      break;
    case 'cornerB': {
      const th = Math.PI / 2 + seg.along / R;
      X = -L / 2 + r * Math.cos(th); Y = r * Math.sin(th);
      HX = -Math.sin(th); HY = Math.cos(th); NX = Math.cos(th); NY = Math.sin(th);
      break;
    }
    default:
      X = -L / 2 + seg.along; Y = -r; HX = 1; HY = 0; NX = 0; NY = -1;
  }
  const m = course.direction === 'right' ? -1 : 1;
  return { x: m * X, z: -Y, hx: m * HX, hz: -HY, nx: m * NX, nz: -NY };
}

/** 区間境界を含む周回座標サンプル列（0..lapLength） */
export function samplePs(course, step = 4) {
  const c = Math.PI * course.cornerRadius;
  const L = course.straightLength;
  const lens = [c, L, c, L];
  const out = [];
  let base = 0;
  for (const len of lens) {
    const n = Math.max(2, Math.ceil(len / step));
    for (let i = 0; i < n; i += 1) out.push(base + (len * i) / n);
    base += len;
  }
  out.push(base);
  return out;
}
