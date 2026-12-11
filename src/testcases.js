// Standard test problems, used by the tests and the experiments.

/**
 * Zalesak's slotted disk: a disc with a slot cut into it, a classic test of
 * how well an advection scheme keeps sharp edges. Centred a quarter of the way
 * down the grid so it swings round the middle when rotated.
 */
export function slottedDisk(f, k) {
  const { nx, ny } = f;
  const cx = nx / 2;
  const cy = ny * 0.3;
  const r = ny * 0.16;
  const slot = r / 3;
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const x = i + 0.5;
      const y = j + 0.5;
      const inDisk = (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
      const inSlot = Math.abs(x - cx) < slot / 2 && y > cy - r * 0.35;
      f.ink[k][j * nx + i] = inDisk && !inSlot ? 1 : 0;
    }
  }
  f.inkUsed[k] = true;
}

/**
 * Spin the inks round the centre of the grid for `turns` full revolutions,
 * as a rigid body. The face velocities are set exactly, so the flow has no
 * divergence and no pressure solve is needed: only the advection is tested.
 */
export function rotation(f, turns, stepsPerTurn = 628) {
  const { nx, ny, u, v } = f;
  const omega = 1; // radians per second
  const dt = (2 * Math.PI) / omega / stepsPerTurn;
  const cx = nx / 2;
  const cy = ny / 2;
  for (let j = 0; j < ny; j++) for (let i = 0; i <= nx; i++) u[j * (nx + 1) + i] = -omega * (j + 0.5 - cy);
  for (let j = 0; j <= ny; j++) for (let i = 0; i < nx; i++) v[j * nx + i] = omega * (i + 0.5 - cx);
  const steps = Math.round(turns * stepsPerTurn);
  for (let s = 0; s < steps; s++) f.advectScalars(dt);
}

/** Mean absolute difference between two fields. */
export function inkError(a, b) {
  let e = 0;
  for (let c = 0; c < a.length; c++) e += Math.abs(a[c] - b[c]);
  return e / a.length;
}

/** Fraction of cells that are neither clearly inside (> 0.9) nor clearly outside (< 0.1). */
export function blurFraction(a) {
  let n = 0;
  for (const x of a) if (x > 0.1 && x < 0.9) n++;
  return n / a.length;
}
