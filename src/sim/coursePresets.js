/**
 * src/sim/coursePresets.js — JRA コースのスタジアム型近似ジオメトリ
 * 周長 = 2L + 2πR（state.js CourseGeometry）。実コースの周長・直線長から R を逆算した近似値。
 * distance は情報用（スタート位置は courseLapPosition が distance から自動算出）。
 */
import { createCourseGeometry, SURFACE } from '../core/state.js';

/** 周長・直線長から半円半径を逆算 */
const radiusFrom = (lap, L) => (lap - 2 * L) / (2 * Math.PI);

function preset(venue, surface, { lap, L, width, direction, distances, goalOffset }) {
  const R = Math.round(radiusFrom(lap, L) * 10) / 10;
  const courseId = `${venue}_${surface}`;
  return {
    courseId,
    venue,
    surface,
    direction,
    course: createCourseGeometry({
      straightLength: L,
      cornerRadius: R,
      trackWidth: width,
      homeStretchToGoal: goalOffset ?? L,
      direction,
    }),
    distances,
  };
}

const list = [
  preset('東京', SURFACE.TURF, { lap: 2083.1, L: 525.9, width: 31, direction: 'left', distances: [1400, 1600, 1800, 2000, 2400, 2500, 3400] }),
  preset('東京', SURFACE.DIRT, { lap: 1899.0, L: 501.6, width: 25, direction: 'left', distances: [1300, 1400, 1600, 2100] }),
  preset('中山', SURFACE.TURF, { lap: 1750.0, L: 310.0, width: 20, direction: 'right', distances: [1200, 1600, 1800, 2000, 2200, 2500, 3600] }),
  preset('中山', SURFACE.DIRT, { lap: 1493.0, L: 308.0, width: 20, direction: 'right', distances: [1200, 1800, 2400, 2500] }),
  preset('阪神', SURFACE.TURF, { lap: 2089.0, L: 473.6, width: 28, direction: 'right', distances: [1200, 1400, 1600, 1800, 2000, 2200, 2400, 3000] }),
  preset('阪神', SURFACE.DIRT, { lap: 1517.6, L: 352.7, width: 25, direction: 'right', distances: [1200, 1400, 1800, 2000] }),
  preset('京都', SURFACE.TURF, { lap: 1894.3, L: 403.7, width: 27, direction: 'right', distances: [1200, 1400, 1600, 1800, 2000, 2200, 2400, 3000, 3200] }),
  preset('京都', SURFACE.DIRT, { lap: 1472.8, L: 329.1, width: 24, direction: 'right', distances: [1200, 1400, 1800, 1900] }),
  preset('中京', SURFACE.TURF, { lap: 1705.9, L: 412.5, width: 27, direction: 'left', distances: [1200, 1400, 1600, 2000, 2200, 3000] }),
  preset('中京', SURFACE.DIRT, { lap: 1530.0, L: 410.7, width: 25, direction: 'left', distances: [1200, 1400, 1800, 1900] }),
  preset('新潟', SURFACE.TURF, { lap: 2223.0, L: 658.7, width: 30, direction: 'left', distances: [1000, 1200, 1400, 1600, 1800, 2000, 2200, 2400] }),
  preset('新潟', SURFACE.DIRT, { lap: 1472.5, L: 353.9, width: 25, direction: 'left', distances: [1200, 1800, 2500] }),
  preset('門別', SURFACE.DIRT, { lap: 1600.0, L: 330.0, width: 25, direction: 'right', distances: [1000, 1200, 1500, 1700, 1800, 2000] }),
  preset('GENERIC', SURFACE.TURF, { lap: 1900.0, L: 400.0, width: 26, direction: 'left', distances: [1200, 1600, 2000, 2400] }),
  preset('GENERIC', SURFACE.DIRT, { lap: 1600.0, L: 350.0, width: 25, direction: 'left', distances: [1200, 1400, 1800, 2000] }),
];

const NAR_VENUES = new Set(['門別']);

export const COURSE_PRESETS = Object.freeze(Object.fromEntries(list.map((p) => [p.courseId, p])));

function normalizeVenue(v) {
  return String(v ?? '').replace(/競馬場|競馬|\s|　/g, '');
}

function normalizeSurface(s) {
  const t = String(s ?? '').toLowerCase();
  if (t === 'dirt' || t.startsWith('ダ') || t === 'd') return SURFACE.DIRT;
  return SURFACE.TURF;
}

/**
 * venue+surface でプリセット解決（distance は情報用）。未知の場は汎用へフォールバック。
 * @returns {{ courseId:string, course:import('../core/state.js').CourseGeometry }}
 */
export function resolveCourse(venue, surface, distance) { // eslint-disable-line no-unused-vars
  const v = normalizeVenue(venue);
  const sf = normalizeSurface(surface);
  const p = COURSE_PRESETS[`${v}_${sf}`] || COURSE_PRESETS[`GENERIC_${sf}`];
  return { courseId: p.courseId, course: { ...p.course } };
}

/** 登録済み競馬場一覧（GENERIC を除く）。 */
export function listCourseVenues() {
  const map = new Map();
  for (const p of list) {
    if (p.venue === 'GENERIC') continue;
    if (!map.has(p.venue)) map.set(p.venue, { venue: p.venue, surfaces: [], org: NAR_VENUES.has(p.venue) ? 'NAR' : 'JRA' });
    map.get(p.venue).surfaces.push(p.surface);
  }
  return [...map.values()];
}
