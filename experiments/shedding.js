// One wind-tunnel run: flow past a cylinder at a given Reynolds number,
// measuring how often vortices shed. Runs in a worker thread.

import { parentPort, workerData } from 'node:worker_threads';
import { Fluid } from '../src/fluid.js';

export function shed({ re, velocityAdvection, nx = 256, ny = 128, D = 16, U = 24, seconds = 50, settle = 20 }) {
  const dt = 1 / 60;
  const viscosity = Number.isFinite(re) ? (U * D) / re : 0;
  const f = new Fluid(nx, ny, { inflow: U, viscosity, velocityAdvection, iterations: 200, tolerance: 1e-5, inks: 1 });
  const cx = 4 * D;
  const cy = ny / 2;
  f.paintSolid(cx, cy + 0.5, D / 2, true);
  f.u.fill(U);
  f.push(cx + D, cy, 0, U / 2, D / 2); // a nudge to break the symmetry
  f.enforce();
  // probe: cross-stream velocity three diameters behind the cylinder, on the centreline
  const px = cx + 3 * D;
  const samples = [];
  const steps = Math.round(seconds / dt);
  for (let s = 0; s < steps; s++) {
    f.step(dt);
    if (s * dt >= settle) samples.push(f.sampleV(px, cy));
  }
  const mean = samples.reduce((a, b) => a + b, 0) / samples.length;
  const amp = Math.sqrt(samples.reduce((a, b) => a + (b - mean) ** 2, 0) / samples.length);
  // upward zero crossings, located between samples by linear interpolation
  const t = [];
  for (let k = 1; k < samples.length; k++) {
    const a = samples[k - 1] - mean;
    const b = samples[k] - mean;
    if (a < 0 && b >= 0) t.push((k - 1 + a / (a - b)) * dt);
  }
  const shedding = amp > 0.02 * U && t.length >= 3;
  const freq = shedding ? (t.length - 1) / (t[t.length - 1] - t[0]) : 0;
  return { re, velocityAdvection, amplitude: amp / U, frequency: freq, strouhal: (freq * D) / U, periods: t.length - 1,
    trace: samples.filter((_, k) => k % 3 === 0).map((x) => +(x / U).toFixed(4)) };
}

if (parentPort) parentPort.postMessage(shed(workerData));
