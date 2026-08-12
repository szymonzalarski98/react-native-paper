# RFC: MD3 Expressive shapes API for React Native Paper

- **Status**: Draft, for discussion on [#4984](https://github.com/callstack/react-native-paper/issues/4984)
- **Supersedes**: none
- **Evidence**: [`results/RESULTS.md`](../results/RESULTS.md) (2026-07-30 snapshot, both platforms,
  recorded device provenance)
- **Prototype**: [`packages/react-native-paper-shape-view`](../packages/react-native-paper-shape-view)

## 1. Summary

MD3 Expressive defines a shape system — Circle, Flower, Cookie, Sunny, Pill, … — used as component
backgrounds (FAB, loading indicators, buttons) and morphed between on interaction. This RFC proposes:

1. **Render via a custom Fabric component** that draws through each platform's own vector stack
   (`android.graphics.Path`/`Canvas`, `CAShapeLayer`/`CGPath`) rather than bundling Skia or
   `react-native-svg`. Both benchmarked custom variants beat both library approaches on morph
   smoothness at realistic shape counts, on both platforms.
2. **Ship the `custom` (v1) prop contract now**, and treat `custom-v2` as the preferred long-term
   target only once its unexplained ~3× mount cost is profiled and resolved. v1 is faster to mount at
   every realistic shape count on both platforms; v2's countervailing advantage turned out to be a
   single 4 fps morph cell on Android at count 100 — see §3. **The API in §4 is identical over either
   backend**, so this is a reversible implementation choice, not an API commitment.
3. **Expose it as a single `<ShapeView>` component** (prototyped in
   `packages/react-native-paper-shape-view/src/ShapeView.tsx`), plus later a `shape` prop on
   components that want a shaped background (FAB first).

It does **not** propose shipping MD3's real shape catalog data yet — that has an open licensing
question (§6.1). This RFC covers the rendering mechanism and the public API around it.

## 2. Background

Two prop-contract generations of the custom component were built and benchmarked:

- **`custom` (v1)** — JS builds cubic-Bézier arrays (`geometry.ts`'s `roundedPolygonCubics` /
  `resampleCubicsForMorph`) and hands native finished path data. Native caches and interpolates.
  Morphing is driven by a `progress` prop written from a Reanimated UI-thread worklet **every frame**.
- **`custom-v2`** — JS hands over raw normalized vertices + per-vertex corner radii plus a stable
  `shapeId`. Native does the rounding, morph resampling and interpolation in a shared C++ core
  (`common/cpp/ShapeGeometry.{h,cpp}`). A morph can run entirely native-side from a single
  `morphDuration`, with **zero per-frame JS↔native traffic**.

`skia` and `svg` were benchmarked as the realistic third-party alternatives.
`skia-single`/`svg-single` are fairness variants (all shapes through one shared canvas) that exist to
separate per-instance overhead from engine cost — they were never implementation candidates.

## 3. Findings

Full tables and caveats in `RESULTS.md`. The decision-relevant results, from the 2026-07-30 runs on a
**Xiaomi Mi A2 Lite (Android 10, real hardware)** and an **iPhone 17 Pro simulator (iOS 26)**:

### 3.1 The two `custom` variants are the only viable candidates

| Approach | Mount @20 (Android / iOS) | Mount @100 (Android / iOS) | Morph @100 (Android / iOS) |
|---|---|---|---|
| `custom` (v1) | **36.7 / 4.5 ms** | **80.0 / 9.2 ms** | 56.0 / **60.0 fps** |
| `custom-v2` | 75.7 / 10.7 ms | 273.3 / 31.4 ms | **60.0 / 60.0 fps** |
| `skia` | 47.7 / 6.2 ms | 140.3 / 188.7 ms | **5.0–14.6 / 25.5 fps** |
| `svg` | 55.6 / 5.6 ms | 216.3 / 16.2 ms | 21.4 / 58.8 fps |

- **`skia` is disqualified as a per-instance design.** It shows an iOS mount cliff (~6 ms at count 20
  → 196–200 ms at count 100, ~32×) and an Android morph collapse (4.4–14.9 fps at count 100, already
  ~26 fps at count 20). `skia-single` — same engine, one shared canvas — mounts 100 shapes in
  ~15.5 ms on iOS (**~13× faster**) and holds a pinned 60 fps, which localizes the fault to
  per-`<Canvas>` setup rather than Skia. **If Skia is ever used, it must be single-canvas.**
- **`svg` is not competitive at scale**: 21–27 fps morph at Android count 100, and by far the largest
  JS heap growth of any approach (+64 MB Android / +92 MB iOS within its own session block).
- Both `custom` variants avoid every cliff on both platforms.

### 3.2 The two custom variants split mount vs. morph — and the split favours v1

`custom-v2` holds a pinned 60 fps in every cell on both platforms. `custom` (v1) matches it
everywhere **except** Android at count 100, where it reads 56.0 fps — consistent with writing a
`progress` prop across 100 views every frame. That is v2's entire measured advantage: **one cell,
4 fps, at a shape count real UI is unlikely to reach.** (Pre–`pendingPair`-fix Android at count 100
also had a correctness bug on `catalog`+`morph` — see `docs/android-morph-pending-pair-sync.md`; FPS
after that fix needs a fresh Release run.)

Against that, `custom-v2` is the **slowest of all four** to mount from count 20 upward on both
platforms — ~2× v1 at count 20 and ~2.7–3.8× at count 100. Reproduced across three Android runs and
two iOS runs.

### 3.3 `custom-v2`'s mount cost: one cause found and fixed, most of it still unexplained

This section previously asserted the cost *was* a located, fixable bug. That was tested, and the
assertion did not survive — recorded here rather than quietly amended, because it changes the
recommendation.

**What was found and fixed.** v2 exists so JS can mint a stable `shapeId` (e.g. `shape:0@144`)
letting native skip rebuilding identical geometry for `count` identical shapes. Both platforms called
the expensive C++ corner-rounding unconditionally per view per commit and consulted the cache only
*afterwards*, with the already-computed result — so the cache saved `Path`/`CGPath` construction (the
cheap half) but never the geometry work it exists to amortize. The fix (now applied) looks the cache
up by `shapeId` first and builds only on a miss, which is sound because `shapeId` already encodes
shape identity *and* size, so equal ids imply equal geometry.

**What it bought.** Eliminating 99 of 100 redundant geometry builds at count 100:

| Cell | Before | After | Δ |
|---|---|---|---|
| Android simple/100 | 297.2 ms | 273.3 ms | −8.0% |
| Android complex/100 | 301.9 ms | 287.7 ms | −4.7% |
| iOS simple/100 | 35.2 ms | 31.4 ms | −10.8% |
| iOS complex/100 | 34.7 ms | 31.9 ms | −8.2% |

On Android that beats the ±2.4% run-to-run band seen in untouched approaches and is plausibly real.
On iOS it sits inside a noise band where an *untouched* approach moved −24.7%, so there it is not
distinguishable from variance at all. Either way **the gap did not close: 2.7–3.8× remains.**

So the redundant build was a real bug but never the dominant term. Unmeasured suspects: v2's nine
per-view props (each a separate Fabric setter, each array a `std::vector<Float>` copied per
shadow-node clone) against v1's two or three; Android's per-view `post {}` deferred commit; and
per-view `ReadableArray` → `FloatArray` conversion. All scale with `count` while vanishing at count 1,
which matches the data's shape. This needs a profiler, not another hypothesis (§6.2).

### 3.4 Two measurement bugs were fixed, and one invalidated earlier data

Worth recording because both are cautionary for anyone extending this component:

1. **`custom` v1 was drawing at ⅓ scale on Android**, because native blits `pathData` onto a
   physical-pixel `Canvas` while JS built cubics at the dp value. Every historical Android v1 number
   measured a shape covering a ninth of the intended area — i.e. less rasterization work than its
   competitors. All prior Android v1 comparisons were unfair, not merely noisy. v1's count-100 win in
   §3.1 is post-fix and fair.
2. **The native path cache could return the wrong `Path`.** Both platforms keyed cached paths by a
   content hash and returned a hit *without comparing contents*. On Android this was not theoretical:
   `java.util.Arrays.hashCode(float[])` yields an **identical** hash for a path and its exactly-2×
   scaled copy at both array lengths this component produces, since doubling a normal float adds
   exactly `2^23` to its bit pattern and `2^23 · Σ₀⁹⁵⁹31^k ≡ 0 (mod 2^32)`. A shape resized
   100dp→200dp collided with its own smaller entry and rendered at the wrong scale. Fixed by
   verifying contents on a hit (Android) / keying on the bytes (iOS).

**Design consequence for the API below**: a size-derived cache key is load-bearing, so `size` must be
a stable per-render `number` (§4.3.1), and any cache keyed by hash must verify contents.

3. **Externally-driven morph could render wrong shapes at high count on Android.** Reanimated's
   per-frame `progress` commit and Fabric's geometry props are independent dispatches; on Android
   geometry also goes through per-field setters and `post { commitV2Update() }`. Fixed by
   **`pendingPair` sync** in `RNPaperShapeView.kt` — see `docs/android-morph-pending-pair-sync.md`.
   A straight port to iOS was tried and reverted (broke animation). iOS Release glitch may remain.

### 3.5 Confidence limits

One mount/memory sample per cell (two for frame timing), 60 Hz ceilings on both devices, three Android
runs and two iOS runs. The repeats revealed that **single iOS cells move 10–25% between runs of
identical code**, which retires several distinctions this RFC previously drew from smaller gaps. Only
much-larger differences are treated as signal here: the ~3× v1/v2 mount gap, `skia`'s ~30× iOS cliff,
`skia`'s morph collapse.

Specifically **not** trustworthy: Android `skia-single` mount numbers (swing 25→72→65 ms in the same
cell across three runs) and absolute cross-platform comparisons (iOS is a simulator on Mac silicon;
Android is a 2018 mid-range phone). Absolute ms/MB/fps figures are not guarantees.

### 3.6 Recommendation

**Ship `custom` (v1) now. Keep `custom-v2` as the preferred target, gated on profiling its mount
cost.**

Why v1 today:

- **Faster to mount at every count that matters**, on both platforms: ~2× at count 20 and ~3× at
  count 100. Mounting is the common path — every screen with a FAB or loading indicator pays it.
- **Its deficit is one cell.** v1 matches v2's pinned 60 fps everywhere except Android at count 100
  (56.0 vs 60.0 fps). A 4 fps dip at 100 concurrently morphing shapes is not a realistic UI
  condition, and it is understood rather than mysterious.
- **v2's mount penalty is now unexplained** (§3.3), and shipping a ~3× regression on the common path
  to buy 4 fps in an unrealistic cell is the wrong trade with the evidence available.

Why v2 stays the long-term target:

- Its architectural claim is unaffected by any of this: native-driven morphs write **no prop per
  frame at all**, versus v1's per-view-per-frame `progress` write. That is a structural property, and
  it is exactly what the Android count-100 morph cell shows.
- The mount cost is very likely implementation, not architecture — nothing about sending vertices
  instead of cubics *requires* being 3× slower to mount. It just needs profiling (§6.2) rather than
  more guesses.

**This is a reversible choice, not an API commitment.** §4's API is identical over either backend —
the benchmark app proves it by running all five example screens on both, with `ShapeViewV1.tsx`
mirroring `ShapeView`'s props exactly. Switching backends later touches no call site.

`skia`/`svg` remain in the benchmark for comparison and are not proposed for shipping.

## 4. Proposed public API

### 4.1 Why a wrapper at all

The Fabric component's real props are a native-shaped contract, not an ergonomic one:
`shapeId`/`vertices`/`cornerRadii`/`shapeSize`/`morphToShapeId`/`morphToVertices`/
`morphToCornerRadii`/`morphPointCount`/`morphDurationMs`. Before the wrapper existed, every call site
in this benchmark flattened vertex arrays, minted cache keys, converted dp→px on Android, and wired
up `Animated.createAnimatedComponent` by hand. This RFC proposes the **wrapper's** shape as Paper's
public surface, not the raw props.

### 4.2 `Shape` — how a shape is defined

```ts
type Shape = {
  /** Normalized into [0, 1] x [0, 1]; scaled by `size` at render time. */
  vertices: readonly { x: number; y: number }[];
  /** One value applied to every vertex, or one per vertex. Defaults to 0 (no rounding). */
  cornerRadii?: number | readonly number[];
};
```

Plain, serializable data — no class, no builder. Deliberately:

- It is what native already consumes, so the wrapper is a thin flatten-and-cache step, not a
  translation layer.
- It is how the real MD3 catalog is naturally expressed (control points + per-vertex rounding — cf.
  AndroidX `RoundedPolygon`/`CornerRounding`, and this benchmark's `realShapes.ts` `RealShape`, which
  is structurally identical).
- A catalog can then be frozen `Shape` constants (`Shapes.circle`, `Shapes.flower`, …) with no
  factory functions, since the catalog is a finite known set (§4.6).

**Identity matters.** Shape objects should be module-level constants (or `useMemo`'d). The wrapper
caches flattened arrays and the native cache key in a `WeakMap` keyed by object identity — a fresh
`{ vertices, cornerRadii }` literal each render defeats both the JS flatten cache and native's path
cache. Same rule libraries already apply to `style` objects and shared values; no new mental model.

### 4.3 `ShapeView` — rendering one shape

```tsx
<ShapeView size={56} shape={Shapes.circle} color={theme.colors.primaryContainer} />
```

| Prop | Type | Meaning |
|---|---|---|
| `shape` | `Shape` | **required** — the silhouette to draw. |
| `size` | `number?` | width/height in dp, and the view's style size. Omit to size from flex — §4.3.2. |
| `color` | `ColorValue?` | fill color. |
| `morphTo` | `Shape?` | second morph endpoint — §4.4. |
| `progress` | `SharedValue<number>?` | externally driven morph position, 0 = `shape`, 1 = `morphTo`. |
| `morphDuration` | `number?` | native-driven autoreversing loop, ms. Ignored when `progress` is set. |
| `morphPointCount` | `number?` | resample density; defaults to the larger endpoint's vertex count. |

What the wrapper does so callers don't:

- Flattens `vertices`/`cornerRadii` into native's flat `Float` arrays, cached by shape identity.
- Mints `shapeId` (`` `${internal-id}@${nativeSize}` ``) as native's path-cache key, so `count`
  identical shapes can share one built path (§3.3 — the mechanism this depends on needs its fix to
  actually pay off).
- Converts `size` to Android physical pixels via `PixelRatio` (iOS points map to layout units 1:1).
  This asymmetry is real and was the source of a shipped bug (§3.4, item 1) — it belongs in the
  wrapper precisely so no call site has to remember it.
- Defaults `morphPointCount` so resampling never loses detail on the higher-vertex endpoint.
- Attaches `useAnimatedProps` **only** when `progress` is passed — an unused Reanimated mapper still
  costs per-view setup at count 100.
- Translates absence of `progress` into native's `morphDurationMs = 0` "externally driven" sentinel,
  so that implementation detail never surfaces publicly.

#### 4.3.1 Non-dp sizes (percentages, "40% of the screen")

`size` is `number` (dp) only — no percentage-string overload. `size` is not just a style dimension:
it scales normalized vertices in `ShapeGeometry.cpp` **and** feeds the native path-cache key. Both
need one concrete number at render time, whereas RN's percentage layout resolves against the parent
box afterwards.

Compute it yourself:

```tsx
const { width } = useWindowDimensions();
<ShapeView size={width * 0.4} shape={Shapes.flower} color={theme.colors.primaryContainer} />;
```

Two consequences follow directly from `size` feeding the cache key:

- **Each distinct size mints its own cache entry.** A step change (rotation, window resize) caches
  once at the new value. Expected, not a leak.
- **Driving `size` continuously from a per-frame value would mint an entry per frame**, defeating the
  cache. `size` is a plain `number`, not a `SharedValue`, on purpose. To grow/shrink continuously,
  animate a wrapping `View`'s `transform: scale` around a fixed-`size` `ShapeView`.

Demonstrated by `ResponsiveShapeDemo` (and `ResponsiveShapeDemoV1`) in the benchmark app.

#### 4.3.2 Flex-child usage with no explicit size

Omit `size` and `ShapeView` behaves like any flex child:

```tsx
<View style={{ flex: 1, flexDirection: 'row' }}>
  <ShapeView shape={Shapes.circle} style={{ flex: 1 }} color={theme.colors.primaryContainer} />
  <ShapeView shape={Shapes.flower} style={{ flex: 2 }} color={theme.colors.secondaryContainer} />
</View>
```

**Why this isn't automatic**: nothing about the native drawing is bounds-aware — `shapeSize` is
consumed as a prop value at commit time and `ShapeGeometry.cpp` scales by that scalar with no notion
of the view's laid-out size. There is no Fabric hook to let native drawing simply "know" its resolved
flex size the way `react-native-svg`'s `<Svg>` can default to `'100%'` (RNSVG's surface is
bounds-driven at the graphics level — a much larger architecture). `@shopify/react-native-skia`'s
`<Canvas>` hits the identical problem on the new architecture and resolves it the same way this does:
it deprecates `onLayout`-based auto-sizing and pushes callers to a JS-side measure callback. So when
`size` is omitted, `ShapeView` measures its own box via `onLayout` and re-renders once the real size
is known. No native changes were needed.

Locked-in consequences (not configurable):

- **Nothing renders until the first layout pass reports real dimensions** — the flex child occupies
  its slot immediately (it is a real `View` throughout), but the shape appears once `onLayout` fires,
  typically the same tick. No placeholder, no flash-then-resize.
- **Every layout change re-measures and re-renders**, minting a fresh cache entry per distinct
  resolved size — same as §4.3.1's step-change behavior.
- **A continuously resizing container churns the cache**, for the same reason as §4.3.1. Prefer
  animating a wrapper's `transform: scale`.

**Non-square boxes**: shapes are always square (native takes one scale scalar, not independent x/y),
so a non-square box does not stretch the shape. `ShapeView` inscribes a square at
`Math.min(measuredWidth, measuredHeight)`, centered. The example above uses unequal `flex` panes
precisely to show this.

**A resize bug worth knowing about**: `FlexShapeDemo`'s ratio-swap button surfaced a real Android
defect where, after swapping, each shape rendered at the *other* pane's previous size. It was
tempting to blame `onLayout` staleness or Android view flattening; it was neither. The actual cause
was the path-cache hash collision in §3.4 item 2 — a 100dp↔200dp swap is an exact 2× scale, which
collides by construction, so each view was handed the other size's cached `Path`. Native was
receiving the *correct* new geometry the whole time. Fixed in the cache, not in the layout path.
The lesson for this API: **the size-derived cache key is correctness-critical, not just a
performance detail.**

Demonstrated by `FlexShapeDemo` (and `FlexShapeDemoV1`).

### 4.4 Morphing — two primitives

**Gesture/state-driven** — caller owns a Reanimated `SharedValue`:

```tsx
const progress = useSharedValue(0); // 0 = circle, 1 = flower
<ShapeView shape={Shapes.circle} morphTo={Shapes.flower} progress={progress} size={56} />
// onPressIn:  progress.value = withTiming(1, { duration: 260 })
// onPressOut: progress.value = withTiming(0, { duration: 260 })
```

Native resamples both endpoints to a matching point count and re-lerps per `progress` write (the
`morphDurationMs = 0` path), kept reachable so gesture-driven interpolation — which needs a value the
app controls — still benefits from native-side resampling.

**Continuous/ambient** — no `progress`, just a duration; runs as a `CABasicAnimation`/`ValueAnimator`
with **zero per-frame JS↔native traffic**. This is the path behind `custom-v2`'s pinned-60 fps result
in §3.2:

```tsx
<ShapeView shape={Shapes.circle} morphTo={Shapes.flower} morphDuration={900} size={48} />
```

**Multi-shape sequences** (Circle → Flower → Sunny → …) are not a native primitive; `morphDuration`
only autoreverses between the two endpoints given. Compose the two primitives instead — drive
`progress` and re-point `shape`/`morphTo` at the next pair as each leg completes:

```tsx
const [i, setI] = useState(0);
const progress = useSharedValue(0);
useEffect(() => {
  progress.value = 0;
  progress.value = withTiming(1, { duration: 700 }, (done) => {
    if (done) runOnJS(setI)((i + 1) % LOOP.length);
  });
}, [i]);
<ShapeView shape={LOOP[i]} morphTo={LOOP[(i + 1) % LOOP.length]} progress={progress} size={40} />
```

Not proposed as a third prop: it saves a few lines for a pattern that is already this short, and a
`sequence` prop would need its own per-leg easing/looping surface to be genuinely more capable.
Demonstrated by `LoadingIndicatorDemo`.

### 4.5 Shapes as a component background

**(a) Compose `ShapeView` behind content** — works today, no new Paper API:

```tsx
<View style={styles.pressable}>
  <ShapeView shape={Shapes.circle} morphTo={Shapes.flower} progress={progress} size={56} />
  <View style={styles.iconOverlay} pointerEvents="none">
    <Icon source="plus" />
  </View>
</View>
```

This is how `FabFlowerDemo` / `FabRotatingShapeDemo` / `LoadingIndicatorDemo` are built.

**(b) A `shape` prop on components that want one** (proposed for `FAB` first):

```tsx
<FAB icon="plus" shape={Shapes.circle} morphTo={Shapes.flower} onPress={…} />
```

`FAB` would render (a) internally, owning the `progress` value and driving it from its existing press
handlers — callers get morphing without learning `ShapeView`'s props, matching how `FAB` already owns
`color`/`size`/animation. Additive: omitting `shape` keeps today's `borderRadius` background, so not
a breaking change.

**Recommendation**: ship **(a)** first (it is implemented and unblocks the loading-indicator/demo
cases). Add **(b)** once a real catalog exists to default it to (§4.6) — a `shape` prop with no
catalog to point at forces callers to hand-build control points, defeating its purpose.

### 4.6 The shape catalog

**Not proposed here.** The benchmark's `simple`/`complex` scenarios (`geometry.ts`) are synthetic
stand-ins built to sidestep licensing; its three real shapes (`circle`/`flower`/`sunny` in
`realShapes.ts`) are a demo-only port, not a resolution. MD3's real catalog is Apache-2.0-sourced
control-point data from AndroidX's `MaterialShapes.kt` (§6.1). Whatever catalog ships plugs into
§4.2's `Shape` with **no change** to `ShapeView` or the morph API — catalog and rendering API are
independent, which is why they are decided separately.

### 4.7 Adding a custom shape (user perspective)

Because `Shape` is a plain literal and not a closed enum, a custom shape needs no extra API:

```ts
import type { Shape } from 'react-native-paper';

// A rounded square, hand-authored: four corners, normalized into [0, 1] x [0, 1].
const roundedSquare: Shape = {
  vertices: [
    { x: 0.1, y: 0.1 },
    { x: 0.9, y: 0.1 },
    { x: 0.9, y: 0.9 },
    { x: 0.1, y: 0.9 },
  ],
  cornerRadii: 0.15, // a single number broadcasts to every vertex
};

<ShapeView size={56} shape={roundedSquare} color={theme.colors.primaryContainer} />;
```

Three rules, which the catalog satisfies by construction but a hand-authored shape may not:

1. **Normalize to `[0, 1] × [0, 1]` and wind consistently** (the catalog and this benchmark both go
   clockwise from 12 o'clock). `ShapeView` scales by `size`; it does not fit or normalize raw
   coordinates for you.
2. **Clamp `cornerRadii` yourself.** The native rounding is an unclamped per-corner cut, so a radius
   larger than the adjoining edges support will self-intersect — exactly the bug that motivated
   `realShapes.ts`'s `clampCornerRadii` (MD3 `Flower`'s real `0.381` radius against its ≈0.08–0.15
   edges). There is no runtime guard in `ShapeView` today (§6.5).
3. **Keep object identity stable** (§4.2) — a module-level `const`, not an inline literal.

Morphing a custom shape is identical to morphing catalog shapes; mismatched vertex counts are handled
by `morphPointCount` resampling, not by the caller.

### 4.8 Porting shapes from `MaterialShapes.kt` (maintainer perspective)

`realShapes.ts` already ports three shapes as a template for the rest, once §6.1 is resolved:

1. **Find the constructor call.** Catalog entries bottom out in a few AndroidX `graphics-shapes`
   builders (`RoundedPolygon.circle()`, `.star()`, `.pill()`, `.rectangle()`) or a literal
   `customPolygon(listOf(…), reps, …)` with inline control points (as `Flower` does). That dictates
   which existing helper (`circleShape`, `starShape`, `customPolygon`/`doRepeatMirrored`) applies.
2. **Port the builder's math, not its output.** Those helpers are direct translations of the Kotlin
   arithmetic, so a new shape built on an already-ported builder needs only its parameters.
3. **Check for a `normalized()` step.** AndroidX fits some shapes' bounding boxes into a unit square
   via one uniform scale, which is not always a no-op — `starShape`'s comment works through why
   `Sunny`'s `radius`/`innerRadius`/`rounding` all carry the same `× 0.5`. Read what `normalized()`
   does per shape; don't assume `× 1`.
4. **Run `clampCornerRadii` over the result.** AndroidX's corner algorithm auto-clamps rounding to
   what each corner's edges support; this renderer's simpler unclamped cut does not. **Not
   optional** — it is what turns a numerically-correct port into one that renders correctly here.
5. **Reconsider vertex count for curve fidelity.** AndroidX's arc-based corners can draw a true
   circle from ~10 vertices; a single-cubic-per-corner approximation cannot — `realShapes.ts`'s
   `circle` uses 60 to keep the per-corner bulge imperceptible. Match AndroidX's count only when the
   vertices *are* the shape's identity (as `Flower`'s are).
