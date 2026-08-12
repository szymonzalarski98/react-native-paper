# Android: `pendingPair` sync for externally-driven morph (`progress`)

**Status:** shipped in `RNPaperShapeView.kt` **(Android)** (Aug 2026). Visual glitch on `catalog` +
`morph` + `count=100` fixed on Android in Release.

**iOS:** `pendingPair` sync was attempted in `RNPaperShapeView.mm` and **reverted** — it froze
morph animation entirely (shapes swapped with no lerp). iOS Release may still show occasional
wrong-shape frames under load; needs a different approach (not a straight port of the Android fix).

**Performance:** not re-measured after this fix — run Release benchmark (`Record frames (5s)` at
`count=100`, `catalog`, `morph`) and compare to pre-fix baseline in `results/RESULTS.md`. Expected
overhead is small (a few boolean checks per `setProgress` + occasional hold-frame at `progress=1`
during leg transitions); confirm with numbers before optimizing further.

---

## Symptom

At `custom-v2` + `catalog` + `morph` + high instance count (20–100), shapes occasionally showed
**wrong geometry** for one or more cells — often resembling a neighbor cell's shape. Debug labels
(`#{index} leg→to`) stayed **correct**, so JS/React state was fine; native rendering was wrong.

iOS: no reproducible glitch in Debug; **Release** showed the same wrong-shape frames once tested
seriously — fix applied in `RNPaperShapeView.mm` (Aug 2026). Android: reproducible after ~10–20 s.

---

## Root cause (confirmed by isolation)

Two independent pipelines feed the same native view with **no ordering guarantee**:

| Data | Pipeline | Speed |
|---|---|---|
| `progress` | Reanimated `useAnimatedProps` → UI-thread Fabric commit (`ReanimatedCommitHook`) | fast |
| `vertices` / `shapeId` / `morphTo*` | Normal Fabric props (React leg change) | slower under load at count=100 |

**Why the platforms differed in symptoms, not mechanism:**

- **Android:** each prop has its own `@ReactProp` setter; geometry build runs in **`post {}`** after
  the setter stack — extra deferral on top of the pipeline split above.
- **iOS:** one `updateProps:` per commit when props arrive — looked fine in Debug, but **Release +
  Reanimated** still delivers many **`progress`-only** commits through the fast hook while geometry
  commits queue behind ~100 cells. The old iOS code **logged** `PROGRESS_WHILE_PENDING` but **still
  drew** the stale lerp — same bug class as Android pre-fix.

### What we ruled out

| Attempt | Result |
|---|---|
| Native heuristics only (`rejectHighProgress`, long hold windows) | Glitch reduced to “freeze then snap” (~1 s) under load — not acceptable |
| `animatedPair` (geometry + `progress` via Reanimated fast path) | Worse performance; glitch persisted on both platforms |
| **Krok 4:** `progress` via React state (`useAnimatedReaction` → `setState`) | Good FPS; **glitch remained** — `progress` still driven by `SharedValue` asynchronously; geometry still on Fabric. Ruled out “Reanimated fast path alone” as sole cause |
| iOS with same JS | Works → problem is Android delivery model, not JS leg cycle |

---

## Fix: `pendingPair` sync (**Android only**)

File: `packages/react-native-paper-shape-view/android/.../RNPaperShapeView.kt`

> **iOS note:** a direct port of the Android hold/pending sync was tried and **reverted** (froze
> animation). iOS Phase 1 (`rejectHighProgress` only) is documented in
> `docs/ios-morph-glitch-investigation.md`.

### 1. `isPendingSync()`

Compare **stored prop keys** (`shapeId`, `morphToShapeId`) against **`lastMorphFromKey` /
`lastMorphToKey`** — the pair `commitV2Update()` last finished building. Mismatch ⇒ props arrived
but cubics not rebuilt yet.

### 2. While pending or awaiting geometry (externally driven morph, **Android**)

- **`awaitingShapeCommit`:** set when `progress` drops sharply (new leg reset before geometry commit).
- **`isPendingSync()`:** prop keys (`shapeId`/`morphToShapeId`) ≠ built keys (`lastMorphFromKey` /
  `lastMorphToKey`).
- Store `progress`, skip `invalidate()`.
- **`rejectHighProgress`:** after a new pair is committed, drop stale `progress > 0.5` tail from the
  previous leg.

### 3. Hold frame (**Android `onDraw`**)

While `awaitingShapeCommit || isPendingSync()`: `drawProgress = 1f` on last built cubics.

### 4. Key order bug fix

**Before:** `lastMorphFromKey` / `lastMorphToKey` updated **before** cubics were built →
`isPendingSync()` falsely cleared while `v2FromCubics` were still stale.

**After:** update keys **only after** `v2FromCubics` / `v2ToCubics` are assigned.

### 5. `post {}` entry

If already pending when the posted Runnable starts, `invalidate()` once so the hold frame paints
immediately.

---

## Diagnostics (temporary)

`Log.d("ShapeGlitch", …)` in `setProgress` and `commitV2Update`:

```bash
adb logcat -c && adb logcat -s ShapeGlitch:D *:S
```

Tags: `PROGRESS_WHILE_PENDING`, `REGRESSED`, `NEW_PAIR`, `PAIR_BUILT`.

Remove or gate behind a compile-time flag after benchmark confirms no regression.

---

## Benchmark checklist (Release build)

1. `yarn android:release` (or Release variant from Android Studio).
2. Approach **custom-v2**, scenario **catalog**, count **100**, mode **morph**.
3. Visual: 30+ s — no wrong-shape flashes; debug text matches rendered shape.
4. **Record frames (5s)** — compare median FPS / frame deltas to last `results/RESULTS.md` entry
   for the same scenario.
5. Optional: mount timer on cold grid — `pendingPair` should not affect mount (only leg transitions).

---

## Follow-ups (out of scope unless benchmark shows regression)

- Morph **pair** LRU cache (`fromKey→toKey`) — reduces `alignForMorph` cost on repeated legs; separate
  from correctness.
- Native **sequence morph** / `<LoadingIndicator>` (M3 model) — geometry once per mount, no per-leg
  Fabric churn at scale.
- Remove `ShapeGlitch` logs and debug banner in `ShapeScreenCustomV2.tsx` once benchmark is recorded.
