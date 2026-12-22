// main.js — Sunset Kart Grand Prix: race state, kart physics, AI rivals,
// items, laps and ranking. Rendering lives in render.js, the circuit in
// track.js, sound in audio.js, controls in input.js.
//
// Race 8 karts over 3 laps of Sunset Bay Circuit. Drift through bends and
// release for a mini-turbo, hit boost pads, grab ? boxes for Turbo, Shield,
// Banana Peel or Star Power, and hunt for the dirt shortcut across the infield.

import { track, pointAt, nearestSample, surfaceAt, TRACK_WIDTH, SAMPLES } from './track.js';
import {
  Renderer, Builder, buildScene, buildTexturedScene, buildBoostPads, buildTextures,
  buildKart, buildWheel, buildItemBox, buildBanana, buildShield, BOOST_PADS,
  perspective, lookAt, multiply, model, IDENTITY, C,
} from './render.js';
import { input, initInput } from './input.js';
import { GameAudio } from './audio.js';

const $ = (id) => document.getElementById(id);
const canvas = $('gl');
const renderer = new Renderer(canvas);
const gl = renderer.gl;
const textures = buildTextures(gl);
const sceneMesh = renderer.upload(buildScene());
const texturedGroups = buildTexturedScene(textures).groups
  .map((g) => ({ texture: g.texture, mesh: renderer.upload(g.builder) }));
const boostPadGroup = (() => {
  const g = buildBoostPads(textures);
  return { texture: g.texture, mesh: renderer.upload(g.builder) };
})();
const wheelMesh = renderer.upload(buildWheel());
const itemBoxMesh = renderer.upload(buildItemBox());
const bananaMesh = renderer.upload(buildBanana());
const shieldMesh = renderer.upload(buildShield());
const shadowMesh = renderer.upload((() => {
  const b = new Builder();
  b.quad([-1.25, 0, 1.7], [1.25, 0, 1.7], [1.25, 0, -1.7], [-1.25, 0, -1.7], [0.02, 0.02, 0.05]);
  return b;
})());

const audio = new GameAudio();
const params = new URLSearchParams(location.search);
const SHOT = params.get('shot'); // staged screenshot scenes: pack|drift|item|finish

const LAPS = 3;
const RACERS = [
  { name: 'MIA', color: [0.10, 0.78, 0.72], accent: [0.98, 0.98, 0.98], skill: 0.985 },
  { name: 'LEO', color: [0.16, 0.42, 0.98], accent: [1.0, 0.82, 0.20], skill: 0.975 },
  { name: 'ZARA', color: [0.58, 0.25, 0.95], accent: [0.35, 0.95, 1.0], skill: 0.965 },
  { name: 'FINN', color: [0.22, 0.80, 0.30], accent: [0.10, 0.30, 0.16], skill: 0.955 },
  { name: 'YOU', color: [0.95, 0.20, 0.22], accent: [1.0, 0.80, 0.16], skill: 1.0 },
  { name: 'IVY', color: [0.98, 0.42, 0.78], accent: [0.98, 0.98, 0.98], skill: 0.945 },
  { name: 'OMAR', color: [0.98, 0.55, 0.14], accent: [0.16, 0.20, 0.55], skill: 0.935 },
  { name: 'JUNE', color: [0.30, 0.85, 0.98], accent: [0.95, 0.30, 0.45], skill: 0.925 },
];
const ITEMS = {
  turbo: { icon: '⚡', name: 'TURBO' },
  shield: { icon: '🛡', name: 'SHIELD' },
  banana: { icon: '🍌', name: 'BANANA' },
  star: { icon: '★', name: 'STAR POWER' },
};

let karts = [];
let itemBoxes = [];
let bananas = [];
let particles = [];
let state = 'title'; // title | countdown | racing | finished
let raceTime = 0;
let countdownT = 0;
let lastCount = 4;
let camHeading = 0;
let camMode = 0;
let messageTimer = 0;
let playerLapStart = 0;
let playerLapTimes = [];
let shake = 0;
let timeScale = SHOT ? 0.3 : 1;

const samplesPerMeter = SAMPLES / track.totalLength;

function makeKart(def, slot) {
  const row = Math.floor(slot / 2);
  const lane = slot % 2 === 0 ? -3.1 : 3.1;
  const s = -12 - row * 11;
  const p = pointAt(s, lane);
  return {
    ...def, slot, isPlayer: def.name === 'YOU',
    mesh: renderer.upload(buildKart(def.color, def.accent)),
    x: p.x, z: p.z, heading: p.heading, vx: 0, vz: 0, speed: 0,
    sPos: s, lane, laneTarget: lane, progress: s, nearIdx: ((Math.round(s) % SAMPLES) + SAMPLES) % SAMPLES,
    steerVis: 0, wheelSpin: 0, spinT: 0, boostT: 0, shieldT: 0, starT: 0,
    item: null, itemUseAt: 0, finished: false, finishTime: 0,
    driftCharge: 0, drifting: false, surface: 'road', wrongWayT: 0,
    phase: Math.random() * Math.PI * 2,
  };
}

