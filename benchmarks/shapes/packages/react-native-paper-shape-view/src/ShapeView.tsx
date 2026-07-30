import * as React from 'react';
import {
  PixelRatio,
  Platform,
  StyleSheet,
  View,
  type ColorValue,
  type LayoutChangeEvent,
  type ViewProps,
} from 'react-native';

import Animated, {
  useAnimatedProps,
  useSharedValue,
  type SharedValue,
} from 'react-native-reanimated';

import NativeShapeView from './RNPaperShapeViewNativeComponent';

/**
 * A rounded polygon: normalized [0, 1] vertices plus corner rounding. Matches `realShapes.ts`'s
 * `RealShape` structurally, so MD3 catalog shapes can be passed straight in.
 *
 * Shapes should be module-level constants (or `useMemo`'d): native caches the built path per shape
 * object, so a fresh object each render means a fresh cache entry each render.
 */
export type Shape = {
  /** Normalized into [0, 1] x [0, 1]; scaled by `size` natively. */
  vertices: readonly { x: number; y: number }[];
  /** One value applied to every vertex, or one per vertex. Defaults to 0 (no rounding). */
  cornerRadii?: number | readonly number[];
};

export type ShapeViewProps = Omit<ViewProps, 'children'> & {
  shape: Shape;
  /**
   * Width and height, in dp. Also sets the view's style size.
   *
   * Optional: when omitted, `ShapeView` becomes a plain flex child — it measures its own laid-out
   * box via `onLayout` and draws a square inscribed at `Math.min(measuredWidth, measuredHeight)`,
   * centered within that box (shapes are always square — native has one scale scalar, not
   * independent x/y — so a non-square flex box doesn't stretch the shape). Nothing is drawn until
   * the first layout pass reports real dimensions, and every subsequent layout change (resize,
   * rotation) re-measures and mints a fresh native path-cache entry, the same as an explicit `size`
   * prop changing — see `RFC-shapes-api.md` §4.3.2 for the full tradeoffs (in particular: a
   * continuously-resizing container will churn the native cache the same way a continuously
   * changing `size` prop would).
   */
  size?: number;
  color?: ColorValue;
  /** Second endpoint of a morph. Without it, the shape is static. */
  morphTo?: Shape;
  /**
   * Drives the morph externally, 0 = `shape`, 1 = `morphTo` — for gesture/press-driven morphs and
   * multi-shape sequences. Takes precedence over `morphDuration`.
   */
  progress?: SharedValue<number>;
  /** Without `progress`: native runs the morph on a loop, autoreversing, over this many ms. */
  morphDuration?: number;
  /** Points both endpoints are resampled to. Defaults to the larger endpoint's vertex count. */
  morphPointCount?: number;
};

const AnimatedShapeView = Animated.createAnimatedComponent(NativeShapeView);

type FlatShape = { id: string; vertices: number[]; cornerRadii: number[] };

const flatCache = new WeakMap<Shape, FlatShape>();
let nextShapeId = 0;

/**
 * Flattens a shape into the flat arrays the native props take, and mints its native cache id.
 * Cached by shape identity so both the arrays and the id stay referentially stable across renders —
 * an unstable id would defeat the native path cache, and unstable arrays would push redundant prop
 * updates through Fabric on every render.
 */
function flatten(shape: Shape): FlatShape {
  const cached = flatCache.get(shape);
  if (cached) return cached;

  const vertices: number[] = [];
  for (const v of shape.vertices) vertices.push(v.x, v.y);
  const radii = shape.cornerRadii ?? 0;
  const flat: FlatShape = {
    id: `shape:${nextShapeId++}`,
    vertices,
    cornerRadii: typeof radii === 'number' ? [radii] : [...radii],
  };
  flatCache.set(shape, flat);
  return flat;
}

type NativePropsArgs = {
  shape: Shape;
  morphTo?: Shape;
  progress?: SharedValue<number>;
  morphDuration: number;
  morphPointCount?: number;
  color?: ColorValue;
  resolvedSize: number | undefined;
  animatedProps: Record<string, unknown>;
};

