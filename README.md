# fluid_toy

**Ink on water.** A tray of water you can drop ink into and pull through with a stylus or a comb, the way paper marblers work. Underneath is an incompressible fluid solver, and the side panel lets you look at its workings: you can switch the pressure solver and see speed, swirl and pressure instead of ink. It runs in the browser in plain JavaScript, with no libraries and no build step.

![the app](results/app.jpg)

*The starting "stone" pattern after one comb pass left to right and one top to bottom.*

## Running it

```sh
python3 -m http.server 8000     # then open http://localhost:8000
npm test                        # 10 tests, a few seconds
node experiments/run.js         # the experiments below, about 7 minutes on 8 cores
```

## What you can do

| tool | key | what it does |
|---|---|---|
| Stylus | S | drags the water it touches along with it |
| Comb | C | a row of tines across the direction you pull, like a marbler's comb |
| Drop | D | drops a disc of ink that pushes everything around it outward |
| Ink brush | B | paints ink while stirring gently |
| Heat | H | warms the water; warm water rises |
| Wall, Erase wall | W, E | draws and removes solid obstacles |

There are four inks (indigo, madder, ochre, malachite; keys 1 to 4) and four scenes:
- **Marbling tray:** a thick bath with a stone pattern of drops already in it.
- **Wind tunnel:** water flows past a post and sheds swirls.
- **Warm plume:** a heater at the bottom drives rising, curling ink.
- **Still water:** a thin, empty bath.

**Thickness** is a drag on the whole bath. A thick bath stops soon after you stop stirring, which is what lets a marbled pattern hold still. **Swirl boost** is vorticity confinement.

## How it works

The grid is 192 × 108 cells and staggered (a MAC grid): horizontal velocity lives on the vertical faces between cells, vertical velocity on the horizontal faces, and pressure and the inks at cell centres. Each frame:

1. **Forces:** the tools, buoyancy from warm water, and vorticity confinement.
2. **Advection:** the velocity carries itself along, traced back from each face with a two-stage (RK2) step and sampled bilinearly.
3. **Friction:** the bath's drag, plus implicit viscosity in the wind tunnel.
4. **Projection:** solve a pressure equation and subtract its gradient, so no cell gains or loses water. Walls and obstacles are simply left out of the equation, which lets water slide along them but not through. In the wind tunnel the left edge blows at a fixed speed and the right edge is open.
5. **Inks:** the inks move with the new velocity, using MacCormack advection, which runs each step forward and back and corrects by half the round-trip error.

**Drop.** The drop isn't simulated flow. It is the exact area-preserving map used in mathematical marbling: a point at distance *d* from the drop's centre moves out to √(*d*² + *r*²). Every earlier pattern is stretched into a ring around the new drop, and none of it is covered or lost; a test checks the old ink's area stays the same to within 3%.

**Colour.** Inks are drawn the way pigments mix, by absorbing light (Beer–Lambert). Each ink has an absorbance per colour channel, and a pixel is the bath colour dimmed by the sum of the inks on it, so indigo over ochre goes green rather than grey. In the marbling tray, ink strength also goes through an S-curve, because real marbling inks float as separate films with hard edges.

## Experiments

Run with `node experiments/run.js`. The numbers below come from `results/results.json`.

### 1. Pressure solvers

The test case is a real right-hand side: the wind tunnel at the app's resolution after 10 seconds of flow. Each solver starts from zero.

![residual per iteration and per millisecond](results/solvers.svg)

| solver | ms per iteration | iterations to 0.1% | iterations to 0.001% | residual after 25 iterations |
|---|---:|---:|---:|---:|
| Jacobi | 0.17 | over 3000 | over 3000 | 34% |
| red-black SOR | 0.14 | 1117 | over 3000 | 284% |
| conjugate gradient, MIC(0) | 0.41 | 65 | 88 | 2.6% |

- **Conjugate gradient wins by a wide margin.** Its iterations cost about 2.5 times as much, but it reaches 0.1% leftover divergence in about 26 ms. SOR takes about 160 ms to get there, and Jacobi is still at 10% after 300 iterations.
- **SOR gets worse before it gets better.** With the textbook best over-relaxation factor (1.97 for this grid), the residual after 25 iterations is almost 3 times where it started; it takes about 60 iterations to drop back below its starting value. That's the known start-up transient of heavy over-relaxation. It matters for a game-style budget of a few dozen iterations per frame, where a smaller factor would do better.
- **The app needs far fewer iterations than these numbers suggest,** because each frame starts from the last frame's pressure. With conjugate gradient it averages 11 iterations a frame in the wind tunnel and 15 in the warm plume to reach 0.1%.

### 2. How sharp do edges stay?

