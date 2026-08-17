# Handoff: custom-v2 mount fixes → Paper `ShapeView` implementation

For the **programming agent** picking up native/RN work. Includes metrics, files changed, open items, and **product decision: v1 vs v2 + required fallbacks**.

---

## Product decision: do we need v2?

### Short answer

| Layer | Ship in Paper? | Backend |
|---|---|---|
| **Public API** `ShapeView` + `Shape` `{ vertices, cornerRadii }` | **Yes — always** | N/A (RFC §4) |
| **Native iOS/Android** | **Yes — v2 default** | vertices → `ShapeGeometry.cpp` |
| **Web** | **Yes — v1-style fallback required** | JS cubics → Canvas2D (`ShapeView.web.tsx` pattern) |
| **v1 native (`pathData`) in public API** | **No** | benchmark / internal fallback only |

Paper does **not** expose `pathData` / `roundedPolygonCubics` to app authors. The RFC public surface is the **wrapper**, not Fabric props.

Real Paper use cases (FAB, loading indicator, shaped backgrounds) are **1–5 shape instances**, not benchmark `@ count 100`. Stress-test numbers inform architecture; they are not launch requirements for a single morphing FAB.

### Architecture (target)

```
┌─────────────────────────────────────────┐
│  Public API (ship): ShapeView + Shape   │
└─────────────────┬───────────────────────┘
                  │
        ┌─────────┴─────────┐
        ▼                   ▼
   Native (iOS/Android)     Web
   backend: v2              backend: v1 Canvas2D fallback
   (vertices → C++)        (same Shape → cubics in JS)
```

### Why v2 as native default (post-fix Aug 2026)

1. **Single geometry source** — `common/cpp/ShapeGeometry.cpp`; no duplicate `geometry.ts` maintenance.
2. **MD3 catalog** — `Shape` matches AndroidX `RoundedPolygon` / `realShapes.ts`; port path is direct.
3. **Mount gate closed** on native after perf fixes (see metrics below) — RFC §1 “ship v1 because v2 is 3× slow” is **outdated** for native.
4. **Morph at scale** — zero per-frame Fabric `progress` when using `morphDuration`; v2 holds 60 fps @100 Android where v1 reads ~50 fps (relevant only for multi-morph UIs, not FAB).

### Why v1 remains necessary (as fallback, not public API)

1. **Web** — v2 native contract has **no web renderer** today (`ShapeView.web.tsx` is stub/inert for v2 path). v1 Canvas2D fallback is **fast** (single-digit ms mount, 60 fps @100 in benchmark). **Paper cannot ship shapes on web without this fallback** (or an equivalent port of v2 contract to Canvas2D).
2. **Conservative escape hatch** — keep v1 `pathData` path in the **same** `RNPaperShapeView` class for regression comparison and emergency backend switch behind `ShapeView` if v2 morph edge cases appear in production.
3. **Do not maintain two public APIs** — `ShapeViewV1.tsx` / `ShapeScreenCustom.tsx` stay in benchmark only.

### RFC alignment

- **§4** — public API is `ShapeView` / `Shape` (v2-shaped); unchanged.
- **§5 “Ship custom-v2 instead of custom (v1)”** — was deferred pending mount profiling; **native profiling + fixes done Aug 2026** → promote v2 as native default; update RFC §1/§5 when committing.
- **§6.2 mount profiling** — largely resolved on native; remaining: **Android catalog morph FPS** (runtime, not mount).
- **§6.3 Web support for custom-v2** — **still open**; implement via v1 Canvas2D fallback behind same `ShapeView` API.

---

## Required fallbacks (implementation checklist)

### 1. Web fallback (P0 for web platform)

- **File:** `packages/react-native-paper-shape-view/src/ShapeView.web.tsx`
- **Behavior:** Accept same `ShapeView` props (`shape`, `size`, `morphTo`, `progress`, `morphDuration`, …).
- **Implementation:** Reuse v1 approach — `geometry.ts` / `roundedPolygonCubics` + Canvas2D (or SVG path), same as current web `custom` benchmark rows.
- **Gate:** web mount ≤ single-digit ms @100, morph ≥55 fps (benchmark already shows v1 web is fine).
- **Do not** expose `pathData` publicly; fallback is internal to the package.

### 2. Native v1 path preserved (P1 — internal)

- **Files:** `RNPaperShapeView.kt`, `RNPaperShapeView.mm` — v1 props (`pathData`, `fromPathData`, `toPathData`, `progress`) must keep working.
- **Use:** benchmark regression, optional compile-time or runtime backend flag for debugging — **not** documented for Paper consumers.
- **Do not remove** until web v2-equivalent exists and native v2 has soak time.

