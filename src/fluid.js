// An incompressible 2D fluid on a staggered (MAC) grid.
//
// Lengths are in cells and time in seconds, so velocities are cells per second.
// y points down the screen. Horizontal velocity u lives on the vertical faces
// between cells, vertical velocity v on the horizontal faces, and pressure and
// all the scalars (inks, temperature) at cell centres.
//
// One step:
//   1. forces       pushes from the pointer, buoyancy, vorticity confinement
//   2. advection    semi-Lagrangian with an RK2 backtrace
//   3. friction     bath drag and (implicit) viscosity
//   4. projection   solve for pressure so the velocity has no divergence
//   5. scalars      move inks and temperature with the new velocity
//
// Advection is plain semi-Lagrangian or MacCormack (a forward-and-back
// correction that keeps edges sharper), chosen separately for the inks
// (`advection`) and the velocity (`velocityAdvection`).
//
// Walls: the edges of the tank and any solid cells. In wind-tunnel mode the
// left edge blows at a fixed speed and the right edge is open (pressure 0).

import { solve } from './pressure.js';

export class Fluid {
  constructor(nx, ny, {
    inks = 4,
    solver = 'pcg',
    iterations = 80,
    tolerance = 1e-4,
    viscosity = 0,
    damping = 0,
    vorticity = 0,
    buoyancy = 0,
    advection = 'maccormack',
    velocityAdvection = 'semi',
    limiter = 'clamp',
    inflow = 0,
    fade = 0,
    cooling = 0,
  } = {}) {
    Object.assign(this, { nx, ny, solver, iterations, tolerance, viscosity, damping, vorticity, buoyancy,
      advection, velocityAdvection, limiter, inflow, fade, cooling });
    const nc = nx * ny;
    this.u = new Float32Array((nx + 1) * ny);
    this.v = new Float32Array(nx * (ny + 1));
    this.u2 = new Float32Array(this.u.length);
    this.v2 = new Float32Array(this.v.length);
    this.p = new Float32Array(nc);
    this.div = new Float32Array(nc);
    this.solid = new Uint8Array(nc);
    this.ink = Array.from({ length: inks }, () => new Float32Array(nc));
    this.inkUsed = new Array(inks).fill(false);
    this.temp = new Float32Array(nc);
    // scratch for scalar advection: backtrace and forward-trace points of every cell centre
    this.bx = new Float32Array(nc);
    this.by = new Float32Array(nc);
    this.fx = new Float32Array(nc);
    this.fy = new Float32Array(nc);
    this.s1 = new Float32Array(nc);
    this.s2 = new Float32Array(nc);
    this.lo = new Float32Array(nc);
    this.hi = new Float32Array(nc);
    this.wc = new Float32Array(nc); // vorticity at centres
    this.time = 0;
    this.lastSolve = { iterations: 0, residual: 0 };
  }

  // ---------- indexing and sampling

  isFluid(i, j) {
    return i >= 0 && j >= 0 && i < this.nx && j < this.ny && !this.solid[j * this.nx + i];
  }

  /** u at (x, y): u faces sit at (i, j + 0.5). */
  sampleU(x, y, u = this.u) {
    const { nx, ny } = this;
    let gx = x;
    let gy = y - 0.5;
    gx = gx < 0 ? 0 : gx > nx ? nx : gx;
    gy = gy < 0 ? 0 : gy > ny - 1 ? ny - 1 : gy;
    let i = gx | 0;
    let j = gy | 0;
    if (i > nx - 1) i = nx - 1;
    if (j > ny - 2) j = Math.max(0, ny - 2);
    const fx = gx - i;
    const fy = gy - j;
    const s = nx + 1;
    const a = u[j * s + i];
    const b = u[j * s + i + 1];
    const c = u[(j + 1) * s + i];
    const d = u[(j + 1) * s + i + 1];
    this.cmin = Math.min(a, b, c, d);
    this.cmax = Math.max(a, b, c, d);
    return (a + (b - a) * fx) * (1 - fy) + (c + (d - c) * fx) * fy;
  }

