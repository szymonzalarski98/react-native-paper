# Shapes benchmark results

Supports the [#4984](https://github.com/callstack/react-native-paper/issues/4984) (MD3 Expressive
shapes) decision on which native renderer to build on: `@shopify/react-native-skia` vs.
`react-native-svg` vs. a custom Fabric component (`react-native-paper-shape-view`) that draws
through the platform's own vector stack instead of bundling a graphics engine. See
`../packages/react-native-paper-shape-view/`, `../README.md`, and the API proposal in
`../docs/RFC-shapes-api.md`.

Numbers below are derived from `results.json` (the append-only source of truth). Don't hand-edit a
table here without updating that file.

## This snapshot

**597 records total**, all `buildMode: "release"`, RN 0.85.3. The **authoritative dataset is the
2026-07-30 12:39–14:47 UTC pair of runs**, which for the first time in this benchmark's history has
**recorded device provenance on both platforms**:

| Dataset | Device | Records | Status |
|---|---|---|---|
| Android | **Xiaomi Mi A2 Lite, Android 10** (real hardware, mid-range, ~2018) | 108 | ✅ authoritative |
| iOS | **iPhone 17 Pro simulator, iOS 26**, Release build | 108 | ✅ authoritative |
| Android (earlier same-day run) | Xiaomi Mi A2 Lite, Android 10 | 108 | kept as a reproducibility check |
| Android (historical) | `"android simulator/device"` — provenance unknown | 108 | ⚠️ superseded, see below |
| iOS (historical) | `"ios simulator/device"` — provenance unknown | 108 | ⚠️ superseded, see below |
| Web mount/frame | Chrome, `expo export` production bundle | 54 | carried over (unaffected by the fixes below) |
| Web bundle size | esbuild + gzip, no device needed | 3 | carried over |

