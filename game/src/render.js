// render.js — a small raw-WebGL renderer, no library. Flat-shaded vertex
// colours with one warm sunset light, distance fog, a few canvas-painted
// textures (banner, billboards, item boxes), and a particle point cloud.

import { track, pointAt, TRACK_WIDTH, SAMPLES, SHORTCUT } from './track.js';

// ---------- tiny matrix helpers (column-major, like WebGL expects) ----------
export function perspective(fov, aspect, near, far) {
  const f = 1 / Math.tan(fov / 2), d = 1 / (near - far);
  return [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * d, -1, 0, 0, 2 * far * near * d, 0];
}
export function lookAt(eye, center, up) {
  let zx = eye[0] - center[0], zy = eye[1] - center[1], zz = eye[2] - center[2];
  let m = Math.hypot(zx, zy, zz) || 1; zx /= m; zy /= m; zz /= m;
  let xx = up[1] * zz - up[2] * zy, xy = up[2] * zx - up[0] * zz, xz = up[0] * zy - up[1] * zx;
  m = Math.hypot(xx, xy, xz) || 1; xx /= m; xy /= m; xz /= m;
  const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
  return [
    xx, yx, zx, 0, xy, yy, zy, 0, xz, yz, zz, 0,
    -(xx * eye[0] + xy * eye[1] + xz * eye[2]),
    -(yx * eye[0] + yy * eye[1] + yz * eye[2]),
    -(zx * eye[0] + zy * eye[1] + zz * eye[2]), 1,
  ];
}
export function multiply(a, b) {
  const o = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++)
    for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return o;
}
// Model matrix: translate, yaw (Y), pitch (X), roll (Z), uniform scale.
export function model(x, y, z, yaw = 0, pitch = 0, roll = 0, scale = 1) {
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  const cx = Math.cos(pitch), sx = Math.sin(pitch);
  const cz = Math.cos(roll), sz = Math.sin(roll);
  // R = Ry * Rx * Rz, written out
  const r00 = cy * cz + sy * sx * sz, r01 = -cy * sz + sy * sx * cz, r02 = sy * cx;
  const r10 = cx * sz, r11 = cx * cz, r12 = -sx;
  const r20 = -sy * cz + cy * sx * sz, r21 = sy * sz + cy * sx * cz, r22 = cy * cx;
  return [
    r00 * scale, r10 * scale, r20 * scale, 0,
    r01 * scale, r11 * scale, r21 * scale, 0,
    r02 * scale, r12 * scale, r22 * scale, 0,
    x, y, z, 1,
  ];
}
export const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

// ---------- geometry builder: flat-shaded triangles ----------
export class Builder {
  constructor(textured = false) {
    this.pos = []; this.nor = []; this.col = []; this.uv = [];
    this.textured = textured;
  }
  tri(a, b, c, color, uvs) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const m = Math.hypot(nx, ny, nz) || 1; nx /= m; ny /= m; nz /= m;
    for (const p of [a, b, c]) {
      this.pos.push(p[0], p[1], p[2]);
      this.nor.push(nx, ny, nz);
      this.col.push(color[0], color[1], color[2]);
    }
    if (this.textured) {
      const q = uvs || [[0, 0], [1, 0], [1, 1]];
      for (const t of q) this.uv.push(t[0], t[1]);
    }
  }
  quad(a, b, c, d, color) { // a-b-c-d around the rim
    this.tri(a, b, c, color, [[0, 1], [1, 1], [1, 0]]);
    this.tri(a, c, d, color, [[0, 1], [1, 0], [0, 0]]);
  }
  // Axis-aligned or yaw-rotated box centred at (x,y,z).
  box(x, y, z, sx, sy, sz, color, yaw = 0) {
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const corner = (dx, dy, dz) => [x + dx * c + dz * s, y + dy, z - dx * s + dz * c];
    const hx = sx / 2, hy = sy / 2, hz = sz / 2;
    const v = [
      corner(-hx, -hy, -hz), corner(hx, -hy, -hz), corner(hx, hy, -hz), corner(-hx, hy, -hz),
      corner(-hx, -hy, hz), corner(hx, -hy, hz), corner(hx, hy, hz), corner(-hx, hy, hz),
    ];
    const faces = [[3, 2, 1, 0], [6, 7, 4, 5], [7, 3, 0, 4], [2, 6, 5, 1], [7, 6, 2, 3], [0, 1, 5, 4]];
    for (const f of faces) this.quad(v[f[0]], v[f[1]], v[f[2]], v[f[3]], color);
  }
  cylinder(x, y, z, r, h, color, seg = 10, rTop = null) {
    const rt = rTop === null ? r : rTop;
    for (let i = 0; i < seg; i++) {
      const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
      const p = (a, rr, yy) => [x + Math.cos(a) * rr, yy, z + Math.sin(a) * rr];
      this.quad(p(a1, r, y), p(a0, r, y), p(a0, rt, y + h), p(a1, rt, y + h), color);
      if (rt > 0.01) this.tri([x, y + h, z], p(a1, rt, y + h), p(a0, rt, y + h), color);
    }
  }
  cone(x, y, z, r, h, color, seg = 9) { this.cylinder(x, y, z, r, h, color, seg, 0.01); }
  sphere(x, y, z, r, color, seg = 8, squash = 1) {
    for (let i = 0; i < seg; i++) {
      const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
      for (let j = 0; j < 4; j++) {
        const p0 = -Math.PI / 2 + (j / 4) * Math.PI, p1 = -Math.PI / 2 + ((j + 1) / 4) * Math.PI;
        const P = (a, p) => [x + Math.cos(p) * Math.cos(a) * r, y + Math.sin(p) * r * squash, z + Math.cos(p) * Math.sin(a) * r];
        this.quad(P(a1, p0), P(a0, p0), P(a0, p1), P(a1, p1), color);
      }
    }
  }
  // Flat ribbon along a list of {x,z,nx,nz} points, half-width hw, at height y.
  ribbon(points, hw, y, colorFn) {
    for (let i = 0; i < points.length - 1; i++) {
      const a = points[i], b = points[i + 1];
      const col = colorFn(i);
      this.quad(
        [a.x - a.nx * hw, y, a.z - a.nz * hw], [a.x + a.nx * hw, y, a.z + a.nz * hw],
        [b.x + b.nx * hw, y, b.z + b.nz * hw], [b.x - b.nx * hw, y, b.z - b.nz * hw], col,
      );
    }
  }
}

