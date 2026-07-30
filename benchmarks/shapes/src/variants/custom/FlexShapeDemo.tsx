import { useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';

import { ShapeView } from 'react-native-paper-shape-view';

import { REAL_SHAPES } from '../../shared/realShapes';

/**
 * `ShapeView`'s `size` prop is optional (see `RFC-shapes-api.md` §4.3.2) — omit it and `ShapeView`
 * becomes a plain flex child, measuring its own laid-out box via `onLayout` and drawing a square
 * inscribed at the box's shorter dimension, centered. No `useWindowDimensions`/manual math needed,
 * unlike `ResponsiveShapeDemo`'s percentage-of-screen pattern.
 *
 * The two flex panes below are deliberately non-square (a 1:2 ratio) to show the inscribe-and-
 * center behavior directly, and the "Swap ratio" button re-triggers layout to demonstrate that a
 * resize re-measures and re-renders — each distinct resolved size mints its own native path-cache
 * entry, exactly like an explicit `size` prop change would.
 */
export function FlexShapeDemo() {
  const [swapped, setSwapped] = useState(false);

  return (
    <View style={styles.container}>
      <View style={styles.row}>
        <View style={[styles.pane, { flex: swapped ? 2 : 1 }]}>
          <ShapeView
            shape={REAL_SHAPES.circle}
            style={styles.shape}
            color="#6750A4"
          />
        </View>
        <View style={[styles.pane, { flex: swapped ? 1 : 2 }]}>
          <ShapeView
            shape={REAL_SHAPES.flower}
            style={styles.shape}
            color="#7D5260"
          />
        </View>
      </View>
      <TouchableOpacity
        style={styles.button}
        onPress={() => setSwapped((s) => !s)}
      >
        <Text style={styles.buttonText}>
          Swap ratio (currently {swapped ? '2:1' : '1:2'})
        </Text>
      </TouchableOpacity>
      <Text style={styles.caption}>
        Neither ShapeView above has a size prop — each is a flex child that
        measures itself via onLayout and inscribes a centered square at its
        pane&apos;s shorter dimension. Press the button to change the
        panes&apos; flex ratio and watch both shapes re-measure and re-center
        without distortion.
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
  row: { flexDirection: 'row', width: '100%', height: 200, gap: 12 },
  pane: { backgroundColor: '#E7E0EC', borderRadius: 8, overflow: 'hidden' },
  shape: { flex: 1 },
  button: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 8,
    backgroundColor: '#6750A4',
  },
  buttonText: { color: '#FFFFFF', fontSize: 14 },
  caption: {
    fontSize: 12,
    color: '#49454F',
    textAlign: 'center',
    maxWidth: 320,
  },
});