function resetRace() {
  karts = RACERS.map((def, i) => makeKart(def, i));
  itemBoxes = [];
  for (const f of [0.07, 0.22, 0.40, 0.58, 0.74, 0.89]) {
    for (const lane of [-3.4, 0, 3.4]) {
      const p = pointAt(SAMPLES * f, lane);
      itemBoxes.push({ x: p.x, z: p.z, active: true, respawnT: 0, phase: Math.random() * 6 });
    }
  }
  bananas = [];
  particles = [];
  raceTime = 0;
  playerLapTimes = [];
  playerLapStart = 0;
  const player = karts.find((k) => k.isPlayer);
  camHeading = player.heading;
}

const player = () => karts.find((k) => k.isPlayer);
const lapOf = (k) => Math.max(1, Math.min(LAPS, Math.floor(k.progress / SAMPLES) + 1));
const ordinal = (n) => n + (['th', 'st', 'nd', 'rd'][((n % 100) > 10 && (n % 100) < 14) ? 0 : Math.min(n % 10, 4)] || 'th');
function standings() {
  return [...karts].sort((a, b) => {
    if (a.finished && b.finished) return a.finishTime - b.finishTime;
    if (a.finished) return -1;
    if (b.finished) return 1;
    return b.progress - a.progress;
  });
}
function fmtTime(t) {
  const m = Math.floor(t / 60), s = t - m * 60;
  return `${m}:${s < 10 ? '0' : ''}${s.toFixed(1)}`;
}
function showMessage(text, seconds = 2.2) {
  const el = $('message');
  el.textContent = text;
  el.classList.add('show');
  messageTimer = seconds;
}

// ---------- particles ----------
function spawn(x, y, z, vx, vy, vz, life, size, r, g, b, grav = 0) {
  if (particles.length > 900) particles.shift();
  particles.push({ x, y, z, vx, vy, vz, life, maxLife: life, size, r, g, b, grav });
}
function burst(x, y, z, n, col, speed = 5, life = 0.7, size = 0.5) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, v = speed * (0.3 + Math.random() * 0.7);
    spawn(x, y, z, Math.cos(a) * v, Math.random() * speed * 0.8, Math.sin(a) * v,
      life * (0.6 + Math.random() * 0.7), size, col[0], col[1], col[2], -6);
  }
}
function confetti(x, z) {
  const cols = [[1, 0.35, 0.4], [1, 0.85, 0.25], [0.4, 0.9, 1], [0.55, 1, 0.45], [1, 0.6, 0.9]];
  for (let i = 0; i < 160; i++) {
    const c = cols[i % cols.length];
    spawn(x + (Math.random() - 0.5) * 16, 7 + Math.random() * 6, z + (Math.random() - 0.5) * 16,
      (Math.random() - 0.5) * 3, -1 - Math.random() * 2, (Math.random() - 0.5) * 3,
      2.6 + Math.random() * 1.6, 0.42, c[0], c[1], c[2], -1.2);
  }
}

// ---------- items ----------
function grantItem(k) {
  const pos = standings().indexOf(k) + 1;
  const r = Math.random();
  let item;
  if (pos <= 2) item = r < 0.45 ? 'banana' : r < 0.8 ? 'shield' : 'turbo';
  else if (pos >= 6) item = r < 0.4 ? 'star' : r < 0.8 ? 'turbo' : 'shield';
  else item = r < 0.4 ? 'turbo' : r < 0.65 ? 'shield' : r < 0.85 ? 'banana' : 'star';
  k.item = item;
  if (k.isPlayer) {
    showMessage(`GOT ${ITEMS[item].icon} ${ITEMS[item].name}!  Press E`, 2.0);
    audio.pickup();
  } else {
    k.itemUseAt = raceTime + 1 + Math.random() * 4;
  }
}
function useItem(k) {
  if (!k.item || k.spinT > 0) return;
  const item = k.item;
  k.item = null;
  if (item === 'turbo') {
    k.boostT = Math.max(k.boostT, 2.3);
    if (k.isPlayer) { showMessage('⚡ TURBO!', 1.2); audio.boost(); }
  } else if (item === 'shield') {
    k.shieldT = 9;
    if (k.isPlayer) showMessage('🛡 SHIELD UP!', 1.4);
  } else if (item === 'star') {
    k.starT = 6.5;
    k.boostT = Math.max(k.boostT, 6.5);
    if (k.isPlayer) { showMessage('★ STAR POWER!', 1.6); audio.boost(); }
  } else if (item === 'banana') {
    const bx = k.x - Math.sin(k.heading) * 3.2;
    const bz = k.z - Math.cos(k.heading) * 3.2;
    bananas.push({ x: bx, z: bz, owner: k, age: 0 });
    if (k.isPlayer) showMessage('🍌 BANANA DROPPED!', 1.2);
  }
}
function slipOnBanana(k, banana) {
  bananas.splice(bananas.indexOf(banana), 1);
  if (k.shieldT > 0 || k.starT > 0) {
    burst(k.x, 1, k.z, 14, [0.5, 0.9, 1], 4, 0.5, 0.45);
    if (k.isPlayer) showMessage('🛡 SHIELD SAVED YOU!', 1.6);
    return;
  }
  k.spinT = 1.25;
  k.boostT = 0;
  burst(k.x, 1, k.z, 18, [1, 0.85, 0.25], 5, 0.7, 0.5);
  if (k.isPlayer) { showMessage('🍌 YOU SLIPPED!', 1.8); audio.slip(); shake = 0.5; }
  else if (banana.owner.isPlayer) showMessage(`🍌 ${k.name} SLIPPED!`, 1.8);
}

