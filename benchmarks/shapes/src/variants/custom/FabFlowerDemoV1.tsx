import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useSharedValue, withTiming } from 'react-native-reanimated';

import { ShapeViewV1 } from './ShapeViewV1';
import { REAL_SHAPES } from '../../shared/realShapes';

// Matches Paper's real FAB default container size (src/components/FAB/tokens.ts sizes.default.container).
const SHAPE_SIZE = 56;
const MORPH_DURATION_MS = 260;

/**
 * `custom` (v1) counterpart of `FabFlowerDemo` — same JSX shape, `ShapeViewV1` swapped in for
 * `ShapeView`, riding on the `custom` (v1) native renderer instead of `custom-v2`. See
 * `ShapeViewV1.tsx`'s header for what "same API" does and doesn't cover.
 *
 * Curvature-fidelity caveat: like `custom-v2`, `custom`'s cubic-building (`roundedPolygonCubics`
 * in `../../shared/geometry.ts`) is a simplified single-cubic-per-corner rounding, not a port of
 * AndroidX's tangent-circular-arc + `smoothing` algorithm — it only consumes one rounding radius
 * per vertex, dropping `CornerRounding`'s `smoothing` term entirely, same as `custom-v2`. So the
 * silhouette here uses the real MD3 vertex/rounding-radius data, but corners read slightly less
 * softened than an actual Compose-rendered `Flower`, same caveat as `FabFlowerDemo.tsx`.
 */
export function FabFlowerDemoV1() {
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
        <ShapeViewV1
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
        shape via the custom (v1) native renderer. Corners read slightly less
        softened than Compose&apos;s own Flower: the JS-built cubics use a
        simpler single-radius-per-corner rounding, not a port of AndroidX&apos;s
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
