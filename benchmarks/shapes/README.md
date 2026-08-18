# Shapes benchmark (#4984)

Standalone benchmark comparing native renderers for the MD3 Expressive shape library proposed in
[#4984](https://github.com/callstack/react-native-paper/issues/4984): `@shopify/react-native-skia`,
`react-native-svg`, and `custom`/`custom-v2` — two configurations of one prototype Fabric component
(`packages/react-native-paper-shape-view/`) that draws shapes via the platform's own vector-drawing
stack (`android.graphics.Path`/`Canvas` on Android, `CAShapeLayer`/`CGPath` on iOS) instead of
bundling a second graphics engine. `skia-single`/`svg-single` are fairness variants of `skia`/`svg`
that remove a measurement artifact — see "Fairness variants" below.

**Which renderer to ship:** [`docs/renderer-decision.md`](docs/renderer-decision.md) — A12 overlay
FPS (not JSON `metric: "frame"`) plus isolated mount/heap. July rows in `results/RESULTS.md` are
an archive; do not mix them into that decision table.

## Why this is a separate package

This lives outside the root Yarn workspace (`package.json`'s `"workspaces": ["example", "docs"]`
does **not** include `benchmarks/shapes`) so that installing Skia and `react-native-svg` here never
leaks into the main library's or the example app's own dependency tree — that isolation is what
makes the bundle-size measurement in `bundles/` meaningful. Run `yarn install` inside this directory
specifically, not from the repo root.

```sh
cd benchmarks/shapes
yarn install
```

## Shapes under test

Two synthetic scenarios (not the real MD3 catalog — see the comment at the top of
`src/shared/geometry.ts` for why), matching the real catalog's complexity class:

- `simple` — 6 vertices, heavy rounding (stand-in for Pill/Circle)
- `complex` — 8-petal flower, 16 vertices alternating pointy tips (light rounding) and rounded
  valleys (heavy rounding) (stand-in for Cookie9/Burst/Flower)

Each scenario runs at **1, 20, 100** concurrent shapes on screen.

A third scenario, `catalog`, cycles through all 34 shapes in `src/shared/realShapes.ts`'s
`REAL_SHAPES` — one different shape per grid cell (`REAL_SHAPES_ORDER[i % 34]`) instead of
repeating `simple`/`complex` `count` times. Purpose: `simple`/`complex` alone can never exercise
cache eviction in the native `custom`/`custom-v2` path cache, because only 2 distinct shapes are
ever mounted across an entire run. Android `pathCache` is **128** (so 34 catalog ids do not evict);
iOS `NSCache` `countLimit` is 64. The old 32-slot stress (`catalog` at `count ≥ 33`) is a
historical note, not the production Android size. Most of these 34 shapes are sampled from Figma SVG exports via
`svgToShape/svg-to-shape.js` (approximate: 60 evenly-spaced points, uniform guessed corner
rounding), not exact MD3 control-point data like `circle`/`flower`/`sunny`'s AndroidX-derived
entries in the same file — their license/provenance hasn't been verified, so confirm that before
citing `catalog`-based numbers in #4984 itself.

`catalog` supports both `static` and `morph` mode. In `static` mode it's one different shape per
grid cell, as above. In `morph` mode, each grid cell independently and continuously cycles through
all 34 shapes in `REAL_SHAPES_ORDER` (the same technique `LoadingIndicatorDemo` uses, factored out
into `src/shared/useShapeLegCycle.ts`), offset by its own cell index so cells show different shapes
at any instant — instead of the fixed `simple` ↔ `complex` pair every other scenario's `morph` mode
uses. This is the only scenario that exercises morphing at real, non-uniform catalog vertex counts
(e.g. `circle`'s 60 vertices vs. `hexagon`'s 6) and repeatedly re-pays the one-time-per-pair cost of
aligning/equalizing two independently-authored shapes' geometry (`alignCubicsForMorph`/
`alignForMorph`, `equalizeCubicsDeCasteljau` — see `packages/react-native-paper-shape-view/`'s
section below) — `simple`/`complex`'s fixed pair only pays that cost once per 5s frame-recording
window, which would otherwise hide any regression there.