// ---------- colours ----------
export const C = {
  grassA: [0.24, 0.55, 0.26], grassB: [0.20, 0.48, 0.23],
  asphalt: [0.23, 0.23, 0.27], asphaltB: [0.26, 0.26, 0.30],
  kerbR: [0.85, 0.22, 0.20], kerbW: [0.93, 0.93, 0.90],
  line: [0.95, 0.94, 0.88], dirt: [0.72, 0.55, 0.34], dirtB: [0.66, 0.49, 0.30],
  trunk: [0.36, 0.24, 0.15], pine: [0.13, 0.42, 0.24], pineB: [0.17, 0.50, 0.28],
  leaf: [0.25, 0.60, 0.28], sand: [0.92, 0.80, 0.55], water: [0.16, 0.45, 0.72],
  rock: [0.45, 0.42, 0.48], mountain: [0.42, 0.36, 0.55], snow: [0.96, 0.95, 0.98],
  white: [0.96, 0.96, 0.96], black: [0.08, 0.08, 0.10], tyre: [0.10, 0.10, 0.12],
  coneOrange: [0.95, 0.45, 0.12], gold: [0.98, 0.76, 0.22],
};
const shade = (c, f) => [c[0] * f, c[1] * f, c[2] * f];

// Deterministic scatter so scenery is the same every load.
function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

// ---------- canvas textures ----------
function makeTexture(gl, w, h, draw) {
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  draw(cv.getContext('2d'), w, h);
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cv);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return tex;
}

