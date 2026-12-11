// Starting scenes. Each sets the bath's physics, lays out a starting state,
// and may do something every frame (the wind tunnel keeps feeding ink in).

const settings = {
  damping: 0, viscosity: 0, vorticity: 0, buoyancy: 0, inflow: 0, fade: 0, cooling: 0,
};

export const SCENES = {
  tray: {
    label: 'Marbling tray',
    note: 'A thick bath holds a pattern where you leave it. Drop ink, then pull a stylus or comb through it.',
    settings: { ...settings, damping: 2.5 },
    sharpInk: true, // marbling inks float as films with hard edges
    build(f) {
      // a "stone" pattern: drops of alternating colour land inside each other
      const { nx, ny } = f;
      const spots = [[0.2, 0.3], [0.5, 0.6], [0.8, 0.3], [0.3, 0.78], [0.72, 0.82]];
      spots.forEach(([x, y], s) => {
        for (let k = 0; k < 5; k++) f.drop((s + k) % 4, x * nx, y * ny, ny * 0.07);
      });
    },
  },
  tunnel: {
    label: 'Wind tunnel',
    note: 'Water flows past a post from the left. Behind it, swirls peel off one side then the other.',
    settings: { ...settings, inflow: 28, viscosity: 0.2, fade: 0.15 },
    build(f) {
      const r = Math.round(f.ny * 0.09);
      // a half-cell offset breaks the symmetry so the shedding starts sooner
      const cx = Math.round(f.nx * 0.22);
      f.paintSolid(cx, f.ny / 2 + 0.5, r, true);
      // start the flow already moving, with a sideways nudge behind the post, so the
      // swirls start peeling off within seconds instead of after a long, symmetric wait
      f.u.fill(f.inflow);
      f.push(cx + 2 * r, f.ny / 2, 0, 12, r);
    },
    tick(f) {
      // ink streaks fed in at the inlet, in alternating colours
      const band = Math.max(3, Math.round(f.ny / 12));
      for (let j = 0; j < f.ny; j++) {
        const stripe = Math.floor(j / band);
        if (stripe % 2) continue;
        const k = (stripe / 2) % 4;
        for (let i = 0; i < 2; i++) f.ink[k][j * f.nx + i] = 1;
        f.inkUsed[k] = true;
      }
    },
  },
  plume: {
    label: 'Warm plume',
    note: 'A heater at the bottom makes warm water rise, curl over and mix.',
    settings: { ...settings, buoyancy: 900, cooling: 0.4, vorticity: 4, fade: 0.08, damping: 0.1 },
    build() {},
    tick(f, dt) {
      const x = f.nx / 2 + 3 * Math.sin(f.time * 0.7);
      f.addHeat(x, f.ny - 4, 3, 2 * dt);
      f.addInk(1, x, f.ny - 4, 2.5, 12 * dt);
    },
  },
  still: {
    label: 'Still water',
    note: 'Thin water with nothing in it. Stir it and watch it keep moving.',
    settings: { ...settings, damping: 0.15, vorticity: 3 },
    build() {},
  },
};

export function applyScene(fluid, key) {
  const scene = SCENES[key];
  Object.assign(fluid, scene.settings);
  fluid.matrixDirty = true;
  scene.build(fluid);
  fluid.enforce();
  return scene;
}
