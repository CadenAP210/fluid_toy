import assert from 'node:assert/strict';
import test from 'node:test';
import { Fluid } from '../src/fluid.js';
import { solve } from '../src/pressure.js';
import { BATH, INKS, render } from '../src/render.js';
import { SCENES, applyScene } from '../src/scenes.js';
import { rotation, slottedDisk, inkError } from '../src/testcases.js';

function stirred(nx = 64, ny = 40, opts = {}) {
  const f = new Fluid(nx, ny, opts);
  f.paintSolid(20, 20, 4, true);
  f.push(10, 20, 200, 30, 4);
  f.push(40, 12, -120, 90, 5);
  f.push(50, 30, 60, -150, 3);
  f.enforce();
  return f;
}

test('projection removes divergence, with every solver', () => {
  for (const solver of ['jacobi', 'sor', 'pcg']) {
    const f = stirred(64, 40, { solver, iterations: 20000, tolerance: 1e-6 });
    const before = f.computeDivergence();
    f.project();
    const after = f.computeDivergence();
    assert.ok(after < before * 1e-4, `${solver}: ${before} -> ${after}`);
  }
});

test('conjugate gradient needs far fewer iterations than SOR, and SOR far fewer than Jacobi', () => {
  const used = {};
  for (const method of ['jacobi', 'sor', 'pcg']) {
    const f = stirred(64, 40);
    f.computeDivergence();
    const b = Float32Array.from(f.div, (d) => -d);
    used[method] = solve(f, b, new Float32Array(b.length), { method, iterations: 50000, tolerance: 1e-5 }).iterations;
  }
  assert.ok(used.pcg * 3 < used.sor, JSON.stringify(used));
  assert.ok(used.sor * 5 < used.jacobi, JSON.stringify(used));
});

test('nothing flows through walls or solid cells', () => {
  const f = stirred(64, 40);
  for (let s = 0; s < 30; s++) f.step(1 / 60);
  const { nx, ny, u, v, solid } = f;
  for (let j = 0; j < ny; j++) {
    assert.equal(u[j * (nx + 1)], 0);
    assert.equal(u[j * (nx + 1) + nx], 0);
    for (let i = 1; i < nx; i++) {
      if (solid[j * nx + i - 1] || solid[j * nx + i]) assert.equal(u[j * (nx + 1) + i], 0);
    }
  }
  for (let i = 0; i < nx; i++) {
    assert.equal(v[i], 0);
    assert.equal(v[ny * nx + i], 0);
  }
});

test('still water stays still', () => {
  const f = new Fluid(48, 32, { vorticity: 3 });
  f.paintSolid(24, 16, 5, true);
  for (let s = 0; s < 100; s++) f.step(1 / 60);
  assert.equal(f.energy(), 0);
});

test('a marbling drop pushes old ink aside without losing it', () => {
  const f = new Fluid(120, 120);
  f.drop(0, 60, 60, 10);
  const first = f.inkTotal(0);
  assert.ok(Math.abs(first - Math.PI * 100) / (Math.PI * 100) < 0.03, `area ${first}`);
  f.drop(1, 60, 60, 10);
  // the first drop is now a ring around the second; its area must be unchanged
  assert.ok(Math.abs(f.inkTotal(0) - first) / first < 0.03, `${first} -> ${f.inkTotal(0)}`);
  assert.ok(f.ink[0][60 * 120 + 60] < 0.01, 'the centre now holds the second ink');
  assert.ok(f.ink[1][60 * 120 + 60] > 0.99);
});

test('MacCormack keeps a rotating shape sharper than plain semi-Lagrangian', () => {
  const err = {};
  for (const advection of ['semi', 'maccormack']) {
    const f = new Fluid(64, 64, { advection });
    slottedDisk(f, 0);
    const start = Float32Array.from(f.ink[0]);
    rotation(f, 1);
    err[advection] = inkError(f.ink[0], start);
  }
  assert.ok(err.maccormack < 0.8 * err.semi, JSON.stringify(err));
});

test('warm water rises', () => {
  const f = new Fluid(48, 64, { buoyancy: 900 });
  f.addHeat(24, 50, 4, 1);
  const centroid = () => {
    let m = 0;
    let my = 0;
    for (let c = 0; c < f.temp.length; c++) {
      m += f.temp[c];
      my += f.temp[c] * (Math.floor(c / f.nx) + 0.5);
    }
    return my / m;
  };
  const y0 = centroid();
  for (let s = 0; s < 60; s++) f.step(1 / 60);
  assert.ok(centroid() < y0 - 5);
});

test('the wind tunnel blows: flow enters on the left and leaves on the right', () => {
  const f = new Fluid(96, 54, { iterations: 200, tolerance: 1e-6 });
  applyScene(f, 'tunnel');
  for (let s = 0; s < 120; s++) f.step(1 / 60);
  const { nx, ny, u } = f;
  let inflow = 0;
  let outflow = 0;
  for (let j = 0; j < ny; j++) {
    inflow += u[j * (nx + 1)];
    outflow += u[j * (nx + 1) + nx];
  }
  assert.ok(Math.abs(inflow - outflow) / inflow < 0.01, `${inflow} in, ${outflow} out`);
});

test('every scene runs without blowing up, and the same inputs give the same result', () => {
  for (const key of Object.keys(SCENES)) {
    const run = () => {
      const f = new Fluid(64, 36);
      const scene = applyScene(f, key);
      for (let s = 0; s < 120; s++) {
        scene.tick?.(f, 1 / 60);
        f.step(1 / 60);
      }
      return f;
    };
    const a = run();
    const b = run();
    assert.ok(Number.isFinite(a.energy()), key);
    assert.deepEqual(a.u, b.u, key);
    assert.deepEqual(a.ink[0], b.ink[0], key);
  }
});

test('inks mix like pigments: full ink shows its own colour, indigo over ochre goes green', () => {
  const f = new Fluid(4, 4);
  const px = new Uint8ClampedArray(4 * 4 * 4);
  render(f, px, { scale: 1, sharp: false });
  assert.deepEqual([...px.slice(0, 3)], BATH);
  f.ink[0].fill(1);
  render(f, px, { scale: 1, sharp: false });
  assert.deepEqual([...px.slice(0, 3)], INKS[0].rgb);
  f.ink[0].fill(0.5);
  f.ink[2].fill(0.5);
  render(f, px, { scale: 1, sharp: false });
  const [r, g, b] = px;
  assert.ok(g > r && g > b, `mix is ${r},${g},${b}`);
});