export function buildTextures(gl) {
  const banner = makeTexture(gl, 1024, 160, (g, w, h) => {
    const grad = g.createLinearGradient(0, 0, w, 0);
    grad.addColorStop(0, '#7b2ff7'); grad.addColorStop(0.5, '#f72f9e'); grad.addColorStop(1, '#ff8a2a');
    g.fillStyle = grad; g.fillRect(0, 0, w, h);
    g.fillStyle = 'rgba(255,255,255,0.16)';
    for (let i = 0; i < 16; i++) g.fillRect(i * 64, i % 2 ? 0 : h - 26, 32, 26);
    g.font = '900 84px system-ui, sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillStyle = '#2a0a4a'; g.fillText('SUNSET KART GRAND PRIX', w / 2 + 4, h / 2 + 5);
    g.fillStyle = '#ffffff'; g.fillText('SUNSET KART GRAND PRIX', w / 2, h / 2);
  });
  const board = (text, bg, fg) => makeTexture(gl, 512, 192, (g, w, h) => {
    g.fillStyle = bg; g.fillRect(0, 0, w, h);
    g.strokeStyle = fg; g.lineWidth = 10; g.strokeRect(8, 8, w - 16, h - 16);
    g.font = '900 72px system-ui, sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillStyle = fg; g.fillText(text, w / 2, h / 2 + 4);
  });
  const itemBox = makeTexture(gl, 256, 256, (g, w, h) => {
    const grad = g.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#5ee7ff'); grad.addColorStop(1, '#2470ff');
    g.fillStyle = grad; g.fillRect(0, 0, w, h);
    g.strokeStyle = '#ffffff'; g.lineWidth = 14; g.strokeRect(12, 12, w - 24, h - 24);
    g.font = '900 170px system-ui, sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillStyle = '#ffd83d'; g.fillText('?', w / 2 + 5, h / 2 + 12);
    g.fillStyle = '#ffffff'; g.fillText('?', w / 2, h / 2 + 6);
  });
  const checker = makeTexture(gl, 256, 64, (g, w, h) => {
    for (let y = 0; y < 4; y++) for (let x = 0; x < 16; x++) {
      g.fillStyle = (x + y) % 2 ? '#14141a' : '#f5f5f0';
      g.fillRect(x * 16, y * 16, 16, 16);
    }
  });
  const boostPad = makeTexture(gl, 256, 256, (g, w, h) => {
    g.fillStyle = '#123a6e'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#39d5ff';
    for (let i = 0; i < 3; i++) {
      const y = 40 + i * 72;
      g.beginPath();
      g.moveTo(28, y + 44); g.lineTo(w / 2, y); g.lineTo(w - 28, y + 44);
      g.lineTo(w - 28, y + 74); g.lineTo(w / 2, y + 30); g.lineTo(28, y + 74);
      g.closePath(); g.fill();
    }
  });
  const crowd = makeTexture(gl, 512, 128, (g, w, h) => {
    g.fillStyle = '#3a3f5c'; g.fillRect(0, 0, w, h);
    const r = rng(777);
    const cols = ['#ff5a5a', '#ffd83d', '#5ee7ff', '#ffffff', '#ff9ed2', '#8dff6a', '#ffa53d'];
    for (let i = 0; i < 900; i++) {
      g.fillStyle = cols[(r() * cols.length) | 0];
      g.beginPath(); g.arc(r() * w, r() * h, 3.4, 0, 7); g.fill();
    }
  });
  return {
    banner, itemBox, checker, boostPad, crowd,
    boards: [
      board('TURBO!', '#0d2b52', '#5ee7ff'), board('DRIFT → BOOST', '#4a0d2b', '#ff9ed2'),
      board('SHORTCUT →', '#3d2b08', '#ffd83d'), board('SUNSET BAY', '#0d3d2b', '#8dff6a'),
      board('LAP IT!', '#2b0d4a', '#c9a7ff'), board('GO GO GO', '#4a1608', '#ffb03d'),
    ],
  };
}

