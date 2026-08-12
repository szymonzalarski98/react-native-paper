import { useEffect, useState } from 'react';
import {
  cancelAnimation,
  Easing,
  runOnJS,
  useSharedValue,
  withSequence,
  withTiming,
} from 'react-native-reanimated';

import type { RealShape } from './realShapes';

/**
 * Advances through `shapes` one "leg" at a time, morphing continuously from one to the next and
 * looping back to the start — the technique `LoadingIndicatorDemo`/`LoadingIndicatorDemoV1`
 * pioneered, generalized so it can also drive a benchmark grid cell (which needs its own
 * independent cycle, offset from every other cell's).
 */
export function useShapeLegCycle(
  shapes: readonly RealShape[],
  legDurationMs: number,
  startOffset = 0
): {
  fromShape: RealShape;
  toShape: RealShape;
  progress: ReturnType<typeof useSharedValue<number>>;
  /** Exposed for on-screen debugging — lets a caller show which leg its JS state thinks it's on,
   * to tell apart "React/JS state is wrong" from "native rendered something else than this". */
  legIndex: number;
  toIndex: number;
} {
  const [legIndex, setLegIndex] = useState(
    () => startOffset % shapes.length
  );
  const progress = useSharedValue(0);

  const toIndex = (legIndex + 1) % shapes.length;

  useEffect(() => {
    // A separate `progress.value = 0` write followed by `progress.value = withTiming(...)` is two
    // independent `valueSetter` calls (see `valueSetter.ts`/`timing.ts` in reanimated's source) —
    // each computes its own `currentTimestamp` via `global.__frameTimestamp ||
    // global._getAnimationTimestamp()`, and those two reads can disagree by a fraction of a
    // millisecond, making the second call's `startTime` land *after* a value the first call's
    // synchronous initial step already produced — a non-monotonic regression right at the start of
    // the new leg. `withSequence` performs the reset-then-animate as a single `valueSetter` call
    // (one `now` shared by both sub-animations), closing that race.
    progress.value = withSequence(
      withTiming(0, { duration: 0 }),
      withTiming(
        1,
        { duration: legDurationMs, easing: Easing.inOut(Easing.ease) },
        (finished) => {
          if (finished) runOnJS(setLegIndex)(toIndex);
        }
      )
    );
    return () => cancelAnimation(progress);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- toIndex is derived from legIndex.
  }, [legIndex, legDurationMs]);

  return { fromShape: shapes[legIndex], toShape: shapes[toIndex], progress, legIndex, toIndex };
}