### 3. Morph-sync guards (P0 — do not regress)

| Platform | Mechanism | Doc |
|---|---|---|
| Android | `pendingPair`, `isPendingSync()`, `awaitingShapeCommit`, `rejectHighProgress` | `docs/android-morph-pending-pair-sync.md` |
| iOS | `_rejectHighProgress` only (no full Android pending port) | `docs/ios-morph-glitch-investigation.md` |

**Prop slimming** (`shapeGeometryWarm`) must apply **static mount only** — never omit `vertices` on morph (`morphTo` or `progress` present). Omitting vertices on morph caused stale Fabric shadow-node arrays → wrong-shape flash on leg change (fixed Aug 2026).

### 4. Reanimated attachment (P0)

- `SizedShapeViewPlain` / plain `NativeShapeView` for **static** and **native-driven morph** (`morphDuration`, no `progress`).
- `SizedShapeViewReanimated` **only** when `progress: SharedValue` is passed (catalog morph, gesture-driven).
- See `ShapeViewV1.tsx` `renderShape()` for the same split pattern.

---

## Goal (P0 gates)

**v2 wins vs v1** when all hold simultaneously; morph-sync fixes must stay.

| # | Metric | Condition |
|---|---|---|
| 1 | Mount @100 | v2 ≤ 1.5× v1 (simple + complex), iOS + Android |
| 2 | Mount @20 | v2 ≤ 1.5× v1 |
| 3 | Morph FPS | v2 ≥ 55 fps @1/20/100 (simple-to-complex-morph) |
| 4 | Morph @100 Android | v2 > v1 (mechanism advantage) |
| 5 | Catalog @100 FPS | v2 ≥ 55 fps (P1 — Android still failing) |
| 6 | Mount @1 | v2 ≤ v1 (maintain) |
| 7 | Memory @100 | v2 ≤ 1.2× v1 (P2 — noisy, do not gate on single sample) |

---

## Metrics after mount fixes (Release, Aug 13 2026)

### iOS — `results/new/results.json`

| Cell | v1 | v2 | v2/v1 | Gate |
|---|---|---|---|---|
| simple @1 | 4.2 ms | 3.4 ms | 0.82× | ✅ |
| simple @20 | 6.2 ms | 4.8 ms | 0.77× | ✅ |
| simple @100 | 9.1 ms | 12.8 ms | 1.39× | ✅ |
| complex @100 | 12.1 ms | 11.2 ms | 0.92× | ✅ |
| catalog @100 mount | 18.7 ms | 12.2 ms | 0.65× | ✅ |
| morph @100 fps | 60 | 60 | — | ✅ |
| catalog @100 fps | 60 | 60 | — | ✅ |

Pre-fix baseline (Jul 30): v2 @100 simple **31.4 ms** (3.43× v1) → post-fix **12.8 ms** (−59%).

### Android — `results/android/results.json`

Device in file: `android simulator/device` (confirm on **Samsung A12** / Mi A2 Lite for parity with older notes).

| Cell | v1 | v2 | v2/v1 | Gate |
|---|---|---|---|---|
| simple @1 | 28.5 ms | 23.6 ms | 0.83× | ✅ |
| simple @20 | 40.4 ms | 29.9 ms | 0.74× | ✅ |
| simple @100 | 91.6 ms | 83.3 ms | 0.91× | ✅ |
| complex @100 | 117.3 ms | 79.9 ms | 0.68× | ✅ |
| catalog @100 mount | 389.8 ms | 99.7 ms | 0.26× | ✅ |
| morph @100 fps | **49.6** | **60.0** | v2 wins | ✅ |
| **catalog @100 fps** | 55.2 | **37.1** | — | **❌ P1** |

Pre-fix (`results/android/results-old.json`): v2 @100 simple **357.5 ms** (4.34×) → post-fix **83.3 ms** (−77%).

### Poor / open metrics (next agent focus)

| Priority | Metric | Value | Target | Notes |
|---|---|---|---|---|
| **P1** | Android catalog @100 **fps** | 37.1 | ≥55 | Runtime: 100× progress-driven catalog morph; mount catalog OK (99.7 ms) |
| P2 | iOS simple @100 | 12.8 vs v1 9.1 | ≤1.5× ✅ | Slower than v1 but gate closed |
| P2 | Memory | high variance | ≤1.2× v1 | GC noise — multi-sample only |
| QA | iOS catalog morph visual | user reported flash pre slimming fix | no flashes | Re-verify after `slimStatic` fix |
| Ops | Android physical A12 re-run | simulator in JSON | same device as baseline | Trend credible; HW confirmation optional |

---

## Root cause & fixes (mount gap)

Gap scaled with `count`, @1 remis → **per-view Fabric/RN overhead**, not C++ geometry.

