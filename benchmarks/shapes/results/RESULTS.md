# Shapes benchmark results

Supports the [#4984](https://github.com/callstack/react-native-paper/issues/4984) (MD3 Expressive
shapes) decision on which native renderer to build on: `@shopify/react-native-skia` vs.
`react-native-svg` vs. a custom Fabric component (`react-native-paper-shape-view`) that draws
through the platform's own vector stack instead of bundling a graphics engine. See
`../packages/react-native-paper-shape-view/`, `../README.md`, and the API proposal in
`../docs/RFC-shapes-api.md`.

## A12 catalog overlay (Aug 2026) — ship decision

**Paper ships custom-v2.** Evidence is the operator overlay on **catalog morph**, Samsung A12
(`samsung SM-A125F`), Release — not the July `results.json` rows below, and not in-app
`metric: "frame"`. Narrative: [`../docs/renderer-decision.md`](../docs/renderer-decision.md).

**JS** = `requestAnimationFrame` / 1 s (`FpsCounter`). **UI** = Choreographer (`UiFpsCounter` /
`FpsModule`). Eyes in the last column.

| Approach | JS | UI | Eyes | Call |
|---|---|---|---|---|
| Skia | 11 | 12 | big lag | no |
| SVG | 15 | 19 | big lag | no |
| svg-single | 15 | 19 | same as SVG | no |
| skia-single | — | — | rejected earlier | out |
| custom v1 | 36 | 59 | lag + wrong morphs | no — UI 59 is a lie |
| custom-v2 (before opts) | 48 | 54 | smooth, no bugs | candidate |
| **custom-v2 (after opts)** | **55** | **59** | still smooth | **ship** |

v2 opts that landed: `alignedPairCache`, morph cap 32 cubics, Android slim (`[]` after a warm
`shapeId`; do not omit — Fabric keeps stale arrays) with `pathCache` **128**.

Mount and JS heap for the same isolated A12 runs are in `renderer-decision.md` (sourced from
`android/new/*.json`). Do not quote `metric: "frame"` from those files.

Paper UI is 1–5 icons (max ~20). Catalog ×20-ish on A12 at 55 | 59 is the gate that was run.
Catalog ×100 was never re-measured with this overlay.

## July 2026 archive (pre-catalog / pre-overlay)

The tables below are the **July Xiaomi + iPhone simulator** archive (`simple`/`complex`, mostly
no catalog). They are not the ship decision. Do not merge them into the A12 overlay table.

Numbers in this archive are derived from `results.json`. Don't hand-edit a table here without
updating that file.

## This snapshot

**813 records total**, all `buildMode: "release"`, RN 0.85.3. This is the **July 2026 archive**,
not the A12 overlay ship table. The July dataset is the
final 2026-07-30 pair of runs (`note: "post v2 geometry-cache fix"`), which for the first time in
this benchmark's history has **recorded device provenance on both platforms**:

| Dataset | Device | Records | Status |
|---|---|---|---|
| Android | **Xiaomi Mi A2 Lite, Android 10** (real hardware, mid-range, ~2018) | 108 | archive — pre-catalog / pre-overlay |
| iOS | **iPhone 17 Pro simulator, iOS 26**, Release build | 108 | archive — pre-catalog / pre-overlay |
| Android + iOS (earlier same-day) | same two devices, before the `custom-v2` cache fix | 216 | kept — used as the before/after and run-to-run spread reference |
| Android (earliest same-day) | Xiaomi Mi A2 Lite, Android 10 | 108 | kept as a third Android reproducibility point |
| Android / iOS (historical) | `"…simulator/device"` — provenance unknown | 216 | ⚠️ superseded, see below |
| Web mount/frame | Chrome, `expo export` production bundle | 54 | carried over (unaffected by every native fix below) |
| Web bundle size | esbuild + gzip, no device needed | 3 | carried over |

