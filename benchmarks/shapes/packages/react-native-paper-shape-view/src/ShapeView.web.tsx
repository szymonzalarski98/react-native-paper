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
  alignCubicsForMorph,
  buildRoundedPolygonCubics,
  cubicsToSvgPath,
  equalizeCubicsDeCasteljau,
} from './webGeometry';

const AnimatedPath = Animated.createAnimatedComponent(Path);

/**
 * Web has no Fabric renderer for `custom-v2`, so this draws the same shape via `react-native-svg`
 * (which already renders natively on web through `react-native-web`) instead — real geometry, real
 * morphing, not the inert placeholder `RNPaperShapeViewNativeComponent.web.ts` renders when this
 * package's raw native component is used directly. See `webGeometry.ts` for the rounding/morph math
 * this is built on.
 */
export function ShapeView({
  shape,
  size,
  color,
  morphTo,
  progress,
  morphDuration = 900,
  style,
}: ShapeViewProps) {
  const fromExact = React.useMemo(
    () => buildRoundedPolygonCubics(shape.vertices, shape.cornerRadii ?? 0, size),
    [shape, size]
  );
  const toExact = React.useMemo(
    () =>
      morphTo
        ? buildRoundedPolygonCubics(morphTo.vertices, morphTo.cornerRadii ?? 0, size)
        : fromExact,
    [morphTo, size, fromExact]
  );

  // Equalize both endpoints' exact geometry to the same cubic count via de Casteljau subdivision
  // (curve-preserving) rather than approximating either shape via arc-length resampling into
  // straight lines, so a morph's endpoints stay pixel-identical to that shape's own static render.
  const { fromCubics, toCubics } = React.useMemo(() => {
    const targetCount = Math.max(fromExact.length, toExact.length) / 8;
    const fromEq = equalizeCubicsDeCasteljau(fromExact, targetCount);
    const toEq = equalizeCubicsDeCasteljau(toExact, targetCount);
    return { fromCubics: fromEq, toCubics: alignCubicsForMorph(fromEq, toEq) };
  }, [fromExact, toExact]);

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
