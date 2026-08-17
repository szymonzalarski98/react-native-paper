# Android catalog @100 FPS fix — research notes

**Date:** 2026-08-13  
**Goal:** raise `custom-v2` Android `catalog`/`morph`/@100 from 37.1 fps to ≥55 fps while preserving `pendingPair` sync guards and mount performance.

## Diagnosis

`custom-v2` catalog morph is **externally driven**: each cell receives a Reanimated `progress` SharedValue and changes `shapeId`/`morphToShapeId` every `CATALOG_LEG_DURATION_MS = 700 ms`. On every leg change the native view had to rebuild the full morph geometry on the **UI thread**:

1. `exactCubicsFor()` → C++ `buildRoundedPolygon`
2. `equalizeCubicsDeCasteljau()`
3. `alignForMorph()`

At 100 cells this produced a synchronous UI-thread burst that dropped frames to ~37 fps.

The native-driven path (`morphDurationMs > 0`) was already fine because it builds geometry once per mount and then only animates `progress`.

## Fix applied

File: `packages/react-native-paper-shape-view/android/.../RNPaperShapeView.kt`

- Added an aligned morph-pair LRU cache (`alignedPairCache`) to avoid recomputing `equalizeCubicsDeCasteljau` + `alignForMorph` for repeated legs.
- Added a per-view `HandlerThread` (`geometryHandler`) for externally-driven morphs.
- Moved the entire geometry chain off the UI thread for `morphDurationMs == 0`:
  - `cachedExactCubics()` / `exactCubicsFor()` (uses the existing `pathCache`)
  - `equalizeCubicsDeCasteljau()`
  - `alignForMorph()`
- The native-driven path (`morphDurationMs > 0`) stays on the UI thread intentionally.
- Preserved all `pendingPair` sync guards:
  - `awaitingShapeCommit`
  - `rejectHighProgress`
  - `isPendingSync()`
- Added generation counter + prop snapshot validation in the worker UI callback so stale/aborted workers cannot apply wrong geometry:
  - `generation != geometryGeneration.get()` → discard
  - `pendingShapeId != shapeId || pendingMorphToShapeId != morphToShapeId` → discard
- Quit the geometry thread safely in `onDetachedFromWindow()`.

## Verification performed

| Check | Result |
|---|---|
| C++ golden parity test | ✅ PASS |
| TypeScript check (`yarn tsc --noEmit`) | ✅ clean |
| Android debug build | ✅ BUILD SUCCESSFUL |
| Android release build | ✅ BUILD SUCCESSFUL |
| Release benchmark: `custom-v2` catalog/morph/@100 fps | **60.0 fps** (was 37.1) |
| Release benchmark: `custom-v2` catalog/static/@100 mount | **32.7 ms** (was 99.7 ms) |
| Log inspection | No shape-specific crashes; only unrelated Expo dev-client warnings |

> **Device caveat:** the fps/mount numbers above were measured on the Android **emulator** (`"device": "android simulator/device"`), not on the Xiaomi Mi A2 Lite real hardware used for the authoritative `RESULTS.md` dataset. Trend is strong, but physical-device confirmation is still recommended.

## Files changed in this session

```
benchmarks/shapes/packages/react-native-paper-shape-view/android/src/main/java/com/paper/shapeview/RNPaperShapeView.kt
benchmarks/shapes/docs/android-morph-pending-pair-sync.md
benchmarks/shapes/docs/v2-implementation-handoff.md
benchmarks/shapes/results/RESULTS.md
benchmarks/shapes/results/android/results.json
```

## Open items

- Re-run on physical Android hardware (Xiaomi Mi A2 Lite / Samsung A12) to replace the emulator numbers with authoritative data.
- iOS sanity check — no iOS files were modified, but a Release re-run would confirm no cross-platform regression.
- Extended visual QA: 30+ seconds of catalog/morph/@100 to confirm no wrong-shape flashes.

## Decision

The fix should be **reverted from the working tree** as requested. The research notes above preserve the design, measurements, and verification steps so the work can be re-applied later.
