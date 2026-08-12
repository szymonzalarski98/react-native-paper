import React, { useEffect, useMemo, useRef } from 'react';
import { PixelRatio, Platform, StyleSheet, View } from 'react-native';

import { RNPaperShapeView } from 'react-native-paper-shape-view';
import Animated, {
  useAnimatedProps,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';

import {
  SHAPE_SCENARIOS,
  alignCubicsForMorph,
  resampleCubicsForMorph,
  roundedPolygonCubics,
  type ShapeCount,
  type ShapeScenarioName,
} from '../../shared/geometry';
import { useNativeFrameRecorder } from '../../shared/metrics/frame';
import { MountTimer, type MountResult } from '../../shared/metrics/mount';
import { REAL_SHAPES, REAL_SHAPES_ORDER } from '../../shared/realShapes';
import { useShapeLegCycle } from '../../shared/useShapeLegCycle';

const SHAPE_SIZE = 48;
const MORPH_POINT_COUNT = 32;
const CATALOG_LEG_DURATION_MS = 700;
// Same catalog order the mount-only `catalogCubics` above cycles through, reused here so
// `catalog` + `morph` exercises the exact same 34 shapes (and cache-eviction pressure) as
// `catalog` + `static` does.
const CATALOG_LOOP_SHAPES = REAL_SHAPES_ORDER.map((name) => REAL_SHAPES[name]);

// `RNPaperShapeView.kt`'s `onDraw` draws `pathData` straight onto its `Canvas`, unscaled, and
// that `Canvas` is in raw physical pixels on Android (a view laid out at `SHAPE_SIZE` dp is
// actually `SHAPE_SIZE * density` px) — so cubics built at the plain dp size render at a
// `1/density` fraction of the view. Build them at the physical-pixel scale instead so the shape
// fills its `styles.canvas` box; iOS points map 1:1, so no scaling is needed there. See
// `ShapeViewV1.tsx`'s header for the same fix applied to the example-screen wrapper.
const NATIVE_SHAPE_SIZE =
  Platform.OS === 'android' ? SHAPE_SIZE * PixelRatio.get() : SHAPE_SIZE;

const AnimatedShapeView = Animated.createAnimatedComponent(RNPaperShapeView);

type Props = {
  scenario: ShapeScenarioName;
  count: ShapeCount;
  mode: 'static' | 'morph';
  runId: string;
  /** Identifies the benchmark run this screen instance belongs to — see App.tsx's session guard. */
  sessionId: number;
  onMountResult?: (result: MountResult, sessionId: number) => void;
  frameRecordingActive?: boolean;
  onFrameDeltas?: (deltasMs: number[], sessionId: number) => void;
};

/**
 * One `catalog` + `morph` grid cell: cycles through all 34 real shapes independently of every
 * other cell (own `useShapeLegCycle`, offset by `index`), rebuilding `fromPathData`/`toPathData`
 * each leg instead of once at mount — exercises `RNPaperShapeView`'s v1 path cache the same way
 * the mount-only `catalog` scenario already does for static shapes.
 */
function CatalogMorphCell({
  index,
  onLayout,
}: {
  index: number;
  onLayout: () => void;
}) {
  const { fromShape, toShape, progress } = useShapeLegCycle(
    CATALOG_LOOP_SHAPES,
    CATALOG_LEG_DURATION_MS,
    index
  );

  const fromCubics = useMemo(
    () =>
      resampleCubicsForMorph(
        roundedPolygonCubics(fromShape.vertices, fromShape.cornerRadii, NATIVE_SHAPE_SIZE),
        MORPH_POINT_COUNT
      ),
    [fromShape]
  );
  const toCubics = useMemo(
    () =>
      alignCubicsForMorph(
        fromCubics,
        resampleCubicsForMorph(
          roundedPolygonCubics(toShape.vertices, toShape.cornerRadii, NATIVE_SHAPE_SIZE),
          MORPH_POINT_COUNT
        )
      ),
    [fromCubics, toShape]
  );

  const animatedProps = useAnimatedProps(() => ({ progress: progress.value }));

  return (
    <View style={styles.cell} onLayout={onLayout}>
      <AnimatedShapeView
        style={styles.canvas}
        fromPathData={fromCubics}
        toPathData={toCubics}
        animatedProps={animatedProps}
        color="#6750A4"
      />
    </View>
  );
}

export function ShapeScreenCustom({
  scenario,
  count,
  mode,
  runId,
  sessionId,
  onMountResult,
  frameRecordingActive = false,
  onFrameDeltas,
}: Props) {
  const timerRef = useRef<MountTimer | undefined>(undefined);
  if (!timerRef.current) {
    timerRef.current = new MountTimer(runId, count);
    timerRef.current
      .wait()
      .then((result) => onMountResult?.(result, sessionId));
  }

  // `'catalog'` cycles a different real shape per grid cell instead of repeating one scenario
  // shape `count` times — see `realShapes.ts`'s `REAL_SHAPES_ORDER` doc comment. Mount-only: the
  // morph branch below is untouched and still always morphs `simple` ↔ `complex`.
  const catalogCubics = useMemo(() => {
    if (scenario !== 'catalog') return null;
    return Array.from({ length: count }, (_, i) => {
      const shape = REAL_SHAPES[REAL_SHAPES_ORDER[i % REAL_SHAPES_ORDER.length]];
      return roundedPolygonCubics(
        shape.vertices,
        shape.cornerRadii,
        NATIVE_SHAPE_SIZE
      );
    });
  }, [scenario, count]);

  const staticCubics = useMemo(() => {
    if (scenario === 'catalog') return null;
    const scenarioDef = SHAPE_SCENARIOS[scenario];
    return roundedPolygonCubics(
      scenarioDef.vertices,
      scenarioDef.cornerRadius,
      NATIVE_SHAPE_SIZE
    );
  }, [scenario]);

  // Pre-sample into equal-length, correspondence-matched point arrays — same convention Skia's
  // interpolate() and the SVG variant's manual lerp both rely on, so the native side receives two
  // arrays of identical length and only needs a per-index lerp, no resampling of its own.
  const matchedStart = useMemo(
    () =>
      resampleCubicsForMorph(
        roundedPolygonCubics(
          SHAPE_SCENARIOS.simple.vertices,
          SHAPE_SCENARIOS.simple.cornerRadius,
          NATIVE_SHAPE_SIZE
        ),
        MORPH_POINT_COUNT
      ),
    []
  );
  // Realigned to `matchedStart`'s point correspondence — see `alignCubicsForMorph`'s doc comment;
  // native here only lerps by index, so mismatched correspondence would flip the outline through
  // itself instead of morphing flat in 2D.
  const matchedEnd = useMemo(
    () =>
      alignCubicsForMorph(
        matchedStart,
        resampleCubicsForMorph(
          roundedPolygonCubics(
            SHAPE_SCENARIOS.complex.vertices,
            SHAPE_SCENARIOS.complex.cornerRadius,
            NATIVE_SHAPE_SIZE
          ),
          MORPH_POINT_COUNT
        )
      ),
    [matchedStart]
  );

  const progress = useSharedValue(0);
  useEffect(() => {
    // `catalog` + `morph` is driven per-cell by `CatalogMorphCell` below, not this shared
    // simple↔complex loop.
    if (mode !== 'morph' || scenario === 'catalog') return;
    progress.value = withRepeat(withTiming(1, { duration: 900 }), -1, true);
  }, [mode, scenario, progress]);

  // Written every frame from a UI-thread worklet straight into the Fabric shadow-node prop — the
  // native view rebuilds its interpolated Path/CGPath from its own cached `fromPathData`/
  // `toPathData` endpoints on each update (see RNPaperShapeView.kt/.mm). Only one float crosses
  // per frame, never a rebuilt path/string, which is the whole premise this variant exists to
  // measure against Skia's per-frame SkPath.interpolate() and SVG's per-frame `d`-string rebuild.
  const animatedProps = useAnimatedProps(() => ({ progress: progress.value }));

  useNativeFrameRecorder(
    (deltasMs) => onFrameDeltas?.(deltasMs, sessionId),
    frameRecordingActive
  );

  return (
    <View style={styles.grid}>
      {Array.from({ length: count }).map((_, i) =>
        scenario === 'catalog' && mode === 'morph' ? (
          <CatalogMorphCell
            key={i}
            index={i}
            onLayout={timerRef.current!.onShapeLayout}
          />
        ) : (
          <View
            key={i}
            style={styles.cell}
            onLayout={timerRef.current!.onShapeLayout}
          >
            {mode === 'static' ? (
              <RNPaperShapeView
                style={styles.canvas}
                pathData={catalogCubics ? catalogCubics[i] : staticCubics!}
                color="#6750A4"
              />
            ) : (
              <AnimatedShapeView
                style={styles.canvas}
                fromPathData={matchedStart}
                toPathData={matchedEnd}
                animatedProps={animatedProps}
                color="#6750A4"
              />
            )}
          </View>
        )
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', padding: 8 },
  cell: { width: SHAPE_SIZE + 8, height: SHAPE_SIZE + 8, padding: 4 },
  canvas: { width: SHAPE_SIZE, height: SHAPE_SIZE },
});
