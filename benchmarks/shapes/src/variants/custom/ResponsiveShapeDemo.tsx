import { StyleSheet, Text, View, useWindowDimensions } from 'react-native';

import { ShapeView } from 'react-native-paper-shape-view';

import { REAL_SHAPES } from '../../shared/realShapes';

const SCREEN_FRACTION = 0.4;

/**
 * `ShapeView`'s `size` prop is a plain dp `number`, not a percentage string (see
 * `RFC-shapes-api.md` §4.3.1 — `size` both scales native's normalized vertices and feeds the
 * native path-cache key, so it needs one concrete number at render time, unlike a `View`'s
 * percentage-string `width`). "40% of the screen" means computing that dp number yourself via
 * `useWindowDimensions()` and passing the result straight into `size` — no other API is needed.
 *
 * Rotate the device (or resize the window on web) to see the shape recompute: each distinct
 * `size` mints its own native path-cache entry, which is fine for a step change like this but
 * would defeat the cache if `size` were driven continuously (e.g. from a Reanimated value on
 * every frame) — see §4.3.1 for why that case should animate a wrapping `View`'s `transform:
 * scale` instead.
 */
export function ResponsiveShapeDemo() {
  const { width, height } = useWindowDimensions();
  const size = Math.round(Math.min(width, height) * SCREEN_FRACTION);

  return (
    <View style={styles.container}>
      <ShapeView size={size} shape={REAL_SHAPES.flower} color="#6750A4" />
      <Text style={styles.caption}>
        {`Sized to ${Math.round(SCREEN_FRACTION * 100)}% of the shorter window dimension: `}
        {`${size}dp (window ${Math.round(width)}×${Math.round(height)}dp). Rotate or resize `}
        the window to see it recompute.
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
