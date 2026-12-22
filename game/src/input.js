// input.js — keyboard (WASD / arrows), mouse click to use an item, and
// on-screen touch pedals. Exposes one polled state object for the game loop.

export const input = {
  up: false, down: false, left: false, right: false,
  drift: false, itemPressed: false, startPressed: false,
};

const KEYMAP = {
  KeyW: 'up', ArrowUp: 'up',
  KeyS: 'down', ArrowDown: 'down',
  KeyA: 'left', ArrowLeft: 'left',
  KeyD: 'right', ArrowRight: 'right',
  ShiftLeft: 'drift', ShiftRight: 'drift', Space: 'drift',
};

export function initInput(hooks = {}) {
  window.addEventListener('keydown', (e) => {
    if (KEYMAP[e.code]) { input[KEYMAP[e.code]] = true; e.preventDefault(); }
    if (e.code === 'KeyE' || e.code === 'KeyF') input.itemPressed = true;
    if (e.code === 'Enter') input.startPressed = true;
    if (e.code === 'KeyR' && hooks.onRestart) hooks.onRestart();
    if (e.code === 'KeyM' && hooks.onMute) hooks.onMute();
    if (e.code === 'KeyC' && hooks.onCamera) hooks.onCamera();
    if (hooks.onAnyKey) hooks.onAnyKey();
  });
  window.addEventListener('keyup', (e) => {
    if (KEYMAP[e.code]) input[KEYMAP[e.code]] = false;
  });
  window.addEventListener('blur', () => {
    input.up = input.down = input.left = input.right = input.drift = false;
  });
  const canvas = document.getElementById('gl');
  canvas.addEventListener('pointerdown', () => {
    input.itemPressed = true;
    if (hooks.onAnyKey) hooks.onAnyKey();
  });
  // Touch / mouse pedals.
  for (const btn of document.querySelectorAll('[data-hold]')) {
    const key = btn.dataset.hold;
    const on = (e) => { e.preventDefault(); input[key] = true; if (hooks.onAnyKey) hooks.onAnyKey(); };
    const off = (e) => { e.preventDefault(); input[key] = false; };
    btn.addEventListener('pointerdown', on);
    btn.addEventListener('pointerup', off);
    btn.addEventListener('pointerleave', off);
    btn.addEventListener('pointercancel', off);
  }
  const itemBtn = document.getElementById('touch-item');
  if (itemBtn) itemBtn.addEventListener('pointerdown', (e) => {
    e.preventDefault(); input.itemPressed = true;
  });
}