Android and iOS: externally-driven `progress` on this scenario required native morph-sync fixes
(`pendingPair` on Android, `_rejectHighProgress` on iOS) to avoid wrong-shape frames under load — see
[`docs/android-morph-pending-pair-sync.md`](docs/android-morph-pending-pair-sync.md) and
[`docs/ios-morph-glitch-investigation.md`](docs/ios-morph-glitch-investigation.md). Re-benchmark
Release after those fixes before updating `results/RESULTS.md`; compare against
`results/baseline/` (see below).

### Baseline vs post-fix runs

| Folder | Purpose |
|---|---|
| `results/baseline/` | Frozen **pre morph-sync-fix** numbers (`note: "pre-morph-sync-fix"`). See `results/baseline/README.md`. |
| `results/results.json` | Append-only source of truth; merge new runs here with `note: "post-morph-sync-fix"`. |

**Workflow:**

1. **Baseline (if missing `catalog` rows):** stash native morph-sync changes, Release build, run
   full suite or at least `custom-v2`/`catalog`/`100`/morph on both platforms, tag records
   `pre-morph-sync-fix`, save to `results/baseline/results.json`.
2. **Post-fix:** restore native changes, same devices, same Release builds, same matrix. Tag
   `post-morph-sync-fix`, merge into `results/results.json`.
3. Regenerate baseline slice: `node scripts/extract-baseline.mjs` (add `--include-catalog` once
   catalog baseline exists).

The July 2026 baseline in `results/baseline/` covers **`simple`/`complex` only** (216 records,
6 approaches × 2 scenarios × 3 counts × 3 metrics × 2 platforms). Full suite today is
**6×3×3 = 162 cells per platform** because `catalog` was added later.

## Running the in-app metrics (mount latency, frame timing, memory)

**Every number that goes into a ship-decision file must come from a Release/production build.**
Dev builds carry Metro's dev bundle overhead (no minification, `__DEV__` branches, Reanimated's
dev logging) which skews every metric. The app shows a red banner and **refuses to export** in
`__DEV__`.

**Ship decision is not "Run full suite".** Full suite walks every approach in one process
(`isolation: "in-session"`) — heap, native caches, and thermal leak across renderers. For
SVG vs Skia vs custom v1 vs custom v2 on a real phone (Samsung A12):

1. Force-stop → launch → pick **one** approach → **Run isolated catalog** (×1 / ×20 / ×100).
2. Export (`isolation: "process"`). Save as `results/android/a12-<approach>.json`.
3. Force-stop. Next approach. See `results/android/README.md`.

`js_heapSize` memory rows are the Hermes JS heap, not process RAM. Do not rank approaches by
them unless each approach had its own cold start (isolated catalog does).

- **iOS**: `yarn ios:release` (or build/run a Release scheme from Xcode)
- **Android**: `yarn android:release` (or a Release variant from Android Studio)
- **Web**: `yarn web:build && yarn web:serve`, then open the printed `localhost` URL — **not**
  `yarn start` + pressing `w`, which serves the Metro dev bundle.
  - Requires `metro.config.js` (adds `web` to `resolver.platforms`) and
    `packages/react-native-paper-shape-view/src/RNPaperShapeViewNativeComponent.web.ts` (an inert
    stub) — both already present. Without them, `yarn web:build` fails with `Error: Importing
    native-only module "react-native/Libraries/Utilities/codegenNativeComponent" on web`, because
    `App.tsx`'s FAB/loading demo screens import `react-native-paper-shape-view` unconditionally
    (not gated by `Platform.OS`) and Expo's default Metro config doesn't recognize `web` as a
    platform for `*.web.*` file resolution at all.

In the app: pick an approach / scenario / count / mode, then:

1. **"Run mount benchmark (20x)"** — remounts the screen 20 times, discards the first 3 as
   JIT/shader warm-up, and reports median + p90 layout-commit time (plus a web-only paint proxy).
   Automatically appends a `metric: "mount"` record.
2. Switch **Mode** to `morph`, then **"Record frames (5s)"** — 5 seconds of morph. The in-app
   `value` is a UI-thread worklet average (`useFrameCallback`). It can stay ~60 while shapes
   are frozen. For display FPS on Android Release use `dumpsys gfxinfo` or the on-screen
   GPU bars (see `results/android/README.md`).
3. **"Sample memory"** — samples the JS heap before and after a GC-friendly delay, and appends a
   `metric: "memory"` record. Reports `source: "unsupported"` rather than a fabricated number on
   any runtime lacking the relevant API (Safari/Firefox on web; non-Hermes on native).
   `sampleMemory()` reports whole-session Hermes `js_heapSize`, which keeps growing across approach
   switches within one app session — comparing `custom-v2`'s memory row against `custom`'s (or
   against any other approach) is only meaningful if each was measured in **its own fresh app
   session** (kill and relaunch between approaches), not read off the same "Run full suite" pass.
   Record which methodology a given row used in `results/RESULTS.md`.
4. **"Copy results to clipboard"** — Release only (disabled in `__DEV__`). Copies the accumulated
   records as JSON. Isolated-catalog exports go in `results/android/a12-<approach>.json` (see
   that folder's README). Do not merge `in-session` full-suite rows into a ship table.

### "Run isolated catalog" — ship-decision pass (one approach)

Runs mount + frames + memory for **catalog** at 1 / 20 / 100 on the currently selected approach
only. Records get `isolation: "process"` and a per-process `runId`. Refuses to start if this
process already has records (export, force-stop, relaunch). After it finishes, export and
force-stop before switching renderer. That is the only in-app path that is valid for a production
choice.

### "Run full suite" — smoke only, not a ship decision

Walks every approach × scenario × count (`skia`/`svg`/`custom`/`custom-v2`/`skia-single`/
`svg-single` × `simple`/`complex`/`catalog` × `1`/`20`/`100` on native). Every record is tagged
`isolation: "in-session"`. Export warns that the buffer is contaminated. Use this to see whether
the harness still runs, not to pick a renderer. Six approaches means a long session — later
approaches inherit heap, caches, and heat from earlier ones.

Each iteration changes approach/scenario/count, waits ~300ms for the new screen to mount and its
shaders/JIT to warm up, then runs the mount benchmark, switches to `morph` mode, records frames,
and samples memory, in that order, before moving to the next combination.

### A note on a bug that was in earlier data

An earlier version of this app had a race: switching approach (or starting a new "Run mount
benchmark" click) while a previous run's tail end was still in flight — a trailing scheduled
remount, or a `mountSamplesRef` array that was never cleared after computing a summary — could let
leftover samples from the *previous* run bleed into the *next* run's batch, sometimes producing an
exact-duplicate value attributed to the wrong approach (this showed up in `results.json` more than
once — e.g. `svg`/`complex`/`100` and `skia`/`complex`/`100` sharing a bit-identical mount-latency
value). This is now fixed with a monotonic session token: every screen instance captures the
session active when it mounted and echoes it back with its result, and any result whose session
doesn't match the current one is discarded rather than recorded. If you have older rows in
`results.json` from before this fix, treat any suspiciously-exact match between two different
approaches' values as contaminated and re-run that cell.

Skia is **native-only** in this app — matching the #4984 proposal's own shipping architecture
(Skia on native, CSS `clip-path` on web) — so the `Approach` picker only offers `svg`/`custom` on
web (`custom` still works there via its Canvas 2D fallback, see below). Skia's web bundle-size cost
is still measured, separately, by `bundles/` below, as informational context, since that's a real
number a reviewer may ask about even though it's not part of the shipping plan.

## Known stability fix: SVG morph crashing on Android at high shape counts

The `svg` approach at `complex`/`100`/`morph` was reported crashing on some Android setups. The
likely cause: `cubicsToSvgPath` (`src/shared/geometry.ts`) built its `d` string from raw,
unrounded float64 coordinates — at 100 shapes × 32-point `complex` morph target, every animation
frame did ~25,600 full-precision (≈17 significant digit) number-to-string conversions, a lot of
short-lived string/array garbage that's plausible as an OOM-adjacent crash trigger on lower-memory
Android devices. Two mitigations are in place now:

- `cubicsToSvgPath` rounds every coordinate to 2 decimal places (`toFixed(2)`) — negligible visual
  difference, dramatically shorter strings.
- `ShapeScreenSvg`'s morph quantizes `progress` to 60 discrete steps and reuses the previous `d`
  string when the step hasn't changed, instead of rebuilding on every single frame.

Both were unverified in this environment (no Android device/emulator available here) — if
`svg`/`complex`/`100`/`morph` still crashes after pulling this fix, that's a signal the two
mitigations above weren't sufficient and the root cause is something else; please report back with
whatever crash log Android gives you (logcat / a native crash report) so it can be narrowed down.

## Running the bundle-size measurement

Independent of the app above — no simulator/device/browser needed:

```sh
yarn bundles   # = yarn bundles:build && yarn bundles:measure
```

This builds three isolated, minified esbuild bundles (`bundles/entries/{baseline,skia,svg}-entry.ts`)
importing only React + the shared geometry generator plus (for the skia/svg entries) that one
library's web target, gzips each with Node's `zlib`, prints each size and its delta against
`baseline`, and appends `metric: "bundleSize"` records to `results/results.json`.

Pass `BENCHMARK_TIMESTAMP=$(date -u +%Y-%m-%dT%H:%M:%S.000Z) yarn bundles` to stamp the record with
a real timestamp — the script itself never calls `Date.now()`/`new Date()` so re-runs stay
reproducible without hidden non-determinism.

## The "custom"/"custom-v2" implementation

`packages/react-native-paper-shape-view/` is a local, hand-rolled Fabric native component (raw RN
Codegen, not Expo Modules — mirrors `react-native-svg`'s own `fabric/PathNativeComponent.ts`
pattern) exposing a single `RNPaperShapeView`. `custom` and `custom-v2` are two prop contracts on
that *same* component (one native implementation, no duplicated podspec/gradle/codegen plumbing) —
`custom`'s props are untouched by the v2 addition, so its published results stay reproducible. It's
added to `package.json` as a `"file:"` dependency, so it autolinks the same way
`@shopify/react-native-skia` and `react-native-svg` already do — no manual native registration
step, and (being its own package rather than files dropped into the app's generated
`android/`/`ios/` folders) it survives `expo prebuild --clean` without any extra plumbing.

### v1 (`custom`): `pathData`/`fromPathData`/`toPathData`/`progress`/`color`

JS pre-builds cubic-control-point arrays via `geometry.ts` (`roundedPolygonCubics`/
`resampleCubicsForMorph`) and hands them to native as-is:

- **Android** (`packages/react-native-paper-shape-view/android/`): `RNPaperShapeView.kt` is a
  plain `View` overriding `onDraw` with `android.graphics.Path`/`Canvas`/`Paint`; static-mode paths
  are shared across all `count`-many instances of the same shape via a small content-keyed cache,
  and morph mode reuses one scratch `Path` per instance (never reallocated per frame).
- **iOS** (`packages/react-native-paper-shape-view/ios/`): `RNPaperShapeView.mm` wraps a
  `CAShapeLayer`, analogous caching/reuse via `CGPath`.
- **Morph mechanism**: a Reanimated UI-thread worklet writes a plain `progress` float prop every
  frame (same mechanism `ShapeScreenSvg.tsx`'s `useAnimatedProps` already uses); native code
  rebuilds the interpolated path from its own cached endpoints on each update. This keeps
  `custom`'s frame-rate numbers measured the same way as `skia`'s (`SkPath.interpolate` in a
  worklet) and `svg`'s (per-frame `d`-string rebuild in a worklet). See `custom-v2` below for the
  genuinely native-driven morph this section used to flag as a follow-up.
- **Web** (`src/variants/custom/ShapeScreenCustom.web.tsx`): no Fabric component exists on web, so
  this platform-extension file uses the literal HTML5 Canvas 2D API (`bezierCurveTo`) directly —
  the same "platform's own imperative path API" idea, kept distinct from the `svg` variant's
  SVG-DOM approach. `custom-v2` has no such fallback (see below).

### v2 (`custom-v2`): `vertices`/`cornerRadii`/`shapeSize`/`shapeId`, `morphTo*`, `morphDurationMs`

JS hands over raw vertices/corner-radii instead of pre-built cubics; native does the corner
rounding, morph resampling, and interpolation itself. Two things this fixes relative to `custom`:

- **Prop payload**: `custom`'s morph mode sends `fromPathData`+`toPathData` = 2 × 32 cubics × 8
  floats = 512 floats per view (`complex`'s resampled point count); `custom-v2` sends
  `vertices`+`cornerRadii` = 16 + 16 = 32 floats for the same shape (plus two short `shapeId`
  strings) — both platforms' `Arrays.hashCode`/custom-hash path-cache-key computation over 512
  floats per mount disappears entirely, since `shapeId` **is** the cache key.
- **Per-frame Fabric traffic**: with `morphDurationMs > 0` (the default), nothing writes a prop
  every frame at all — see "Native-driven morph" below.

Shared C++ core, `packages/react-native-paper-shape-view/common/cpp/ShapeGeometry.{h,cpp}`, is a
direct port of `geometry.ts`'s `roundedPolygonCubics`/`resampleCubicsForMorph` (double-precision
internally, narrowed to `float` only when emitting, to match `geometry.ts`'s float64 behaviour and
avoid visible drift on the `complex` flower) — no RN/JSI/platform headers, so it compiles standalone
on both sides:

- **Golden-vector fixture**: `common/cpp/__fixtures__/golden.json` captures `geometry.ts`'s actual
  output for both `SHAPE_SCENARIOS` at `SHAPE_SIZE = 48`/`MORPH_POINT_COUNT = 32`.
  `common/cpp/__tests__/run_golden_test.sh` regenerates a header from it and runs a host-compiled
  (no simulator/device/cmake needed — plain `clang++`) C++ test asserting the port matches within
  `1e-4`. This is the one automated test in this package and the only thing that can catch a silent
  geometry drift before it shows up as an unexplained visual difference on device.
- **iOS wiring**: the podspec's `s.source_files` includes `common/cpp/**/*.{h,cpp}`, with
  `common/cpp` added to `HEADER_SEARCH_PATHS`; `RNPaperShapeView.mm` calls straight into it.
- **Android wiring**: `android/CMakeLists.txt` builds `libpapershapegeometry.so` from
  `ShapeGeometry.cpp` + a thin `android/src/main/cpp/shape_geometry_jni.cpp` JNI shim, loaded via
  `NativeShapeGeometry.kt`. The core has no react-native dependency, so this needs neither prefab
  nor any RN header search paths.

**Native-driven morph** (`morphDurationMs > 0`, default `900`): started by a single prop change,
not a per-frame write.

- **iOS**: a `CABasicAnimation` on `CAShapeLayer.path` between the two resampled (equal-segment-
  count, hence animation-compatible) endpoint `CGPath`s, `autoreverses = YES`,
  `repeatCount = HUGE_VALF` — Core Animation interpolates in the render server, so the morph can't
  drop frames from app-side load.
- **Android**: a per-view `ValueAnimator` (`REVERSE`/`INFINITE`) writes `progress` and calls
  `invalidate()`. This eliminates the ~100 Fabric prop updates + shadow-node clones per frame
  `custom`'s Reanimated-driven `progress` write costs at `count: 100`, but the lerp and the
  `RenderNode` re-record still happen on the UI thread — Android has no render-thread path-morph
  short of `AnimatedVectorDrawable`, out of scope here.

Setting `morphDurationMs={0}` keeps the `custom`-style per-frame-`progress` path reachable in v2
too (native still resamples via `vertices`/`morphToVertices` rather than receiving cubics directly)
— gesture-driven interpolation needs this, and it's what makes `custom` vs `custom-v2` an
isolatable, apples-to-apples comparison rather than "two different variables changed at once."

`custom-v2` also carries the leak/perf fixes applied to the whole component (both prop contracts):
Android's `pathCacheData` unbounded side `HashMap` is gone (the descriptor now lives inside the
`LruCache` entry, so eviction reclaims both together); iOS's `CGPathRef`s are `CFRelease`d once
`NSCache` takes its own retain, including the `cubics.size() < 8` early-return path that used to
leak a mutable `CGPath` outright; both platforms return early from a same-value `progress`/`onDraw`
re-lerp; and Android draws through one shared static `Paint` instead of one per instance.

**Public API** (`src/ShapeView.tsx`): the v2 prop contract above is the *native* contract, not what
callers write. `<ShapeView>` wraps it and takes shape objects (`{ vertices, cornerRadii }` —
`realShapes.ts`'s `RealShape` fits as-is):

```tsx
<ShapeView size={56} shape={REAL_SHAPES.circle} color="#6750A4" />              // static
<ShapeView size={56} shape={circle} morphTo={flower} progress={progress} />     // gesture-driven
<ShapeView size={48} shape={simple} morphTo={complex} morphDuration={900} />    // native loop
```

It owns the parts every call site previously repeated by hand: flattening vertices to the flat
`Float` arrays, minting a `shapeId` that includes the size (native's path cache is keyed by id
alone, so one shape rendered at two sizes would otherwise share one cached path), the Android
`PixelRatio` scaling of `shapeSize`, defaulting `morphPointCount` to the larger endpoint's vertex
count, the `Animated.createAnimatedComponent` + `useAnimatedProps` wiring for `progress`, and the
`morphDurationMs={0}` "externally driven" sentinel (implied by passing `progress`). Shapes must be
stable objects — the flattened arrays and the `shapeId` are cached in a `WeakMap` keyed by shape
identity, so a fresh object per render means a fresh native cache entry per render.

`custom-v2` has no web build — a Fabric component has no web payload, so it's omitted from the web
picker rather than given a `.web.tsx` fallback (unlike `custom`, which has one).

Rebuilding after pulling in this package: `cd benchmarks/shapes && yarn && expo prebuild` picks up
the new autolinked native dependency automatically (check `Podfile.lock` / Gradle's autolinking
config list `react-native-paper-shape-view` afterwards). This is genuinely new, from-scratch native
code with no existing test scaffolding in this repo beyond the golden-vector C++ test above —
verification of on-device behaviour (leak checks, native-morph frame traces) is manual, the same way
the `skia`/`svg` numbers were originally gathered.

## Fairness variants: `skia-single`/`svg-single`

`ShapeScreenSkia`/`ShapeScreenSvg` mount one graphics root *per shape* — at `count: 100` that's 100
`<Canvas>`/`<Svg>` roots against `custom`'s 100 plain native views, which is a container-count
difference, not a drawing-stack difference, and makes `custom`'s count-100 mount/memory numbers
easy to dismiss as an artifact of that asymmetry rather than of the rendering approach itself.

`ShapeScreenSkiaSingle`/`ShapeScreenSvgSingle` (`src/variants/{skia,svg}/ShapeScreen{Skia,Svg}Single.tsx`)
mount a single `<Canvas>`/`<Svg>` containing all `count` shapes, each positioned via a `<Group>`/`<G>`
transform computed from the window width (mirroring the same shapes-per-row layout the per-cell grid
uses). Geometry and morph logic — including `ShapeScreenSvg`'s `MORPH_QUANTIZE_STEPS` string-rebuild
throttling — are verbatim from the non-`-single` variants; only the graphics-root count changes. The
per-cell wrapper `<View>`s are kept (rendered invisibly, `pointerEvents="none"`) purely so
`MountTimer.onShapeLayout` still fires once per shape and mount timing stays comparable across all
six approaches.

## Files

```
metro.config.js                   adds `web` to resolver.platforms (Expo's default omits it, which
                                   silently breaks every `*.web.*` platform-extension file — see
                                   "Running on web" below)
src/
  shared/geometry.ts              synthetic shapes + morph point-resampling, used by every variant
  shared/realShapes.ts            REAL_SHAPES / REAL_SHAPES_ORDER, the 34-shape MD3 catalog
  shared/useShapeLegCycle.ts      per-cell continuous shape-to-shape cycling (LoadingIndicatorDemo,
                                   `catalog` + `morph` in every variant screen above)
  shared/metrics/mount.ts         mount-latency harness (performance.mark/measure)
  shared/metrics/frame.ts         frame-timing harness (native useFrameCallback / web rAF)
  shared/metrics/memory.ts        cross-platform memory sampler, degrades to "unsupported"
  shared/metrics/report.ts        result-record shape + JSON export
  variants/skia/ShapeScreenSkia.tsx
  variants/skia/ShapeScreenSkiaSingle.tsx      fairness variant: one <Canvas> for all `count` shapes
  variants/svg/ShapeScreenSvg.tsx
  variants/svg/ShapeScreenSvgSingle.tsx        fairness variant: one <Svg> for all `count` shapes
  variants/custom/ShapeScreenCustom.tsx        native (iOS/Android), v1 props (pathData/progress)
  variants/custom/ShapeScreenCustom.web.tsx    web fallback, plain Canvas 2D
  variants/custom/ShapeScreenCustomV2.tsx      native-only, v2 props (vertices/morphDurationMs)
  App.tsx                         picker UI wiring it all together
packages/react-native-paper-shape-view/
  src/ShapeView.tsx                        public API: <ShapeView shape morphTo size progress/
                                            morphDuration color /> over the v2 prop contract
  src/RNPaperShapeViewNativeComponent.ts   Codegen spec — v1 (pathData/fromPathData/toPathData/
                                            progress/color) + v2 (shapeId/vertices/cornerRadii/
                                            shapeSize/morphTo*/morphPointCount/morphDurationMs)
  src/RNPaperShapeViewNativeComponent.web.ts   web stub (inert View) — no real web renderer for
                                            `custom-v2`, this only exists so the codegen file's
                                            react-native-internals import doesn't break web bundling
                                            for anything that imports this package unconditionally
  common/cpp/ShapeGeometry.{h,cpp}         shared C++ port of geometry.ts, no RN/platform headers
  common/cpp/__fixtures__/golden.json      golden vectors captured from geometry.ts
  common/cpp/__tests__/run_golden_test.sh  host-compiled (clang++, no cmake) parity test
  android/                        Kotlin View + ViewManager (android.graphics.Path/Canvas/Paint)
  android/CMakeLists.txt          builds libpapershapegeometry.so from common/cpp + the JNI shim
  android/src/main/cpp/shape_geometry_jni.cpp
  android/src/main/java/.../NativeShapeGeometry.kt   JNI bridge used by the v2 path
  ios/                            Objective-C++ Fabric component (CAShapeLayer/CGPath)
  RNPaperShapeView.podspec
bundles/
  entries/{baseline,skia,svg}-entry.ts    isolated single-purpose web entries
  esbuild.config.mjs              builds all three, minified
  measure-gzip.mjs                gzips dist/*.js, appends bundleSize records
  (no `custom` entry — a native Fabric component has no web bundle payload of its own; its web
  fallback is plain Canvas 2D, so a bundle-size entry for it would only measure geometry.ts's cost)
results/
  results.json                    append-only raw records (source of truth)
  RESULTS.md                      generated tables + methodology, linked from #4984
```