// ---------- driving ----------
function driveAI(k, dt) {
  const ahead = pointAt(k.sPos + 26, 0);
  const here = pointAt(k.sPos, 0);
  let target = 31 * k.skill;
  target *= 1 - Math.min(0.52, Math.max(here.curve, ahead.curve) * 1.15);
  // Gentle rubber-banding keeps the pack honest but beatable.
  const gap = (player().progress - k.progress) / samplesPerMeter;
  if (!k.isPlayer && state === 'racing') target += Math.max(-1.6, Math.min(2.2, gap * 0.012));
  if (k.boostT > 0) target = 42;
  if (k.spinT > 0) target = 0;
  k.speed += Math.max(-26 * dt, Math.min(13 * dt, target - k.speed));
  k.sPos += k.speed * samplesPerMeter * dt;
  k.progress = k.sPos;
  // Wander between lanes, preferring the inside of the next bend.
  if (Math.random() < dt * 0.14) k.laneTarget = -4 + Math.random() * 8;
  k.lane += (k.laneTarget - k.lane) * Math.min(1, dt * 0.7);
  const p = pointAt(k.sPos, k.lane + Math.sin(raceTime * 0.7 + k.phase) * 0.5);
  k.x = p.x; k.z = p.z;
  k.heading = p.heading + (k.spinT > 0 ? Math.sin(k.spinT * 14) * 1.4 : 0);
  k.steerVis = Math.max(-1, Math.min(1, (k.laneTarget - k.lane) * 0.25));
  k.surface = 'road';
}

function drivePlayer(k, dt) {
  const boosting = k.boostT > 0;
  const maxSpeed = boosting ? 43 : k.surface === 'grass' ? 14 : k.surface === 'dirt' ? 25 : 33;
  const fx = Math.sin(k.heading), fz = Math.cos(k.heading);
  let fSpeed = k.vx * fx + k.vz * fz;
  const steer = (input.left ? 1 : 0) - (input.right ? 1 : 0);
  k.steerVis += (steer - k.steerVis) * Math.min(1, dt * 10);

  if (k.spinT > 0) {
    k.heading += dt * 9 * Math.min(1, k.spinT);
    k.vx *= Math.exp(-2.4 * dt); k.vz *= Math.exp(-2.4 * dt);
  } else {
    const speedRatio = Math.min(1, Math.abs(fSpeed) / 16);
    const wantDrift = input.drift && steer !== 0 && fSpeed > 13;
    if (wantDrift && !k.drifting) { k.drifting = true; k.driftCharge = 0; }
    if (!input.drift && k.drifting) {
      k.drifting = false;
      if (k.driftCharge > 0.55) {
        k.boostT = Math.max(k.boostT, 0.7 + Math.min(1.6, k.driftCharge * 0.8));
        showMessage(k.driftCharge > 1.5 ? '🔥 SUPER DRIFT BOOST!' : 'DRIFT BOOST!', 1.3);
        audio.boost();
      }
      k.driftCharge = 0;
    }
    if (k.drifting) {
      k.driftCharge += dt;
      k.heading += steer * dt * (1.55 + speedRatio * 0.5);
    } else {
      k.heading += steer * dt * 1.85 * (0.35 + speedRatio * 0.75) * (fSpeed < 0 ? -1 : 1);
    }
    if (input.up) {
      const accel = boosting ? 30 : 19;
      k.vx += fx * accel * dt; k.vz += fz * accel * dt;
    }
    if (input.down) {
      if (fSpeed > 1) { k.vx -= fx * 30 * dt; k.vz -= fz * 30 * dt; }
      else { k.vx -= fx * 11 * dt; k.vz -= fz * 11 * dt; } // reverse
    }
  }
  // Grip: kill lateral velocity (less while drifting = the slide).
  const nfx = Math.sin(k.heading), nfz = Math.cos(k.heading);
  fSpeed = k.vx * nfx + k.vz * nfz;
  const latX = k.vx - nfx * fSpeed, latZ = k.vz - nfz * fSpeed;
  const grip = k.drifting ? 2.1 : 9;
  const keep = Math.exp(-grip * dt);
  k.vx = nfx * fSpeed + latX * keep;
  k.vz = nfz * fSpeed + latZ * keep;
  // Drag + surface cap.
  const drag = k.surface === 'grass' ? 1.15 : 0.22;
  k.vx *= Math.exp(-drag * dt); k.vz *= Math.exp(-drag * dt);
  const sp = Math.hypot(k.vx, k.vz);
  const cap = fSpeed < 0 ? 9 : maxSpeed;
  if (sp > cap) { k.vx *= cap / sp; k.vz *= cap / sp; }
  k.x += k.vx * dt; k.z += k.vz * dt;
  k.speed = Math.hypot(k.vx, k.vz) * (fSpeed < 0 ? -1 : 1);

  // Progress from the nearest centreline sample, unwrapped.
  const near = nearestSample(k.x, k.z, k.nearIdx);
  let delta = near.index - k.nearIdx;
  if (delta > SAMPLES / 2) delta -= SAMPLES;
  if (delta < -SAMPLES / 2) delta += SAMPLES;
  k.progress += delta;
  k.nearIdx = near.index;
  k.sPos = k.progress;
  k.surface = surfaceAt(k.x, k.z, near);
  const tangent = track.pts[near.index];
  const along = k.vx * tangent.tx + k.vz * tangent.tz;
  k.wrongWayT = along < -3 && state === 'racing' ? k.wrongWayT + dt : 0;
}

