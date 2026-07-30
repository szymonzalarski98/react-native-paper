import { StyleSheet, Text, View, useWindowDimensions } from 'react-native';

import { ShapeViewV1 } from './ShapeViewV1';
import { REAL_SHAPES } from '../../shared/realShapes';

const SCREEN_FRACTION = 0.4;

/**
 * `custom` (v1) counterpart of `ResponsiveShapeDemo` — same JSX shape, `ShapeViewV1` swapped in
 * for `ShapeView`. `ShapeViewV1`'s `size` prop is a plain dp `number` too, computed the same way.
 */
export function ResponsiveShapeDemoV1() {
  const { width, height } = useWindowDimensions();
  const size = Math.round(Math.min(width, height) * SCREEN_FRACTION);

  return (
    <View style={styles.container}>
      <ShapeViewV1 size={size} shape={REAL_SHAPES.flower} color="#6750A4" />
      <Text style={styles.caption}>
        {`Sized to ${Math.round(SCREEN_FRACTION * 100)}% of the shorter window dimension: `}
        {`${size}dp (window ${Math.round(width)}×${Math.round(height)}dp). Rotate or resize `}
        the window to see it recompute. custom (v1) native renderer.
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