// ---------- the static scene ----------
export function buildScene() {
  const b = new Builder();
  const rand = rng(20261222);

  // Sky dome: stacked rings from warm horizon to deep blue-violet zenith.
  const skyStops = [
    [0.99, 0.62, 0.38], [0.98, 0.52, 0.48], [0.72, 0.42, 0.68],
    [0.38, 0.36, 0.72], [0.16, 0.26, 0.62],
  ];
  const SEG = 24;
  for (let ring = 0; ring < skyStops.length - 1; ring++) {
    const y0 = -30 + ring * 90, y1 = -30 + (ring + 1) * 90;
    const r0 = 620 - ring * 55, r1 = 620 - (ring + 1) * 55;
    for (let i = 0; i < SEG; i++) {
      const a0 = (i / SEG) * Math.PI * 2, a1 = ((i + 1) / SEG) * Math.PI * 2;
      const P = (a, r, y) => [Math.cos(a) * r, y, Math.sin(a) * r];
      // Winding flipped: we see the dome from inside.
      b.quad(P(a1, r0, y0), P(a0, r0, y0), P(a0, r1, y1), P(a1, r1, y1), skyStops[ring]);
    }
  }
  // Sun disc low in the west + a few flat clouds.
  b.sphere(-430, 95, -260, 62, [1.0, 0.55, 0.30], 12, 1);
  b.sphere(-430, 95, -260, 46, [1.0, 0.78, 0.42], 12, 1);
  for (let i = 0; i < 14; i++) {
    const a = rand() * Math.PI * 2, r = 380 + rand() * 160;
    const x = Math.cos(a) * r, z = Math.sin(a) * r, y = 120 + rand() * 90;
    const col = [0.98, 0.72 + rand() * 0.2, 0.72];
    b.sphere(x, y, z, 26 + rand() * 22, col, 8, 0.32);
    b.sphere(x + 30, y - 4, z + 8, 18 + rand() * 14, col, 8, 0.32);
  }
  // Mountain ring.
  for (let i = 0; i < 26; i++) {
    const a = (i / 26) * Math.PI * 2 + rand() * 0.15;
    const r = 430 + rand() * 90;
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    const h = 70 + rand() * 95;
    b.cone(x, -4, z, 85 + rand() * 55, h, shade(C.mountain, 0.85 + rand() * 0.35), 7);
    b.cone(x, h * 0.68, z, (85) * 0.30, h * 0.34, C.snow, 7);
  }

  // Ground: mowed checker of grass out to the horizon, a sandy shore and sea
  // to the south so the start straight feels coastal.
  const G = 340, cell = 17;
  for (let gx = -G; gx < G; gx += cell) {
    for (let gz = -G; gz < G; gz += cell) {
      const col = ((gx / cell + gz / cell) % 2 === 0) ? C.grassA : C.grassB;
      b.quad([gx, -0.05, gz + cell], [gx + cell, -0.05, gz + cell], [gx + cell, -0.05, gz], [gx, -0.05, gz], col);
    }
  }
  b.quad([-340, 0.0, 150], [340, 0.0, 150], [340, 0.0, 118], [-340, 0.0, 118], C.sand);
  b.quad([-340, -0.02, 340], [340, -0.02, 340], [340, -0.02, 150], [-340, -0.02, 150], C.water);
  for (let i = 0; i < 26; i++) { // foam streaks
    const x = -320 + rand() * 640, z = 156 + rand() * 120;
    b.quad([x, 0.02, z], [x + 14 + rand() * 22, 0.02, z], [x + 14 + rand() * 22, 0.02, z + 1.1], [x, 0.02, z + 1.1], [0.85, 0.94, 1.0]);
  }

  // Dirt shortcut ribbon (under the asphalt where they meet).
  const scPts = [];
  for (let i = 0; i <= 24; i++) {
    const t = i / 24;
    const x = (1 - t) * (1 - t) * SHORTCUT.a.x + 2 * (1 - t) * t * SHORTCUT.mid.x + t * t * SHORTCUT.b.x;
    const z = (1 - t) * (1 - t) * SHORTCUT.a.z + 2 * (1 - t) * t * SHORTCUT.mid.z + t * t * SHORTCUT.b.z;
    const dx = 2 * (1 - t) * (SHORTCUT.mid.x - SHORTCUT.a.x) + 2 * t * (SHORTCUT.b.x - SHORTCUT.mid.x);
    const dz = 2 * (1 - t) * (SHORTCUT.mid.z - SHORTCUT.a.z) + 2 * t * (SHORTCUT.b.z - SHORTCUT.mid.z);
    const m = Math.hypot(dx, dz) || 1;
    scPts.push({ x, z, nx: -dz / m, nz: dx / m });
  }
  b.ribbon(scPts, SHORTCUT.width / 2, 0.015, (i) => (i % 2 ? C.dirt : C.dirtB));

  // The circuit: kerbs, asphalt, edge lines, centre dashes.
  const pts = track.pts;
  const ring = (hw, y, fn) => {
    const list = pts.map((p) => ({ x: p.x, z: p.z, nx: p.nx, nz: p.nz }));
    list.push(list[0]);
    b.ribbon(list, hw, y, fn);
  };
  // Kerb strips are ribbons offset to each edge: emulate with two ribbons
  // whose centres sit at the road edge.
  for (const side of [-1, 1]) {
    const list = pts.map((p) => ({
      x: p.x + p.nx * side * (TRACK_WIDTH / 2 + 0.55),
      z: p.z + p.nz * side * (TRACK_WIDTH / 2 + 0.55),
      nx: p.nx, nz: p.nz,
    }));
    list.push(list[0]);
    b.ribbon(list, 0.55, 0.03, (i) => ((i >> 3) % 2 ? C.kerbR : C.kerbW));
  }
  ring(TRACK_WIDTH / 2, 0.04, (i) => ((i >> 4) % 2 ? C.asphalt : C.asphaltB));
  for (const side of [-1, 1]) {
    const list = pts.map((p) => ({
      x: p.x + p.nx * side * (TRACK_WIDTH / 2 - 0.45),
      z: p.z + p.nz * side * (TRACK_WIDTH / 2 - 0.45),
      nx: p.nx, nz: p.nz,
    }));
    list.push(list[0]);
    b.ribbon(list, 0.22, 0.055, () => C.line);
  }
  for (let i = 0; i < SAMPLES; i += 12) { // centre dashes
    const a = pts[i], c = pts[(i + 5) % SAMPLES];
    b.quad(
      [a.x - a.nx * 0.28, 0.055, a.z - a.nz * 0.28], [a.x + a.nx * 0.28, 0.055, a.z + a.nz * 0.28],
      [c.x + c.nx * 0.28, 0.055, c.z + c.nz * 0.28], [c.x - c.nx * 0.28, 0.055, c.z - c.nz * 0.28], C.line,
    );
  }

  // Start gantry: two pillars, truss beam (banner texture drawn separately).
  const s0 = pointAt(0, 0);
  for (const side of [-1, 1]) {
    const px = s0.x + s0.nx * side * (TRACK_WIDTH / 2 + 1.6);
    const pz = s0.z + s0.nz * side * (TRACK_WIDTH / 2 + 1.6);
    b.box(px, 4.6, pz, 1.1, 9.2, 1.1, [0.30, 0.30, 0.38], s0.heading);
    b.box(px, 9.5, pz, 1.7, 0.7, 1.7, C.gold, s0.heading);
  }
  // Start lights housing on the gantry.
  b.box(s0.x, 7.4, s0.z, 3.4, 1.1, 0.5, C.black, s0.heading);

  // Grandstand on the outside of the start straight, facing the track.
  const gs = pointAt(SAMPLES * 0.035, -(TRACK_WIDTH / 2 + 13));
  const gyaw = Math.atan2(gs.tx, gs.tz);
  for (let row = 0; row < 5; row++) {
    const back = row * 2.1;
    const cx = gs.x - gs.nx * back, cz = gs.z - gs.nz * back;
    b.box(cx, 1 + row * 1.15, cz, 2.2, 1.1, 46, row % 2 ? [0.36, 0.38, 0.52] : [0.42, 0.44, 0.60], gyaw);
  }
  const roofX = gs.x - gs.nx * 5, roofZ = gs.z - gs.nz * 5;
  b.box(roofX, 10.6, roofZ, 15, 0.5, 50, [0.85, 0.30, 0.42], gyaw);
  for (const off of [-22, -11, 0, 11, 22]) {
    const px = roofX + gs.tx * off - gs.nx * 6, pz = roofZ + gs.tz * off - gs.nz * 6;
    b.box(px, 5, pz, 0.6, 10, 0.6, [0.30, 0.30, 0.38], gyaw);
  }

  // Trees, cones, tyre stacks, rocks, lamps — scattered off the racing line.
  const clearOfTrack = (x, z, margin) => {
    for (let i = 0; i < SAMPLES; i += 6) {
      const p = pts[i];
      if ((p.x - x) * (p.x - x) + (p.z - z) * (p.z - z) < margin * margin) return false;
    }
    return true;
  };
  let planted = 0, guard = 0;
  while (planted < 150 && guard++ < 3000) {
    const x = -230 + rand() * 460, z = -230 + rand() * 340;
    if (z > 112) continue;
    if (!clearOfTrack(x, z, TRACK_WIDTH / 2 + 6)) continue;
    const s = 0.8 + rand() * 0.9;
    b.cylinder(x, 0, z, 0.32 * s, 1.8 * s, C.trunk, 6);
    if (rand() < 0.55) {
      b.cone(x, 1.4 * s, z, 2.1 * s, 4.6 * s, rand() < 0.5 ? C.pine : C.pineB, 8);
      b.cone(x, 3.4 * s, z, 1.5 * s, 3.4 * s, C.pineB, 8);
    } else {
      b.sphere(x, 3.4 * s, z, 2.2 * s, rand() < 0.5 ? C.leaf : shade(C.leaf, 1.15), 8, 0.9);
      b.sphere(x + 1.2 * s, 2.6 * s, z + 0.6 * s, 1.5 * s, C.leaf, 7, 0.9);
    }
    planted++;
  }
  for (let i = 0; i < SAMPLES; i += 36) { // cones + tyre stacks on corner exits
    const p = pts[i];
    if (p.curve < 0.16) continue;
    for (const side of [-1, 1]) {
      const x = p.x + p.nx * side * (TRACK_WIDTH / 2 + 1.8);
      const z = p.z + p.nz * side * (TRACK_WIDTH / 2 + 1.8);
      if (side > 0) {
        b.cone(x, 0, z, 0.55, 1.15, C.coneOrange, 8);
        b.cylinder(x, 0.42, z, 0.40, 0.24, C.white, 8, 0.30);
      } else {
        for (let t = 0; t < 3; t++)
          b.cylinder(x, t * 0.55, z, 0.85, 0.55, t % 2 ? C.kerbW : C.kerbR, 10);
      }
    }
  }
  for (let i = 0; i < 40; i++) {
    const x = -240 + rand() * 480, z = -240 + rand() * 350;
    if (z > 112 || !clearOfTrack(x, z, TRACK_WIDTH / 2 + 4)) continue;
    b.sphere(x, 0.2, z, 0.8 + rand() * 1.6, shade(C.rock, 0.8 + rand() * 0.4), 6, 0.55);
  }
  for (let i = 0; i < SAMPLES; i += 90) { // lamp posts
    const p = pts[i];
    const side = (i / 90) % 2 ? 1 : -1;
    const x = p.x + p.nx * side * (TRACK_WIDTH / 2 + 2.6);
    const z = p.z + p.nz * side * (TRACK_WIDTH / 2 + 2.6);
    b.cylinder(x, 0, z, 0.16, 6.4, [0.32, 0.32, 0.40], 6);
    b.sphere(x - p.nx * side * 0.9, 6.5, z - p.nz * side * 0.9, 0.42, [1.0, 0.86, 0.45], 7, 0.8);
  }
  [0.10, 0.24, 0.38, 0.52, 0.68, 0.84].forEach((f, i) => {
    const side = i % 2 ? 1 : -1;
    const p = pointAt(SAMPLES * f, side * (TRACK_WIDTH / 2 + 5.5));
    for (const off of [-4, 4]) {
      b.box(p.x + p.nx * off, 1.6, p.z + p.nz * off, 0.45, 3.4, 0.45, [0.30, 0.30, 0.38]);
    }
    b.box(p.x, 5.35, p.z, 11.6, 0.4, 0.5, C.gold, Math.atan2(p.tx, p.tz));
  });
  // Hot-air balloons drifting over the bay.
  const balloonCols = [[0.90, 0.25, 0.35], [0.20, 0.55, 0.95], [0.98, 0.72, 0.18]];
  balloonCols.forEach((col, i) => {
    const x = -230 + i * 210, y = 96 + i * 22, z = 300 + i * 40;
    b.sphere(x, y, z, 11, col, 10, 1.12);
    b.box(x, y - 15, z, 3.4, 2.6, 3.4, C.trunk);
  });
  return b;
}