// ---------- race update ----------
function checkPickups(k) {
  for (const box of itemBoxes) {
    if (!box.active) continue;
    const d2 = (k.x - box.x) ** 2 + (k.z - box.z) ** 2;
    if (d2 < 4.4) {
      box.active = false;
      box.respawnT = 7;
      burst(box.x, 1.6, box.z, 16, [0.45, 0.9, 1], 4.5, 0.6, 0.5);
      if (!k.item) grantItem(k);
    }
  }
  for (const pad of BOOST_PADS) {
    const d2 = (k.x - pad.x) ** 2 + (k.z - pad.z) ** 2;
    if (d2 < 10 && k.boostT < 0.9) {
      k.boostT = 1.5;
      if (k.isPlayer) { showMessage('BOOST PAD!', 0.9); audio.boost(); }
    }
  }
  for (const banana of [...bananas]) {
    if (banana.owner === k && banana.age < 1.2) continue;
    const d2 = (k.x - banana.x) ** 2 + (k.z - banana.z) ** 2;
    if (d2 < 2.6) slipOnBanana(k, banana);
  }
}

function emitKartParticles(k, dt) {
  const back = 1.5;
  const bx = k.x - Math.sin(k.heading) * back;
  const bz = k.z - Math.cos(k.heading) * back;
  if (k.boostT > 0 && k.speed > 4) {
    for (const side of [-0.34, 0.34]) {
      const ex = bx + Math.cos(k.heading) * side;
      const ez = bz - Math.sin(k.heading) * side;
      const blue = k.starT > 0;
      spawn(ex, 0.62, ez,
        -Math.sin(k.heading) * 9 + (Math.random() - 0.5) * 2, 0.6,
        -Math.cos(k.heading) * 9 + (Math.random() - 0.5) * 2,
        0.34, 0.85, blue ? 0.45 : 1, blue ? 0.85 : 0.55, blue ? 1 : 0.16);
    }
  }
  if ((k.drifting || k.spinT > 0) && Math.abs(k.speed) > 6) {
    for (let i = 0; i < 3; i++)
      spawn(bx + (Math.random() - 0.5) * 1.6, 0.35, bz + (Math.random() - 0.5) * 1.6,
        (Math.random() - 0.5) * 2, 1.4 + Math.random(), (Math.random() - 0.5) * 2,
        0.8, 0.95, 0.92, 0.90, 0.88);
  }
  if (k.isPlayer && k.surface !== 'road' && Math.abs(k.speed) > 7 && Math.random() < dt * 40) {
    const dirt = k.surface === 'dirt';
    spawn(bx, 0.3, bz, (Math.random() - 0.5) * 3, 1.8, (Math.random() - 0.5) * 3,
      0.7, 0.8, dirt ? 0.72 : 0.35, dirt ? 0.55 : 0.55, dirt ? 0.34 : 0.28);
  }
  if (k.starT > 0 && Math.random() < dt * 30) {
    spawn(k.x + (Math.random() - 0.5) * 2.4, 0.6 + Math.random() * 1.6, k.z + (Math.random() - 0.5) * 2.4,
      0, 1.2, 0, 0.55, 0.6, 1, 0.85, 0.3);
  }
}

