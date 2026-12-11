// Pressure solvers for A p = b, where A is the 5-point Laplacian over fluid cells:
//   (A p)_c = n_c p_c − Σ p_neighbour   over fluid neighbours,
// n_c counts fluid neighbours plus open (pressure 0) edges. Walls and solid
// cells drop out, which is what makes the fluid slide along them.
//
// Three methods, compared in experiments/run.js:
//   jacobi  every cell becomes the average its neighbours ask for; simple, slow
//   sor     red-black Gauss–Seidel with over-relaxation; same cost, far faster
//   pcg     conjugate gradient preconditioned with modified incomplete Cholesky,
//           MIC(0), as in Bridson's "Fluid Simulation for Computer Graphics"

/** Build (or reuse) the matrix structure for the fluid's current walls. */
export function structure(fluid) {
  if (fluid._A && !fluid.matrixDirty) return fluid._A;
  const { nx, ny, solid } = fluid;
  const n = nx * ny;
  const diag = new Uint8Array(n);
  const east = new Uint8Array(n); // 1 if c and c+1 are both fluid
  const south = new Uint8Array(n); // 1 if c and c+nx are both fluid
  let open = false;
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const c = j * nx + i;
      if (solid[c]) continue;
      if (i < nx - 1 && !solid[c + 1]) east[c] = 1;
      if (j < ny - 1 && !solid[c + nx]) south[c] = 1;
    }
  }
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const c = j * nx + i;
      if (solid[c]) continue;
      let d = east[c] + south[c];
      if (i > 0) d += east[c - 1];
      if (j > 0) d += south[c - nx];
      if (fluid.inflow && i === nx - 1) {
        d += 1; // open right edge
        open = true;
      }
      diag[c] = d;
    }
  }
  fluid._A = { diag, east, south, open, precon: null };
  fluid.matrixDirty = false;
  return fluid._A;
}

export function applyA(fluid, A, x, out) {
  const { nx } = fluid;
  const { diag, east, south } = A;
  const n = x.length;
  for (let c = 0; c < n; c++) {
    if (!diag[c]) {
      out[c] = 0;
      continue;
    }
    let s = diag[c] * x[c];
    if (east[c]) s -= x[c + 1];
    if (south[c]) s -= x[c + nx];
    if (c > 0 && east[c - 1]) s -= x[c - 1];
    if (c >= nx && south[c - nx]) s -= x[c - nx];
    out[c] = s;
  }
}

function dot(a, b) {
  let s = 0;
  for (let k = 0; k < a.length; k++) s += a[k] * b[k];
  return s;
}

/** Relative residual ‖b − A x‖ / ‖b‖. */
export function residual(fluid, A, b, x, scratch = new Float64Array(b.length)) {
  applyA(fluid, A, x, scratch);
  let rr = 0;
  let bb = 0;
  for (let c = 0; c < b.length; c++) {
    if (!A.diag[c]) continue;
    const r = b[c] - scratch[c];
    rr += r * r;
    bb += b[c] * b[c];
  }
  return bb > 0 ? Math.sqrt(rr / bb) : 0;
}

/**
 * Solve A x = b in place (x is the starting guess). Returns the iterations used
 * and the final relative residual. onIteration(k, residual) is for experiments
 * and costs an extra matrix product per iteration.
 */
export function solve(fluid, b, x, { method = 'pcg', iterations = 80, tolerance = 1e-4, onIteration } = {}) {
  const A = structure(fluid);
  // in a closed tank pressure is only defined up to a constant, and b must add up to zero
  if (!A.open) {
    let sum = 0;
    let count = 0;
    for (let c = 0; c < b.length; c++) {
      if (A.diag[c]) {
        sum += b[c];
        count++;
      }
    }
    const mean = count ? sum / count : 0;
    for (let c = 0; c < b.length; c++) if (A.diag[c]) b[c] -= mean;
  }
  for (let c = 0; c < x.length; c++) if (!A.diag[c]) x[c] = 0;
  if (method === 'jacobi') return jacobi(fluid, A, b, x, iterations, tolerance, onIteration);
  if (method === 'sor') return sor(fluid, A, b, x, iterations, tolerance, onIteration);
  return pcg(fluid, A, b, x, iterations, tolerance, onIteration);
}

function jacobi(fluid, A, b, x, iterations, tolerance, onIteration) {
  const { nx } = fluid;
  const { diag, east, south } = A;
  const n = x.length;
  const y = fluid._jacobiScratch?.length === n ? fluid._jacobiScratch : (fluid._jacobiScratch = new Float32Array(n));
  let res = residual(fluid, A, b, x);
  let k = 0;
  for (; k < iterations && res > tolerance; k++) {
    for (let c = 0; c < n; c++) {
      if (!diag[c]) continue;
      let s = b[c];
      if (east[c]) s += x[c + 1];
      if (south[c]) s += x[c + nx];
      if (c > 0 && east[c - 1]) s += x[c - 1];
      if (c >= nx && south[c - nx]) s += x[c - nx];
      y[c] = s / diag[c];
    }
    for (let c = 0; c < n; c++) if (diag[c]) x[c] = y[c];
    if (onIteration || (k + 1) % 10 === 0) {
      res = residual(fluid, A, b, x);
      onIteration?.(k + 1, res);
    }
  }
  return { iterations: k, residual: residual(fluid, A, b, x) };
}

