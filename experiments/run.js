// Experiments behind the README numbers.
//
//   node experiments/run.js            run everything (a few minutes) and redraw the figures
//   node experiments/run.js --figures    redraw the figures from results/results.json
//   node experiments/run.js --sharpness  rerun only experiment 2
//
// 1. Pressure solvers: how fast do Jacobi, red-black SOR and MIC(0)-preconditioned
//    conjugate gradient remove divergence, per iteration and per millisecond?
// 2. Sharp edges: Zalesak's slotted disk spun round, with plain semi-Lagrangian
//    and MacCormack advection. How much does each blur it?
// 3. Vortex shedding: flow past a cylinder at Reynolds numbers 50 to 400 and with
//    no viscosity at all. Does the wake shed, and at what Strouhal number,
//    compared with wind-tunnel measurements?

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { Worker } from 'node:worker_threads';
import { Fluid } from '../src/fluid.js';
import { solve } from '../src/pressure.js';
import { applyScene } from '../src/scenes.js';
import { blurFraction, inkError, rotation, slottedDisk } from '../src/testcases.js';
import { panel, svgDoc, text } from './svg.js';

const OUT = new URL('../results/', import.meta.url);
mkdirSync(OUT, { recursive: true });
const INK = '#1d2847';
const RED = '#b62836';
const OCHRE = '#c98a14';
const GREEN = '#147c62';

// ---------- 1. pressure solvers

function solvers() {
  // a realistic right-hand side: the wind tunnel at the app's resolution, mid-flow
  const f = new Fluid(192, 108, { iterations: 200, tolerance: 1e-6 });
  applyScene(f, 'tunnel');
  for (let s = 0; s < 600; s++) f.step(1 / 60);
  f.advectVelocity(1 / 60);
  f.enforce();
  f.computeDivergence();
  const b = Float32Array.from(f.div, (d) => -d);
  const out = {};
  for (const method of ['jacobi', 'sor', 'pcg']) {
    // time without per-iteration bookkeeping, then trace the residual separately
    const limit = method === 'pcg' ? 300 : 3000;
    const t0 = performance.now();
    solve(f, Float32Array.from(b), new Float32Array(b.length), { method, iterations: limit, tolerance: 0 });
    const msPer = (performance.now() - t0) / limit;
    const trace = [];
    solve(f, Float32Array.from(b), new Float32Array(b.length), {
      method, iterations: limit, tolerance: 0, onIteration: (k, r) => trace.push([k, r]),
    });
    const reach = (tol) => trace.find(([, r]) => r <= tol)?.[0] ?? null;
    out[method] = { msPerIteration: msPer, trace: trace.filter(([k]) => k <= 20 || k % 5 === 0),
      to1e3: reach(1e-3), to1e5: reach(1e-5), at25: trace[24][1] };
  }
  return out;
}

// ---------- 2. sharp edges

function centroid(f) {
  let m = 0;
  let x = 0;
  let y = 0;
  f.ink[0].forEach((c, k) => {
    m += c;
    x += c * ((k % f.nx) + 0.5);
    y += c * (Math.floor(k / f.nx) + 0.5);
  });
  return [x / m, y / m];
}

function sharpness() {
  const variants = {
    semi: { advection: 'semi' },
    maccormack: { advection: 'maccormack', limiter: 'clamp' },
    revert: { advection: 'maccormack', limiter: 'revert' },
    unlimited: { advection: 'maccormack', limiter: 'none' },
  };
  const out = {};
  for (const [key, opts] of Object.entries(variants)) {
    const f = new Fluid(100, 100, opts);
    slottedDisk(f, 0);
    const start = Float32Array.from(f.ink[0]);
    const [x0, y0] = centroid(f);
    const rows = [];
    const shapes = {};
    for (let turn = 1; turn <= 4; turn++) {
      rotation(f, 1);
      const [x, y] = centroid(f);
      let lo = Infinity;
      let hi = -Infinity;
      for (const c of f.ink[0]) {
        lo = Math.min(lo, c);
        hi = Math.max(hi, c);
      }
      rows.push({ turns: turn, error: inkError(f.ink[0], start), blur: blurFraction(f.ink[0]),
        mass: f.inkTotal(0) / start.reduce((a, c) => a + c, 0), drift: Math.hypot(x - x0, y - y0), min: lo, max: hi });
      if (turn === 1 || turn === 4) shapes[turn] = Array.from(f.ink[0], (c) => +c.toFixed(3));
    }
    out[key] = { rows, shapes };
  }
  out.start = Array.from((() => {
    const f = new Fluid(100, 100);
    slottedDisk(f, 0);
    return f.ink[0];
  })());
  return out;
}