function update(dt) {
  const p = player();
  if (messageTimer > 0) {
    messageTimer -= dt;
    if (messageTimer <= 0 && !SHOT) $('message').classList.remove('show');
  }
  for (const box of itemBoxes) {
    if (!box.active) { box.respawnT -= dt; if (box.respawnT <= 0) box.active = true; }
  }
  for (const banana of bananas) banana.age += dt;
  particles = particles.filter((pt) => {
    pt.life -= dt;
    pt.vy += pt.grav * dt;
    pt.x += pt.vx * dt; pt.y = Math.max(0.12, pt.y + pt.vy * dt); pt.z += pt.vz * dt;
    return pt.life > 0;
  });

  if (state === 'title') {
    // Demo race behind the title screen.
    for (const k of karts) { driveAI(k, dt); emitKartParticles(k, dt); }
    return;
  }
  if (state === 'countdown') {
    countdownT -= dt;
    const n = Math.ceil(countdownT - 0.6);
    if (n !== lastCount && n >= 0) {
      lastCount = n;
      $('countdown').textContent = n === 0 ? 'GO!' : String(n);
      const lights = $('lights').children;
      for (let i = 0; i < 3; i++) {
        lights[i].className = n === 0 ? 'green' : i < 4 - n ? 'red' : '';
      }
      audio.countBeep(n === 0);
      if (n === 0) {
        state = 'racing';
        raceTime = 0;
        playerLapStart = 0;
        showMessage('GO! GO! GO!', 1.4);
        setTimeout(() => { $('countdown').textContent = ''; $('lights').style.display = 'none'; }, SHOT ? 10 : 900);
      }
    }
    if (input.up) { // revving on the grid
      p.vx = Math.sin(p.heading) * 0.001; p.vz = Math.cos(p.heading) * 0.001;
    }
    return;
  }

  // racing / finished
  raceTime += dt;
  for (const k of karts) {
    k.boostT = Math.max(0, k.boostT - dt);
    k.shieldT = Math.max(0, k.shieldT - dt);
    k.starT = Math.max(0, k.starT - dt);
    k.spinT = Math.max(0, k.spinT - dt);
    const lapBefore = Math.floor(k.progress / SAMPLES);
    if (k.isPlayer && !SHOT) drivePlayer(k, dt);
    else driveAI(k, dt);
    const lapAfter = Math.floor(k.progress / SAMPLES);
    k.wheelSpin += k.speed * dt / 0.42;
    checkPickups(k);
    if (!k.isPlayer && k.item && raceTime >= k.itemUseAt) useItem(k);
    emitKartParticles(k, dt);
    if (lapAfter > lapBefore && k.progress > 0) {
      if (k.isPlayer && state === 'racing') {
        const lapTime = raceTime - playerLapStart;
        playerLapTimes.push(lapTime);
        playerLapStart = raceTime;
        if (lapAfter >= LAPS) finishRace();
        else if (lapAfter === LAPS - 1) { showMessage('🏁 FINAL LAP!', 2.4); audio.lap(); }
        else { showMessage(`LAP ${lapAfter + 1} — ${fmtTime(lapTime)}`, 2.2); audio.lap(); }
      } else if (lapAfter >= LAPS && !k.finished) {
        k.finished = true;
        k.finishTime = raceTime;
      }
    }
  }
  // Kart-to-kart bumps for the player.
  if (!SHOT) {
    for (const k of karts) {
      if (k.isPlayer) continue;
      const dx = p.x - k.x, dz = p.z - k.z;
      const d = Math.hypot(dx, dz);
      if (d > 0.01 && d < 2.3) {
        const push = (2.3 - d);
        p.x += (dx / d) * push; p.z += (dz / d) * push;
        if (p.starT > 0 && k.spinT <= 0) {
          k.spinT = 1.1;
          burst(k.x, 1, k.z, 16, [1, 0.85, 0.3], 5, 0.6, 0.5);
          showMessage(`★ YOU BUMPED ${k.name}!`, 1.4);
        } else {
          p.vx *= 0.82; p.vz *= 0.82;
          if (Math.abs(p.speed) > 8) { audio.thud(); shake = Math.max(shake, 0.25); }
        }
      }
    }
  }
  if (input.itemPressed) { useItem(p); input.itemPressed = false; }
  if (p.wrongWayT > 0.8) showMessage('⚠ WRONG WAY!', 0.4);
  audio.engine(Math.min(1, Math.abs(p.speed) / 40), p.boostT > 0);
}

function finishRace() {
  state = 'finished';
  const p = player();
  p.finished = true;
  p.finishTime = raceTime;
  const pos = standings().indexOf(p) + 1;
  const s0 = pointAt(0, 0);
  confetti(s0.x, s0.z);
  audio.fanfare();
  showMessage(`🏁 FINISH — ${ordinal(pos)} PLACE!`, 4);
  const best = playerLapTimes.length ? Math.min(...playerLapTimes) : 0;
  $('results-title').textContent = pos === 1 ? '🏆 YOU WIN!' : `FINISH — ${ordinal(pos)}`;
  $('results-sub').textContent =
    `Sunset Bay Circuit · ${LAPS} laps in ${fmtTime(raceTime)}` +
    (best ? ` · best lap ${fmtTime(best)}` : '');
  renderResults();
  $('results').style.display = 'block';
}
function renderResults() {
  const list = $('results-list');
  list.innerHTML = '';
  standings().forEach((k, i) => {
    const li = document.createElement('li');
    if (k.isPlayer) li.className = 'me';
    const gap = k.finished
      ? fmtTime(k.finishTime)
      : `+${Math.max(0, (LAPS * SAMPLES - k.progress) / samplesPerMeter / 26).toFixed(1)}s`;
    li.innerHTML = `<span>${i + 1}.</span><span class="dot" style="background:rgb(${k.color.map((c) => Math.round(c * 255)).join(',')})"></span>` +
      `<span>${k.name}</span><span class="t">${gap}</span>`;
    list.appendChild(li);
  });
}

