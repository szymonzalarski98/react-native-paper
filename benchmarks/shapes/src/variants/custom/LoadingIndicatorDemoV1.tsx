import React from 'react';
import { StyleSheet, Text, View } from 'react-native';

import {
  cancelAnimation,
  Easing,
  runOnJS,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

import { ShapeViewV1 } from './ShapeViewV1';
import { REAL_SHAPES, REAL_SHAPES_ORDER } from '../../shared/realShapes';

const SHAPE_SIZE = 40;
const LEG_DURATION_MS = 700;

// The loop order — any 2+ real shapes work here; it cycles back to index 0 after the last one.
// All 34 catalog shapes, not just a hand-picked few.
const LOOP_SHAPES = REAL_SHAPES_ORDER.map((name) => REAL_SHAPES[name]);

/**
 * `custom` (v1) counterpart of `LoadingIndicatorDemo` — same JSX shape, `ShapeViewV1` swapped in
 * for `ShapeView`. Both APIs take an externally-driven `progress`, so the same re-point-shape/
 * morphTo-each-leg technique works identically on either renderer.
 */
export function LoadingIndicatorDemoV1() {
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
      <ShapeViewV1
        size={SHAPE_SIZE}
        shape={LOOP_SHAPES[legIndex]}
        morphTo={LOOP_SHAPES[toIndex]}
        progress={progress}
        color="#6750A4"
      />
      <Text style={styles.caption}>
        Loading indicator morphing through all {LOOP_SHAPES.length} of MD3&apos;s
        real shapes in a loop, for as long as this screen stays mounted —
        custom (v1) native renderer.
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
