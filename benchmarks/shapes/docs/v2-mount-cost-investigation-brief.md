# Brief: investigate `custom-v2` mount cost (~3× vs v1 @ count 100)

Handoff for a profiling/investigation agent. **Goal:** attribute where time goes in the v2 mount path and propose a fix that closes most of the gap with v1 — without regressing morph correctness (pendingPair / rejectHighProgress fixes must stay).

---

## Problem statement

`custom-v2` uses the same native view as v1 but a different Fabric prop contract (vertices + `shapeId` instead of pre-built cubic arrays). It holds **60 fps morph everywhere** but is **~2× slower to mount @ count 20** and **~3× @ count 100** on both platforms.

The gap **scales with instance count** and is **small at count 1** → suspects are per-view Fabric/native overhead, not “C++ geometry is inherently 3× slower.”

| Platform | custom v1 mount @100 | custom-v2 mount @100 | Ratio |
|---|---|---|---|
| iOS (baseline Jul-30) | 9.2 ms | 31.4 ms | 3.4× |
| iOS (new Aug-12 post morph-sync) | 11.4 ms | 33.6 ms | 2.9× |
| Android (baseline Jul-30) | 80.0 ms | 273.3 ms | 3.4× |

| count | iOS v1 (new) | iOS v2 (new) |
|---|---|---|
| 1 | 2.9 ms | 2.8 ms (~equal) |
| 20 | 6.0 ms | 11.8 ms (~2×) |
| 100 | 11.4 ms | 33.6 ms (~3×) |

**Success gate (from RFC):** v2 mount @100 within ~1.5× v1 on both platforms, morph unchanged.

---

## Repo layout

```
benchmarks/shapes/                          # standalone benchmark app (yarn install HERE)
  src/variants/custom/
    ShapeScreenCustom.tsx                   # v1 benchmark screen
    ShapeScreenCustomV2.tsx                 # v2 benchmark screen
    ShapeViewV1.tsx                         # v1 public wrapper
  src/shared/metrics/mount.ts               # mount harness (median of 20 layout commits)
  src/App.tsx                               # picker + full suite
  results/baseline/results.json             # pre-morph-sync, simple/complex only
  results/new/results.json                  # iOS post-fix, includes catalog
  docs/RFC-shapes-api.md                    # §3.3, §6.2 — suspects listed
  packages/react-native-paper-shape-view/
    src/ShapeView.tsx                       # v2 public API → native v2 props
    src/RNPaperShapeViewNativeComponent.ts  # Codegen: v1 + v2 props on one component
    common/cpp/ShapeGeometry.{h,cpp}        # v2 geometry (ported from geometry.ts)
    android/.../RNPaperShapeView.kt           # v1 + v2 draw + commitV2Update
    android/.../RNPaperShapeViewManager.kt    # Fabric setters, ReadableArray→FloatArray
    ios/RNPaperShapeView.mm                 # updateProps, v2 cache-before-build
```

---

## What was already tried (do not re-litigate without new evidence)

### Fixed: geometry cache lookup order (commit `06697247`)

Both platforms now check **`shapeId` cache before** calling `buildRoundedPolygon`. Previously every view ran C++ build even when cache would hit.

**Result:** −5–10% mount @100. **Gap remained ~3×.**

### Fixed: morph-sync (correctness, not perf)

- Android: `pendingPair` / `isPendingSync()` / `awaitingShapeCommit` in `RNPaperShapeView.kt`
- iOS: `_rejectHighProgress` only (full Android pending port **reverted** — broke animation)

See `docs/android-morph-pending-pair-sync.md`, `docs/ios-morph-glitch-investigation.md`.

### Reverted / failed experiments

| Experiment | Outcome |
|---|---|
| `onAfterUpdateTransaction` → `commitV2Update()` on Android | **~2.5× slower** @ count 100 vs cheaper `post {}` batching (comment in `RNPaperShapeView.kt` ~L160–169) |
| iOS full pendingPair port | Broke animation |
| Prop slimming / token-only catalog props | Reverted with failed fixes |
| `PROGRESS_VIA_REACT_STATE` (Krok 4) | Debug only; `false` in production |

### Android `scheduleV2Update()` design (read before changing)

Fabric delivers **one `@ReactProp` setter per field**. Setters only store + call `scheduleV2Update()` which coalesces to **one `post { commitV2Update() }` per commit**. Intentional tradeoff vs `onAfterUpdateTransaction`.

---

## v1 vs v2 — what differs on mount (static benchmark cell)

Benchmark **static** mode @ count 100: 100 identical shapes (same `shapeId`), mount timer waits for 100× `onLayout`.

### v1 wire props (per view)

```tsx
<RNPaperShapeView pathData={staticCubics} color="#6750A4" />
```

- JS pre-computes cubics once (`useMemo` / module scope in benchmark)
- Native: hash cache + Path build on miss
- **2–3 props**, large `pathData` array but **same reference** reused across 100 cells in benchmark

### v2 wire props (per view, via `ShapeView`)

