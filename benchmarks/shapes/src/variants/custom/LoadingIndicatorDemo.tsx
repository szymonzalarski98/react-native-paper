import React from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { ShapeView } from 'react-native-paper-shape-view';
import {
  cancelAnimation,
  Easing,
  runOnJS,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

import { REAL_SHAPES, REAL_SHAPES_ORDER } from '../../shared/realShapes';

const SHAPE_SIZE = 40;
const LEG_DURATION_MS = 700;

// The loop order — any 2+ real shapes work here; it cycles back to index 0 after the last one.
// All 34 catalog shapes, not just a hand-picked few.
const LOOP_SHAPES = REAL_SHAPES_ORDER.map((name) => REAL_SHAPES[name]);

/**
 * Loading indicator that morphs continuously through the full `REAL_SHAPES` catalog (in
 * `REAL_SHAPES_ORDER`, looping back to the start) for as long as it's mounted, on the
 * `custom-v2` native renderer.
 *
 * Unlike `FabFlowerDemo`/`FabRotatingShapeDemo`'s two-endpoint morphs, this needs to advance
 * through more than two shapes, so it can't use a single native-driven `morphDuration` autoreverse
 * animation (that only ever loops between the two endpoints it was given, forward and back).
 * Instead it drives the same externally-controlled `progress` as the other demos, but re-points
 * `shape`/`morphTo` at the next pair in the sequence each time a leg's `withTiming` completes —
 * advancing one shape further through the loop rather than reversing.
 */
export function LoadingIndicatorDemo() {
  const [legIndex, setLegIndex] = React.useState(0); // "from" shape is LOOP_SHAPES[legIndex]
  const progress = useSharedValue(0);

  const toIndex = (legIndex + 1) % LOOP_SHAPES.length;

  React.useEffect(() => {
    progress.value = 0;
    progress.value = withTiming(
      1,
      { duration: LEG_DURATION_MS, easing: Easing.inOut(Easing.ease) },
      (finished) => {
        if (finished) runOnJS(setLegIndex)(toIndex);
      }
    );
    return () => cancelAnimation(progress);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- toIndex is derived from legIndex.
  }, [legIndex]);

  return (
    <View style={styles.container}>
      <ShapeView
        size={SHAPE_SIZE}
        shape={LOOP_SHAPES[legIndex]}
        morphTo={LOOP_SHAPES[toIndex]}
        progress={progress}
        color="#6750A4"
      />
      <Text style={styles.caption}>
        Loading indicator morphing through all {LOOP_SHAPES.length} of MD3&apos;s
        real shapes in a loop, for as long as this screen stays mounted.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 24,
    padding: 24,
  },
  caption: {
    fontSize: 12,
    color: '#49454F',
    textAlign: 'center',
    maxWidth: 320,
  },
});
