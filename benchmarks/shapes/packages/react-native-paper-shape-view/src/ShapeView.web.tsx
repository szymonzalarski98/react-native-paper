import * as React from 'react';

import Animated, {
  Easing,
  useAnimatedProps,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';

import type { ShapeViewProps } from './ShapeView';
import {
  buildRoundedPolygonCubics,
  cubicsToSvgPath,
  resampleCubicsForMorph,
} from './webGeometry';

const AnimatedPath = Animated.createAnimatedComponent(Path);

/**
 * Web has no Fabric renderer for `custom-v2`, so this draws the same shape via `react-native-svg`
 * (which already renders natively on web through `react-native-web`) instead — real geometry, real
 * morphing, not the inert placeholder `RNPaperShapeViewNativeComponent.web.ts` renders when this
 * package's raw native component is used directly. See `webGeometry.ts` for the rounding/resample
 * math this is built on.
 */
export function ShapeView({
  shape,
  size,
  color,
  morphTo,
  progress,
  morphDuration = 900,
  morphPointCount,
  style,
}: ShapeViewProps) {
  const pointCount =
    morphPointCount ??
    Math.max(32, shape.vertices.length, morphTo?.vertices.length ?? 0);

  const fromCubics = React.useMemo(
    () =>
      resampleCubicsForMorph(
        buildRoundedPolygonCubics(shape.vertices, shape.cornerRadii ?? 0, size),
        pointCount
      ),
    [shape, size, pointCount]
  );
  const toCubics = React.useMemo(
    () =>
      morphTo
        ? resampleCubicsForMorph(
            buildRoundedPolygonCubics(
              morphTo.vertices,
              morphTo.cornerRadii ?? 0,
              size
            ),
            pointCount
          )
        : fromCubics,
    [morphTo, size, pointCount, fromCubics]
  );

  // No native ValueAnimator/CABasicAnimation on web — an internal shared value reproduces the same
  // autoreversing loop when the caller didn't supply their own `progress` (gesture-driven case).
  const local = useSharedValue(0);
  const driver = progress ?? local;

  React.useEffect(() => {
    if (progress || !morphTo) return;
    local.value = withRepeat(
      withTiming(1, {
        duration: morphDuration,
        easing: Easing.inOut(Easing.ease),
      }),
      -1,
      true
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- local is a stable shared value.
  }, [progress, morphTo, morphDuration]);

  const animatedProps = useAnimatedProps(() => {
    'worklet';
    const t = driver.value;
    const lerped = fromCubics.map((v, i) => v + (toCubics[i] - v) * t);
    return { d: cubicsToSvgPath(lerped) };
  });

  return (
    <Svg width={size} height={size} style={style}>
      <AnimatedPath
        animatedProps={animatedProps}
        fill={(color as string) ?? '#6750A4'}
      />
    </Svg>
  );
}
