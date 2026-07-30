import { useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';

import { ShapeViewV1 } from './ShapeViewV1';
import { REAL_SHAPES } from '../../shared/realShapes';

/**
 * `custom` (v1) counterpart of `FlexShapeDemo` — same JSX shape, `ShapeViewV1` swapped in for
 * `ShapeView`. `ShapeViewV1`'s `size` prop is optional too: omit it and it becomes a plain flex
 * child, measuring its own laid-out box via `onLayout` and drawing a square inscribed at the
 * box's shorter dimension, centered — same behavior as `ShapeView`'s sizeless mode.
 */
export function FlexShapeDemoV1() {
  const [swapped, setSwapped] = useState(false);

  return (
    <View style={styles.container}>
      <View style={styles.row}>
        <View style={[styles.pane, { flex: swapped ? 2 : 1 }]}>
          <ShapeViewV1
            shape={REAL_SHAPES.circle}
            style={styles.shape}
            color="#6750A4"
          />
        </View>
        <View style={[styles.pane, { flex: swapped ? 1 : 2 }]}>
          <ShapeViewV1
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
        Neither ShapeViewV1 above has a size prop — each is a flex child that
        measures itself via onLayout and inscribes a centered square at its
        pane&apos;s shorter dimension. Press the button to change the
        panes&apos; flex ratio and watch both shapes re-measure and re-center
        without distortion. custom (v1) native renderer.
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
