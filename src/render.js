// Drawing the fluid. Inks mix the way real pigments do, by absorbing light:
// each ink has an absorbance per colour channel, and a pixel's colour is the
// bath colour dimmed by the sum of the inks on it (Beer–Lambert). Overlapping
// indigo and ochre make a green, not a grey.
//
// Fields are sampled bilinearly at `scale` times the grid resolution, so thin
// marbled lines stay crisp when the canvas is scaled up. With `sharp` on, ink
// strength goes through an S-curve, because real marbling inks sit on the water
// as separate films with hard edges rather than blending like dye in a glass.

export const BATH = [232, 236, 236];
export const WALL = [70, 78, 86];
export const INKS = [
  { name: 'Indigo', rgb: [36, 56, 132] },
  { name: 'Madder', rgb: [182, 40, 54] },
  { name: 'Ochre', rgb: [226, 162, 36] },
  { name: 'Malachite', rgb: [20, 124, 98] },
];

const absorb = INKS.map(({ rgb }) => rgb.map((c, k) => -Math.log(c / BATH[k])));

function axis(n, cells, scale) {
  // for each output pixel along an axis: the lower grid index and the blend weight
  const i0 = new Int32Array(n);
  const w = new Float32Array(n);
  for (let p = 0; p < n; p++) {
    let g = (p + 0.5) / scale - 0.5;
    if (g < 0) g = 0;
    if (g > cells - 1) g = cells - 1;
    let i = Math.floor(g);
    if (i > cells - 2) i = cells - 2;
    i0[p] = i;
    w[p] = g - i;
  }
  return { i0, w };
}

const axes = new Map();
function axesFor(nx, ny, scale) {
  const key = `${nx}x${ny}x${scale}`;
  if (!axes.has(key)) axes.set(key, { X: axis(nx * scale, nx, scale), Y: axis(ny * scale, ny, scale) });
  return axes.get(key);
}

/**
 * Render into an RGBA buffer of size (nx·scale) × (ny·scale).
 * view: 'ink' | 'speed' | 'swirl' | 'pressure'
 */
export function render(fluid, data, { scale = 3, view = 'ink', sharp = true } = {}) {
  const { nx, ny } = fluid;
  const W = nx * scale;
  const H = ny * scale;
  const { X, Y } = axesFor(nx, ny, scale);
  const fields = view === 'ink' ? fluid.ink : [scalarView(fluid, view)];
  const K = fields.length;
  const vals = new Float32Array(K);
  const { solid } = fluid;
  const range = view === 'ink' ? 1 : fieldRange(fields[0]);
  for (let py = 0; py < H; py++) {
    const j = Y.i0[py];
    const fy = Y.w[py];
    const row0 = j * nx;
    const row1 = row0 + nx;
    const jc = Math.min(ny - 1, Math.floor(py / scale));
    for (let px = 0; px < W; px++) {
      const p = (py * W + px) * 4;
      const ic = Math.min(nx - 1, Math.floor(px / scale));
      if (solid[jc * nx + ic]) {
        data[p] = WALL[0];
        data[p + 1] = WALL[1];
        data[p + 2] = WALL[2];
        data[p + 3] = 255;
        continue;
      }
      const i = X.i0[px];
      const fx = X.w[px];
      for (let k = 0; k < K; k++) {
        const f = fields[k];
        const a = f[row0 + i];
        const b = f[row0 + i + 1];
        const c = f[row1 + i];
        const d = f[row1 + i + 1];
        vals[k] = (a + (b - a) * fx) * (1 - fy) + (c + (d - c) * fx) * fy;
      }
      if (view === 'ink') {
        let r = 0;
        let g = 0;
        let b = 0;
        for (let k = 0; k < K; k++) {
          let c = vals[k];
          if (c <= 0.02) continue;
          // marbling inks float as films that don't blend, so show each ink with a firm
          // edge: an S-curve centred on half strength turns a blurred edge into a crisp one
          if (sharp) {
            const t = (c - 0.1) / 0.55;
            c = t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t);
          }
          r += c * absorb[k][0];
          g += c * absorb[k][1];
          b += c * absorb[k][2];
        }
        data[p] = BATH[0] * Math.exp(-r);
        data[p + 1] = BATH[1] * Math.exp(-g);
        data[p + 2] = BATH[2] * Math.exp(-b);
      } else {
        const col = view === 'speed' ? sequential(vals[0] / range) : diverging(vals[0] / range);
        data[p] = col[0];
        data[p + 1] = col[1];
        data[p + 2] = col[2];
      }
      data[p + 3] = 255;
    }
  }
}

const scratch = new Map();
function scalarView(fluid, view) {
  const { nx, ny, u, v, p } = fluid;
  const n = nx * ny;
  if (!scratch.has(n)) scratch.set(n, new Float32Array(n));
  const out = scratch.get(n);
  const s = nx + 1;
  if (view === 'pressure') {
    out.set(p);
    return out;
  }
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const c = j * nx + i;
      if (view === 'speed') {
        const uc = 0.5 * (u[j * s + i] + u[j * s + i + 1]);
        const vc = 0.5 * (v[j * nx + i] + v[(j + 1) * nx + i]);
        out[c] = Math.hypot(uc, vc);
      } else {
        // swirl: vorticity from the face velocities around the cell's corner
        const dv = i > 0 ? v[j * nx + i] - v[j * nx + i - 1] : 0;
        const du = j > 0 ? u[j * s + i] - u[(j - 1) * s + i] : 0;
        out[c] = dv - du;
      }
    }
  }
  return out;
}

function fieldRange(f) {
  // a robust range: the 98th percentile of |value|, so one hot spot doesn't wash out the rest
  const step = Math.max(1, Math.floor(f.length / 2000));
  const sample = [];
  for (let k = 0; k < f.length; k += step) sample.push(Math.abs(f[k]));
  sample.sort((a, b) => a - b);
  return sample[Math.floor(sample.length * 0.98)] || 1;
}

function mix(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function sequential(t) {
  const x = Math.max(0, Math.min(1, t));
  return x < 0.6 ? mix(BATH, INKS[0].rgb, x / 0.6) : mix(INKS[0].rgb, [12, 18, 48], (x - 0.6) / 0.4);
}

function diverging(t) {
  const x = Math.max(-1, Math.min(1, t));
  return x < 0 ? mix(BATH, INKS[0].rgb, -x) : mix(BATH, INKS[1].rgb, x);
}