6. **Record provenance in the port** — source file and line range, license, and which parts were
   ported verbatim vs. reimplemented against this renderer's simpler corner model.

None of this touches `ShapeView`, `Shape`, or the morph API: a ported shape is just another `Shape`
constant, exactly like a user's custom one.

## 5. Alternatives considered

- **Ship `custom-v2` instead of `custom` (v1).** This was the earlier recommendation and is now
  deferred rather than rejected — see §3.6. v2 wins on mechanism (zero per-frame traffic) and on one
  morph cell, but carries an unexplained ~2–3.8× mount penalty from count 20 up. Revisit once §6.2's
  profiling lands; the API does not change either way.
- **Ship Skia-based shapes.** Rejected as a per-instance design (§3.1): the iOS mount cliff and
  Android morph collapse are per-`<Canvas>` overhead, which `skia-single` removes (~13× faster mount,
  pinned 60 fps). Skia also costs ~3.7 KB more gzip on web than SVG (99,703 B vs. 95,885 B over a
  60,900 B baseline; the custom component has no web payload).
  ↳ **Open ask**: is a `skia-single`-style shape system worth prototyping before ruling Skia out
  entirely, given it closes the exact gap that disqualified `skia`?
- **Ship `react-native-svg`-based shapes.** Rejected: 21–27 fps morph at Android count 100 and the
  largest JS heap growth measured (+64/+92 MB). It is the most portable option and the least
  performant at scale.
