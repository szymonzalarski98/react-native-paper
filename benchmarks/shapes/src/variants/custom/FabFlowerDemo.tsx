import { Pressable, StyleSheet, Text, View } from 'react-native';

import { ShapeView } from 'react-native-paper-shape-view';
import { useSharedValue, withTiming } from 'react-native-reanimated';

import { REAL_SHAPES } from '../../shared/realShapes';

// Matches Paper's real FAB default container size (src/components/FAB/tokens.ts sizes.default.container).
const SHAPE_SIZE = 56;
const MORPH_DURATION_MS = 260;

/**
 * FAB round → flower morph demo, riding on the `custom-v2` native shape renderer (the strongest
 * performer in ../../../results/RESULTS.md: pinned 60fps morph on every platform/count combo).
 * Uses the *real* Material 3 `Circle`/`Flower` control-point data from AndroidX's
 * `MaterialShapes.kt` (see `../../shared/realShapes.ts`), not the benchmark's usual synthetic
 * stand-ins — per explicit request, this demo is meant to show the actual catalog shape.
 *
 * Curvature-fidelity caveat: `custom-v2`'s native rounding (`RNPaperShapeView.kt`/`.mm` +
 * `common/cpp/ShapeGeometry.cpp`) is a simplified single-cubic-per-corner rounding, not a port of
 * AndroidX's tangent-circular-arc + `smoothing` algorithm — it only consumes one rounding radius
 * per vertex, dropping `CornerRounding`'s `smoothing` term entirely. So the silhouette here uses
 * the real MD3 vertex/rounding-radius data, but corners read slightly less softened than an actual
 * Compose-rendered `Flower`. Fixing that would mean extending `ShapeGeometry.cpp`'s corner math to
 * support smoothing — out of scope for this exploratory demo.
 */
export function FabFlowerDemo() {
  const progress = useSharedValue(0); // 0 = circle, 1 = flower

  return (
    <View style={styles.container}>
      <Pressable
        onPressIn={() => {
          progress.value = withTiming(1, { duration: MORPH_DURATION_MS });
        }}
        onPressOut={() => {
          progress.value = withTiming(0, { duration: MORPH_DURATION_MS });
        }}
        style={styles.pressable}
      >
        <ShapeView
          size={SHAPE_SIZE}
          shape={REAL_SHAPES.circle}
          morphTo={REAL_SHAPES.flower}
          progress={progress}
          color="#6750A4"
        />
        <View style={styles.iconOverlay} pointerEvents="none">
          <Text style={styles.icon}>+</Text>
        </View>
      </Pressable>
      <Text style={styles.caption}>
        Press and hold — round (MD3 Circle) morphs into MD3&apos;s real Flower
        shape via the custom-v2 native renderer. Corners read slightly less
        softened than Compose&apos;s own Flower: custom-v2&apos;s rounding is a
        simpler single-radius-per-corner cubic, not a port of AndroidX&apos;s
        tangent-arc + smoothing algorithm.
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
  pressable: { width: SHAPE_SIZE, height: SHAPE_SIZE },
  iconOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  icon: { color: '#FFFFFF', fontSize: 24, fontWeight: '400' },
  caption: {
    fontSize: 12,
    color: '#49454F',
    textAlign: 'center',
    maxWidth: 320,
  },
});