/**
 * Shared by both `SizedShapeView` and `SizelessShapeView` — everything downstream of "what size do
 * we actually have" is identical between the two, so this stays a plain function (not a hook/
 * component) to avoid duplicating the native prop list without adding a second component's worth
 * of hook overhead to either call site.
 */
function buildNativeProps(args: NativePropsArgs) {
  const {
    shape,
    morphTo,
    progress,
    morphDuration,
    morphPointCount,
    color,
    resolvedSize,
    animatedProps,
  } = args;
  const from = flatten(shape);
  const to = morphTo ? flatten(morphTo) : undefined;

  // `ShapeGeometry.cpp` scales normalized vertices by `shapeSize` at face value, and Android's
  // Canvas works in physical pixels (RN lays the native view out at `dp * density`), so a raw dp
  // size would draw the path at 1/density of the view. iOS points map to layout units 1:1.
  const nativeSize =
    resolvedSize == null
      ? undefined
      : Platform.OS === 'android'
        ? resolvedSize * PixelRatio.get()
        : resolvedSize;

  // The native path cache is keyed by id alone, so the size has to be part of the id — otherwise
  // the same shape at two sizes would share one cached path.
  const shapeId = nativeSize == null ? undefined : `${from.id}@${nativeSize}`;
  if (shapeId == null || nativeSize == null) return null;

  return {
    shapeId,
    shapeSize: nativeSize,
    vertices: from.vertices,
    cornerRadii: from.cornerRadii,
    color,
    morphToShapeId: to && `${to.id}@${nativeSize}`,
    morphToVertices: to?.vertices,
    morphToCornerRadii: to?.cornerRadii,
    // Resampling below an endpoint's own vertex count loses detail (petal tips, star points).
    morphPointCount:
      morphPointCount ??
      (morphTo
        ? Math.max(32, shape.vertices.length, morphTo.vertices.length)
        : undefined),
    // 0 is native's "externally driven" sentinel — kept out of the public API.
    morphDurationMs: to ? (progress ? 0 : morphDuration) : undefined,
    // Only subscribe when something actually drives it: at high instance counts, a per-view
    // Reanimated mapper that never fires still costs setup time this component exists to measure.
    animatedProps: progress ? animatedProps : undefined,
  };
}

type SizedProps = Omit<ShapeViewProps, 'size'> & { size: number };

/**
 * The explicit-`size` path — this is the common case (every existing call site in this benchmark
 * package uses it) and must stay exactly as cheap as it was before sizeless support existed: no
 * `useState`/`useRef`/`useCallback` for measuring, since those aren't needed here but would still
 * cost real per-instance setup time at `count: 100` if they lived in one component shared with the
 * sizeless path (measured: ~2.5x slower mount at `count: 100` when they did — see git history).
 */