  /** v at (x, y): v faces sit at (i + 0.5, j). */
  sampleV(x, y, v = this.v) {
    const { nx, ny } = this;
    let gx = x - 0.5;
    let gy = y;
    gx = gx < 0 ? 0 : gx > nx - 1 ? nx - 1 : gx;
    gy = gy < 0 ? 0 : gy > ny ? ny : gy;
    let i = gx | 0;
    let j = gy | 0;
    if (i > nx - 2) i = Math.max(0, nx - 2);
    if (j > ny - 1) j = ny - 1;
    const fx = gx - i;
    const fy = gy - j;
    const a = v[j * nx + i];
    const b = v[j * nx + i + 1];
    const c = v[(j + 1) * nx + i];
    const d = v[(j + 1) * nx + i + 1];
    this.cmin = Math.min(a, b, c, d);
    this.cmax = Math.max(a, b, c, d);
    return (a + (b - a) * fx) * (1 - fy) + (c + (d - c) * fx) * fy;
  }

  /** Backtrace from (x, y) over time dt with RK2; result in this.tx, this.ty. */
  trace(x, y, dt) {
    const mx = x - 0.5 * dt * this.sampleU(x, y);
    const my = y - 0.5 * dt * this.sampleV(x, y);
    let px = x - dt * this.sampleU(mx, my);
    let py = y - dt * this.sampleV(mx, my);
    const { nx, ny } = this;
    this.tx = px < 0 ? 0 : px > nx ? nx : px;
    this.ty = py < 0 ? 0 : py > ny ? ny : py;
  }

  /** A cell-centred field at (x, y), bilinear. Also leaves the four corner min/max in this.cmin/cmax. */
  sampleC(f, x, y) {
    const { nx, ny } = this;
    let gx = x - 0.5;
    let gy = y - 0.5;
    gx = gx < 0 ? 0 : gx > nx - 1 ? nx - 1 : gx;
    gy = gy < 0 ? 0 : gy > ny - 1 ? ny - 1 : gy;
    let i = gx | 0;
    let j = gy | 0;
    if (i > nx - 2) i = nx - 2;
    if (j > ny - 2) j = ny - 2;
    const fx = gx - i;
    const fy = gy - j;
    const a = f[j * nx + i];
    const b = f[j * nx + i + 1];
    const c = f[(j + 1) * nx + i];
    const d = f[(j + 1) * nx + i + 1];
    this.cmin = Math.min(a, b, c, d);
    this.cmax = Math.max(a, b, c, d);
    return (a + (b - a) * fx) * (1 - fy) + (c + (d - c) * fx) * fy;
  }

  // ---------- boundaries

  /** Zero the velocity through walls; set the inflow. */
  enforce() {
    const { nx, ny, u, v, solid } = this;
    const s = nx + 1;
    for (let j = 0; j < ny; j++) {
      u[j * s] = this.inflow && !solid[j * nx] ? this.inflow : 0;
      if (!this.inflow) u[j * s + nx] = 0;
      for (let i = 1; i < nx; i++) {
        if (solid[j * nx + i - 1] || solid[j * nx + i]) u[j * s + i] = 0;
      }
      if (this.inflow && solid[j * nx + nx - 1]) u[j * s + nx] = 0;
    }
    for (let i = 0; i < nx; i++) {
      v[i] = 0;
      v[ny * nx + i] = 0;
      for (let j = 1; j < ny; j++) {
        if (solid[(j - 1) * nx + i] || solid[j * nx + i]) v[j * nx + i] = 0;
      }
    }
  }

  // ---------- the step

  step(dt) {
    this.addBuoyancy(dt);
    if (this.vorticity) this.confine(dt);
    this.enforce();
    this.advectVelocity(dt);
    this.enforce();
    if (this.damping) {
      const k = Math.exp(-this.damping * dt);
      for (let n = 0; n < this.u.length; n++) this.u[n] *= k;
      for (let n = 0; n < this.v.length; n++) this.v[n] *= k;
    }
    if (this.viscosity) this.diffuse(dt);
    this.enforce();
    this.project();
    this.advectScalars(dt);
    this.time += dt;
  }

