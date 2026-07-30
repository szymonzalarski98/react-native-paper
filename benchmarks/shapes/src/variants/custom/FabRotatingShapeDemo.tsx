import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { ShapeView } from 'react-native-paper-shape-view';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';

import { REAL_SHAPES } from '../../shared/realShapes';

// Matches Paper's real FAB default container size (src/components/FAB/tokens.ts sizes.default.container).
const SHAPE_SIZE = 56;
const MORPH_DURATION_MS = 260;
// One slow revolution every 6s — "slow" is the whole point here, not a loading-spinner speed.
const ROTATION_DURATION_MS = 6000;

/**
 * FAB that morphs from a circle into MD3's real Sunny shape on press and, once settled, spins
 * that shape slowly and continuously — press again to stop spinning and morph back to a circle.
 *
 * Only the shape rotates: the rotation transform is applied to a wrapper around just the
 * `ShapeView`, not the icon overlay, which is a sibling positioned on top and stays
 * upright. Sunny (an 8-pointed star) is used rather than Flower so the rotation itself reads
 * clearly (a perfectly circular resting shape wouldn't visibly show it was spinning at all).
 */
export function FabRotatingShapeDemo() {
  const [active, setActive] = React.useState(false);
  const progress = useSharedValue(0); // 0 = circle, 1 = sunny
  const rotation = useSharedValue(0); // degrees, only while active

  const rotationStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${rotation.value}deg` }],
  }));

  const toggle = () => {
    if (active) {
      setActive(false);
      // Freeze in place rather than animating rotation back to 0 — that would sweep backward
      // through however much of the current revolution is left, which reads as a jarring snap.
      // The shape is a circle again once `progress` settles at 0, so its rotation is invisible.
      cancelAnimation(rotation);
      progress.value = withTiming(0, { duration: MORPH_DURATION_MS });
    } else {
      setActive(true);
      progress.value = withTiming(
        1,
        { duration: MORPH_DURATION_MS },
        (finished) => {
          if (finished) {
            rotation.value = 0;
            rotation.value = withRepeat(
              withTiming(360, {
                duration: ROTATION_DURATION_MS,
                easing: Easing.linear,
              }),
              -1,
              false
            );
          }
        }
      );
    }
  };

  return (
    <View style={styles.container}>
      <Pressable onPress={toggle} style={styles.pressable}>
        <Animated.View style={[styles.shape, rotationStyle]}>
          <ShapeView
            size={SHAPE_SIZE}
            shape={REAL_SHAPES.circle}
            morphTo={REAL_SHAPES.sunny}
            progress={progress}
            color="#6750A4"
          />
        </Animated.View>
        <View style={styles.iconOverlay} pointerEvents="none">
          <Text style={styles.icon}>+</Text>
        </View>
      </Pressable>
      <Text style={styles.caption}>
        Press to morph into MD3&apos;s real Sunny shape and start a slow
        continuous rotation — only the shape spins, the icon overlay stays
        upright. Press again to stop and morph back to a circle.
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
  shape: { width: SHAPE_SIZE, height: SHAPE_SIZE },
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
