# Isle — Tropical Archipelago Explorer

An endless procedural archipelago rendered entirely with WebGPU (React + Vite + Tailwind shell, single-file build):
Tidewater's sea, boat, sky and lighting over island29's islands, with lakes, rivers and wetlands you can dive into.

```
npm install
npm run build        # -> dist/index.html (everything inlined)
```

(The split `<file>.parts/` mirrors of the large sources are not kept in this tree: the whole files are the sources.
`tools/split.mjs` / `tools/reassemble.mjs` still work if the parts are wanted again.)

## What this revision changed (isle13: distance LOD everywhere, performance panel)

### Plants in three levels of detail, per plant, cross-faded

Every tree, palm, shrub and fern is now drawn in **three** levels by its own distance from the eye (it used to be two,
switched per 64 m cell):

| level | what | where (Balanced tier) |
| --- | --- | --- |
| near | the full plant (600–3,500 triangles) | to 160 m (understory 62 m) |
| mid | the simplified mesh (30–400 triangles) | to 340 m (understory 110 m) |
| far | one upright **imposter card** (2 triangles) | to the planting radius, 760 m |

The imposters are baked at start-up (`src/isle/vegetation/Imposters.js`): each species' simplified mesh is rasterised
from the side into a tile of one atlas — its real leaf textures on its leaf cards, tinted by their vertex colours,
its wood in flat shaded colour — and far off the plant is a card carrying that tile. The card turns about the plant's
own axis toward the eye (a cylindrical billboard: it stays upright from above, like a tree), keeps a little wind in
its crown, is lit by the scene with a normal leaning to the eye and the sky, and keeps its coverage through the mip
chain (its alpha edge is sharpened by its footprint). Imposters cast no shadow; the last shadow cascade ends inside
the mid level's range, and the mid level now casts its own shadows there as well as standing in for the near ones.

Hand-overs are **per instance** and **cross-faded**: through a band of metres (26 m trees, 48 m to the cards) both
levels are drawn, each keeping the pixels of a fixed Bayer dither the other drops — no pop, no double cover. The
layout is refreshed every 9 m the eye walks (5 m for the understory), with the bands padded by that distance, so a
plant is always in the level(s) it needs between refreshes. `tools/test-cull-flora.mjs` checks the rule.

Boulders get the same treatment (fine cut near, light cut beyond 110 m). Land vegetation stays at **75 %** of its
authored density (`VEG_KEEP`); the kelp and weed are back to **100 %** (`WEED_KEEP`) and are saved by distance instead.

### Grass: a third level

The meadow is drawn in three levels too: the full 5-blade tuft to 45 m, the light 3-blade tuft to 80 m, and beyond it
to 130 m a single wide S-curved blade standing in for every other far tuft — a third of the triangles at a sixth of the
count, with the same sink-in cross-fade the two old levels used. The meadow's extent is unchanged.

### Under fresh water: LOD and distance thinning

Kelp, ribbon weed, pebbles, shells and tufts keep their near/far cuts, and beyond half the planting radius a square of
bed keeps a falling share of them (down to 40 % at the radius) where the water's own haze already takes the far
meadow to a dim green. Reeds and lilies, seen from above a lake, are never thinned.

### Water: FFT cascades fade by distance

Per pixel, each of the three shorter FFT cascades is weighed by the pixel's footprint on the water and skipped (with
its anisotropic taps) once the footprint spans a good part of its tile: far water samples one or two cascades where
a near pixel samples four. The vertex stage leaves out cascades the mesh can no longer resolve. Picture unchanged —
those slopes had already averaged to nothing. (Terrain already has chunked LOD: CDLOD with geomorphing.)

### Performance panel (☰ → Performance)

* **Reflections** on/off — the water's screen-space reflection march (the sky still reflects).
* **Refraction** on/off — the Snell-bent view ray to the bed and its terrain refinements.
* **FPS counter** — frame rate · frame ms · render scale, always over the picture (top left).
* **Auto resolution** — dynamic render scale: steps down while frames run long, back up when there is room, between
  55 % and the quality tier's own scale. A slow device trades pixels, never the world.
* **Plant detail distance** — one slider on every hand-over distance (trees, understory, grass, kelp); below 100 %
  the cheaper levels come nearer, above it the full plants reach farther. Planting radii never move.

Settings persist; nothing needs a reload.

## What the previous revision changed

### Triangles: far fewer, same picture

Every vegetation layer (trees, understory, grass, and the kelp / reeds / stones under fresh water) used to be drawn
whole — the full disc round the camera — in the main view and then again in every shadow cascade. Most of those
triangles were clipped after their vertex work was done.

`src/isle/vegetation/CellCull.js` now writes each layer's instance buffer cell by cell in *sector order* (by bearing
from the eye) and every pass draws only the runs of cells whose bounds meet **that pass's own frustum**:

| pass | drawn before | drawn now |
| --- | --- | --- |
| main view, landscape | 100 % of the disc | ~28–34 % |
| main view, portrait phone | 100 % | ~11–16 % |
| shadow cascade 0 (near, every frame) | every near caster | ~4 % of them |
| shadow cascade 1 (every 2nd frame) | every near caster | ~27 % |
| shadow cascade 2 (every 4th frame) | every near caster, full detail | far-LOD stand-ins (about 1/8 of the triangles) |

Nothing visible is dropped: a cell's bounds hold every instance at its largest scale, with its camera-facing leaf
cards and the widest sway the wind can give it. Densities, draw distances, LOD distances and capacities are untouched,
and the water is not involved at all.

Also: the ground is drawn *after* what stands on it (early depth rejection instead of shading hidden terrain), the HUD
only touches the DOM when something changed, and the always-visible controls no longer blur the canvas behind them.

The menu (☰) shows a live `triangles · draws / frame` read-out under **Quality**.

### Shadows: cheaper, cleaner

* Near cascade: contact-hardening filter in 5 depth loads + 8 bilinear comparisons (was 9 + 12 unfiltered loads), with
  a fixed dither — the old per-frame noise expected a temporal resolve this build does not have, and boiled.
* Other cascades and the water: a 3×3 tent filter in 4 bilinear comparisons (was 5 rotated taps): no noise.
* High tier shadow map 2048 → 1536.

### Water surface

* **Swamp algae** rewritten: an exact integer-lattice noise (the old `fract(sin(dot()))` hash broke into hard squares
  on phone GPUs), domain-warped mats that gather along the banks, clumpy feathered fringes, and every scale filtered
  by the pixel's footprint so distant water no longer shimmers into dashes. Covers roughly a quarter less water.
* **No clouds in water reflections** (`skyReflectionRadiance`); land and trees still reflect.

### Fresh water

* Kelp and weed blades are a clearer green-gold in lakes, rivers and wetlands, with more light through the blade.

### Interface

* Full-screen button in the top-right rail (key `F`); controls respect the safe area.
* The boat prompt ("board / take the helm / leave") is a small chip over the right-hand controls and the speed gauge a
  slim strip at the top, instead of a stack across the middle of the view.

## Checks that run without a GPU

```
node tools/test-cull-views.mjs        # culler vs the engine's own cameras: nothing in view is left undrawn
node tools/test-cull-flora.mjs        # flora buffers hold exactly what the original loop put there
node tools/test-cull-freshwater.mjs   # same for the freshwater growth
node tools/algae-preview.mjs out.png  # renders the algae pattern (exact port of the WGSL) for tuning
```