function SizedShapeView({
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
  const local = useSharedValue(0);
  const driver = progress ?? local;
  const animatedProps = useAnimatedProps(() => ({ progress: driver.value }));

  const nativeProps = buildNativeProps({
    shape,
    morphTo,
    progress,
    morphDuration,
    morphPointCount,
    color,
    resolvedSize: size,
    animatedProps,
  });
  if (!nativeProps) return null;

  return (
    <AnimatedShapeView
      {...rest}
      style={[{ width: size, height: size }, style]}
      {...nativeProps}
    />
  );
}

/**
 * The sizeless flex-child path — see `ShapeViewProps.size`'s doc comment and
 * `RFC-shapes-api.md` §4.3.2. Only reached when `size` is omitted, so its extra measuring hooks
 * never run for the (common) explicit-size case.
 */
function SizelessShapeView({
  shape,
  color,
  morphTo,
  progress,
  morphDuration = 900,
  morphPointCount,
  style,
  onLayout,
  ...rest
}: Omit<ShapeViewProps, 'size'>) {
  const [measuredSize, setMeasuredSize] = React.useState<number | undefined>(
    undefined
  );
  const wrapperRef = React.useRef<View>(null);

  const handleLayout = React.useCallback(
    (event: LayoutChangeEvent) => {
      onLayout?.(event);
      // `event.nativeEvent.layout` can lag one cycle behind the view's real current layout on
      // Android in nested-flex-sibling-resize scenarios (see RFC-shapes-api.md §4.3.2's Android
      // robustness note) — re-query the wrapper's live frame via `measure()` instead of trusting
      // the event's embedded payload, which sidesteps that staleness.
      wrapperRef.current?.measure((_x, _y, width, height) => {
        if (width <= 0 || height <= 0) return; // transient/degenerate pass — wait for the next one
        const next = Math.floor(Math.min(width, height));
        setMeasuredSize((prev) => (prev === next ? prev : next));
      });
    },
    [onLayout]
  );

  const local = useSharedValue(0);
  const driver = progress ?? local;
  const animatedProps = useAnimatedProps(() => ({ progress: driver.value }));

  const nativeProps = buildNativeProps({
    shape,
    morphTo,
    progress,
    morphDuration,
    morphPointCount,
    color,
    resolvedSize: measuredSize,
    animatedProps,
  });

  // Sizeless mode: this wrapper is the actual flex child (`...rest`/`style` land here, not on the
  // native shape view), measured via onLayout rather than a native auto-resize — there's no Fabric
  // hook for "tell me my resolved layout size" that native drawing could read directly (the same
  // reason Skia's <Canvas> deprecates onLayout on the new architecture and pushes callers to its
  // own JS-side onSize callback instead — see RFC-shapes-api.md §4.3.2). Nothing renders until the
  // first layout pass reports real dimensions.
  return (
    <View
      {...rest}
      ref={wrapperRef}
      style={[styles.fill, style]}
      onLayout={handleLayout}
    >
      {nativeProps && (
        <AnimatedShapeView
          style={
            // `maxWidth`/`maxHeight` clamp this against the wrapper's *current* layout box in case
            // `measuredSize` is ever briefly stale relative to it (e.g. right after a resize,
            // before the next onLayout catches up) — without this, an oversized explicit
            // width/height would overflow past the wrapper rather than being constrained to it.
            {
              width: measuredSize,
              height: measuredSize,
              maxWidth: '100%',
              maxHeight: '100%',
            }
          }
          {...nativeProps}
        />
      )}
    </View>
  );
}

/**
 * Renders a rounded polygon — and morphs between two of them — on the platform's own vector stack
 * (`CAShapeLayer`/`android.graphics.Path`), via the `custom-v2` native prop contract.
 *
 *   <ShapeView size={56} shape={REAL_SHAPES.circle} color="#6750A4" />
 *   <ShapeView size={56} shape={circle} morphTo={flower} progress={progress} />  // press-driven
 *   <ShapeView size={48} shape={simple} morphTo={complex} morphDuration={900} /> // native loop
 *   <ShapeView shape={circle} style={{ flex: 1 }} /> // fills its flex parent, no explicit size
 *
 * Dispatches to one of two internal components based on whether `size` is provided, rather than
 * branching inside one component body — React hooks can't be conditionally skipped, so keeping the
 * sizeless path's measuring hooks (`useState`/`useRef`/`useCallback`) out of the far more common
 * explicit-`size` path requires them to live in a separate component that simply isn't rendered
 * when `size` is set.
 */
export function ShapeView(props: ShapeViewProps) {
  if (props.size != null)
    return <SizedShapeView {...props} size={props.size} />;
  return <SizelessShapeView {...props} />;
}

const styles = StyleSheet.create({
  // `overflow: 'hidden'` is a second line of defense alongside the maxWidth/maxHeight clamp above:
  // even if the inner shape view's layout box were ever wrong, nothing renders past this wrapper's
  // own bounds into a sibling pane.
  fill: { alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
});
