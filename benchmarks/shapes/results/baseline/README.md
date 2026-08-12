# Baseline results (pre morph-sync fix)

Frozen snapshot of Release benchmark numbers **before** the `pendingPair` sync (Android) and
`_rejectHighProgress` (iOS) morph-glitch fixes documented in:

- [`docs/android-morph-pending-pair-sync.md`](../../docs/android-morph-pending-pair-sync.md)
- [`docs/ios-morph-glitch-investigation.md`](../../docs/ios-morph-glitch-investigation.md)

## What is in this folder

| File | Contents |
|---|---|
| `results.json` | **216 records** — authoritative 2026-07-30 Release runs on real hardware/simulator, re-tagged `note: "pre-morph-sync-fix"`. Covers `simple` / `complex` only (no `catalog` yet). |
| `RESULTS.md` | Historical tables from the full 813-record audit trail (kept for context; prefer comparing against `results.json` here for baseline-vs-current). |

### Code revision this baseline matches

- **Benchmark app + native (simple/complex):** commit history through `06697247` (v2 geometry-cache fix) and the July 2026 measurement runs — **not** the uncommitted `pendingPair` / `rejectHighProgress` work on top of `aaee0ec2`.
- **Catalog scenario:** was added to the app **after** these runs. There are **no catalog rows** in this baseline yet. Capture them separately (see below).

### Devices (must match post-fix runs)

| Platform | Device |
|---|---|
| Android | Xiaomi Mi A2 Lite, Android 10 |
| iOS | iPhone 17 Pro simulator, iOS 26, Release |

## Capturing missing catalog baseline

The morph glitch only shows under **`custom-v2` + `catalog` + `100` + `morph`** (externally-driven
`progress`, 100 concurrent cells). Simple/complex morph in `custom-v2` uses native
`morphDuration` — a different code path.

1. Stash or revert the morph-sync native changes (keep benchmark app as-is):

   ```sh
   cd benchmarks/shapes
   git stash push -m "morph-sync fixes" -- \
     packages/react-native-paper-shape-view/android/src/main/java/com/paper/shapeview/RNPaperShapeView.kt \
     packages/react-native-paper-shape-view/ios/RNPaperShapeView.mm
   ```

2. Release build: `yarn android:release` and/or `yarn ios:release`.

3. In the app, run **manually** (full suite is fine but long — 6×3×3 = 162 cells per platform):

   - Minimum cells for the glitch regression: `custom-v2` / `catalog` / `100` / morph → **Record frames (5s)**.
   - Recommended: all `catalog` rows for every approach (mount static + morph frames + memory).

4. Export JSON, add `"note": "pre-morph-sync-fix"` to each record, merge into `results/baseline/results.json`.

5. Restore fixes: `git stash pop`.

6. Re-run the same cells with fixes applied; merge into `results/results.json` with
   `"note": "post-morph-sync-fix"`.

Regenerate this slice after merging catalog rows:

```sh
node scripts/extract-baseline.mjs --include-catalog
```

## Comparing baseline vs current

Compare like-for-like: same `approach`, `scenario`, `count`, `metric`, `platform`, `device`,
`buildMode: "release"`.

Key cells after catalog baseline exists:

| Cell | Why |
|---|---|
| `custom-v2` / `catalog` / `100` / frame | Primary morph-glitch stress (Reanimated progress) |
| `custom-v2` / `catalog` / `100` / mount | Cache churn with 34 unique shapes |
| `custom-v2` / `simple-to-complex-morph` / `100` / frame | Native `morphDuration` path (should be stable) |

Mount/frame deltas after the sync fix are expected to be small; the fix is **correctness**, not perf.
If FPS drops materially on `catalog`/`100`, investigate separately.
