import * as React from 'react';
import {
  PixelRatio,
  Platform,
  StyleSheet,
  View,
  type ColorValue,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewProps,
  type ViewStyle,
} from 'react-native';

import { RNPaperShapeView, type Shape } from 'react-native-paper-shape-view';
import Animated, {
  cancelAnimation,
  useAnimatedProps,
  useSharedValue,
  withRepeat,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';

import {
  roundedPolygonCubics,
  resampleCubicsForMorph,
  alignCubicsForMorph,
} from '../../shared/geometry';

/**
 * `custom` (v1)'s counterpart to the package's `ShapeView` (the `custom-v2` component) — same
 * public prop surface (`shape`/`size`/`color`/`morphTo`/`progress`/`morphDuration`/
 * `morphPointCount`, including the same optional-`size` sizeless flex-child behavior), so call
 * sites read identically regardless of which native renderer backs them; only the import changes.
 * `Shape` itself is imported straight from the package — `RealShape`/`ShapeView`'s `Shape` are
 * already structurally identical (`{ vertices, cornerRadii }`), so the exact same shape objects
 * (e.g. `REAL_SHAPES.circle`) work with either component.
 *
 * The parity stops at the wire: v1's Fabric contract (`RNPaperShapeViewNativeComponent.ts`) only
 * ever takes pre-built cubic arrays (`pathData`/`fromPathData`/`toPathData`) plus an externally-
 * driven `progress` float — there's no native-side rounding/resampling/interpolation, and no
 * native-driven `morphDurationMs` autoreverse loop the way `custom-v2` has. So this wrapper does
 * in JS what `ShapeGeometry.cpp` does natively for v2: builds the rounded-corner cubics
 * (`roundedPolygonCubics`), resamples both morph endpoints to a shared point count
 * (`resampleCubicsForMorph`), and — when `morphTo` is given without an external `progress` —
 * drives the autoreversing loop itself via a Reanimated `withRepeat`/`withTiming` shared value,
 * the same pattern `ShapeScreenCustom.tsx`'s benchmark screen already uses. From a call site this
 * is invisible; from a profiler it isn't — seeing that cost is part of what `custom` vs.
 * `custom-v2` in `../../../results/RESULTS.md` measures.
 *
 * One more wire-level difference this wrapper has to paper over: `RNPaperShapeView.kt`'s `onDraw`
 * draws `pathData`'s coordinates straight onto the `Canvas` with no scaling, and that `Canvas` is
 * in raw physical pixels on Android (unlike iOS, where points map to pixels 1:1) — so cubics built
 * at a plain dp size render at `1/density` scale, filling only a fraction of the view.
 * `custom-v2`'s `ShapeView.tsx` avoids this by having native scale normalized vertices by a
 * pre-multiplied-by-density `shapeSize`; this wrapper does the JS-side equivalent via
 * `toNativeSize`, keeping the view's `style` dimensions in dp like every other RN layout.
 *
 * Building geometry per size also means a resized shape asks native for the same path at a new
 * scale — which surfaced a latent correctness bug in `RNPaperShapeView.kt`'s content-hash path
 * cache (an exact 2x scale is a systematic hash collision for these array lengths). Fixed there,
 * in `getOrBuildPath`; see that method's comment.
 *
 *   <ShapeViewV1 size={56} shape={REAL_SHAPES.circle} color="#6750A4" />
 *   <ShapeViewV1 size={56} shape={circle} morphTo={flower} progress={progress} />  // press-driven
 *   <ShapeViewV1 size={48} shape={simple} morphTo={complex} morphDuration={900} /> // JS-driven loop
 *   <ShapeViewV1 shape={circle} style={{ flex: 1 }} /> // fills its flex parent, no explicit size
 */
export type ShapeViewV1Props = Omit<ViewProps, 'children'> & {
  shape: Shape;
  size?: number;
  color?: ColorValue;
  morphTo?: Shape;
  progress?: SharedValue<number>;
  morphDuration?: number;
  morphPointCount?: number;
};

const AnimatedShapeView = Animated.createAnimatedComponent(RNPaperShapeView);

// Cubic-building is real CPU work (corner-cut math + straight-edge cubics per vertex), so it's
// cached by (shape identity, native size) — mirroring `ShapeView.tsx`'s `flatCache` — both so
// repeated renders reuse the same array reference (v1's native side caches morph endpoints by
// prop identity, per `RNPaperShapeViewNativeComponent.ts`'s doc comment) and so it isn't redone
// on every render at all. Keyed by *native* size (post density-scaling below), since that's what
// actually determines the built geometry.
const cubicsCache = new WeakMap<Shape, Map<number, number[]>>();
function cubicsFor(shape: Shape, nativeSize: number): number[] {
  let bySize = cubicsCache.get(shape);
  if (!bySize) {
    bySize = new Map();
    cubicsCache.set(shape, bySize);
  }
  let cached = bySize.get(nativeSize);
  if (!cached) {
    cached = roundedPolygonCubics(
      shape.vertices,
      shape.cornerRadii ?? 0,
      nativeSize
    );
    bySize.set(nativeSize, cached);
  }
  return cached;
}

// `RNPaperShapeView.kt`'s `onDraw` draws `pathData` straight onto its `Canvas`, unscaled — and
// that `Canvas` is in raw physical pixels on Android (a View laid out at `resolvedSize` dp is
// actually `resolvedSize * density` px). Build cubics at that physical scale so the drawn path
// fills the dp-sized view instead of a `1/density` fraction of it. iOS points map to its own
// drawing layer 1:1, so no scaling is needed there.
function toNativeSize(resolvedSize: number): number {
  return Platform.OS === 'android'
    ? resolvedSize * PixelRatio.get()
    : resolvedSize;
}

type MorphPropsArgs = {
  shape: Shape;
  morphTo: Shape;
  morphPointCount?: number;
  color?: ColorValue;
  nativeSize: number;
  animatedProps: Record<string, unknown>;
};

function buildMorphProps(args: MorphPropsArgs) {
  const { shape, morphTo, morphPointCount, color, nativeSize, animatedProps } =
    args;
  const pointCount =
    morphPointCount ??
    Math.max(32, shape.vertices.length, morphTo.vertices.length);
  const fromPathData = resampleCubicsForMorph(
    cubicsFor(shape, nativeSize),
    pointCount
  );
  // `shape` and `morphTo` each resample starting from their own vertex 0/winding, which is
  // arbitrary and independent of the other — realign `to`'s point correspondence to `from` here,
  // or the per-frame lerp pairs up points across the shape and it visibly flips through itself
  // instead of morphing flat in 2D. See `alignCubicsForMorph`'s doc comment.
  const toPathData = alignCubicsForMorph(
    fromPathData,
    resampleCubicsForMorph(cubicsFor(morphTo, nativeSize), pointCount)
  );
  return {
    fromPathData,
    toPathData,
    color,
    animatedProps,
  };
}

/**
 * Resolves the `progress` shared value that drives the morph: the externally-supplied one when
 * given (gesture/multi-shape-sequence demos), or an internally-owned one that autoreverse-loops
 * over `morphDuration` ms when `morphTo` is present without an external driver — v1's equivalent
 * of `custom-v2`'s native-driven `morphDurationMs`, just run from JS instead of native.
 */
function useMorphProgress(
  externalProgress: SharedValue<number> | undefined,
  hasMorphTo: boolean,
  morphDuration: number
): SharedValue<number> {
  const local = useSharedValue(0);
  const driver = externalProgress ?? local;

  React.useEffect(() => {
    if (externalProgress || !hasMorphTo) return;
    driver.value = withRepeat(
      withTiming(1, { duration: morphDuration }),
      -1,
      true
    );
    return () => cancelAnimation(driver);
  }, [driver, externalProgress, hasMorphTo, morphDuration]);

  return driver;
}

type SizedProps = Omit<ShapeViewV1Props, 'size'> & { size: number };

/** The explicit-`size` path — mirrors `ShapeView.tsx`'s `SizedShapeView`. */
function SizedShapeViewV1({
  shape,
  size,
  color,
  morphTo,
  progress,
  morphDuration = 900,
  morphPointCount,
  style,
  ...rest
}: SizedProps) {
  const driver = useMorphProgress(progress, !!morphTo, morphDuration);
  const animatedProps = useAnimatedProps(() => ({ progress: driver.value }));

  return renderShape({
    shape,
    morphTo,
    morphPointCount,
    color,
    nativeSize: toNativeSize(size),
    animatedProps,
    style: [{ width: size, height: size }, style],
    viewProps: rest,
  });
}

/** The sizeless flex-child path — mirrors `ShapeView.tsx`'s `SizelessShapeView`. */
function SizelessShapeViewV1({
  shape,
  color,
  morphTo,
  progress,
  morphDuration = 900,
  morphPointCount,
  style,
  onLayout,
  ...rest
}: Omit<ShapeViewV1Props, 'size'>) {
  const [measuredSize, setMeasuredSize] = React.useState<number | undefined>(
    undefined
  );
  const wrapperRef = React.useRef<View>(null);

  const handleLayout = React.useCallback(
    (event: LayoutChangeEvent) => {
      onLayout?.(event);
      const { width, height } = event.nativeEvent.layout;
      if (width <= 0 || height <= 0) return;
      const next = Math.floor(Math.min(width, height));
      setMeasuredSize((prev) => (prev === next ? prev : next));
    },
    [onLayout]
  );

  const driver = useMorphProgress(progress, !!morphTo, morphDuration);
  const animatedProps = useAnimatedProps(() => ({ progress: driver.value }));

  const innerStyle = {
    width: measuredSize,
    height: measuredSize,
    maxWidth: '100%' as const,
    maxHeight: '100%' as const,
  };

  return (
    <View
      {...rest}
      ref={wrapperRef}
      style={[styles.fill, style]}
      onLayout={handleLayout}
    >
      {measuredSize != null &&
        renderShape({
          shape,
          morphTo,
          morphPointCount,
          color,
          nativeSize: toNativeSize(measuredSize),
          animatedProps,
          style: innerStyle,
        })}
    </View>
  );
}

/**
 * Renders the plain native component for a static shape and the Animated one for a morph, so a
 * static shape doesn't pay for a Reanimated mapper that would never fire — the same reasoning
 * `ShapeView.tsx` applies when it only passes `animatedProps` if something actually drives the
 * morph, and the same split `ShapeScreenCustom.tsx` already uses.
 */
function renderShape(args: {
  shape: Shape;
  morphTo?: Shape;
  morphPointCount?: number;
  color?: ColorValue;
  nativeSize: number;
  animatedProps: Record<string, unknown>;
  style: StyleProp<ViewStyle>;
  viewProps?: object;
}) {
  const {
    shape,
    morphTo,
    morphPointCount,
    color,
    nativeSize,
    animatedProps,
    style,
    viewProps,
  } = args;

  if (!morphTo) {
    return (
      <RNPaperShapeView
        {...viewProps}
        style={style}
        pathData={cubicsFor(shape, nativeSize)}
        color={color}
      />
    );
  }

  return (
    <AnimatedShapeView
      {...viewProps}
      style={style}
      {...buildMorphProps({
        shape,
        morphTo,
        morphPointCount,
        color,
        nativeSize,
        animatedProps,
      })}
    />
  );
}

export function ShapeViewV1(props: ShapeViewV1Props) {
  if (props.size != null)
    return <SizedShapeViewV1 {...props} size={props.size} />;
  return <SizelessShapeViewV1 {...props} />;
}

const styles = StyleSheet.create({
  fill: { alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
});