// Textured static quads: banner, billboards, start line, boost pads, crowd.
export function buildTexturedScene(tex) {
  const groups = [];
  const add = (texture, fn) => {
    const b = new Builder(true);
    fn(b);
    groups.push({ texture, builder: b });
  };
  const quadAt = (b, cx, cy, cz, w, h, yaw) => {
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const P = (dx, dy) => [cx + dx * c, cy + dy, cz - dx * s];
    // Front face (the one approaching karts see) with U flipped so the
    // painted text reads left-to-right; back face plain, same reason.
    const A = P(-w / 2, -h / 2), B = P(w / 2, -h / 2), Cc = P(w / 2, h / 2), D = P(-w / 2, h / 2);
    b.tri(A, B, Cc, C.white, [[1, 1], [0, 1], [0, 0]]);
    b.tri(A, Cc, D, C.white, [[1, 1], [0, 0], [1, 0]]);
    b.quad(B, A, D, Cc, C.white);
  };
  const s0 = pointAt(0, 0);
  add(tex.banner, (b) => quadAt(b, s0.x, 8.9, s0.z, TRACK_WIDTH + 4.4, 2.5, s0.heading));
  add(tex.checker, (b) => {
    const a = pointAt(-4, 0), c = pointAt(4, 0);
    b.quad(
      [a.x - a.nx * TRACK_WIDTH / 2, 0.07, a.z - a.nz * TRACK_WIDTH / 2],
      [a.x + a.nx * TRACK_WIDTH / 2, 0.07, a.z + a.nz * TRACK_WIDTH / 2],
      [c.x + c.nx * TRACK_WIDTH / 2, 0.07, c.z + c.nz * TRACK_WIDTH / 2],
      [c.x - c.nx * TRACK_WIDTH / 2, 0.07, c.z - c.nz * TRACK_WIDTH / 2], C.white,
    );
  });
  const gs = pointAt(SAMPLES * 0.035, -(TRACK_WIDTH / 2 + 13));
  add(tex.crowd, (b) => {
    for (let row = 0; row < 5; row++) {
      const cx = gs.x - gs.nx * (row * 2.1) + gs.nx * 1.15;
      const cz = gs.z - gs.nz * (row * 2.1) + gs.nz * 1.15;
      quadAt(b, cx, 1.9 + row * 1.15, cz, 45, 1.5, Math.atan2(-gs.tz, gs.tx));
    }
  });
  const boardSpots = [0.10, 0.24, 0.38, 0.52, 0.68, 0.84];
  boardSpots.forEach((f, i) => {
    const side = i % 2 ? 1 : -1;
    const p = pointAt(SAMPLES * f, side * (TRACK_WIDTH / 2 + 5.5));
    add(tex.boards[i % tex.boards.length], (b) => {
      quadAt(b, p.x, 3.1, p.z, 11, 4.1, Math.atan2(p.tx, p.tz));
    });
    // posts are added to the coloured scene by main via this list
    groups[groups.length - 1].posts = [p];
  });
  return { groups, quadAt };
}