Coverage in each authoritative dataset is complete: **6 approaches** (`skia` / `svg` / `custom` /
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
| simple | 1 | 33.54 | 28.05 | 25.63 | **22.38** |
| simple | 20 | 44.14 | 59.51 | **34.39** | 71.71 |
| simple | 100 | 140.55 | 211.26 | **81.60** | 297.16 |
| complex | 1 | 31.85 | 29.31 | 29.43 | **24.25** |
| complex | 20 | 41.65 | 60.19 | **44.71** | 84.22 |
| complex | 100 | 140.02 | 225.24 | **112.94** | 301.89 |

At **count 1** all four are within ~11 ms of each other and `custom-v2` is nominally fastest — that
is single-sample noise territory, not a meaningful lead. The ordering that matters appears at scale:

- **`custom` (v1) is the clear winner at count 100** (81.60 / 112.94 ms) — and this is now a *fair*
  win, measured with the ⅓-scale drawing bug fixed.
- **`custom-v2` is the slowest of all four at count 100** (297.16 / 301.89 ms), ~3.6× v1. Both
  Android runs agree (295.14 / 361.76 ms in the earlier one), so this is reproducible, not noise.
  The cause is identified and fixable — see [Why `custom-v2` is slow to mount](#why-custom-v2-is-slow-to-mount).
- `svg` degrades worst in relative terms between count 20 and 100 (~3.5×), and `skia` sits between.

### Animated frame timing (`simple ↔ complex` morph, avg FPS — higher is better)

| Count | Skia A/B | SVG A/B | Custom (v1) A/B | Custom v2 A/B |
|---|---|---|---|---|
| 1 | 59.99 / 60.00 | 59.99 / 59.99 | 60.00 / 60.00 | 60.00 / 60.00 |
| 20 | 26.41 / 26.30 | 32.62 / 33.13 | **60.00 / 60.00** | **60.00 / 59.90** |
| 100 | **4.43 / 14.92** | 26.81 / 21.49 | 55.90 / 56.03 | **59.90 / 59.99** |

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
| simple | 1 | 12 | 16 | 84 | 104 |
| simple | 20 | 8 | 20 | 88 | 104 |
| simple | 100 | 12 | 40 | 92 | 100 |
| complex | 1 | 12 | 44 | 96 | 100 |
| complex | 20 | 8 | 52 | 100 | 100 |
| complex | 100 | 12 | 80 | 104 | 92 |

Within-block growth (first → last reading of each approach's own contiguous block):

| Skia | SVG | Custom (v1) | Custom v2 |
|---|---|---|---|
| 12 → 12 MB (**+0**) | 16 → 80 MB (**+64**) | 84 → 104 MB (+20) | 104 → 92 MB (−12, GC) |

`skia` is flat — its geometry lives in native `SkPath`s off the JS heap. `svg` grows the most by a
wide margin (+64 MB), consistent with its JS-side SVG-DOM and per-frame `d`-string rebuilding. By
the time the two `custom` blocks run, the heap is already ~84–104 MB, so their own measured growth
is compressed by that ceiling — **do not read `custom-v2`'s −12 MB as reclaiming memory**; it is GC
noise on top of an inherited high-water mark. Per-approach absolute footprints need one fresh app
session per approach (or a native-memory sampler); this harness does not provide them.

## iOS — iPhone 17 Pro simulator (iOS 26, Release)

### Mount latency (ms)

| Scenario | Count | Skia | SVG | Custom (v1) | Custom v2 |
|---|---|---|---|---|---|
| simple | 1 | 4.47 | **1.99** | 4.81 | 5.28 |
| simple | 20 | 6.22 | 6.37 | **3.84** | 11.96 |
| simple | 100 | **195.99** | 15.89 | **12.17** | 35.23 |
| complex | 1 | 2.92 | 2.82 | 4.37 | 3.12 |
| complex | 20 | 6.11 | 6.06 | 6.85 | 12.32 |
| complex | 100 | **200.44** | 13.50 | **9.99** | 34.71 |

- **The `skia` iOS mount cliff is real and reproducible**: ~6 ms at count 20 explodes to 196–200 ms
  at count 100 — a ~32× step with no counterpart on any other approach. The historical dataset showed
  the same cliff (191.64 / 210.17 ms) on different, unknown hardware, so this is a property of the
  approach, not the machine. `skia-single` does not reproduce it (see below), which localizes the
  fault to **per-instance `<Canvas>`/surface setup**, not Skia's rendering.
- **`custom` (v1) is again fastest at count 100** (12.17 / 9.99 ms).
- **`custom-v2` is again ~3× slower than v1 at count 100** (35.23 / 34.71 ms) — the same ordering as
  Android, from the same cause. It is the second-worst approach at that count on both platforms.

### Animated frame timing (A/B, FPS)

| Count | Skia A/B | SVG A/B | Custom (v1) A/B | Custom v2 A/B |
|---|---|---|---|---|
| 1 | 60.00 / 60.00 | 60.00 / 60.00 | 60.00 / 60.00 | 60.00 / 60.00 |
| 20 | 60.00 / 60.00 | 59.90 / 60.00 | 60.00 / 60.00 | 60.00 / 60.00 |
| 100 | **24.87 / 26.28** | 58.66 / 58.80 | **60.00 / 60.00** | **60.00 / 60.00** |

Both `custom` variants hold a pinned 60 fps at every count. `skia` drops to ~25 fps at count 100 —
note the historical iOS dataset reported ~60 fps in this cell, so this is the one place where the
two iOS datasets disagree materially; the fresh run has recorded provenance and the collapse is
directionally consistent with Android, so it is the number reported here. `svg` shows a mild dip
(~58.7 fps).

### Memory (Hermes JS heap, MB — cumulative within one session)

| Scenario | Count | Skia | SVG | Custom (v1) | Custom v2 |
|---|---|---|---|---|---|
| simple | 1 | 12 | 24 | 124 | 152 |
| simple | 20 | 12 | 36 | 128 | 152 |
| simple | 100 | 12 | 76 | 140 | 148 |
| complex | 1 | 20 | 76 | 144 | 148 |
| complex | 20 | 16 | 76 | 148 | 144 |
| complex | 100 | 16 | 116 | 152 | 132 |

| Skia | SVG | Custom (v1) | Custom v2 |
|---|---|---|---|
| 12 → 16 MB (+4) | 24 → 116 MB (**+92**) | 124 → 152 MB (+28) | 152 → 132 MB (−20, GC) |

Same pattern as Android: `skia` flat, `svg` by far the largest grower (+92 MB), and both `custom`
blocks running against an inherited ceiling.

## Why `custom-v2` is slow to mount

`custom-v2` is slowest at count 100 on **both** platforms while simultaneously being the *only*
approach with pinned-60 fps morphing everywhere. That combination looked contradictory, so it was
traced in the native code rather than guessed at — and it is an implementation bug, not a property
of the design:

`custom-v2`'s whole premise is that JS mints a stable `shapeId` (e.g. `shape:0@144`) so native can
skip rebuilding identical geometry for `count` identical shapes. But both platforms call the
expensive C++ corner-rounding **unconditionally, per view, per commit**, and only *then* consult the
cache with the already-computed result:

```kotlin
// RNPaperShapeView.kt — Android, static v2 path
val key = shapeId ?: fallbackKey(verts, radii, size)
val cubics = NativeShapeGeometry.buildRoundedPolygon(...)  // ← always runs, per view
staticPath = getOrBuildPath(key, cubics)                   // ← cache consulted too late
```

```objc
// RNPaperShapeView.mm — iOS, same shape of bug
auto cubicsDouble = papershapeview::buildRoundedPolygon(points, radii, size);  // ← always runs
_shapeLayer.path = [[RNPaperShapePathCache shared] pathForKey:key cubics:cubics];
```

So the cache saves only `Path`/`CGPath` *construction*, never the geometry computation it exists to
amortize. At count 100 that is 100 redundant JNI/C++ builds producing byte-identical output — which
matches the observed ~3–3.6× penalty against v1 at count 100 and its absence at count 1.

**This is fixable without touching the prop contract**: look the cache up by `shapeId` *first* and
only build geometry on a miss. It was left unfixed in this snapshot deliberately, so the numbers
above measure the code as it actually stands rather than an unmeasured change. `RFC-shapes-api.md`
treats this as a prerequisite, not an open mystery.

## Single-canvas variants (`skia-single` / `svg-single`) — reference only

These render every shape through one shared canvas/instance instead of one per shape. **They are not
shippable candidates** — real usage needs independently styled and independently morphing shapes,
which a single shared canvas doesn't support cleanly. They exist to separate *architectural*
per-instance overhead from cost inherent to the rendering engine.

### Android (Mi A2 Lite)

| Scenario | Count | Skia-single mount | SVG-single mount |
|---|---|---|---|
| simple | 1 | 72.26 | 30.85 |
| simple | 20 | 29.03 | 63.68 |
| simple | 100 | 95.29 | 180.54 |
| complex | 1 | 58.53 | 38.28 |
| complex | 20 | 80.78 | 46.69 |
| complex | 100 | 64.28 | 195.01 |

| Count | Skia-single A/B | SVG-single A/B |
|---|---|---|
| 1 | 59.99 / 59.90 | 60.00 / 60.00 |
| 20 | 60.00 / 59.90 | 33.66 / 34.71 |
| 100 | **39.80 / 40.22** | **3.80 / 13.90** |

⚠️ **The Android single-canvas mount numbers are the least trustworthy in this document.** They
disagree wildly between the two Android runs (`skia-single` simple/1: 25.78 vs 72.26 ms;
complex/20: 23.88 vs 80.78 ms) with no monotonic relationship to count. Treat them as
noise-dominated and do not draw conclusions from individual cells.

The frame numbers are more stable and more interesting: `skia-single` at count 100 holds 39.8–40.2
fps where per-instance `skia` collapses to 4.4–14.9 — a ~3–9× improvement from consolidation alone,
confirming most of `skia`'s Android animation problem is per-instance overhead. `svg-single`
reproduces a very low outlier (3.80 fps) in *both* runs, so unlike its mount numbers that collapse
looks real.

### iOS (iPhone 17 Pro simulator)

| Scenario | Count | Skia-single mount | SVG-single mount |
|---|---|---|---|
| simple | 1 | 10.86 | 4.07 |
| simple | 20 | 9.67 | 5.82 |
| simple | 100 | **15.66** | 11.65 |
| complex | 1 | 9.64 | 3.77 |
| complex | 20 | 8.81 | 5.54 |
| complex | 100 | **15.28** | 11.83 |

| Count | Skia-single A/B | SVG-single A/B |
|---|---|---|
| 1 | 60.00 / 60.00 | 60.00 / 60.00 |
| 20 | 60.00 / 60.00 | 59.90 / 60.00 |
| 100 | **60.00 / 60.00** | 58.68 / 58.65 |

This is the decisive comparison for Skia: **`skia-single` mounts 100 shapes in 15.3–15.7 ms where
per-instance `skia` needs 196–200 ms — a ~13× difference on the same engine, same device, same
frame** — and it holds a pinned 60 fps where `skia` drops to ~25. Skia's problems in this benchmark
are per-`<Canvas>` setup, not Skia.

Memory for both variants (cumulative, later in the same session):

| Platform | Skia-single | SVG-single |
|---|---|---|
| Android | 48 → 20 MB (−28, GC) | 28 → 60 MB (+32) |
| iOS | 84 → 28 MB (−56, GC) | 32 → 52 MB (+20) |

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

| | Mount @100 (Android / iOS) | Morph @100 | JS heap growth | Verdict |
|---|---|---|---|---|
| **`custom` (v1)** | **81.6 / 12.2 ms** — best | 55.9 fps / 60 fps | +20 / +28 MB | Fastest to mount; slight Android morph dip |
| **`custom-v2`** | 297.2 / 35.2 ms — worst | **59.9 fps / 60 fps** — best | +20 / +28 MB (GC-masked) | Best morph; mount cost is a *fixable bug* |
| `skia` | 140.6 / 196.0 ms | **4.4–14.9 / 24.9 fps** — worst | **+0 / +4 MB** — best | Per-instance `<Canvas>` doesn't scale |
| `svg` | 211.3 / 15.9 ms | 21.5–26.8 / 58.7 fps | **+64 / +92 MB** — worst | Middling; heaviest on heap |

1. **The two `custom` variants are the only viable candidates.** Both beat `skia` and `svg` on the
   metric that matters most for a shape system used as component backgrounds — morph smoothness at
   realistic on-screen counts — and neither shows a cliff on either platform.
2. **They split the two metrics between them, and the split is not symmetric.** `custom-v2` wins
   morphing (the only pinned 60 fps everywhere) and loses mounting by ~3×; but its mount deficit is a
   located, fixable redundant-geometry-build bug, whereas v1's morph dip is inherent to writing a
   `progress` prop per view per frame. **The fixable weakness is on the v2 side.**
3. **`skia` is disqualified as a per-instance design, not as an engine.** `skia-single` mounts ~13×
   faster and animates 60 fps where `skia` collapses. Any Skia-based shape system must be
   single-canvas.
4. **`svg` is the heaviest on JS heap by a wide margin** (+64 MB Android / +92 MB iOS) and drops to
   21–27 fps at count 100 on Android.
5. **Web is comfortable everywhere it was measured**, and `custom` v1's Canvas2D fallback is the
   fastest of the three approaches available there.
6. **Confidence.** One mount/memory sample per cell (two for frame) and 60 Hz ceilings mean small
   gaps are not signal. The load-bearing conclusions above are the ones that are large
   (≥3×), reproduced across two runs, and/or consistent across both platforms. The Android
   single-canvas mount numbers explicitly fail that bar and are flagged in place.

## Not measured / known gaps

- **`skia` / `custom-v2` / `skia-single` on web** — not wired into the web suite (`App.tsx`'s
  `APPROACHES`); `custom-v2` additionally has no web renderer at all, only an inert `View` stub.
- **Web memory** — every web `metric: "memory"` row is `value: null`, `source: "unsupported"`; the
  Hermes instrumented-stats path has no browser equivalent here.
- **Real iOS hardware** — the iOS dataset is a simulator on Mac silicon. Its `skia` count-100
  numbers in particular deserve re-measurement on a device before being quoted as iPhone behavior.
- **Per-approach absolute memory** — needs one fresh session per approach, or a native-memory
  sampler; the current numbers are cumulative per session.
- **Run-to-run spread** — only Android has two runs. Everything else is single-run, so per-cell
  variance is unknown rather than small.
- **The `custom-v2` geometry-cache fix is not measured.** The numbers above reflect the current
  (unfixed) code. Re-run after fixing it before finalizing the #4984 decision.
