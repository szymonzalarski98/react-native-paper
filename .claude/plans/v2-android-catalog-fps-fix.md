# Plan: Android catalog @100 fps fix (v2) — regression-safe

**Goal:** Raise `custom-v2` Android catalog/morph @100 from **37.1 fps** to **≥55 fps** without regressing mount time, morph-sync correctness, or iOS behavior.

**Context:** Mount fixes are already landed in the working tree. The remaining P1 failure is runtime: the catalog morph benchmark (`ShapeScreenCustomV2` `CatalogMorphCell`) drives 100 independently-leg-cycling shapes via a Reanimated `SharedValue` `progress` — this is **externally-driven morph** (`morphDurationMs = 0`). On every leg change each cell rebuilds its `from`/`to` geometry pair synchronously on the Android UI thread inside `commitV2Update()`. 100 cells × (`buildRoundedPolygon` + `equalizeCubicsDeCasteljau` + `alignForMorph`) arriving in a narrow window drops frames.

**Non-goals / guard rails:**
- Do **not** change the public `ShapeView` API.
- Do **not** remove or weaken v1 `pathData` native path.
- Do **not** slim props on morph/progress paths (already caused stale-vertex flashes).
- Do **not** port Android's full `pendingPair` hold logic to iOS (it froze animation there).
- Do **not** reintroduce `onAfterUpdateTransaction` (measured 2.5× slower).
- Keep the golden parity test passing.

---

## 1. Root cause summary (confirmed)

| Path | Android catalog morph @100 | v1 simple↔complex @100 |
|---|---|---|
| Driver | `useShapeLegCycle` → `progress` SharedValue, `morphDurationMs=0` | `withRepeat` on the same `progress` SharedValue, but endpoints are static |
| Geometry builds | Every leg change: `buildRoundedPolygon` ×2, `equalizeCubicsDeCasteljau` ×2, `alignForMorph` ×1 per cell | Once at mount; only `progress` prop write per frame |
| Thread | UI thread (`commitV2Update` posted Runnable) | UI thread prop write only |
| Result | 37.1 fps | 55.2 fps |

iOS is fine (60 fps) because the iPhone 17 Pro simulator/Mac silicon is much faster; the real Mi A2 Lite cannot absorb the burst.

---

## 2. Fix strategy (prioritized)

### 2.1 Worker-thread geometry prep for externally-driven morph (P0)

Move the expensive `buildRoundedPolygon`/`equalizeCubicsDeCasteljau`/`alignForMorph` chain off the UI thread for the externally-driven path (`morphDurationMs == 0`). The native-driven path (`ValueAnimator`) can stay on UI thread because it builds once and then only interpolates per frame.

**Implementation (Android):**
1. Add a small fixed thread pool (or `HandlerThread` + coroutine/AsyncTask if available, but prefer plain Java/Kotlin to avoid deps) in `RNPaperShapeView.kt` companion — e.g. `Executors.newFixedThreadPool(2)` named `shapeGeometryExecutor`.
2. In `commitV2Update()`, when `hasMorph && morphDurationMs == 0`:
   - Snapshot all needed inputs (`shapeId`, `vertices`, `cornerRadii`, `morphToShapeId`, `morphToVertices`, `morphToCornerRadii`, `shapeSize`, `morphPointCount`, current `progress`, `lastMorphFromKey`, `lastMorphToKey`).
   - If both endpoints are already cached as exact cubics and the aligned pair can be reused, skip the worker.
   - Otherwise submit a `Runnable` to `shapeGeometryExecutor`.
   - In the posted UI-thread continuation:
     - Verify the props haven't changed again (compare snapshot keys to current `isPendingSync()` inputs).
     - Assign `v2FromCubics`/`v2ToCubics`, update `lastMorphFromKey`/`lastMorphToKey`, clear `awaitingShapeCommit`, set `rejectHighProgress` if new pair, and `invalidate()`.
3. While geometry is being built, `onDraw` must keep showing the **previous leg** (or nothing if first leg). Reuse the existing `awaitingShapeCommit`/`isPendingSync()` guards: set `awaitingShapeCommit = true` when kicking off the worker and clear it in the continuation.
4. `setProgress` must continue to honor `isPendingSync()` / `awaitingShapeCommit` (store progress but do not invalidate) so the Reanimated fast path doesn't force draws against stale endpoints.

**Correctness / regression protection:**
- The existing morph-sync state machine (`rejectHighProgress`, `awaitingShapeCommit`, `isPendingSync`) is preserved; only the *location* of the geometry build changes.
- Snapshot validation prevents applying a worker result to a view whose props have already moved to the next leg.
- The native-driven (`morphDurationMs > 0`) path is **not** moved to the worker to avoid threading the `ValueAnimator`/`progress` lerp; it remains a fast single UI-thread build.

### 2.2 Aligned morph-pair cache (P0 / can ship together)

Even after offloading, a catalog leg may reappear many times. Cache the *result* of `alignForMorph` keyed by `(fromKey, toKey, morphPointCount)` so repeated legs avoid all geometry work.