export const BOOST_PADS = [0.16, 0.34, 0.55, 0.76, 0.93].map((f) => {
  const p = pointAt(SAMPLES * f, 0);
  return { s: SAMPLES * f, x: p.x, z: p.z, heading: p.heading, nx: p.nx, nz: p.nz, tx: p.tx, tz: p.tz };
});

export function buildBoostPads(tex) {
  const b = new Builder(true);
  for (const pad of BOOST_PADS) {
    const hw = 2.6, hl = 3.4;
    const corner = (dn, dt) => [
      pad.x + pad.nx * dn + pad.tx * dt, 0.075, pad.z + pad.nz * dn + pad.tz * dt,
    ];
    b.quad(corner(-hw, -hl), corner(hw, -hl), corner(hw, hl), corner(-hw, hl), C.white);
  }
  return { texture: tex.boostPad, builder: b };
}

// ---------- kart mesh (local space: +Z forward, origin at ground centre) ----------
export function buildKart(color, accent) {
  const b = new Builder();
  const dark = shade(color, 0.62);
  b.box(0, 0.34, 0.1, 1.5, 0.34, 2.5, color);                 // floor pan
  b.box(0, 0.52, 1.05, 1.05, 0.42, 0.95, color);              // nose
  b.box(0, 0.40, 1.62, 1.35, 0.16, 0.42, dark);              // front wing
  b.box(-0.78, 0.52, -0.15, 0.42, 0.5, 1.5, dark);           // side pods
  b.box(0.78, 0.52, -0.15, 0.42, 0.5, 1.5, dark);
  b.box(0, 0.72, -0.55, 1.0, 0.75, 0.9, [0.16, 0.16, 0.20]);  // seat / engine
  b.box(0, 1.28, -1.28, 1.7, 0.14, 0.55, accent);             // rear wing
  b.box(-0.55, 0.92, -1.28, 0.14, 0.62, 0.4, dark);
  b.box(0.55, 0.92, -1.28, 0.14, 0.62, 0.4, dark);
  b.cylinder(-0.34, 0.62, -1.18, 0.13, 0.5, [0.55, 0.56, 0.62], 7); // exhausts
  b.cylinder(0.34, 0.62, -1.18, 0.13, 0.5, [0.55, 0.56, 0.62], 7);
  // Driver: suit torso, arms to the wheel, helmet with visor.
  b.box(0, 1.02, -0.42, 0.72, 0.72, 0.5, accent);
  b.box(-0.48, 0.98, 0.05, 0.24, 0.24, 0.85, accent);
  b.box(0.48, 0.98, 0.05, 0.24, 0.24, 0.85, accent);
  b.sphere(0, 1.62, -0.42, 0.40, color, 9, 0.95);             // helmet
  b.box(0, 1.62, -0.06, 0.58, 0.24, 0.18, [0.10, 0.14, 0.24]); // visor
  b.box(0, 1.98, -0.42, 0.16, 0.16, 0.72, accent);            // helmet stripe
  // Steering wheel (tilted torus approximated by a flat ring of boxes).
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    b.box(Math.cos(a) * 0.30, 1.02 + Math.sin(a) * 0.30, 0.38, 0.13, 0.13, 0.09, C.black);
  }
  return b;
}