function startRace() {
  audio.ensure();
  resetRace();
  $('title').style.display = 'none';
  $('results').style.display = 'none';
  $('lights').style.display = 'flex';
  for (const el of $('lights').children) el.className = '';
  state = 'countdown';
  countdownT = 3.6;
  lastCount = 4;
  $('countdown').textContent = '';
}

// ---------- HUD ----------
const minimap = $('minimap').getContext('2d');
function drawMinimap() {
  const w = 176, h = 168;
  minimap.clearRect(0, 0, w, h);
  const px = (x) => ((x + 132) / 264) * w;
  const pz = (z) => ((z + 128) / 240) * h;
  minimap.strokeStyle = 'rgba(255,255,255,0.85)';
  minimap.lineWidth = 5;
  minimap.lineJoin = 'round';
  minimap.beginPath();
  track.pts.forEach((p, i) => {
    if (i === 0) minimap.moveTo(px(p.x), pz(p.z));
    else minimap.lineTo(px(p.x), pz(p.z));
  });
  minimap.closePath();
  minimap.stroke();
  minimap.strokeStyle = 'rgba(255,216,61,0.9)';
  minimap.lineWidth = 2;
  minimap.setLineDash([4, 4]);
  minimap.beginPath();
  const sc = [pointAt(SAMPLES * 0.455, 0), pointAt(SAMPLES * 0.605, 0)];
  minimap.moveTo(px(sc[0].x), pz(sc[0].z));
  minimap.lineTo(px(sc[1].x), pz(sc[1].z));
  minimap.stroke();
  minimap.setLineDash([]);
  for (const k of karts) {
    minimap.beginPath();
    minimap.arc(px(k.x), pz(k.z), k.isPlayer ? 5 : 3.6, 0, 7);
    minimap.fillStyle = `rgb(${k.color.map((c) => Math.round(c * 255)).join(',')})`;
    minimap.fill();
    if (k.isPlayer) { minimap.strokeStyle = '#fff'; minimap.lineWidth = 2; minimap.stroke(); }
  }
}
let hudTick = 0;
function updateHud() {
  const p = player();
  const order = standings();
  const pos = order.indexOf(p) + 1;
  $('pos').innerHTML = `${pos}<small>/${karts.length}</small>`;
  $('lap').innerHTML = `LAP <b>${lapOf(p)}</b> / ${LAPS}`;
  $('timer').textContent = state === 'title' ? '3 LAPS · 8 KARTS' : fmtTime(raceTime);
  const kmh = Math.round(Math.abs(p.speed) * 4.6);
  $('speed').innerHTML = `${kmh}<small> km/h</small>`;
  $('speedfill').style.width = `${Math.min(100, kmh / 2)}%`;
  const slot = $('itemslot');
  if (p.item) {
    slot.classList.add('ready');
    $('itemicon').textContent = ITEMS[p.item].icon;
    $('itemname').textContent = ITEMS[p.item].name;
    $('itemhint').textContent = 'press E / click';
  } else {
    slot.classList.remove('ready');
    $('itemicon').textContent = '?';
    $('itemname').textContent = 'NO ITEM';
    $('itemhint').textContent = 'grab a ? box';
  }
  if (hudTick++ % 6 === 0) {
    const list = $('board-list');
    list.innerHTML = '';
    order.forEach((k, i) => {
      const li = document.createElement('li');
      if (k.isPlayer) li.className = 'me';
      const gapM = (order[0].progress - k.progress) / samplesPerMeter;
      li.innerHTML = `<span>${i + 1}</span><span class="dot" style="background:rgb(${k.color.map((c) => Math.round(c * 255)).join(',')})"></span>` +
        `<span>${k.name}</span><span class="gap">${i === 0 ? 'LEADER' : '+' + gapM.toFixed(0) + 'm'}</span>`;
      list.appendChild(li);
    });
    drawMinimap();
    if (state === 'finished') renderResults();
  }
}