| Suspect | Verdict | Fix applied |
|---|---|---|
| C++ `buildRoundedPolygon` ×100 | Ruled out (06697247: −5–10% only) | cache-before-build (prior commit) |
| Reanimated on static @100 | **Confirmed** | `SizedShapeViewPlain` → plain `NativeShapeView` |
| Fabric prop / vector copies | **Confirmed** | `shapeGeometryWarm()` — slim static only, per commit |
| Android `ReadableArray→FloatArray` in setter | **Confirmed** | defer to `commitV2Update`; early cache return |
| Prop slimming on morph | **Bug** (stale vertices) | slim **only** when `!morphTo && !progress` |
| `onAfterUpdateTransaction` | Ruled out (~2.5× slower) | do not use |
| iOS full `pendingPair` port | Ruled out (breaks animation) | do not use |

### Do not repeat without new evidence

- `onAfterUpdateTransaction` → `commitV2Update` on Android
- iOS full pendingPair port
- Prop slimming on morph or progress-driven paths
- Re-litigating geometry cache order alone (insufficient for 3× gap)

---

## Files touched (uncommitted working tree)

```
packages/react-native-paper-shape-view/
  src/ShapeView.tsx                 # Plain vs Reanimated split; slimStatic; shapeGeometryWarm
  src/ShapeView.web.tsx             # Web fallback — MUST implement/keep v1 Canvas2D path
  src/RNPaperShapeViewNativeComponent.ts  # Codegen v1+v2 props (unchanged this session)
  android/.../RNPaperShapeView.kt   # defer ReadableArray; early cache; morph-sync unchanged
  android/.../RNPaperShapeViewManager.kt
  ios/RNPaperShapeView.mm           # static/morph cache guards; rejectHighProgress flow
  common/cpp/ShapeGeometry.{h,cpp}  # unchanged; golden test must pass

benchmarks/shapes/src/variants/custom/
  ShapeScreenCustom.tsx             # v1 benchmark (pathData)
  ShapeScreenCustomV2.tsx           # v2 benchmark (ShapeView)
  ShapeViewV1.tsx                   # Reference: plain vs Animated split

results/
  new/results.json                  # iOS post-fix
  android/results.json              # Android post-fix
  android/results-old.json          # Android pre-fix comparison
  baseline/results.json             # Jul 30 pre-morph-sync

docs/
  v2-mount-cost-investigation-brief.md
  android-morph-pending-pair-sync.md
  ios-morph-glitch-investigation.md
  RFC-shapes-api.md                 # §1/§5 need update re: v2 native default

scripts/compare-results.mjs
```

**Golden test:** `common/cpp/__tests__/run_golden_test.sh` — PASS after changes.

---

## Repro & comparison

```sh
cd benchmarks/shapes
yarn ios:release      # → results/new/results.json
yarn android:release  # → results/android/results.json

node scripts/compare-results.mjs   # baseline vs new (edit paths if needed)
```

Minimal regression set: `custom` + `custom-v2` × simple/complex × mount @1/20/100 + morph fps @1/20/100 + catalog @100 mount+fps.

---

## Next agent tasks (priority order)

1. **Commit** mount + morph-slimming fixes; update `RESULTS.md` and RFC §1/§5 (v2 native default).
2. **Web fallback** — ensure `ShapeView.web.tsx` implements full v1 Canvas2D behind same API (P0 if Paper ships web).
3. **Android catalog @100 fps** (37 → ≥55) — profile runtime morph, not mount; Systrace `commitV2Update`, leg-change path.
4. **Visual QA** — catalog/morph/100 iOS+Android, 30+ s, no wrong-shape flashes.
5. **Optional** — Android A12 physical re-run; multi-sample iOS real device.

---

## Scorecard (Aug 13 data)

```
[x] iOS mount @100 simple/complex ≤1.5× v1
[x] Android mount @100 simple/complex ≤1.5× v1
[x] Morph v2 @100 ≥60 fps iOS
[x] Morph v2 @100 > v1 Android (60 vs 49.6)
[x] iOS catalog @100 fps ≥55
[x] Golden test pass
[ ] Android catalog @100 fps ≥55          ← P1
[ ] Web ShapeView fallback complete       ← P0 for web ship
[ ] Visual morph-sync QA
[ ] Commit + RFC/RESULTS doc update
[ ] v1 native path kept as internal fallback (verify no accidental removal)
```

---

## One-line summary for Paper

Ship **`ShapeView` / `Shape` public API** with **v2 native backend** (vertices → C++) and **mandatory v1 Canvas2D web fallback**; keep v1 native `pathData` path internal for benchmark/regression — not as a second public component.
