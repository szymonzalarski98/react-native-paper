# Android isolated exports

Ship decision = **catalog × 1/20/100**, one approach per cold start, on a named device
(Samsung A12). Do not merge these with a one-session full suite.

Ship **FPS** is the on-device overlay (JS `requestAnimationFrame` / UI Choreographer), not
`dumpsys gfxinfo` and not JSON `metric: "frame"`. gfxinfo below is optional window-frame
context — it can look busy while a morph is frozen.

Isolation leftovers not done here (`coldMs`/`p90Ms` mount split, process PSS, adb
`--es benchApproach` loop) were not needed for the A12 ship call.

## One approach

1. Release build. Force-stop the app.
2. Launch. Confirm **Device** reads something like `samsung SM-A125F` (edit if wrong).
3. Pick approach (`skia` / `svg` / `custom` / `custom-v2`).
4. **Run isolated catalog**. Wait until it finishes (×1, ×20, ×100).
5. Export copies JSON (`isolation: "process"`). Save as:

```
results/android/a12-<approach>.json
```

Example: `a12-custom-v2.json`.

6. Force-stop. Repeat from step 2 for the next approach.

Second pass: same four files with a `-2` suffix, **reverse** approach order
(v2 → v1 → svg → skia) so thermal does not always hit the last renderer.

## Merge

Concatenate the four (or eight) arrays. Every record must have:

- `device` containing the A12 model
- `buildMode: "release"`
- the same `runId` within one file (one process)
- `isolation: "process"`

Drop any file that has `isolation: "in-session"` or `buildMode: "dev"`.

`results.json` in this folder is a pre-isolation archive. Do not use it for the ship table.

## Display FPS (do not trust the in-app number)

The app's `metric: "frame"` is a Reanimated UI-thread average. It can read ~60 while
shapes sit still. For what the panel actually presents, use Android — no extra native
code in the library.

### On screen (shows up in a recording)

1. Settings → Developer options → **Profile GPU rendering** → **On screen as bars**.
2. Optional: **Show refresh rate** (if the A12 build has it).
3. Run catalog morph. Each bar is one window frame; tall bars are jank.
4. Record the phone. `adb shell screenrecord` is often 30 fps — that is the
   encoder, not the app. The bars / refresh overlay in the video are the signal.

### Number from adb (Release, no app change)

```
adb shell dumpsys gfxinfo com.callstack.shapesbenchmark reset
# start the 5s morph, wait until it ends
adb shell dumpsys gfxinfo com.callstack.shapesbenchmark
```

Read **Total frames rendered**, **Janky frames**, and the percentile table.
Rough FPS = frames / seconds of the window. Reset immediately before the morph
so the dump is only that cell.

`framestats` dumps the last ~120 frames if you need per-frame timestamps:

```
adb shell dumpsys gfxinfo com.callstack.shapesbenchmark framestats
```

This is still *window* frames (SurfaceFlinger), not "did this one Path lerp".
If the UI thread ticks and the window composites but the shape is frozen, gfxinfo
can still look busy. Your eyes + GPU bars settle that case.
