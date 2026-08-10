import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { ShapeView } from 'react-native-paper-shape-view';
import { runOnJS, useSharedValue, withTiming } from 'react-native-reanimated';

import { REAL_SHAPES, REAL_SHAPES_ORDER } from '../../shared/realShapes';

const TOP_SHAPE_SIZE = 150;
const GRID_SHAPE_SIZE = 48;
const MORPH_DURATION_MS = 500;

/**
 * Tap-to-morph picker: the shape on top starts as `REAL_SHAPES_ORDER[0]`, and tapping any shape
 * in the grid below morphs the top shape from whatever it currently is into the tapped one, on
 * the `custom-v2` native renderer. Exists to manually exercise arbitrary shape-to-shape morphs
 * (any of the 34 catalog shapes to any other), which is exactly the case
 * `alignCubicsForMorph`/`alignForMorph` fixes — two independently-authored shapes have no reason
 * to agree on vertex-0/winding, and without realigning that correspondence the morph can visibly
 * flip through itself instead of staying flat in 2D.
 */
export function ShapePickerDemo() {
  const [currentIndex, setCurrentIndex] = React.useState(0);
  const [targetIndex, setTargetIndex] = React.useState<number | null>(null);
  const progress = useSharedValue(0);

  const handleSelect = (index: number) => {
    if (index === currentIndex || targetIndex !== null) return; // ignore taps mid-morph
    setTargetIndex(index);
    progress.value = 0;
    progress.value = withTiming(
      1,
      { duration: MORPH_DURATION_MS },
      (finished) => {
        if (finished) {
          runOnJS(setCurrentIndex)(index);
          runOnJS(setTargetIndex)(null);
        }
      }
    );
  };

  const currentShape = REAL_SHAPES[REAL_SHAPES_ORDER[currentIndex]];
  const targetShape =
    targetIndex !== null ? REAL_SHAPES[REAL_SHAPES_ORDER[targetIndex]] : undefined;

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <View style={styles.topShapeWrapper}>
        <ShapeView
          size={TOP_SHAPE_SIZE}
          shape={currentShape}
          morphTo={targetShape}
          progress={progress}
          color="#6750A4"
        />
      </View>
      <Text style={styles.caption}>
        Tap any shape below to morph the shape above into it —{' '}
        {REAL_SHAPES_ORDER.length} MD3 shapes, custom-v2 native renderer.
      </Text>
      <View style={styles.grid}>
        {REAL_SHAPES_ORDER.map((name, i) => (
          <Pressable
            key={name}
            onPress={() => handleSelect(i)}
            style={styles.gridCell}
          >
            <ShapeView
              size={GRID_SHAPE_SIZE}
              shape={REAL_SHAPES[name]}
              color={i === currentIndex ? '#6750A4' : '#CAC4D0'}
            />
          </Pressable>
        ))}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { alignItems: 'center', gap: 16, padding: 24 },
  topShapeWrapper: {
    width: TOP_SHAPE_SIZE,
    height: TOP_SHAPE_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
  },
  caption: {
    fontSize: 12,
    color: '#49454F',
    textAlign: 'center',
    maxWidth: 320,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 8,
  },
  gridCell: {
    width: GRID_SHAPE_SIZE + 8,
    height: GRID_SHAPE_SIZE + 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
