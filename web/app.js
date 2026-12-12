import { Fluid } from '../src/fluid.js';
import { INKS, render } from '../src/render.js';
import { SCENES, applyScene } from '../src/scenes.js';

const $ = (id) => document.getElementById(id);
const NX = 192;
const NY = 108;
const SCALE = 3;
const DT = 1 / 60;

const TOOLS = [
  { id: 'stylus', name: 'Stylus', key: 's' },
  { id: 'comb', name: 'Comb', key: 'c' },
  { id: 'drop', name: 'Drop', key: 'd' },
  { id: 'brush', name: 'Ink brush', key: 'b' },
  { id: 'heat', name: 'Heat', key: 'h' },
  { id: 'wall', name: 'Wall', key: 'w' },
  { id: 'erase', name: 'Erase wall', key: 'e' },
];
// each tool remembers its own size
const sizes = { stylus: 2, comb: 1.5, drop: 8, brush: 3, heat: 4, wall: 2, erase: 3 };

const state = {
  fluid: null,
  scene: null,
  sceneKey: 'tray',
  running: true,
  tool: 'drop',
  ink: 0,
  view: 'ink',
  pointer: null,
};

const canvas = $('tray');
canvas.width = NX * SCALE;
canvas.height = NY * SCALE;
const ctx = canvas.getContext('2d');
const image = ctx.createImageData(NX * SCALE, NY * SCALE);

// ---------- building the controls

for (const t of TOOLS) {
  const b = document.createElement('button');
  b.type = 'button';
  b.dataset.tool = t.id;
  b.setAttribute('aria-keyshortcuts', t.key.toUpperCase());
  b.innerHTML = '<span></span><kbd></kbd>';
  b.firstChild.textContent = t.name;
  b.lastChild.textContent = t.key.toUpperCase();
  b.addEventListener('click', () => pickTool(t.id));
  $('tools').append(b);
}

INKS.forEach((ink, k) => {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'pot';
  b.dataset.ink = k;
  b.setAttribute('aria-keyshortcuts', String(k + 1));
  b.innerHTML = '<span class="well"></span><span></span>';
  b.firstChild.style.background = `rgb(${ink.rgb.join(',')})`;
  b.lastChild.textContent = ink.name;
  b.addEventListener('click', () => pickInk(k));
  $('pots').append(b);
});

for (const [key, s] of Object.entries(SCENES)) {
  const b = document.createElement('button');
  b.type = 'button';
  b.dataset.scene = key;
  b.textContent = s.label;
  b.addEventListener('click', () => loadScene(key));
  $('scenes').append(b);
}

function pickTool(id) {
  state.tool = id;
  for (const b of $('tools').children) b.setAttribute('aria-pressed', String(b.dataset.tool === id));
  $('size').value = sizes[id];
  $('size-out').textContent = sizes[id];
  $('comb-options').hidden = id !== 'comb';
}

function pickInk(k) {
  state.ink = k;
  for (const b of $('pots').children) b.setAttribute('aria-pressed', String(Number(b.dataset.ink) === k));
}

function syncBath() {
  const f = state.fluid;
  $('thick').value = f.damping;
  $('thick-out').textContent = f.damping.toFixed(1);
  $('swirl').value = f.vorticity;
  $('swirl-out').textContent = f.vorticity.toFixed(1);
}

function loadScene(key) {
  const f = new Fluid(NX, NY, {
    solver: $('solver').value, iterations: Number($('iters').value), tolerance: 1e-3,
  });
  state.scene = applyScene(f, key);
  state.sceneKey = key;
  state.fluid = f;
  for (const b of $('scenes').children) b.setAttribute('aria-pressed', String(b.dataset.scene === key));
  $('note').textContent = state.scene.note;
  syncBath();
}

// ---------- settings

function bindRange(id, fmt, onChange) {
  const el = $(id);
  const out = $(`${id}-out`);
  const update = () => {
    out.textContent = fmt(Number(el.value));
    onChange(Number(el.value));
  };
  el.addEventListener('input', update);
  update();
}

bindRange('size', (v) => v, (v) => { sizes[state.tool] = v; });
bindRange('tines', (v) => v, () => {});
bindRange('spacing', (v) => v, () => {});
bindRange('thick', (v) => v.toFixed(1), (v) => { if (state.fluid) state.fluid.damping = v; });
bindRange('swirl', (v) => v.toFixed(1), (v) => { if (state.fluid) state.fluid.vorticity = v; });
bindRange('iters', (v) => v, (v) => { if (state.fluid) state.fluid.iterations = v; });
$('solver').addEventListener('change', (e) => { state.fluid.solver = e.target.value; });
for (const r of document.querySelectorAll('input[name="view"]')) {
  r.addEventListener('change', () => { state.view = r.value; });
}

