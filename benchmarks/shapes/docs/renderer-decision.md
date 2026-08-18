# Which shape renderer to ship (#4984)

**Ship `custom-v2`.** It is the only approach that stays smooth and correct on a mid-range Android phone while morphing the real MD3 catalog.

Everyone else either drops to the teens on both threads, or reports a high UI FPS while the morph lags and glitches.

| | Skia | SVG | custom v1 | **custom-v2** |
|---|---|---|---|---|
| **Pick for Paper?** | No | No | No | **Yes** |
| Overlay JS \| UI FPS | 11 \| 12 | 15 \| 19 | 36 \| 59 | **55 \| 59** |
| What it looked like | Big lag | Big lag | Lag + wrong shapes | Smooth, correct |
| Mount catalog ×20 | 81 ms | 109 ms | 83 ms | **33 ms** |
| Mount catalog ×100 | 661 ms | 465 ms | 285 ms | **86 ms** |
| JS heap ×20 → ×100 | 12 → 20 MB | 20 → 28 MB | 24 → **72 MB** | **16 → 20 MB** |

Paper typically shows **1–5** morphing shapes (a FAB, a loader), not 100. Catalog ×20 on A12 is the stress that still looks like a busy screen. ×100 is a wall, not a product UI.

---

## How to read this

**Device:** Samsung A12 (`SM-A125F`), 60 Hz, **Release**, one approach per process.

**FPS** is the on-device overlay Szymon read while watching catalog morph — **JS** = `requestAnimationFrame` / 1 s, **UI** = Android Choreographer. That is the number that matched the picture.

Do **not** quote `metric: "frame"` in `results/android/new/*.json` or `results.json`. Those are a Reanimated UI-thread average (`useFrameCallback`). They stay ~60 while v1 is frozen, and Skia “recovers” from 28 to 57 fps when going ×20 → ×100. That clock is the UI thread ticking, not the shape drawing.

**Mount** and **JS heap** *are* from `results/android/new/` (isolated catalog, same device). Heap is Hermes `js_heapSize`, not process RSS. Fine for ranking “does v1 allocate a pile of JS strings”; not a RAM spec.

**Fairness variants** `skia-single` / `svg-single` (one canvas / one SVG tree for the whole grid) are out of the ship table. They are not how Paper would use those libraries. Overlay: svg-single = 15 \| 19 (same as SVG). skia-single was rejected on sight.

---

## Why v2

- **JS and UI stay together** (55 \| 59). The morph you see is the morph that is running.
- **Cheapest mount** at the counts that matter (33 ms @20, 86 ms @100).
- **Flat JS heap** (16 → 20 MB). Geometry lives in native C++ / `Path`, not in JS cubic arrays.
- **Public API is the one Paper wants:** `{ vertices, cornerRadii }` in, native rounding + morph. Matches AndroidX `RoundedPolygon` / the MD3 catalog.

v2 overlay above is **after** the A12 opts that stayed: aligned pair cache, morph capped at 32 cubics, Android prop slim (`[]` after a `shapeId` is warm). Before those opts the same overlay was 48 \| 54 — already the only smooth row.

---

## Why not the others

**Skia (11 \| 12).** Both threads dead on catalog morph. Mount ×100 is 661 ms. A Skia `Canvas` per icon is the wrong shape for “many small vectors.” `skia-single` (one canvas) is faster to mount (128 ms @100) but is not a Paper component model and was rejected visually.

**SVG (15 \| 19).** Same story: JS building `d` strings, both threads in the teens. Heap grows (20 → 28 MB) on path strings. svg-single does not save FPS (15 \| 19).

**custom v1 (36 \| 59).** This is the trap. UI Choreographer sits at 59 while the morph **lags and shows the wrong shape**. JS cubics + `pathData` + `rejectHighProgress` / pending pair: the UI thread keeps vsyncing, native does not apply the lerp. Heap 24 → 72 MB is the JS cubic arrays. Do not pick v1 because a FPS counter said 59.

---

## What we are not claiming

- These overlay FPS are **catalog morph on A12**, not iOS and not `simple` ↔ `complex`.
- July Xiaomi / iPhone-simulator rows in `results/RESULTS.md` are a different machine and mostly no catalog. Do not merge them into this table.
- JS heap ≠ RAM. Process PSS was never measured on this pass.
- Morph at 32 cubics is slightly more faceted than a 120-cubic lerp. Static catalog is unchanged. Acceptable on 48 dp icons; raise `morphPointCount` if a large hero morph looks cheap.

---

## If you only remember one line

**Paper ships the v2 Fabric view** (`ShapeView` + `ShapeGeometry.cpp`). Skia and SVG lose on A12. v1’s high UI FPS is a lie.