- **Expose the raw native props directly.** Rejected: this is what the demos did before the wrapper,
  and it forced every call site to hand-flatten vertices, hand-mint cache keys, hand-convert dp→px
  (the source of a real bug — §3.4) and hand-wire Reanimated. §4.1.
- **A `Shape` class/builder.** Rejected: shapes are finite static catalog data; a builder implies
  runtime construction nothing here needs, and plain objects are what native already consumes.

## 6. Open questions

1. **Licensing for the real MD3 catalog** (§4.6) — legal review, or an independently re-derived
   control-point set. Blocks the catalog, not the API.
2. **Profile `custom-v2`'s remaining mount cost** (§3.3). The geometry-cache fix is done and measured
   (5–8% on Android, noise-level on iOS) and the ~3× gap survived it, so the next step is a real
   profiler on the mount path — Systrace/Perfetto on Android, Instruments on iOS — to attribute the
   time among the listed suspects (per-view prop count and shadow-node prop copies, Android's
   per-view `post {}`, `ReadableArray` conversion). This gates promoting v2 back to the primary
   recommendation.
3. **Web support for `custom-v2`.** It is Fabric-only today; `RESULTS.md`'s web `custom` rows are
   v1's Canvas2D fallback, and v2 ships only an inert `View` stub on web. The encouraging part: v1's
   Canvas2D path is fast and jank-free (single-digit-ms mounts, flat 60 fps at count 100), so porting
   a similar fallback to the v2 contract looks viable rather than risky — but it must be built and
   measured, or `ShapeView` needs a documented native-only carve-out.
4. **Token-driven morph parameters.** Should `morphDuration`/`morphPointCount` be
   theming/token-driven (MD3 defines standard morph durations/easings) rather than freeform numbers
   at every call site? Likely resolves itself once §4.5(b)'s `shape` prop exists and can own defaults.
5. **Should `ShapeView` validate shapes in `__DEV__`?** §4.7's clamping and normalization rules are
   currently documentation-only. A dev-mode warning for out-of-range vertices or self-intersecting
   radii would catch the exact failure that `clampCornerRadii` was written for.
6. **Re-measure before treating any number as launch-blocking.** Needed: real iOS hardware (the
   current iOS dataset is a simulator on Mac silicon), multiple samples per cell, web coverage for
   `skia`/`custom-v2`/`skia-single`, and any web memory instrument at all. Directionally the findings
   are strong and cross-platform consistent; the absolute figures are not guarantees (§3.5).