export function buildWheel() {
  const b = new Builder();
  // Cylinder axis is Y in Builder; build then rotate via model pitch in main.
  b.cylinder(0, -0.21, 0, 0.42, 0.42, C.tyre, 12);
  b.cylinder(0, -0.23, 0, 0.24, 0.46, [0.82, 0.83, 0.88], 8);
  b.box(0, 0, 0, 0.5, 0.48, 0.12, C.gold);
  b.box(0, 0, 0, 0.12, 0.48, 0.5, C.gold);
  return b;
}

export function buildItemBox() {
  const b = new Builder(true);
  const h = 0.85;
  const v = [
    [-h, -h, -h], [h, -h, -h], [h, h, -h], [-h, h, -h],
    [-h, -h, h], [h, -h, h], [h, h, h], [-h, h, h],
  ];
  const faces = [[3, 2, 1, 0], [6, 7, 4, 5], [7, 3, 0, 4], [2, 6, 5, 1], [7, 6, 2, 3], [0, 1, 5, 4]];
  for (const f of faces) b.quad(v[f[0]], v[f[1]], v[f[2]], v[f[3]], C.white);
  return b;
}

export function buildBanana() {
  const b = new Builder();
  const yellow = [0.98, 0.85, 0.20];
  for (let i = 0; i < 5; i++) {
    const a = -0.9 + i * 0.45;
    b.box(Math.sin(a) * 0.55, 0.16 + Math.cos(a) * 0.22, 0, 0.30, 0.22, 0.30, yellow, a);
  }
  b.box(0, 0.48, 0, 0.16, 0.30, 0.16, [0.35, 0.55, 0.20]);
  return b;
}

export function buildShield() {
  const b = new Builder();
  b.sphere(0, 0.85, 0, 1.62, [0.35, 0.85, 1.0], 10, 0.82);
  return b;
}

// ---------- GL plumbing ----------
const VERT = `
attribute vec3 aPos; attribute vec3 aNor; attribute vec3 aCol; attribute vec2 aUv;
uniform mat4 uMvp; uniform mat4 uModel;
varying vec3 vCol; varying vec3 vNor; varying vec2 vUv; varying float vDist;
void main() {
  vec4 world = uModel * vec4(aPos, 1.0);
  vec4 clip = uMvp * world;
  gl_Position = clip;
  vCol = aCol; vUv = aUv;
  vNor = normalize(mat3(uModel) * aNor);
  vDist = clip.w;
}`;
const FRAG = `
precision mediump float;
varying vec3 vCol; varying vec3 vNor; varying vec2 vUv; varying float vDist;
uniform sampler2D uTex; uniform float uUseTex; uniform float uAlpha; uniform float uGlow;
void main() {
  vec3 base = vCol;
  if (uUseTex > 0.5) base *= texture2D(uTex, vUv).rgb;
  vec3 n = normalize(vNor);
  vec3 sun = normalize(vec3(-0.55, 0.75, -0.35));
  float diff = max(dot(n, sun), 0.0);
  vec3 lit = base * (0.52 + 0.62 * diff) + base * uGlow;
  lit += vec3(0.10, 0.04, 0.02) * max(n.y, 0.0);
  float fog = smoothstep(150.0, 520.0, vDist);
  lit = mix(lit, vec3(0.96, 0.58, 0.44), fog * 0.75);
  gl_FragColor = vec4(lit, uAlpha);
}`;
const PVERT = `
attribute vec3 aPos; attribute vec3 aCol; attribute float aSize;
uniform mat4 uMvp; varying vec3 vCol; varying float vFade;
void main() {
  vec4 clip = uMvp * vec4(aPos, 1.0);
  gl_Position = clip;
  gl_PointSize = clamp(aSize * 320.0 / max(clip.w, 1.0), 1.0, 64.0);
  vCol = aCol; vFade = aSize;
}`;
const PFRAG = `
precision mediump float; varying vec3 vCol; varying float vFade;
void main() {
  vec2 d = gl_PointCoord - 0.5;
  float a = smoothstep(0.5, 0.12, length(d));
  gl_FragColor = vec4(vCol, a * 0.85);
}`;

