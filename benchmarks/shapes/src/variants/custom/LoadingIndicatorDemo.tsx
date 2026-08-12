import React from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { ShapeView } from 'react-native-paper-shape-view';

import { REAL_SHAPES, REAL_SHAPES_ORDER } from '../../shared/realShapes';
import { useShapeLegCycle } from '../../shared/useShapeLegCycle';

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
 * animation (that only ever loops between the two endpoints it was given, forward and back). See
 * `useShapeLegCycle` for the externally-driven-`progress` re-pointing technique that makes this
 * work; the benchmark's `catalog` + `morph` scenario reuses the same hook per grid cell.
 */
export function LoadingIndicatorDemo() {
  const { fromShape, toShape, progress, legIndex, toIndex } = useShapeLegCycle(
    LOOP_SHAPES,
    LEG_DURATION_MS
  );
  const renderCount = React.useRef(0);
  renderCount.current += 1;

  return (
    <View style={styles.container}>
      <ShapeView
        size={SHAPE_SIZE}
        shape={fromShape}
        morphTo={toShape}
        progress={progress}
        color="#6750A4"
      />
      {/* DEBUG: what the JS/React side thinks it's showing right now, so a mismatch between this
       * text and the rendered shape points at native rendering, and this text itself skipping/
       * repeating values points at the JS/React state instead. */}
      <Text style={styles.debug}>
        render #{renderCount.current} — leg {legIndex} ({REAL_SHAPES_ORDER[legIndex]}) {'→'}{' '}
        {toIndex} ({REAL_SHAPES_ORDER[toIndex]})
      </Text>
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
  debug: {
    fontSize: 12,
    fontFamily: 'monospace',
    color: '#B3261E',
  },
});
