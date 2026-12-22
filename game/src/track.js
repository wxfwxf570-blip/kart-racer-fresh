// track.js — the Sunset Bay circuit: a closed Catmull-Rom spline, sampled once.
// Everything that needs "where is the road" (physics, AI, minimap, scenery)
// reads from these samples, so the whole game agrees on the track shape.

export const TRACK_WIDTH = 13;

// Control points (x, z). A long start straight along the south shore, a fast
// eastern sweeper, a tight infield S, a northern hairpin and a western climb.
const CONTROL = [
  [-78, 72], [-20, 80], [42, 78], [92, 58], [108, 16], [82, -16],
  [38, -6], [14, -38], [42, -76], [12, -108], [-44, -100], [-72, -58],
  [-38, -26], [-78, 2], [-108, 38],
];

export const SAMPLES = 720;

function catmull(p0, p1, p2, p3, t) {
  const t2 = t * t, t3 = t2 * t;
  return [
    0.5 * ((2 * p1[0]) + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
    0.5 * ((2 * p1[1]) + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3),
  ];
}

// Build the sampled centerline with tangent, normal and curvature per sample.
export function buildTrack() {
  const pts = [];
  const n = CONTROL.length;
  for (let i = 0; i < SAMPLES; i++) {
    const u = (i / SAMPLES) * n;
    const seg = Math.floor(u) % n;
    const t = u - Math.floor(u);
    const [x, z] = catmull(
      CONTROL[(seg - 1 + n) % n], CONTROL[seg],
      CONTROL[(seg + 1) % n], CONTROL[(seg + 2) % n], t,
    );
    pts.push({ x, z, tx: 0, tz: 0, nx: 0, nz: 0, curve: 0, len: 0 });
  }
  let total = 0;
  for (let i = 0; i < SAMPLES; i++) {
    const a = pts[(i - 1 + SAMPLES) % SAMPLES];
    const b = pts[(i + 1) % SAMPLES];
    let tx = b.x - a.x, tz = b.z - a.z;
    const m = Math.hypot(tx, tz) || 1;
    tx /= m; tz /= m;
    pts[i].tx = tx; pts[i].tz = tz;
    pts[i].nx = -tz; pts[i].nz = tx; // left normal
    const nxt = pts[(i + 1) % SAMPLES];
    total += Math.hypot(nxt.x - pts[i].x, nxt.z - pts[i].z);
    pts[i].len = total;
  }
  for (let i = 0; i < SAMPLES; i++) {
    const a = pts[(i - 6 + SAMPLES) % SAMPLES];
    const b = pts[(i + 6) % SAMPLES];
    const dot = Math.max(-1, Math.min(1, a.tx * b.tx + a.tz * b.tz));
    pts[i].curve = Math.acos(dot); // radians of heading change nearby
  }
  return { pts, totalLength: total };
}

export const track = buildTrack();

// Point on the centerline at fractional sample s, offset sideways by lane.
export function pointAt(s, lane = 0) {
  const n = SAMPLES;
  const i0 = ((Math.floor(s) % n) + n) % n;
  const i1 = (i0 + 1) % n;
  const f = s - Math.floor(s);
  const a = track.pts[i0], b = track.pts[i1];
  return {
    x: a.x + (b.x - a.x) * f + a.nx * lane,
    z: a.z + (b.z - a.z) * f + a.nz * lane,
    tx: a.tx, tz: a.tz, nx: a.nx, nz: a.nz,
    curve: a.curve,
    heading: Math.atan2(a.tx, a.tz),
  };
}

// Nearest centerline sample to (x, z), searching a window around `hint`
// (karts move continuously, so a local search is exact and cheap).
export function nearestSample(x, z, hint = -1) {
  const n = SAMPLES;
  let best = 0, bestD = Infinity;
  const scan = (i) => {
    const p = track.pts[i];
    const d = (p.x - x) * (p.x - x) + (p.z - z) * (p.z - z);
    if (d < bestD) { bestD = d; best = i; }
  };
  if (hint < 0) {
    for (let i = 0; i < n; i += 4) scan(i);
    const c = best;
    for (let k = -6; k <= 6; k++) scan(((c + k) % n + n) % n);
  } else {
    for (let k = -70; k <= 90; k++) scan(((hint + k) % n + n) % n);
  }
  const p = track.pts[best];
  const lateral = (x - p.x) * p.nx + (z - p.z) * p.nz;
  return { index: best, dist: Math.sqrt(bestD), lateral };
}

// The dirt shortcut: a sandy cut across the infield. It is slower under the
// wheels than asphalt but skips a whole bend — find it by trying.
export const SHORTCUT = (() => {
  const a = pointAt(SAMPLES * 0.455, 0);
  const b = pointAt(SAMPLES * 0.605, 0);
  const mid = { x: (a.x + b.x) / 2 + 6, z: (a.z + b.z) / 2 - 4 };
  return { a: { x: a.x, z: a.z }, mid, b: { x: b.x, z: b.z }, width: 9 };
})();

function distToSegment(x, z, p, q) {
  const vx = q.x - p.x, vz = q.z - p.z;
  const wx = x - p.x, wz = z - p.z;
  const t = Math.max(0, Math.min(1, (wx * vx + wz * vz) / (vx * vx + vz * vz || 1)));
  return Math.hypot(x - (p.x + vx * t), z - (p.z + vz * t));
}

export function shortcutDist(x, z) {
  return Math.min(
    distToSegment(x, z, SHORTCUT.a, SHORTCUT.mid),
    distToSegment(x, z, SHORTCUT.mid, SHORTCUT.b),
  );
}

// Surface under a point: 'road' | 'dirt' | 'grass', given its nearest sample.
export function surfaceAt(x, z, near) {
  if (near.dist <= TRACK_WIDTH / 2 + 0.6) return 'road';
  if (shortcutDist(x, z) <= SHORTCUT.width / 2) return 'dirt';
  return 'grass';
}