  addBuoyancy(dt) {
    if (!this.buoyancy) return;
    const { nx, ny, v, temp } = this;
    // warm fluid rises: y points down, so the push is negative
    for (let j = 1; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const t = 0.5 * (temp[(j - 1) * nx + i] + temp[j * nx + i]);
        v[j * nx + i] -= this.buoyancy * t * dt;
      }
    }
  }

  /** Vorticity confinement: puts back small swirls that numerical diffusion smears away. */
  confine(dt) {
    const { nx, ny, u, v, wc } = this;
    const s = nx + 1;
    const uc = (i, j) => 0.5 * (u[j * s + i] + u[j * s + i + 1]);
    const vc = (i, j) => 0.5 * (v[j * nx + i] + v[(j + 1) * nx + i]);
    wc.fill(0);
    for (let j = 1; j < ny - 1; j++) {
      for (let i = 1; i < nx - 1; i++) {
        wc[j * nx + i] = 0.5 * (vc(i + 1, j) - vc(i - 1, j)) - 0.5 * (uc(i, j + 1) - uc(i, j - 1));
      }
    }
    const eps = this.vorticity;
    for (let j = 2; j < ny - 2; j++) {
      for (let i = 2; i < nx - 2; i++) {
        const c = j * nx + i;
        const gx = 0.5 * (Math.abs(wc[c + 1]) - Math.abs(wc[c - 1]));
        const gy = 0.5 * (Math.abs(wc[c + nx]) - Math.abs(wc[c - nx]));
        const len = Math.hypot(gx, gy) + 1e-6;
        const w = wc[c];
        const fx = eps * (gy / len) * w;
        const fy = -eps * (gx / len) * w;
        // spread the centre force onto the two faces of each direction
        u[j * s + i] += 0.5 * dt * fx;
        u[j * s + i + 1] += 0.5 * dt * fx;
        v[j * nx + i] += 0.5 * dt * fy;
        v[(j + 1) * nx + i] += 0.5 * dt * fy;
      }
    }
  }

  advectVelocity(dt) {
    const { nx, ny, u, v, u2, v2 } = this;
    const s = nx + 1;
    const mac = this.velocityAdvection === 'maccormack';
    if (!this.uLo) {
      this.uLo = new Float32Array(u.length);
      this.uHi = new Float32Array(u.length);
      this.vLo = new Float32Array(v.length);
      this.vHi = new Float32Array(v.length);
      this.uF = new Float32Array(u.length * 2); // forward-trace points, for MacCormack
      this.vF = new Float32Array(v.length * 2);
    }
    const { uLo, uHi, vLo, vHi, uF, vF } = this;
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i <= nx; i++) {
        const k = j * s + i;
        this.trace(i, j + 0.5, dt);
        u2[k] = this.sampleU(this.tx, this.ty, u);
        uLo[k] = this.cmin;
        uHi[k] = this.cmax;
        if (mac) {
          this.trace(i, j + 0.5, -dt);
          uF[2 * k] = this.tx;
          uF[2 * k + 1] = this.ty;
        }
      }
    }
    for (let j = 0; j <= ny; j++) {
      for (let i = 0; i < nx; i++) {
        const k = j * nx + i;
        this.trace(i + 0.5, j, dt);
        v2[k] = this.sampleV(this.tx, this.ty, v);
        vLo[k] = this.cmin;
        vHi[k] = this.cmax;
        if (mac) {
          this.trace(i + 0.5, j, -dt);
          vF[2 * k] = this.tx;
          vF[2 * k + 1] = this.ty;
        }
      }
    }
    if (mac) {
      // MacCormack: carry the forward result back, and correct by half the round-trip error.
      // The back-trace samples the forward result, so do all of those before overwriting anything.
      const ub = this.ub ?? (this.ub = new Float32Array(u.length));
      const vb = this.vb ?? (this.vb = new Float32Array(v.length));
      for (let k = 0; k < u.length; k++) ub[k] = this.sampleU(uF[2 * k], uF[2 * k + 1], u2);
      for (let k = 0; k < v.length; k++) vb[k] = this.sampleV(vF[2 * k], vF[2 * k + 1], v2);
      for (let k = 0; k < u.length; k++) {
        const x = u2[k] + 0.5 * (u[k] - ub[k]);
        u2[k] = x < uLo[k] ? uLo[k] : x > uHi[k] ? uHi[k] : x;
      }
      for (let k = 0; k < v.length; k++) {
        const x = v2[k] + 0.5 * (v[k] - vb[k]);
        v2[k] = x < vLo[k] ? vLo[k] : x > vHi[k] ? vHi[k] : x;
      }
    }
    this.u = u2;
    this.u2 = u;
    this.v = v2;
    this.v2 = v;
  }

  /** Implicit viscosity, (1 - ν dt ∇²) u_new = u, by Jacobi sweeps (fine for the small ν used here). */
  diffuse(dt) {
    const a = this.viscosity * dt;
    const { nx, ny } = this;
    const s = nx + 1;
    for (const [f, w, h] of [['u', s, ny], ['v', nx, ny + 1]]) {
      const src = Float32Array.from(this[f]);
      let cur = this[f];
      let nxt = f === 'u' ? this.u2 : this.v2;
      for (let it = 0; it < 12; it++) {
        for (let j = 0; j < h; j++) {
          for (let i = 0; i < w; i++) {
            const k = j * w + i;
            const l = cur[i > 0 ? k - 1 : k];
            const r = cur[i < w - 1 ? k + 1 : k];
            const t = cur[j > 0 ? k - w : k];
            const b = cur[j < h - 1 ? k + w : k];
            nxt[k] = (src[k] + a * (l + r + t + b)) / (1 + 4 * a);
          }
        }
        const tmp = cur;
        cur = nxt;
        nxt = tmp;
      }
      if (cur !== this[f]) {
        if (f === 'u') { this.u2 = this.u; this.u = cur; } else { this.v2 = this.v; this.v = cur; }
      }
    }
  }

  computeDivergence() {
    const { nx, ny, u, v, div, solid } = this;
    const s = nx + 1;
    let maxAbs = 0;
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const c = j * nx + i;
        if (solid[c]) {
          div[c] = 0;
          continue;
        }
        const d = u[j * s + i + 1] - u[j * s + i] + v[(j + 1) * nx + i] - v[j * nx + i];
        div[c] = d;
        if (Math.abs(d) > maxAbs) maxAbs = Math.abs(d);
      }
    }
    return maxAbs;
  }

  project() {
    const { nx, ny, u, v, p, solid } = this;
    this.computeDivergence();
    const b = this.div;
    for (let c = 0; c < b.length; c++) b[c] = -b[c];
    this.lastSolve = solve(this, b, p, {
      method: this.solver, iterations: this.iterations, tolerance: this.tolerance,
    });
    const s = nx + 1;
    for (let j = 0; j < ny; j++) {
      for (let i = 1; i < nx; i++) {
        const c = j * nx + i;
        if (!solid[c - 1] && !solid[c]) u[j * s + i] -= p[c] - p[c - 1];
      }
      // open right edge in wind-tunnel mode: pressure outside is 0
      if (this.inflow && !solid[j * nx + nx - 1]) u[j * s + nx] -= 0 - p[j * nx + nx - 1];
    }
    for (let j = 1; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const c = j * nx + i;
        if (!solid[c - nx] && !solid[c]) v[j * nx + i] -= p[c] - p[c - nx];
      }
    }
  }

  advectScalars(dt) {
    const { nx, ny, bx, by, fx, fy } = this;
    if (!this.buoyancy && !this.inkUsed.some(Boolean)) return;
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const c = j * nx + i;
        this.trace(i + 0.5, j + 0.5, dt);
        bx[c] = this.tx;
        by[c] = this.ty;
        if (this.advection === 'maccormack') {
          this.trace(i + 0.5, j + 0.5, -dt);
          fx[c] = this.tx;
          fy[c] = this.ty;
        }
      }
    }
    const keep = Math.exp(-this.fade * dt);
    // inks that aren't in the tank cost nothing
    for (let k = 0; k < this.ink.length; k++) if (this.inkUsed[k]) this.inkUsed[k] = this.advectField(this.ink[k], keep);
    if (this.buoyancy) this.advectField(this.temp, Math.exp(-this.cooling * dt));
  }

  advectField(f, keep = 1) {
    const { bx, by, fx, fy, s1, s2, lo, hi, solid } = this;
    const n = f.length;
    if (this.advection !== 'maccormack') {
      let any = false;
      for (let c = 0; c < n; c++) {
        const x = solid[c] ? 0 : this.sampleC(f, bx[c], by[c]) * keep;
        s1[c] = x;
        if (x > 1e-4) any = true;
      }
      f.set(s1);
      return any;
    }
    // MacCormack: advect forward, advect that result backward, and use the round-trip error
    // to correct the forward result; then clamp to the values the forward step sampled from
    for (let c = 0; c < n; c++) {
      s1[c] = this.sampleC(f, bx[c], by[c]);
      lo[c] = this.cmin;
      hi[c] = this.cmax;
    }
    for (let c = 0; c < n; c++) s2[c] = this.sampleC(s1, fx[c], fy[c]);
    let any = false;
    for (let c = 0; c < n; c++) {
      if (solid[c]) {
        f[c] = 0;
        continue;
      }
      let x = s1[c] + 0.5 * (f[c] - s2[c]);
      // the correction can overshoot past any value it started from; either clamp it
      // back into range or fall back to the plain semi-Lagrangian value
      if (this.limiter === 'clamp') x = x < lo[c] ? lo[c] : x > hi[c] ? hi[c] : x;
      else if (this.limiter === 'revert' && (x < lo[c] || x > hi[c])) x = s1[c];
      f[c] = x * keep;
      if (x > 1e-4) any = true;
    }
    return any;
  }

  // ---------- things you do to the fluid

  /** Push the fluid: add velocity (dx, dy) in cells per second with a soft round falloff. */
  push(x, y, dx, dy, radius) {
    const { nx, ny, u, v } = this;
    const s = nx + 1;
    const r2 = radius * radius;
    const x0 = Math.max(0, Math.floor(x - 2 * radius));
    const x1 = Math.min(nx, Math.ceil(x + 2 * radius));
    const y0 = Math.max(0, Math.floor(y - 2 * radius));
    const y1 = Math.min(ny, Math.ceil(y + 2 * radius));
    for (let j = y0; j < Math.min(y1, ny); j++) {
      for (let i = x0; i <= x1; i++) {
        const w = Math.exp(-((i - x) ** 2 + (j + 0.5 - y) ** 2) / r2);
        u[j * s + i] += dx * w;
      }
    }
    for (let j = y0; j <= y1; j++) {
      for (let i = x0; i < Math.min(x1, nx); i++) {
        const w = Math.exp(-((i + 0.5 - x) ** 2 + (j - y) ** 2) / r2);
        v[j * nx + i] += dy * w;
      }
    }
  }

  /**
   * Drag the fluid like an object moving through it: water near (x, y) is pulled
   * toward velocity (vx, vy), fully at the centre and less further out.
   */
  drag(x, y, vx, vy, radius) {
    const { nx, ny, u, v } = this;
    const s = nx + 1;
    const r2 = radius * radius;
    const reach = 1.6 * radius + 1;
    for (let j = Math.max(0, Math.floor(y - reach)); j < Math.min(ny, Math.ceil(y + reach)); j++) {
      for (let i = Math.max(0, Math.floor(x - reach)); i <= Math.min(nx, Math.ceil(x + reach)); i++) {
        const w = Math.exp(-((i - x) ** 2 + (j + 0.5 - y) ** 2) / r2);
        u[j * s + i] += (vx - u[j * s + i]) * w;
      }
    }
    for (let j = Math.max(0, Math.floor(y - reach)); j <= Math.min(ny, Math.ceil(y + reach)); j++) {
      for (let i = Math.max(0, Math.floor(x - reach)); i < Math.min(nx, Math.ceil(x + reach)); i++) {
        const w = Math.exp(-((i + 0.5 - x) ** 2 + (j - y) ** 2) / r2);
        v[j * nx + i] += (vy - v[j * nx + i]) * w;
      }
    }
  }

  /** Add ink k with a soft round falloff, keeping each cell's total ink at most 1. */
  addInk(k, x, y, radius, amount = 1) {
    this.inkUsed[k] = true;
    this.splat(x, y, radius, (c, w) => {
      const add = amount * w;
      const f = this.ink[k];
      f[c] = Math.min(1, f[c] + add);
      // the new ink pushes the others aside so colours don't stack up past full strength
      let total = 0;
      for (const g of this.ink) total += g[c];
      if (total > 1) {
        const over = total - 1;
        const others = total - f[c];
        if (others > 0) for (const g of this.ink) if (g !== f) g[c] -= (g[c] / others) * over;
      }
    });
  }

  addHeat(x, y, radius, amount) {
    this.splat(x, y, radius, (c, w) => {
      this.temp[c] += amount * w;
    });
  }

  splat(x, y, radius, fn) {
    const { nx, ny } = this;
    const r2 = radius * radius;
    for (let j = Math.max(0, Math.floor(y - 2 * radius)); j < Math.min(ny, Math.ceil(y + 2 * radius)); j++) {
      for (let i = Math.max(0, Math.floor(x - 2 * radius)); i < Math.min(nx, Math.ceil(x + 2 * radius)); i++) {
        const c = j * nx + i;
        if (this.solid[c]) continue;
        const w = Math.exp(-((i + 0.5 - x) ** 2 + (j + 0.5 - y) ** 2) / r2);
        if (w > 0.01) fn(c, w);
      }
    }
  }

  /**
   * A marbling drop: ink k lands as a disc of radius r and pushes everything
   * already on the surface outward. Each point at distance d from the centre
   * moves to distance sqrt(d² + r²), which keeps every area the same, so
   * existing patterns get stretched around the drop instead of covered.
   */
  drop(k, x, y, r) {
    const { nx, ny, solid } = this;
    this.inkUsed[k] = true;
    const fields = [...this.ink, this.temp];
    const copies = fields.map((f) => Float32Array.from(f));
    const r2 = r * r;
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const c = j * nx + i;
        if (solid[c]) continue;
        const dx = i + 0.5 - x;
        const dy = j + 0.5 - y;
        const d2 = dx * dx + dy * dy;
        if (d2 <= r2) {
          // inside the drop: anti-aliased edge so the disc isn't jagged
          const edge = Math.min(1, (r - Math.sqrt(d2)) + 0.5);
          for (let f = 0; f < this.ink.length; f++) {
            const old = copies[f][c];
            this.ink[f][c] = f === k ? edge + old * (1 - edge) : old * (1 - edge);
          }
          continue;
        }
        // outside: pull from where this point was before the drop pushed it out
        const s = Math.sqrt(1 - r2 / d2);
        const sx = x + dx * s;
        const sy = y + dy * s;
        for (let f = 0; f < fields.length; f++) fields[f][c] = this.sampleC(copies[f], sx, sy);
      }
    }
  }

  /** Paint solid cells (on) or clear them (off) in a disc. */
  paintSolid(x, y, radius, on) {
    const { nx, ny } = this;
    const r2 = radius * radius;
    for (let j = Math.max(0, Math.floor(y - radius)); j < Math.min(ny, Math.ceil(y + radius)); j++) {
      for (let i = Math.max(0, Math.floor(x - radius)); i < Math.min(nx, Math.ceil(x + radius)); i++) {
        if ((i + 0.5 - x) ** 2 + (j + 0.5 - y) ** 2 > r2) continue;
        const c = j * nx + i;
        this.solid[c] = on ? 1 : 0;
        if (on) {
          for (const f of this.ink) f[c] = 0;
          this.temp[c] = 0;
        }
      }
    }
    this.matrixDirty = true;
    this.enforce();
  }

  /** Total kinetic energy (½ Σ u² + v² over faces), for experiments. */
  energy() {
    let e = 0;
    for (const x of this.u) e += x * x;
    for (const x of this.v) e += x * x;
    return 0.5 * e;
  }

  inkTotal(k) {
    let s = 0;
    for (const x of this.ink[k]) s += x;
    return s;
  }
}