// ---------- rendering ----------
function render(now) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = Math.floor(canvas.clientWidth * dpr);
  const h = Math.floor(canvas.clientHeight * dpr);
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  const p = player();
  // Chase camera with smoothed heading, speed pull-back and boost FOV kick.
  let dh = p.heading - camHeading;
  while (dh > Math.PI) dh -= Math.PI * 2;
  while (dh < -Math.PI) dh += Math.PI * 2;
  camHeading += dh * (SHOT ? 1 : 0.085);
  const dist = camMode === 1 ? 16 : 11.5 + Math.abs(p.speed) * 0.055;
  const height = camMode === 1 ? 8.5 : 5.4;
  shake = Math.max(0, shake - 0.016);
  const shX = shake ? (Math.random() - 0.5) * shake : 0;
  const shY = shake ? (Math.random() - 0.5) * shake * 0.6 : 0;
  const eye = [
    p.x - Math.sin(camHeading) * dist + shX,
    height + shY,
    p.z - Math.cos(camHeading) * dist,
  ];
  const look = [
    p.x + Math.sin(camHeading) * 9,
    1.1,
    p.z + Math.cos(camHeading) * 9,
  ];
  const fov = (62 + (p.boostT > 0 ? 9 : 0) + Math.abs(p.speed) * 0.12) * Math.PI / 180;
  const vp = multiply(perspective(fov, w / h, 0.1, 900), lookAt(eye, look, [0, 1, 0]));
  renderer.begin(w, h, vp);
  renderer.draw(sceneMesh, IDENTITY);
  for (const g of texturedGroups) renderer.draw(g.mesh, IDENTITY, { texture: g.texture });
  renderer.draw(boostPadGroup.mesh, IDENTITY, { texture: boostPadGroup.texture, glow: 0.35 });

  // Start lights in 3D, lit during the countdown.
  if (state === 'countdown') {
    const s0 = pointAt(0, 0);
    const lit = lastCount === 0 ? [0.2, 0.95, 0.4] : [1, 0.22, 0.2];
    const b = new Builder();
    for (let i = 0; i < 3; i++) {
      const on = lastCount === 0 || i < 4 - lastCount;
      const off = (i - 1) * 1.15;
      b.sphere(s0.x + s0.nx * off, 7.4, s0.z + s0.nz * off, 0.42,
        on ? lit : [0.16, 0.16, 0.2], 8, 1);
    }
    renderer.draw(renderer.upload(b), IDENTITY, { glow: 0.8 });
  }

  // Item boxes: spinning, bobbing, glowing.
  for (const box of itemBoxes) {
    if (!box.active) continue;
    const bob = 1.55 + Math.sin(now * 0.003 + box.phase) * 0.28;
    const m = model(box.x, bob, box.z, now * 0.0016 + box.phase, 0.35, 0, 0.92);
    renderer.draw(itemBoxMesh, m, { texture: textures.itemBox, glow: 0.22 });
  }
  for (const banana of bananas) {
    renderer.draw(bananaMesh, model(banana.x, 0.05, banana.z, banana.age * 0.6));
  }

  for (const k of karts) {
    renderer.draw(shadowMesh, model(k.x, 0.09, k.z, k.heading), { alpha: 0.34 });
    const lean = -k.steerVis * Math.min(0.16, Math.abs(k.speed) * 0.004);
    const bounce = Math.abs(k.speed) > 2 ? Math.sin(now * 0.02 + k.phase) * 0.02 : 0;
    const driftYaw = k.drifting ? k.steerVis * 0.55 : 0;
    const km = model(k.x, 0.06 + bounce, k.z, k.heading + driftYaw, 0, lean);
    renderer.draw(k.mesh, km, { glow: k.starT > 0 ? 0.35 : 0 });
    const wheelAt = (lx, lz, steer) => multiply(km,
      model(lx, 0.42, lz, steer, k.wheelSpin, Math.PI / 2, lz < 0 ? 1.12 : 0.92));
    renderer.draw(wheelMesh, wheelAt(-0.82, 0.95, k.steerVis * 0.42));
    renderer.draw(wheelMesh, wheelAt(0.82, 0.95, k.steerVis * 0.42));
    renderer.draw(wheelMesh, wheelAt(-0.86, -0.95, 0));
    renderer.draw(wheelMesh, wheelAt(0.86, -0.95, 0));
    if (k.shieldT > 0) {
      renderer.draw(shieldMesh, model(k.x, 0.1, k.z, now * 0.001),
        { alpha: 0.17 + Math.sin(now * 0.008) * 0.05, glow: 0.4 });
    }
  }
  renderer.drawParticles(particles);
}