function sor(fluid, A, b, x, iterations, tolerance, onIteration) {
  const { nx, ny } = fluid;
  const { diag, east, south } = A;
  // the textbook best factor for a square Poisson problem of this size
  const omega = 2 / (1 + Math.sin(Math.PI / Math.max(nx, ny)));
  let res = residual(fluid, A, b, x);
  let k = 0;
  for (; k < iterations && res > tolerance; k++) {
    for (let colour = 0; colour < 2; colour++) {
      for (let j = 0; j < ny; j++) {
        for (let i = (j + colour) & 1; i < nx; i += 2) {
          const c = j * nx + i;
          if (!diag[c]) continue;
          let s = b[c];
          if (east[c]) s += x[c + 1];
          if (south[c]) s += x[c + nx];
          if (i > 0 && east[c - 1]) s += x[c - 1];
          if (j > 0 && south[c - nx]) s += x[c - nx];
          x[c] += omega * (s / diag[c] - x[c]);
        }
      }
    }
    if (onIteration || (k + 1) % 10 === 0) {
      res = residual(fluid, A, b, x);
      onIteration?.(k + 1, res);
    }
  }
  return { iterations: k, residual: residual(fluid, A, b, x) };
}

function buildPrecon(fluid, A) {
  if (A.precon) return A.precon;
  const { nx, ny } = fluid;
  const { diag, east, south } = A;
  const tau = 0.97;
  const sigma = 0.25;
  const precon = new Float64Array(nx * ny);
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const c = j * nx + i;
      if (!diag[c]) continue;
      let e = diag[c];
      if (i > 0 && diag[c - 1]) {
        const a = -east[c - 1] * precon[c - 1];
        e -= a * a + tau * (-east[c - 1]) * (-south[c - 1]) * precon[c - 1] * precon[c - 1];
      }
      if (j > 0 && diag[c - nx]) {
        const a = -south[c - nx] * precon[c - nx];
        e -= a * a + tau * (-south[c - nx]) * (-east[c - nx]) * precon[c - nx] * precon[c - nx];
      }
      if (e < sigma * diag[c]) e = diag[c];
      precon[c] = 1 / Math.sqrt(e);
    }
  }
  A.precon = precon;
  return precon;
}

function applyPrecon(fluid, A, r, z, q) {
  const { nx, ny } = fluid;
  const { diag, east, south, precon } = A;
  // solve L q = r
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const c = j * nx + i;
      if (!diag[c]) {
        q[c] = 0;
        continue;
      }
      let t = r[c];
      if (i > 0 && east[c - 1]) t += precon[c - 1] * q[c - 1];
      if (j > 0 && south[c - nx]) t += precon[c - nx] * q[c - nx];
      q[c] = t * precon[c];
    }
  }
  // solve Lᵀ z = q
  for (let j = ny - 1; j >= 0; j--) {
    for (let i = nx - 1; i >= 0; i--) {
      const c = j * nx + i;
      if (!diag[c]) {
        z[c] = 0;
        continue;
      }
      let t = q[c];
      if (east[c]) t += precon[c] * z[c + 1];
      if (south[c]) t += precon[c] * z[c + nx];
      z[c] = t * precon[c];
    }
  }
}

function pcg(fluid, A, b, x, iterations, tolerance, onIteration) {
  const n = x.length;
  if (!fluid._cg || fluid._cg.r.length !== n) {
    fluid._cg = { r: new Float64Array(n), z: new Float64Array(n), s: new Float64Array(n), q: new Float64Array(n), t: new Float64Array(n) };
  }
  const { r, z, s, q, t } = fluid._cg;
  buildPrecon(fluid, A);
  applyA(fluid, A, x, t);
  let bnorm = 0;
  for (let c = 0; c < n; c++) {
    r[c] = A.diag[c] ? b[c] - t[c] : 0;
    bnorm += b[c] * b[c];
  }
  bnorm = Math.sqrt(bnorm);
  if (bnorm === 0) {
    x.fill(0);
    return { iterations: 0, residual: 0 };
  }
  let res = Math.sqrt(dot(r, r)) / bnorm;
  if (res <= tolerance) return { iterations: 0, residual: res };
  applyPrecon(fluid, A, r, z, q);
  s.set(z);
  let sigma = dot(z, r);
  let k = 0;
  for (; k < iterations; k++) {
    applyA(fluid, A, s, z);
    const alpha = sigma / dot(z, s);
    for (let c = 0; c < n; c++) {
      x[c] += alpha * s[c];
      r[c] -= alpha * z[c];
    }
    res = Math.sqrt(dot(r, r)) / bnorm;
    onIteration?.(k + 1, res);
    if (res <= tolerance) {
      k++;
      break;
    }
    applyPrecon(fluid, A, r, z, q);
    const sigmaNew = dot(z, r);
    const beta = sigmaNew / sigma;
    for (let c = 0; c < n; c++) s[c] = z[c] + beta * s[c];
    sigma = sigmaNew;
  }
  return { iterations: k, residual: res };
}