Having three Android runs and two iOS runs of the same code is what makes the run-to-run spread
visible, and it is **larger than expected** — see [Fix effect vs. noise](#fix-effect-vs-noise).

Coverage in each July dataset is complete: **6 approaches** (`skia` / `svg` / `custom` /
`custom-v2` / `skia-single` / `svg-single`) × 2 scenarios (`simple`/`complex`) × 3 counts
(1/20/100) × 3 metrics (mount/frame/memory).

### Why the historical native rows are superseded

Two real bugs were found and fixed immediately before these runs. Both sat in the measured path, and
one of them made the previous Android comparison **unfair rather than merely noisy**:

1. **`custom` (v1) was drawing at ⅓ scale on Android.** `RNPaperShapeView.kt`'s `onDraw` blits
   `pathData` coordinates straight onto a `Canvas` that is in *physical pixels*, but the benchmark
   screen built its cubics at the plain dp value (`48`) inside a `48dp` (= 144px at 3x) view. So
   every historical Android `custom` number measured a shape covering a ninth of the intended area —
   materially less rasterization work than `svg`/`skia`/`custom-v2`, which all drew full size. Those
   v1 Android numbers were flattering and are not comparable. Fixed by scaling geometry by
   `PixelRatio.get()` on Android (`ShapeScreenCustom.tsx`, and `ShapeViewV1.tsx` for the demos).
2. **The native path cache could return the wrong `Path`.** Both platforms keyed cached paths by a
   content hash and returned a hit **without comparing contents**. On Android this was not
   theoretical: `java.util.Arrays.hashCode(float[])` returns an *identical* hash for a path and its
   exactly-2×-scaled copy at both array lengths this component produces (960 and 640 floats),
   because doubling a normal float adds exactly `2^23` to its bit pattern and
   `2^23 · Σ₀⁹⁵⁹31^k ≡ 0 (mod 2^32)`. A shape resized 100dp→200dp therefore collided with its own
   smaller entry and rendered at the wrong scale. Fixed by verifying contents on a hit (Android) and
   by keying on the bytes themselves (iOS).

Neither fix changes what any *approach* fundamentally does, but both touch the mount path, so mixing
pre- and post-fix rows in one table would be misleading. The historical rows are kept in
`results.json` for audit only.

## Methodology & caveats — read before quoting any number

- **Release builds only.** Every row in this file is `buildMode: "release"`. Dev-build numbers carry
  Metro/`__DEV__`/Reanimated-logging overhead and must never appear here.
- **Mount latency is a layout-commit approximation**, not GPU paint time (RN has no cross-platform
  paint-complete callback). Each cell is a median over 20 remounts with the first 3 discarded as
  warm-up — but there is only **one such median per cell**, so there is no run-to-run spread inside a
  dataset. Where a second run exists (the two Android runs) it is used as a sanity check, and it
  agrees closely for every approach except `skia-single`/`svg-single` (see their section).
- **Frame timing** samples deltas via Reanimated's UI-thread `useFrameCallback` for 5s during a
  `simple ↔ complex` morph. Each (approach, count) cell has **two independent samples**, printed
  `A / B`: the suite records the morph once during the `simple` pass and again during the `complex`
  pass, so all `metric: "frame"` rows carry `scenario: "simple-to-complex-morph"`.
- **Memory is absolute Hermes heap and is NOT attributable to one approach.** `sampleMemory()`
  returns `js_heapSize` — total heap at sample time, not bytes retained by the mounted scenario.
  Each dataset is one continuous app session in file order
  (`skia → svg → custom → custom-v2 → skia-single → svg-single`), so any cell inherits heap from
  every approach before it. Read these tables as *within-block growth only*; never as "approach X
  uses N MB". Readings that *drop* as count rises are GC, not shrinkage.
- **60 fps is the ceiling.** Both devices are 60 Hz, so "60.00" means "no measurable drops", not
  headroom.
- **A simulator is not a phone.** The iOS dataset is a *simulator* running on Mac-class silicon; its
  absolute numbers are optimistic and its `skia` results in particular should not be read as iPhone
  behavior. The Android dataset is real, deliberately modest hardware. Cross-platform comparison of
  absolute values is therefore not meaningful here — compare *approaches within a platform*.

## Android — Xiaomi Mi A2 Lite (Android 10), real hardware

### Mount latency (median layout-commit, ms — lower is better)

| Scenario | Count | Skia | SVG | Custom (v1) | Custom v2 |
|---|---|---|---|---|---|
| simple | 1 | 27.18 | 29.03 | 24.25 | **22.54** |
| simple | 20 | 47.68 | 55.55 | **36.68** | 75.73 |
| simple | 100 | 140.29 | 216.25 | **79.95** | 273.30 |
| complex | 1 | 28.04 | 31.77 | 27.62 | **21.96** |
| complex | 20 | 43.39 | 56.44 | **44.85** | 81.00 |
| complex | 100 | 138.16 | 223.09 | **107.03** | 287.72 |

At **count 1** all four sit within ~7 ms of each other and `custom-v2` is nominally fastest — noise
territory, not a meaningful lead. The ordering that matters appears from count 20 onward:

- **`custom` (v1) is the clear winner at both count 20 and 100** (36.7/44.9 ms and 80.0/107.0 ms) —
  and this is now a *fair* win, measured with the ⅓-scale drawing bug fixed.
- **`custom-v2` is the slowest of all four from count 20 up** (75.7/81.0 ms at 20, 273.3/287.7 ms at
  100 — still ~2.7–3.4× v1 **after** the geometry-cache fix). Reproducible across three Android runs.
  See [Why `custom-v2` is slow to mount](#why-custom-v2-is-slow-to-mount) — the cause is **not**
  fully explained.
- `svg` degrades worst in relative terms between count 20 and 100 (~3.9×), and `skia` sits between.

### Animated frame timing (`simple ↔ complex` morph, avg FPS — higher is better)

| Count | Skia A/B | SVG A/B | Custom (v1) A/B | Custom v2 A/B |
|---|---|---|---|---|
| 1 | 60.00 / 59.99 | 60.00 / 59.99 | 59.99 / 59.99 | 60.00 / 60.00 |
| 20 | 26.04 / 25.69 | 33.09 / 33.34 | **60.00 / 60.00** | **60.00 / 60.01** |
| 100 | **5.00 / 14.58** | 21.48 / 21.42 | 56.03 / 55.64 | **59.99 / 59.90** |

This is the sharpest separation in the whole benchmark, and it runs **opposite** to the mount table:

- **`custom-v2` is the only approach that holds a pinned 60 fps at every count**, including 100
  concurrently morphing shapes. This is its native-driven morph path doing exactly what it was
  designed for: zero per-frame JS↔native traffic.
- **`custom` (v1) is close but not pinned** — 55.9/56.0 fps at count 100, a small but real dip,
  consistent with its per-frame `progress` prop write across 100 views.
- **`skia` collapses** to 4.4–14.9 fps at count 100 — visibly broken animation, already degraded at
  count 20 (~26 fps).
- **`svg` is also unusable at scale** (21–27 fps at count 100), degraded from count 20 (~33 fps).

### Memory (Hermes JS heap, MB — cumulative within one session)

| Scenario | Count | Skia | SVG | Custom (v1) | Custom v2 |
|---|---|---|---|---|---|
| simple | 1 | 8 | 16 | 68 | 68 |
| simple | 20 | 12 | 20 | 68 | 68 |
| simple | 100 | 8 | 52 | 68 | 60 |
| complex | 1 | 12 | 52 | 68 | 60 |
| complex | 20 | 12 | 60 | 68 | 56 |
| complex | 100 | 12 | 68 | 68 | 44 |

Within-block growth (first → last reading of each approach's own contiguous block):

| Skia | SVG | Custom (v1) | Custom v2 |
|---|---|---|---|
| 8 → 12 MB (**+4**) | 16 → 68 MB (**+52**) | 68 → 68 MB (+0) | 68 → 44 MB (−24, GC) |

`skia` is flat — its geometry lives in native `SkPath`s off the JS heap. `svg` grows the most by a
wide margin (+52 MB), consistent with its JS-side SVG-DOM and per-frame `d`-string rebuilding. By
the time the two `custom` blocks run the heap already sits at ~68 MB, so their own measured growth is
compressed by that ceiling — **do not read `custom-v2`'s −24 MB as reclaiming memory**; it is GC on
top of an inherited high-water mark. Per-approach absolute footprints need one fresh app session per
approach (or a native-memory sampler); this harness does not provide them.

## iOS — iPhone 17 Pro simulator (iOS 26, Release)

### Mount latency (ms)

| Scenario | Count | Skia | SVG | Custom (v1) | Custom v2 |
|---|---|---|---|---|---|
| simple | 1 | 5.37 | **1.93** | 4.72 | 4.71 |
| simple | 20 | 6.20 | 5.61 | **4.51** | 10.66 |
| simple | 100 | **188.74** | 16.20 | **9.16** | 31.43 |
| complex | 1 | 2.95 | 4.07 | 4.75 | **1.97** |
| complex | 20 | 6.36 | 6.42 | 7.01 | 10.76 |
| complex | 100 | **184.34** | 14.87 | **8.42** | 31.85 |

- **The `skia` iOS mount cliff is real and reproducible**: ~6 ms at count 20 explodes to 184–189 ms
  at count 100 — a ~30× step with no counterpart on any other approach. Three separate iOS runs show
  it (191.6/210.2, 196.0/200.4, 188.7/184.3), including one on different, unknown hardware, so it is
  a property of the approach rather than the machine. `skia-single` does not reproduce it, which
  localizes the fault to **per-instance `<Canvas>`/surface setup**, not Skia's rendering.
- **`custom` (v1) is again fastest at count 100** (9.16 / 8.42 ms).
- **`custom-v2` is again ~3.4–3.8× slower than v1 at count 100** (31.43 / 31.85 ms) and ~2× slower at
  count 20 — the same ordering as Android, and it persists after the geometry-cache fix.

### Animated frame timing (A/B, FPS)

| Count | Skia A/B | SVG A/B | Custom (v1) A/B | Custom v2 A/B |
|---|---|---|---|---|
| 1 | 60.00 / 60.00 | 60.00 / 60.00 | 60.00 / 60.00 | 60.00 / 60.00 |
| 20 | 60.00 / 60.00 | 60.00 / 60.00 | 60.00 / 60.00 | 60.00 / 60.00 |
| 100 | **25.49 / 25.78** | 58.90 / 58.68 | **60.00 / 60.00** | **60.00 / 60.00** |

Both `custom` variants hold a pinned 60 fps at every count — on iOS there is **no morph difference
between v1 and v2 at all**. `skia` drops to ~25 fps at count 100, reproduced across both provenance-
recorded iOS runs (24.87/26.28 then 25.49/25.78); the historical dataset reported ~60 fps in this
cell, so it is the one place the datasets disagree materially, and the two fresh runs agree with each
other and are directionally consistent with Android. `svg` shows a mild dip (~58.8 fps).

### Memory (Hermes JS heap, MB — cumulative within one session)

| Scenario | Count | Skia | SVG | Custom (v1) | Custom v2 |
|---|---|---|---|---|---|
| simple | 1 | 12 | 20 | 76 | 68 |
| simple | 20 | 12 | 36 | 76 | 60 |
| simple | 100 | 16 | 80 | 72 | 44 |
| complex | 1 | 16 | 80 | 72 | 44 |
| complex | 20 | 16 | 80 | 72 | 44 |
| complex | 100 | 12 | 76 | 68 | 48 |

| Skia | SVG | Custom (v1) | Custom v2 |
|---|---|---|---|
| 12 → 12 MB (**+0**) | 20 → 76 MB (**+56**) | 76 → 68 MB (−8, GC) | 68 → 48 MB (−20, GC) |

Same pattern as Android: `skia` flat, `svg` by far the largest grower (+56 MB), and both `custom`
blocks running against an inherited ceiling with GC making their own deltas negative. Note the
absolute readings differ substantially from the pre-fix iOS run (e.g. `custom` 124→76 MB at the same
cell) purely because GC timing shifted — further evidence these absolute values are not per-approach
footprints.

## Why `custom-v2` is slow to mount

**Status: partially explained. One contributing cause was found, fixed, measured — and it accounted
for well under a fifth of the gap. The rest is unexplained.**

`custom-v2` is the slowest approach from count 20 upward on **both** platforms while simultaneously
being the *only* one with pinned-60 fps morphing everywhere. That combination looked contradictory,
so it was traced in native code rather than guessed at.

**What was found.** `custom-v2`'s whole premise is that JS mints a stable `shapeId` (e.g.
`shape:0@144`) so native can skip rebuilding identical geometry for `count` identical shapes. But
both platforms called the expensive C++ corner-rounding **unconditionally, per view, per commit**,
and consulted the cache only *afterwards*, with the already-computed result — so the cache saved
`Path`/`CGPath` construction (the cheap half) but never the geometry computation it exists to
amortize. At count 100 that was 100 redundant JNI/C++ builds producing byte-identical output.

**The fix** (now applied, in `getOrBuildPath`/`pathForShapeId` on Android and
`cachedPathForShapeId:` on iOS): look the cache up by `shapeId` *first*, and build geometry only on a
miss. This is safe only for a caller-supplied `shapeId`, because it already encodes shape identity
*and* size, so equal ids imply equal geometry by construction — a content hash carries no such
guarantee (see the collision described earlier).

**What it bought — measured, not assumed:**

| Cell | Before fix | After fix | Δ |
|---|---|---|---|
| Android `custom-v2` simple/100 | 297.16 ms | 273.30 ms | −8.0% |
| Android `custom-v2` complex/100 | 301.89 ms | 287.72 ms | −4.7% |
| iOS `custom-v2` simple/100 | 35.23 ms | 31.43 ms | −10.8% |
| iOS `custom-v2` complex/100 | 34.71 ms | 31.85 ms | −8.2% |

**The gap did not close.** `custom-v2` is still **2.7–3.8× slower than v1** at count 100 on every
platform/scenario cell (273.3 vs 80.0, 287.7 vs 107.0, 31.4 vs 9.2, 31.9 vs 8.4). So eliminating 99
of 100 redundant geometry builds removed only a small slice of the cost, which means **the redundant
build was never the dominant term** — the original diagnosis was a real bug but the wrong
explanation for the magnitude.

Remaining suspects, none yet measured:

- **Per-view prop volume.** v2 delivers up to nine separate props per view (`shapeId`, `vertices`,
  `cornerRadii`, `shapeSize`, three `morphTo*`, `morphPointCount`, `morphDurationMs`) against v1's
  two or three. Each is a separate Fabric setter call, and each array prop is a `std::vector<Float>`
  copied on every shadow-node clone.
- **Android's deferred-commit `post {}`.** `scheduleV2Update()` enqueues a Runnable per view per
  commit to coalesce the setter storm. At count 100 that is 100 Runnables through the main looper.
- **`ReadableArray` → `FloatArray` conversion** per array prop per view in the Android ViewManager.

Any of these would scale with `count` while being invisible at count 1, which matches the shape of
the data. Profiling this properly (Systrace/Instruments on the mount path) is the outstanding work —
see `RFC-shapes-api.md` §6.

## Fix effect vs. noise

Having three Android runs and two iOS runs of the same code makes the single-sample spread visible,
and it is large enough to matter when interpreting the table above. Change in **untouched**
approaches at count 100, between the two provenance-recorded runs:

| Cell | Change |
|---|---|
| Android `skia` simple / complex | −0.2% / −1.3% |
| Android `svg` simple / complex | +2.4% / −1.0% |
| Android `custom` simple / complex | −2.0% / −5.2% |
| iOS `skia` simple / complex | −3.7% / **−8.0%** |
| iOS `svg` simple / complex | +1.9% / **+10.2%** |
| iOS `custom` simple / complex | **−24.7%** / **−15.7%** |

Read against that: the Android `custom-v2` improvement (−8.0% / −4.7%) is larger than Android's own
noise band (±2.4% for `skia`/`svg`) and is plausibly a real effect. The iOS improvement
(−10.8% / −8.2%) sits **well inside** iOS's noise band, where an untouched approach moved −24.7% — so
on iOS the fix's effect is **not distinguishable from run-to-run variance** at all.

The broader lesson for this document: **single-sample cells on iOS can move by 10–25% between runs of
identical code.** Only differences much larger than that — the ~3× v1/v2 mount gap, `skia`'s ~30×
cliff, `skia`'s morph collapse — should be treated as signal.

## Single-canvas variants (`skia-single` / `svg-single`) — reference only

These render every shape through one shared canvas/instance instead of one per shape. **They are not
shippable candidates** — real usage needs independently styled and independently morphing shapes,
which a single shared canvas doesn't support cleanly. They exist to separate *architectural*
per-instance overhead from cost inherent to the rendering engine.

### Android (Mi A2 Lite)

| Scenario | Count | Skia-single mount | SVG-single mount |
|---|---|---|---|
| simple | 1 | 64.64 | 29.22 |
| simple | 20 | 74.64 | 62.88 |
| simple | 100 | 89.41 | 170.37 |
| complex | 1 | 64.30 | 32.08 |
| complex | 20 | 76.80 | 52.78 |
| complex | 100 | 118.54 | 175.60 |

| Count | Skia-single A/B | SVG-single A/B |
|---|---|---|
| 1 | 60.00 / 60.00 | 60.00 / 60.00 |
| 20 | 60.00 / 60.00 | 34.41 / 34.42 |
| 100 | **40.77 / 40.02** | **3.88 / 13.58** |

⚠️ **The Android `skia-single` mount numbers are the least trustworthy in this document.** Across
three Android runs the same cell swings enormously (simple/1: 25.78 / 72.26 / 64.64 ms; complex/20:
23.88 / 80.78 / 76.80 ms) with no monotonic relationship to count. Treat them as noise-dominated; do
not draw conclusions from individual cells. `svg-single`'s mount numbers are better behaved
(monotonic in count, ~±13% between runs).

The frame numbers are far more stable and more interesting: `skia-single` at count 100 holds
40.0–40.8 fps (39.80/40.22 in the prior run) where per-instance `skia` collapses to 5.0–14.6 — a
~3–8× improvement from consolidation alone, confirming most of `skia`'s Android animation problem is
per-instance overhead. `svg-single` reproduces the very low outlier (3.88 fps, vs 3.80 previously) in
*both* runs, so unlike its mount numbers that collapse looks real.

### iOS (iPhone 17 Pro simulator)

| Scenario | Count | Skia-single mount | SVG-single mount |
|---|---|---|---|
| simple | 1 | 8.86 | 3.70 |
| simple | 20 | 8.41 | 5.56 |
| simple | 100 | **15.35** | 15.60 |
| complex | 1 | 8.18 | 2.07 |
| complex | 20 | 10.05 | 5.64 |
| complex | 100 | **12.58** | 13.63 |

| Count | Skia-single A/B | SVG-single A/B |
|---|---|---|
| 1 | 60.00 / 60.00 | 60.00 / 60.00 |
| 20 | 60.00 / 60.00 | 60.00 / 60.00 |
| 100 | **60.00 / 60.00** | 58.98 / 59.20 |

This is the decisive comparison for Skia: **`skia-single` mounts 100 shapes in 12.6–15.4 ms where
per-instance `skia` needs 184–189 ms — a ~13× difference on the same engine, same device, same
frame** — and it holds a pinned 60 fps where `skia` drops to ~25. Reproduced across both
provenance-recorded iOS runs. Skia's problems in this benchmark are per-`<Canvas>` setup, not Skia.

Memory for both variants (cumulative, later in the same session):

| Platform | Skia-single | SVG-single |
|---|---|---|
| Android | 16 → 24 MB (+8) | 28 → 40 MB (+12) |
| iOS | 24 → 28 MB (+4) | 32 → 52 MB (+20) |

## Web — mount / frame (carried over)

Unaffected by the two native fixes above (neither touches the web path), so these rows are carried
forward unchanged. Measured in Chrome against a production `expo export` bundle. Only **3 of 6
approaches** are wired up on web (`svg` / `custom` / `svg-single` — see `App.tsx`'s `APPROACHES`);
`skia` is native-only by design here and `custom-v2` has no web renderer.

| Scenario | Count | SVG | Custom (v1) | SVG-single |
|---|---|---|---|---|
| simple | 1 | 3 | 3 | 4 |
| simple | 20 | 7 | 6 | 7 |
| simple | 100 | 10 | 7 | 11 |
| complex | 1 | 3 | 2 | 4 |
| complex | 20 | 7 | 6 | 6 |
| complex | 100 | 10 | 7 | 13 |

Frame timing is a flat ~60 fps (60.01–60.05) in **every** cell for all three, including count 100 —
none of the Android/iOS frame collapse has a web counterpart. Note web frame timing uses
`requestAnimationFrame`, not the Reanimated UI-thread callback, so it is not strictly the same
instrument as the native numbers.

Web is the fastest target measured at every count (single-digit ms mounts), and `custom` v1's
Canvas2D fallback edges out `svg` at scale — the same direction as native.

## Web bundle size (gzip, minified — `yarn bundles`)

| Entry | Gzip | vs. baseline |
|---|---|---|
| `baseline` (no shape library) | 60,900 B | — |
| `svg` | 95,885 B | +34,985 B |
| `skia` | 99,703 B | +38,803 B |

No `custom`/`custom-v2` entry exists: a Fabric component ships no web bundle payload of its own (see
`bundles/esbuild.config.mjs`). `svg` costs ~3.7 KB less gzip than `skia` on the same baseline.

## Summary

| | Mount @20 (Android / iOS) | Mount @100 (Android / iOS) | Morph @100 (Android / iOS) | JS heap | Verdict |
|---|---|---|---|---|---|
| **`custom` (v1)** | **36.7 / 4.5 ms** — best | **80.0 / 9.2 ms** — best | 56.0 fps / **60 fps** | +0 / −8 MB | Fastest to mount at every count ≥20 |
| **`custom-v2`** | 75.7 / 10.7 ms — worst | 273.3 / 31.4 ms — worst | **60.0 / 60 fps** | +0 / −20 MB (GC) | Best Android morph; ~3× mount cost is **unexplained** |
| `skia` | 47.7 / 6.2 ms | 140.3 / 188.7 ms | **5.0–14.6 / 25.5 fps** — worst | **+4 / +0 MB** — best | Per-instance `<Canvas>` doesn't scale |
| `svg` | 55.6 / 5.6 ms | 216.3 / 16.2 ms | 21.4 / 58.8 fps | **+52 / +56 MB** — worst | Middling; heaviest on heap |

1. **The two `custom` variants are the only viable candidates.** Both avoid every cliff on both
   platforms and both beat `skia`/`svg` on morph smoothness, the metric that matters most for shapes
   used as animated component backgrounds.
2. **`custom` (v1) now has the stronger overall case.** It is fastest to mount at every count from 20
   up, on both platforms, by ~2× at count 20 and ~3× at count 100. Its only deficit is an Android
   morph dip at count 100 (56.0 vs 60.0 fps) — small, understood (a `progress` prop write per view
   per frame), and absent on iOS, where the two variants are identical at 60 fps.
3. **`custom-v2`'s mount cost survived its fix and is no longer explained.** Skipping 99 of 100
   redundant geometry builds bought only 5–8% on Android and nothing distinguishable from noise on
   iOS; the gap stayed at 2.7–3.8×. See
   [Why `custom-v2` is slow to mount](#why-custom-v2-is-slow-to-mount). Its architectural argument
   (zero per-frame JS↔native traffic) is intact and still shows up in the Android count-100 morph
   cell — but it is now paying an unexplained ~3× mount penalty for a 4 fps advantage at a count real
   UI is unlikely to hit.
4. **`skia` is disqualified as a per-instance design, not as an engine.** `skia-single` mounts ~13×
   faster and animates 60 fps where `skia` collapses. Any Skia-based shape system must be
   single-canvas.
5. **`svg` is the heaviest on JS heap by a wide margin** (+52 MB Android / +56 MB iOS) and drops to
   ~21 fps at count 100 on Android.
6. **Web is comfortable everywhere it was measured**, and `custom` v1's Canvas2D fallback is the
   fastest of the three approaches available there.
7. **Confidence.** One mount/memory sample per cell (two for frame), 60 Hz ceilings, and — now
   measurable from repeat runs — **10–25% single-cell run-to-run variance on iOS** (see
   [Fix effect vs. noise](#fix-effect-vs-noise)). Only much-larger-than-that differences are signal:
   the ~3× v1/v2 mount gap, `skia`'s ~30× iOS cliff, `skia`'s morph collapse. The Android
   `skia-single` mount numbers explicitly fail that bar and are flagged in place.

## Not measured / known gaps

- **`skia` / `custom-v2` / `skia-single` on web** — not wired into the web suite (`App.tsx`'s
  `APPROACHES`); `custom-v2` additionally has no web renderer at all, only an inert `View` stub.
- **Web memory** — every web `metric: "memory"` row is `value: null`, `source: "unsupported"`; the
  Hermes instrumented-stats path has no browser equivalent here.
- **Real iOS hardware** — the iOS dataset is a simulator on Mac silicon. Its `skia` count-100
  numbers in particular deserve re-measurement on a device before being quoted as iPhone behavior.
- **Per-approach absolute memory** — needs one fresh session per approach, or a native-memory
  sampler; the current numbers are cumulative per session.
- **Run-to-run spread** — Android has three runs and iOS two, which is enough to see that iOS cells
  can move 10–25% between identical runs. Still no proper per-cell distribution: the harness records
  one median per cell, so this is an eyeball estimate from repeats, not a measured variance.
- **Why `custom-v2` costs ~3× to mount is still open.** The one identified cause was fixed and
  measured (5–8% on Android, noise-level on iOS); the remaining bulk is unattributed. Suspects listed
  in [that section](#why-custom-v2-is-slow-to-mount) need a real profiler, not another guess.