function compile(gl, type, src) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS))
    throw new Error(gl.getShaderInfoLog(sh));
  return sh;
}
function program(gl, vs, fs) {
  const p = gl.createProgram();
  gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, vs));
  gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(p);
  return p;
}

export class Renderer {
  constructor(canvas) {
    const gl = canvas.getContext('webgl', { antialias: true, alpha: false });
    if (!gl) throw new Error('WebGL unavailable');
    this.gl = gl;
    this.prog = program(gl, VERT, FRAG);
    this.pProg = program(gl, PVERT, PFRAG);
    this.loc = {};
    for (const n of ['aPos', 'aNor', 'aCol', 'aUv'])
      this.loc[n] = gl.getAttribLocation(this.prog, n);
    for (const n of ['uMvp', 'uModel', 'uTex', 'uUseTex', 'uAlpha', 'uGlow'])
      this.loc[n] = gl.getUniformLocation(this.prog, n);
    this.pLoc = {
      aPos: gl.getAttribLocation(this.pProg, 'aPos'),
      aCol: gl.getAttribLocation(this.pProg, 'aCol'),
      aSize: gl.getAttribLocation(this.pProg, 'aSize'),
      uMvp: gl.getUniformLocation(this.pProg, 'uMvp'),
    };
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  }
  upload(builder) {
    const gl = this.gl;
    const mk = (arr) => {
      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(arr), gl.STATIC_DRAW);
      return buf;
    };
    const uv = builder.textured ? builder.uv : new Array((builder.pos.length / 3) * 2).fill(0);
    return {
      pos: mk(builder.pos), nor: mk(builder.nor), col: mk(builder.col), uv: mk(uv),
      count: builder.pos.length / 3,
    };
  }
  begin(w, h, vp) {
    const gl = this.gl;
    gl.viewport(0, 0, w, h);
    gl.clearColor(0.96, 0.58, 0.44, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(this.prog);
    gl.uniformMatrix4fv(this.loc.uMvp, false, vp);
    gl.uniform1i(this.loc.uTex, 0);
    this.vp = vp;
  }
  draw(mesh, modelMat = IDENTITY, opts = {}) {
    const gl = this.gl;
    gl.uniformMatrix4fv(this.loc.uModel, false, modelMat);
    gl.uniform1f(this.loc.uUseTex, opts.texture ? 1 : 0);
    gl.uniform1f(this.loc.uAlpha, opts.alpha ?? 1);
    gl.uniform1f(this.loc.uGlow, opts.glow ?? 0);
    if (opts.texture) {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, opts.texture);
    }
    const bind = (buf, loc, size) => {
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
    };
    bind(mesh.pos, this.loc.aPos, 3);
    bind(mesh.nor, this.loc.aNor, 3);
    bind(mesh.col, this.loc.aCol, 3);
    bind(mesh.uv, this.loc.aUv, 2);
    if ((opts.alpha ?? 1) < 1) gl.depthMask(false);
    gl.drawArrays(gl.TRIANGLES, 0, mesh.count);
    gl.depthMask(true);
  }
  drawParticles(list) {
    if (!list.length) return;
    const gl = this.gl;
    const pos = [], col = [], size = [];
    for (const p of list) {
      pos.push(p.x, p.y, p.z);
      col.push(p.r, p.g, p.b);
      size.push(p.size * Math.min(1, p.life / (p.maxLife || 1) + 0.25));
    }
    gl.useProgram(this.pProg);
    gl.uniformMatrix4fv(this.pLoc.uMvp, false, this.vp);
    const bind = (arr, loc, n) => {
      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(arr), gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, n, gl.FLOAT, false, 0, 0);
      return buf;
    };
    const bufs = [bind(pos, this.pLoc.aPos, 3), bind(col, this.pLoc.aCol, 3), bind(size, this.pLoc.aSize, 1)];
    gl.depthMask(false);
    gl.drawArrays(gl.POINTS, 0, list.length);
    gl.depthMask(true);
    for (const b of bufs) gl.deleteBuffer(b);
    gl.useProgram(this.prog);
  }
}