// ---------- staged screenshot scenes (real gameplay state, autopilot) ----------
function placeKart(k, s, lane, speed) {
  k.sPos = s; k.progress = s; k.lane = lane; k.laneTarget = lane; k.speed = speed;
  const p = pointAt(s, lane);
  k.x = p.x; k.z = p.z; k.heading = p.heading;
  k.nearIdx = ((Math.round(s) % SAMPLES) + SAMPLES) % SAMPLES;
}
function setupShot(name) {
  resetRace();
  $('title').style.display = 'none';
  state = 'racing';
  raceTime = 74.3;
  const p = player();
  const ai = karts.filter((k) => !k.isPlayer);
  if (name === 'pack') {
    // Lap 2, charging under the start gantry in a pack, grandstand ahead.
    const base = SAMPLES * 2 - 43;
    placeKart(p, base, -1.6, 29);
    placeKart(ai[0], base + 17, 2.4, 29);
    placeKart(ai[1], base + 9, -3.6, 28.5);
    placeKart(ai[2], base - 17, 3.8, 28);
    placeKart(ai[3], base - 25, -4.2, 28);
    placeKart(ai[4], base - 33, 1.8, 27.5);
    placeKart(ai[5], base - 41, -2.6, 27);
    placeKart(ai[6], base - 49, 3.4, 26.5);
    p.item = 'turbo';
    p.boostT = 1.6;
    showMessage('LAP 2 — P3, HUNTING THE LEAD!', 99);
  } else if (name === 'drift') {
    const base = SAMPLES + SAMPLES * 0.295;
    placeKart(p, base, 1.2, 30);
    p.drifting = true; p.driftCharge = 1.7; p.steerVis = 1; p.boostT = 1.4;
    p.item = 'shield';
    placeKart(ai[0], base + 14, -3.4, 28);
    placeKart(ai[1], base + 5, 4.0, 28.5);
    placeKart(ai[2], base - 19, -2.2, 27.5);
    placeKart(ai[3], base - 28, 2.8, 27);
    placeKart(ai[4], base - 37, -4.0, 26.5);
    placeKart(ai[5], base - 46, 0.6, 26);
    placeKart(ai[6], base - 55, -1.8, 25.5);
    raceTime = 118.6;
    showMessage('🔥 SUPER DRIFT BOOST!', 99);
  } else if (name === 'item') {
    // Just grabbed a ? box on the infield straight, shield up, boxes ahead.
    const base = SAMPLES + SAMPLES * 0.205;
    placeKart(p, base, 0, 27);
    p.item = 'turbo';
    p.shieldT = 8;
    bananas.push({ x: p.x - Math.sin(p.heading) * 6, z: p.z - Math.cos(p.heading) * 6, owner: ai[3], age: 3 });
    placeKart(ai[0], base + 16, -3.2, 27.5);
    placeKart(ai[1], base + 7, 3.6, 27);
    placeKart(ai[2], base - 18, -4.0, 26.5);
    placeKart(ai[3], base - 26, 2.2, 26);
    placeKart(ai[4], base - 34, -1.4, 25.5);
    placeKart(ai[5], base - 43, 3.8, 25);
    placeKart(ai[6], base - 52, -3.0, 24.5);
    raceTime = 96.2;
    showMessage('GOT ⚡ TURBO!  Press E', 99);
  } else if (name === 'finish') {
    const base = LAPS * SAMPLES - 7;
    placeKart(p, base, -0.8, 31);
    p.boostT = 1.8;
    ai.forEach((k, i) => placeKart(k, base - 16 - i * 13, (i % 2 ? 3.2 : -3.2), 27 - i * 0.4));
    raceTime = 196.4;
    playerLapTimes = [66.2, 64.8, 65.4];
    const s0 = pointAt(0, 0);
    confetti(s0.x, s0.z);
    confetti(p.x, p.z);
    showMessage('🏁 FINAL LAP — CLEAR OF THE PACK!', 99);
  }
  camHeading = p.heading;
  for (let i = 0; i < 26; i++) for (const k of karts) emitKartParticles(k, 0.05);
  updateHud();
}

// ---------- boot + main loop ----------
initInput({
  onAnyKey: () => audio.ensure(),
  onRestart: () => { if (state === 'racing' || state === 'finished') startRace(); },
  onMute: () => showMessage(audio.toggleMute() ? 'SOUND OFF' : 'SOUND ON', 1),
  onCamera: () => { camMode = (camMode + 1) % 2; },
});
$('startbtn').addEventListener('click', startRace);
$('againbtn').addEventListener('click', startRace);
window.addEventListener('keydown', (e) => {
  if (e.code === 'Enter' && state === 'title') startRace();
  if (e.code === 'KeyT' && state === 'racing') {
    const p = player();
    const near = nearestSample(p.x, p.z, -1);
    const c = pointAt(near.index, 0);
    p.x = c.x; p.z = c.z; p.heading = c.heading;
    p.vx = 0; p.vz = 0; p.nearIdx = near.index;
    showMessage('BACK ON TRACK!', 1.2);
  }
});
window.addEventListener('error', (e) => {
  $('status').textContent = 'error: ' + e.message;
});

if (SHOT) setupShot(SHOT);
else {
  resetRace();
  // Demo grid already rolling behind the title.
  karts.forEach((k, i) => placeKart(k, -30 - i * 13, (i % 2 ? 3 : -3), 24));
  camHeading = player().heading;
}

let lastT = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  let dt = Math.min(0.05, (now - lastT) / 1000);
  lastT = now;
  dt *= timeScale;
  if (state === 'title' && input.startPressed) { input.startPressed = false; startRace(); }
  // Fixed-ish substeps keep physics stable on slow frames.
  const steps = dt > 0.02 ? 2 : 1;
  for (let i = 0; i < steps; i++) update(dt / steps);
  render(now);
  updateHud();
  $('status').textContent =
    `${state} lap ${lapOf(player())} pos ${standings().indexOf(player()) + 1} ` +
    `speed ${Math.round(Math.abs(player().speed))} particles ${particles.length}`;
}
requestAnimationFrame(frame);