**Implementation:**
- Add an LRU cache (e.g. 64 entries) in the Android companion: `alignedPairCache: LruCache<String, Pair<FloatArray, FloatArray>>` keyed by `"$fromKey->$toKey@$morphPointCount"`.
- In `commitV2Update()` / worker:
  1. Check `cachedExactCubics(fromKey)` and `cachedExactCubics(toKey)` first (already exists).
  2. Check `alignedPairCache` for the aligned pair.
  3. Only if both miss, run `equalizeCubicsDeCasteljau` + `alignForMorph`.
- Store the aligned `fromEq`/`toEq` arrays in the cache.

**Correctness:**
- `alignForMorph` is deterministic for a given `(fromEq, toEq)` pair; caching is safe.
- Memory bounded by LRU.

### 2.3 Optional: optimize `alignForMorph` (P1, only if still needed)

Current `alignForMorph` is O(n²) over anchor points. Catalog shapes have ≤~60 vertices, but repeated 100× per frame burst still adds up. If worker offloading + pair cache does not close the gap alone:
- Replace the brute-force search with a heuristic: try a small set of candidate shifts seeded by the nearest anchor from each shape's centroid or bounding-box corner, then verify with the same cost function.
- Keep a slow-path brute-force fallback for small n or when heuristic cost is high.
- Must be parity-tested against the existing golden/brute-force output.

**Decision rule:** Apply only if post-offload benchmark still <55 fps.

### 2.4 Native sequence morph / `<LoadingIndicator>` model (P2, product)

The ultimate fix for multi-shape sequences is to build all N endpoint geometries once at mount and cycle through them natively, eliminating per-leg Fabric commits entirely. This is out of scope for this benchmark fix but should remain on the product roadmap.

---

## 3. Files to modify

| File | Change |
|---|---|
| `benchmarks/shapes/packages/react-native-paper-shape-view/android/src/main/java/com/paper/shapeview/RNPaperShapeView.kt` | Add worker executor; move externally-driven geometry build off UI thread; add aligned-pair LRU cache; preserve `pendingPair` sync guards. |
| `benchmarks/shapes/packages/react-native-paper-shape-view/common/cpp/ShapeGeometry.{h,cpp}` | Optional `alignForMorph` heuristic only if needed. |
| `benchmarks/shapes/packages/react-native-paper-shape-view/common/cpp/__tests__/golden_test.cpp` | Add heuristic parity test if 2.3 is applied. |
| `benchmarks/shapes/docs/android-morph-pending-pair-sync.md` | Document worker-thread geometry build. |
| `benchmarks/shapes/docs/v2-implementation-handoff.md` | Update scorecard after benchmark. |
| `benchmarks/shapes/results/RESULTS.md` | Append new Android catalog @100 fps numbers. |

**No changes to:**
- `ShapeView.tsx` (prop contract is correct).
- `RNPaperShapeViewNativeComponent.ts` (codegen spec unchanged).
- iOS `RNPaperShapeView.mm` (no iOS regression; leave as is).
- Web fallback.

---

## 4. Verification plan

### 4.1 Automated / build

1. **Golden test:** `bash packages/react-native-paper-shape-view/common/cpp/__tests__/run_golden_test.sh` — must pass before and after.
2. **TypeScript check:** `yarn tsc --noEmit` in the benchmark workspace.
3. **Android build:** `./gradlew :react-native-paper-shape-view:compileDebugKotlin --console=plain` and `:app:assembleDebug`.

### 4.2 Functional QA

1. **Catalog morph @100 visual pass (Release):**
   - Run `yarn android:release`.
   - Navigate to `custom-v2` → `catalog` → `morph` → `count=100`.
   - Watch for 30+ seconds: no wrong-shape flashes; debug text (`#{index} leg→to`) matches rendered shape; animation is smooth.
2. **Simple/complex morph @100:** must remain 60 fps.
3. **Static mount @1/20/100:** must not regress vs current working tree (gate ≤1.5× v1).
4. **iOS Release sanity:** `yarn ios:release`, same visual pass, must remain 60 fps.

### 4.3 Benchmark gating

Record fresh `results/android/results.json` and compare:

| Cell | Current | Target |
|---|---|---|
| `custom-v2` catalog/morph @100 fps | 37.1 | ≥55 |
| `custom-v2` simple↔complex morph @100 fps | 60.0 | ≥55 (keep) |
| `custom-v2` static mount @100 | 83.3 ms | ≤1.5× v1 |
| `custom` simple↔complex morph @100 fps | 55.2 | unchanged within noise |

Use `node scripts/compare-results.mjs` (adapt paths if comparing `android/results.json` against a saved pre-fix snapshot).

---

## 5. Rollback triggers

Stop and revert if any of the following occur during verification:
- Wrong-shape flashes return in catalog morph.
- Mount @100 regresses above 1.5× v1.
- iOS morph FPS drops below 55.
- Golden test fails.
- Release build crashes on geometry worker thread.

---

## 6. Implementation order

1. Add aligned-pair cache (safe, measurable win even without worker).
2. Add worker-thread geometry build for externally-driven morph.
3. Run golden test + debug build + visual QA.
4. Release benchmark; if <55 fps, apply optional `alignForMorph` heuristic.
5. Update docs/results and commit.