Zalesak's slotted disk (a disc with a slot cut out) is spun round the middle of a 100 × 100 grid with an exact rotating velocity field, 628 steps per turn, so only the advection is being tested.

![the slotted disk after one and four turns](results/disk.svg)

| ink advection | error, 1 turn | blurred cells, 1 turn | error, 4 turns | ink amount, 4 turns | drift of the centre, 1 turn | value range, 1 turn |
|---|---:|---:|---:|---:|---:|---:|
| plain semi-Lagrangian | 0.072 | 19% | 0.107 | 108% | 0.1 cells | 0 to 0.65 |
| MacCormack, clamped (used in the app) | 0.040 | 10% | 0.065 | 111% | 2.0 cells | 0 to 0.99 |
| MacCormack, revert to plain | 0.042 | 11% | 0.065 | 105% | 2.1 cells | 0 to 0.92 |
| MacCormack, no limiter | 0.045 | 9% | 0.086 | 100% | 0.0 cells | −0.33 to 1.47 |

*Error is the mean absolute difference from the starting shape. Blurred cells are those between 0.1 and 0.9.*

- **Plain semi-Lagrangian smears the disk badly.** After one turn its strongest ink is only 0.65, and after four turns 0.32, a soft blob with no slot left.
- **MacCormack keeps the slot and nearly full strength,** with about half the error.
- **The limiter has a cost.** MacCormack's correction can overshoot, and without a limiter the ink ranges from −0.33 to 1.47, which can't be drawn as a colour. Both standard limiters fix that, clamping into range or falling back to the plain value. But both leave the disk's centre about 2 cells behind where it should be after one turn, while the unlimited version comes back to within 0.01 cells. I haven't worked out why the limiting lags rather than leads.
- **None of these conserves ink exactly.** The plain scheme gains 8% over four turns and clamped MacCormack 11%; only the unlimited version holds 100%, and it gets there partly by going negative.

### 3. Vortex shedding behind a cylinder

Water flows at 24 cells/s past a cylinder 16 cells across, in a 256 × 128 tunnel. The Reynolds number is set by the viscosity, from 50 to 400, plus a run with no viscosity at all. A probe three diameters behind the cylinder records the cross-stream velocity for 30 seconds after a 20-second settling time. From that comes the shedding frequency and the Strouhal number fD/U, compared with Roshko's 1954 wind-tunnel fit for the laminar range.

![Strouhal number against Reynolds number](results/strouhal.svg)

| Re | wind tunnel (Roshko) | MacCormack velocity | plain velocity |
|---:|---:|---:|---:|
| 50 | 0.122 | 0.148 | 0.137 |
| 75 | 0.152 | 0.167 | 0.146 |
| 100 | 0.167 | 0.180 | 0.154 |
| 150 | 0.182 | 0.195 | 0.162 |
| 200 | (about 0.19) | 0.202 | 0.166 |
| 400 | (about 0.2) | 0.213 | 0.171 |
| no viscosity | | 0.210 | 0.175 |

- **The wake sheds at every Reynolds number tried,** weakly at Re 50, which is just above the real onset at about 47.
- **With MacCormack advection for velocity, the Strouhal number follows the measured curve about 0.013 high from Re 75 to 150.** That is about what the tunnel walls should add: the cylinder blocks 12.5% of the tunnel's height, and confinement raises shedding frequency.
- **With plain semi-Lagrangian velocity, the flow acts far more viscous than it was set to be.** Its Strouhal number rises much more slowly with Re, and even with no viscosity it only reaches 0.175, which on Roshko's fit corresponds to a Reynolds number of about 120. The scheme's own smoothing is doing the work of the missing viscosity.

The app uses plain advection for velocity anyway. MacCormack velocity more than doubles the time per step (12.6 to 29.5 ms in the wind tunnel at the app's resolution), and for stirring ink the extra smoothing doesn't show.

## Limits

- **2D only.** There is no free surface and no depth: the tray is a flat sheet of water.
- **The drop is a map, not flow.** It's exact for marbling but isn't something the solver computes.
- **Buoyancy is the simple Boussinesq kind:** temperature pushes water up and nothing else changes.
- **One thread.** Everything runs on the main thread. A step takes 4 to 13 ms at 192 × 108 on an Apple M3, depending on the scene, so slower machines will drop frames in the plume and wind tunnel.

## Layout

```
src/fluid.js       the grid, the step, and the tools' effects on the water
src/pressure.js    Jacobi, red-black SOR and MIC(0)-preconditioned conjugate gradient
src/render.js      ink colour mixing and the speed, swirl and pressure views
src/scenes.js      the starting scenes
src/testcases.js   Zalesak's disk and the rotating flow
web/               the page
experiments/       the experiments; shedding.js runs one wind-tunnel case in a worker
test/              node --test
```

## License

MIT
