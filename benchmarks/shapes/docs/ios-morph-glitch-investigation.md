# iOS Release morph glitch — step-by-step analysis

**Scenario:** `custom-v2` + `catalog` + `morph` + `count=100`, Release build.  
**Symptom:** occasional wrong-shape frames during morph (same class as pre-fix Android).  
**Not broken:** debug labels (`leg→to`) stay correct → JS/React state is fine.

---

## Step 1 — What we ruled out

| Hypothesis | Test | Result |
|---|---|---|
| Reanimated fast path vs Fabric for `progress` alone | Krok 4 (`progress` via React state) | Glitch **remained** on both platforms → not the whole story |
| Straight port of Android `pendingPair` + hold @ `t=1` | iOS `isPendingSync` + `awaitingShapeCommit` | **Animation stopped** — shapes only swapped |
| Android `post{}` deferral | Android-only fix | Android Release **fixed**; iOS still glitches |

**Why the Android port killed iOS animation:**  
`awaitingShapeCommit` fired on every leg reset (`progress` 1→0) and blocked **all** progress lerps until the next geometry commit. On iOS, geometry and progress often arrive in **separate** Fabric commits, so the view stayed at hold `@ t=1` for entire legs.

---

## Step 2 — How iOS applies props (vs Android)

### Android

1. Each prop → separate `@ReactProp` setter (stores value).
2. `commitV2Update()` runs in `post {}` after the setter stack.
3. `setProgress` can run **between** storage and `commitV2Update`.

→ Needs `isPendingSync()` + skip `invalidate()` + hold in `onDraw`.

### iOS

1. Every Fabric commit → one `updateProps:` → `updateV2PropsFrom:`.
2. Within a **single** call, order is fixed:

```
updateV2PropsFrom:
  if (endpointsChanged) { rebuild _v2FromCubics/_v2ToCubics; set path = fromPath; }
  if (progress changed)  { path = lerp(_v2FromCubics, _v2ToCubics, progress); }  // overwrites
```

3. **Separate commits** still happen: Reanimated `progress`-only commits vs React geometry commits (competing at count=100).

→ iOS does **not** need `post{}` pending sync. It needs **surgical** rules inside `updateV2PropsFrom`.

---

## Step 3 — Identified glitch mechanism (code-level)

### Bug A — `fromPath` overwritten by stale high `progress` (same commit)

When a leg ends, `useShapeLegCycle` calls `setLegIndex` → React commits **new** `vertices`/`shapeId` while Reanimated may still have `progress ≈ 1` on the shadow node.

In one `updateProps` where **both** change:

1. `endpointsChanged` → rebuild cubics for new pair, set `_shapeLayer.path = fromPath` ✓  
2. `progress != oldProgress` and `progress > 0.5` → **lerp new pair at ~1.0** → overwrites with **newTo** ✗  

One-frame flash to wrong/end shape — matches “shape swap” glitch.

Android already does `if (isNewPair) progress = 0f` + `rejectHighProgress` in `commitV2Update`.

### Bug B — opposite order (separate commits)

1. Reanimated: `progress` only, old cubics → lerp old pair (OK).  
2. React: geometry only, `progress` unchanged at ~1 → `fromPath` set, progress block skipped (OK).  
3. Reanimated: `progress` → 0 → lerp new pair (OK).

Less common but Bug A is enough to explain Release glitches under load when commits batch geometry + stale progress.

### Not the cause (for iOS fix design)

- **`isPendingSync` + hold @ `t=1` on every progress-only commit** — keys usually **match** on Reanimated-only commits; blocking on `awaitingShapeCommit` freezes whole legs (verified — reverted).

---

## Step 4 — Fix plan (incremental)

### Phase 1 (this PR) — `rejectHighProgress` only

Mirror Android’s **stale-tail guard**, not the hold/pending machinery:

- Track `_lastMorphFromKey` / `_lastMorphToKey`; detect `isNewPair` when rebuilding endpoints.
- On `isNewPair` + externally driven morph: `_rejectHighProgress = YES`.
- In progress lerp: if `_rejectHighProgress && progress > 0.5` → **return** (keep `fromPath` from step above).
- When `progress <= 0.1` → `_rejectHighProgress = NO`.
- **No** `awaitingShapeCommit`, **no** hold @ `t=1`, **no** skip on progress-only commits.

**Expected:** glitch frames from Bug A gone; animation unchanged.

### Phase 2 (only if Phase 1 insufficient)

- Gate progress lerp when `prop shapeId ≠ _lastMorphFromKey` **without** holding — skip single frame, keep current path (not `@ t=1` forever).
- Or JS: `animatedPair` (geometry + progress in one Reanimated commit) — heavier.

### Phase 3 (product)

- Native sequence morph / `<LoadingIndicator>` — geometry once per mount (M3 model).

---

## Step 5 — Verification

1. `yarn ios:release`
2. `catalog` + `morph` + `count=100`, 30+ s — no wrong-shape flashes; morph animates smoothly.
3. Optional: Xcode console filter `ShapeGlitch` (set `SHAPE_GLITCH_LOG=1` in `.mm`).

Record Release FPS after visual pass — compare to `results/RESULTS.md`.