// ---------- 3. vortex shedding

function runWorkers(jobs) {
  const width = Math.max(1, cpus().length - 1);
  const results = new Array(jobs.length);
  let next = 0;
  return new Promise((resolve, reject) => {
    let running = 0;
    const launch = () => {
      if (next === jobs.length && running === 0) return resolve(results);
      while (running < width && next < jobs.length) {
        const k = next++;
        running++;
        const w = new Worker(new URL('./shedding.js', import.meta.url), { workerData: jobs[k] });
        w.once('message', (r) => {
          results[k] = r;
          console.log(`  shedding Re ${jobs[k].re} ${jobs[k].velocityAdvection}: St ${r.strouhal.toFixed(3)}, ` +
            `amplitude ${r.amplitude.toFixed(3)}`);
        });
        w.once('error', reject);
        w.once('exit', () => {
          running--;
          launch();
        });
      }
    };
    launch();
  });
}

// Roshko (1954), laminar shedding range 50 < Re < 150
const roshko = (re) => 0.212 * (1 - 21.2 / re);

// ---------- figures

function figures(res) {
  // 1. solvers
  const s = res.solvers;
  const logPts = (trace) => trace.map(([k, r]) => [k, Math.log10(Math.max(r, 1e-9))]);
  let body = panel({
    x: 0, y: 0, w: 420, h: 280, title: 'Leftover divergence per iteration',
    xlabel: 'iterations', ylabel: 'log₁₀ relative residual', ymin: -6, ymax: 1, xmax: 300, legend: 'bottom',
    series: [
      { points: logPts(s.jacobi.trace).filter(([k]) => k <= 300), color: OCHRE, label: 'Jacobi' },
      { points: logPts(s.sor.trace).filter(([k]) => k <= 300), color: GREEN, label: 'red-black SOR' },
      { points: logPts(s.pcg.trace), color: RED, width: 2.5, label: 'conjugate gradient (MIC)' },
    ],
  });
  const perMs = (m) => logPts(s[m].trace).map(([k, r]) => [k * s[m].msPerIteration, r]);
  const msMax = 40;
  body += `<g transform="translate(440,0)">${panel({
    x: 0, y: 0, w: 420, h: 280, title: 'Leftover divergence per millisecond',
    xlabel: 'milliseconds of solving (192 × 108 grid)', ylabel: 'log₁₀ relative residual', ymin: -6, ymax: 1, xmax: msMax,
    series: ['jacobi', 'sor', 'pcg'].map((m, k) => ({
      points: perMs(m).filter(([t]) => t <= msMax), color: [OCHRE, GREEN, RED][k], width: k === 2 ? 2.5 : 2,
    })),
  })}</g>`;
  writeFileSync(new URL('solvers.svg', OUT), svgDoc(860, 280, body));

  // 2. slotted disk: the ink itself, cropped round the disk
  const n = 100;
  const crop = { i0: 28, i1: 72, j0: 9, j1: 51 };
  const px = 3;
  const panelW = (crop.i1 - crop.i0) * px;
  const panelH = (crop.j1 - crop.j0) * px;
  const image = (field, ox, oy) => {
    // one rect per run of equal (quantised) values in a row keeps the file small
    let out = `<rect x="${ox}" y="${oy}" width="${panelW}" height="${panelH}" fill="#e8ecec"/>`;
    for (let j = crop.j0; j < crop.j1; j++) {
      let i = crop.i0;
      while (i < crop.i1) {
        const q = Math.round(Math.max(0, Math.min(1, field[j * n + i])) * 12);
        let e = i + 1;
        while (e < crop.i1 && Math.round(Math.max(0, Math.min(1, field[j * n + e])) * 12) === q) e++;
        if (q > 0) {
          out += `<rect x="${ox + (i - crop.i0) * px}" y="${oy + (j - crop.j0) * px}" width="${(e - i) * px}" ` +
            `height="${px}" fill="${INK}" fill-opacity="${(q / 12).toFixed(2)}"/>`;
        }
        i = e;
      }
    }
    return out;
  };
  const cells = [
    ['start', res.sharpness.start],
    ['plain, 1 turn', res.sharpness.semi.shapes[1]],
    ['plain, 4 turns', res.sharpness.semi.shapes[4]],
    ['MacCormack, 1 turn', res.sharpness.maccormack.shapes[1]],
    ['MacCormack, 4 turns', res.sharpness.maccormack.shapes[4]],
  ];
  body = '';
  cells.forEach(([label, field], k) => {
    const ox = 10 + k * (panelW + 14);
    body += text(ox, 16, label, { size: 13, weight: 700 });
    body += image(field, ox, 24);
  });
  const W2 = 10 + cells.length * (panelW + 14);
  body += text(10, panelH + 46, 'Zalesak\'s slotted disk spun round a 100 × 100 grid, 628 steps per turn. Darker is stronger ink.',
    { color: '#52606a' });
  writeFileSync(new URL('disk.svg', OUT), svgDoc(W2, panelH + 56, body));

  // 3. Strouhal number
  const sh = res.shedding;
  const finite = (m) => sh.filter((r) => r.velocityAdvection === m && Number.isFinite(r.re) && r.strouhal > 0)
    .map((r) => [r.re, r.strouhal]);
  const ref = [];
  for (let re = 50; re <= 150; re += 5) ref.push([re, roshko(re)]);
  body = panel({
    x: 0, y: 0, w: 560, h: 300, title: 'Strouhal number of the wake behind a cylinder',
    xlabel: 'Reynolds number set by the viscosity', ylabel: 'Strouhal number fD/U', ymin: 0, ymax: 0.3, xmax: 420,
    series: [
      { points: ref, color: INK, dash: '6 4', label: 'wind-tunnel fit (Roshko 1954)' },
      { points: finite('semi'), color: OCHRE, label: 'plain semi-Lagrangian' },
      { points: finite('maccormack'), color: RED, width: 2.5, label: 'MacCormack' },
    ],
    legend: 'bottom',
  });
  const inviscid = (m) => sh.find((r) => r.velocityAdvection === m && !Number.isFinite(r.re))?.strouhal;
  body += text(60, 290 - 46, `With no viscosity at all: MacCormack ${inviscid('maccormack').toFixed(3)}, ` +
    `plain ${inviscid('semi').toFixed(3)}`, { color: '#52606a' });
  writeFileSync(new URL('strouhal.svg', OUT), svgDoc(560, 300, body));
}