function setRunning(on) {
  state.running = on;
  const b = $('play');
  b.classList.toggle('running', on);
  b.querySelector('span').textContent = on ? 'Pause' : 'Play';
}
$('play').addEventListener('click', () => setRunning(!state.running));
$('clear').addEventListener('click', () => {
  for (const f of state.fluid.ink) f.fill(0);
  state.fluid.temp.fill(0);
});

// ---------- the pointer

function cellAt(e) {
  const r = canvas.getBoundingClientRect();
  return { x: ((e.clientX - r.left) / r.width) * NX, y: ((e.clientY - r.top) / r.height) * NY, t: e.timeStamp };
}

function useTool(from, to) {
  const f = state.fluid;
  const size = sizes[state.tool];
  const dt = Math.max(1, to.t - from.t) / 1000;
  // pointer velocity in cells per second, capped so a flick doesn't blow the tray apart
  let vx = (to.x - from.x) / dt;
  let vy = (to.y - from.y) / dt;
  const sp = Math.hypot(vx, vy);
  const cap = 240;
  if (sp > cap) {
    vx *= cap / sp;
    vy *= cap / sp;
  }
  const dist = Math.hypot(to.x - from.x, to.y - from.y);
  const steps = Math.max(1, Math.ceil(dist / Math.max(0.75, size * 0.5)));
  for (let s = 1; s <= steps; s++) {
    const x = from.x + ((to.x - from.x) * s) / steps;
    const y = from.y + ((to.y - from.y) * s) / steps;
    switch (state.tool) {
      case 'stylus':
        f.drag(x, y, vx, vy, size);
        break;
      case 'comb': {
        const n = Number($('tines').value);
        const gap = Number($('spacing').value);
        // tines sit in a row across the direction of the pull
        const ox = -(to.y - from.y) / (dist || 1);
        const oy = (to.x - from.x) / (dist || 1);
        if (!sp) break;
        for (let k = 0; k < n; k++) {
          const off = (k - (n - 1) / 2) * gap;
          f.drag(x + ox * off, y + oy * off, vx, vy, size);
        }
        break;
      }
      case 'brush':
        f.drag(x, y, vx * 0.5, vy * 0.5, size);
        f.addInk(state.ink, x, y, size, 0.5);
        break;
      case 'heat':
        if (!f.buoyancy) Object.assign(f, { buoyancy: 900, cooling: 0.4 });
        f.addHeat(x, y, size, 0.08);
        break;
      case 'wall':
        f.paintSolid(x, y, size, true);
        break;
      case 'erase':
        f.paintSolid(x, y, size, false);
        break;
      default:
    }
  }
}

canvas.addEventListener('pointerdown', (e) => {
  canvas.setPointerCapture(e.pointerId);
  const p = cellAt(e);
  state.pointer = p;
  if (state.tool === 'drop') state.fluid.drop(state.ink, p.x, p.y, sizes.drop);
  else useTool(p, p);
});
canvas.addEventListener('pointermove', (e) => {
  if (!state.pointer) return;
  const p = cellAt(e);
  if (state.tool !== 'drop') useTool(state.pointer, p);
  state.pointer = p;
});
const lift = () => { state.pointer = null; };
canvas.addEventListener('pointerup', lift);
canvas.addEventListener('pointercancel', lift);

window.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const tag = e.target.tagName;
  if (tag === 'SELECT') return;
  const k = e.key.toLowerCase();
  const tool = TOOLS.find((t) => t.key === k);
  if (tool) pickTool(tool.id);
  else if (k >= '1' && k <= '4') pickInk(Number(k) - 1);
  else if (k === ' ' && tag !== 'BUTTON') {
    e.preventDefault();
    setRunning(!state.running);
  } else if (k === 'v') {
    const views = ['ink', 'speed', 'swirl', 'pressure'];
    state.view = views[(views.indexOf(state.view) + 1) % views.length];
    document.querySelector(`input[name="view"][value="${state.view}"]`).checked = true;
  }
});

// ---------- main loop

const names = { pcg: 'Conjugate gradient', sor: 'SOR', jacobi: 'Jacobi' };
let lastStatus = 0;
let stepMs = 0;
function frame(now) {
  const f = state.fluid;
  if (state.running) {
    const t0 = performance.now();
    state.scene.tick?.(f, DT);
    f.step(DT);
    stepMs = 0.9 * stepMs + 0.1 * (performance.now() - t0);
  }
  render(f, image.data, { scale: SCALE, view: state.view, sharp: Boolean(state.scene.sharpInk) });
  ctx.putImageData(image, 0, 0);
  if (now - lastStatus > 250) {
    const s = f.lastSolve;
    $('stat-iter').textContent = String(s.iterations);
    $('stat-res').textContent = `${(s.residual * 100).toPrecision(2)}%`;
    $('stat-ms').textContent = `${stepMs.toFixed(1)} ms`;
    lastStatus = now;
  }
  requestAnimationFrame(frame);
}

pickTool(state.tool);
pickInk(0);
loadScene('tray');
requestAnimationFrame(frame);