From `ShapeView.tsx` `buildNativeProps()`:

```ts
shapeId, shapeSize, vertices, cornerRadii, color
// morph adds: morphToShapeId, morphToVertices, morphToCornerRadii, morphPointCount, morphDurationMs
```

- **5 props static**, up to **11 morph**
- Short arrays (~16–32 floats) but **new copies through Fabric** each mount
- Native should **cache hit on shapeId** for views 2–100 in static/simple scenario

### Hypothesis table (RFC §3.3 / §6.2)

| Suspect | Scales with count? | Where to look |
|---|---|---|
| 9 Fabric setters × views (Android) | Yes | Systrace: `RNPaperShapeViewManager.set*` |
| `ReadableArray` → `FloatArray` per setter | Yes | `RNPaperShapeViewManager.kt` `toFloatArray()` |
| Shadow node clone + `std::vector<Float>` prop copies (iOS) | Yes | Instruments: `RNPaperShapeView updateProps` |
| `post { commitV2Update() }` × 100 views | Yes (Android) | Systrace: Choreographer/Handler |
| C++ `buildRoundedPolygon` on cache miss | No (1× per shapeId) | Trace JNI / `ShapeGeometry.cpp` — should be ~1/100 of time |
| JS `ShapeView` flatten / WeakMap | Maybe | Hermes sampler; compare v2 screen vs raw native |
| Morph path accidentally run on static mount | Would show in morph cells only | Verify static branch in `commitV2Update` / iOS `hasV2Morph` |

---

## Key code paths

### Android static mount (v2)

```
setShapeId / setVertices / setCornerRadii / setShapeSize / setColor
  → scheduleV2Update() → post { commitV2Update() }
    → pathForShapeId(shapeId) ?: buildRoundedPolygon + getOrBuildPath
    → invalidate → onDraw
```

`commitV2Update()` static branch: `RNPaperShapeView.kt` ~L315–328.

### iOS static mount (v2)

```
updateProps → staticChanged check
  → cachedPathForShapeId(shapeId) on hit
  → else buildRoundedPolygon + pathForKey
```

`RNPaperShapeView.mm` ~L411–440.

### Benchmark entry points

```sh
cd benchmarks/shapes
yarn ios:release    # or yarn android:release
```

App: **Approach `custom-v2`**, **Scenario `simple`**, **Count `100`**, **Mode `static`** → **Run mount benchmark (20×)**.

Full suite: 162 cells/platform (includes catalog — use for regression, not initial profiling).

Mount metric: median layout-commit ms, 20 runs, first 3 discarded warmup (`mount.ts`).

---

## Profiling plan (recommended)

1. **Reproduce** single cell: `custom-v2` / `simple` / `100` / `static` Release.
2. **Compare** same cell `custom` (v1) as baseline trace.
3. **Android:** Perfetto/Systrace — filter `RNPaperShapeView`, `commitV2Update`, `buildRoundedPolygon`, Fabric mount, `ReadableArray`.
4. **iOS:** Instruments Time Profiler + Points of Interest on `updateProps`, `buildRoundedPolygon`, `cachedPathForShapeId`.
5. **Sanity:** count C++ builds — expect **1** per distinct `shapeId` @ count 100 simple, not 100.
6. **Optional micro-benchmark:** temporary native logging counter in `buildRoundedPolygon` / cache miss path.

---

## Constraints for fixes

- Do **not** break morph-sync fixes (catalog @100 / externally-driven `progress`).
- Do **not** reintroduce `onAfterUpdateTransaction` per-view batching without measuring (known regression).
- Prefer fixes that reduce **per-view Fabric traffic** or **array copying**, not disabling cache.
- Keep v1 prop path working — same native class serves both contracts.
- Golden test: `common/cpp/__tests__/run_golden_test.sh` must pass after geometry changes.

---

## Related numbers (iOS new, catalog static @100)

| Approach | mount ms |
|---|---|
| custom v1 | 17.9 |
| custom-v2 | 35.8 |

Catalog = 34 unique shapeIds → expect more cache misses than simple; still compare v1 vs v2 overhead per view.

---

## Deliverables expected from investigation agent

1. **Trace summary:** where % of mount time goes (top 3 frames/stacks), both platforms if possible.
2. **Confirmed or ruled out** each suspect in the hypothesis table.
3. **One minimal fix PR plan** (smallest change with expected impact), or explicit “needs architectural change” with evidence.
4. **Re-benchmark** at least: `custom-v2` / `simple` / `1,20,100` / mount static vs v1 same cells.

---

## Git state (Aug 2026)

- Morph-sync fixes committed (`169f63b6 fixed morphing sync` or later).
- Benchmark includes `catalog` morph; v2 debug overlay in `ShapeScreenCustomV2` CatalogMorphCell (remove before fair cross-approach FPS; irrelevant for static mount).

---

## References

- `docs/RFC-shapes-api.md` — §3.3, §3.6, §6.2
- `results/baseline/README.md` — baseline methodology
- `scripts/compare-results.mjs` — baseline vs new diff