// ---------- main

function logSharpness(sh) {
  for (const m of ['semi', 'maccormack', 'revert', 'unlimited']) {
    for (const r of sh[m].rows) {
      console.log(`  ${m} ${r.turns} turns: error ${r.error.toFixed(4)}, blurred ${(r.blur * 100).toFixed(1)}%, ` +
        `ink ${(r.mass * 100).toFixed(1)}%, drift ${r.drift.toFixed(2)} cells, range ${r.min.toFixed(2)}..${r.max.toFixed(2)}`);
    }
  }
}

if (process.argv.includes('--figures')) {
  figures(JSON.parse(readFileSync(new URL('results.json', OUT), 'utf8')));
} else if (process.argv.includes('--sharpness')) {
  // rerun only the slotted-disk experiment and keep the rest of the saved results
  const res = JSON.parse(readFileSync(new URL('results.json', OUT), 'utf8'));
  res.sharpness = sharpness();
  logSharpness(res.sharpness);
  writeFileSync(new URL('results.json', OUT), `${JSON.stringify(res)}\n`);
  figures(res);
} else {
  const t0 = performance.now();
  console.log('pressure solvers…');
  const sv = solvers();
  for (const [m, r] of Object.entries(sv)) {
    console.log(`  ${m}: ${r.msPerIteration.toFixed(3)} ms/iteration, to 1e-3 in ${r.to1e3}, to 1e-5 in ${r.to1e5}, ` +
      `after 25 ${r.at25.toExponential(2)}`);
  }
  console.log('slotted disk…');
  const sh = sharpness();
  logSharpness(sh);
  console.log('vortex shedding (parallel)…');
  const jobs = [];
  for (const velocityAdvection of ['semi', 'maccormack']) {
    for (const re of [50, 75, 100, 150, 200, 400, Infinity]) jobs.push({ re, velocityAdvection });
  }
  const shed = await runWorkers(jobs);
  const res = { machine: cpus()[0].model, solvers: sv, sharpness: sh,
    shedding: shed.map((r) => ({ ...r, re: Number.isFinite(r.re) ? r.re : 'inviscid' })) };
  writeFileSync(new URL('results.json', OUT), `${JSON.stringify(res)}\n`);
  res.shedding = shed;
  figures(res);
  console.log(`done in ${((performance.now() - t0) / 1000).toFixed(0)} s on ${res.machine}`);
}
