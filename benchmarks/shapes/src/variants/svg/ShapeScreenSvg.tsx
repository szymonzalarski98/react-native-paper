import React, { useEffect, useMemo, useRef } from 'react';
import { Platform, StyleSheet, View } from 'react-native';

import Animated, {
  useAnimatedProps,
  useDerivedValue,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';

import {
  SHAPE_SCENARIOS,
  alignCubicsForMorph,
  cubicsToSvgPath,
  resampleCubicsForMorph,
  roundedPolygonCubics,
  type ShapeCount,
  type ShapeScenarioName,
} from '../../shared/geometry';
import {
  recordWebFrames,
  useNativeFrameRecorder,
} from '../../shared/metrics/frame';
import { MountTimer, type MountResult } from '../../shared/metrics/mount';
import { REAL_SHAPES, REAL_SHAPES_ORDER } from '../../shared/realShapes';
import { useShapeLegCycle } from '../../shared/useShapeLegCycle';

const SHAPE_SIZE = 48;
const MORPH_POINT_COUNT = 32;
const CATALOG_LEG_DURATION_MS = 700;
// Same catalog order the mount-only `catalogD` above cycles through, reused here so
// `catalog` + `morph` exercises the exact same 34 shapes (and cache-eviction pressure) as
// `catalog` + `static` does.
const CATALOG_LOOP_SHAPES = REAL_SHAPES_ORDER.map((name) => REAL_SHAPES[name]);
// Recompute the interpolated `d` string at most this many distinct steps across a full 0->1
// sweep, instead of on every single frame. At `count: 100` + `complex` (32 points/shape), a
// full-precision-per-frame rebuild is ~25,600 number-to-string conversions/frame — quantizing
// cuts that dramatically (most frames just reuse the previous string) with no visible loss of
// smoothness, matching the mitigation called out in the original #4984 design doc.
const MORPH_QUANTIZE_STEPS = 60;

const AnimatedPath = Animated.createAnimatedComponent(Path);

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
 * other cell (own `useShapeLegCycle`, offset by `index`), same quantized `d`-string rebuild as
 * the shared `simple↔complex` morph below, just re-sampled from a fresh shape pair each leg
 * instead of once at mount.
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
        roundedPolygonCubics(fromShape.vertices, fromShape.cornerRadii, SHAPE_SIZE),
        MORPH_POINT_COUNT
      ),
    [fromShape]
  );
  const toCubics = useMemo(
    () =>
      alignCubicsForMorph(
        fromCubics,
        resampleCubicsForMorph(
          roundedPolygonCubics(toShape.vertices, toShape.cornerRadii, SHAPE_SIZE),
          MORPH_POINT_COUNT
        )
      ),
    [fromCubics, toShape]
  );

  const lastBucket = useSharedValue(-1);
  const lastD = useSharedValue('');
  const morphedD = useDerivedValue(() => {
    'worklet';
    const bucket = Math.round(progress.value * MORPH_QUANTIZE_STEPS);
    if (bucket === lastBucket.value) {
      return lastD.value;
    }
    lastBucket.value = bucket;
    const bucketedProgress = bucket / MORPH_QUANTIZE_STEPS;
    const lerped: number[] = [];
    for (let i = 0; i < fromCubics.length; i++) {
      lerped.push(fromCubics[i] + (toCubics[i] - fromCubics[i]) * bucketedProgress);
    }
    lastD.value = cubicsToSvgPath(lerped);
    return lastD.value;
  }, [fromCubics, toCubics]);

  const animatedProps = useAnimatedProps(() => ({ d: morphedD.value }));

  return (
    <View style={styles.cell} onLayout={onLayout}>
      <Svg width={SHAPE_SIZE} height={SHAPE_SIZE}>
        <AnimatedPath animatedProps={animatedProps} fill="#6750A4" />
      </Svg>
    </View>
  );
}

export function ShapeScreenSvg({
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
  const catalogD = useMemo(() => {
    if (scenario !== 'catalog') return null;
    return Array.from({ length: count }, (_, i) => {
      const shape = REAL_SHAPES[REAL_SHAPES_ORDER[i % REAL_SHAPES_ORDER.length]];
      return cubicsToSvgPath(
        roundedPolygonCubics(shape.vertices, shape.cornerRadii, SHAPE_SIZE)
      );
    });
  }, [scenario, count]);

  const staticD = useMemo(() => {
    if (scenario === 'catalog') return '';
    const scenarioDef = SHAPE_SCENARIOS[scenario];
    return cubicsToSvgPath(
      roundedPolygonCubics(
        scenarioDef.vertices,
        scenarioDef.cornerRadius,
        SHAPE_SIZE
      )
    );
  }, [scenario]);

  // Pre-sample into equal-length, correspondence-matched point arrays — the idiomatic real-world
  // way an SVG-based implementation morphs shapes, since react-native-svg has no
  // SkPath.interpolate equivalent.
  const startCubics = useMemo(
    () =>
      resampleCubicsForMorph(
        roundedPolygonCubics(
          SHAPE_SCENARIOS.simple.vertices,
          SHAPE_SCENARIOS.simple.cornerRadius,
          SHAPE_SIZE
        ),
        MORPH_POINT_COUNT
      ),
    []
  );
  // Realigned to `startCubics`'s point correspondence — see `alignCubicsForMorph`'s doc comment;
  // without it, a per-index lerp between two independently-authored shapes' resamples can flip
  // the outline through itself instead of morphing flat in 2D.
  const endCubics = useMemo(
    () =>
      alignCubicsForMorph(
        startCubics,
        resampleCubicsForMorph(
          roundedPolygonCubics(
            SHAPE_SCENARIOS.complex.vertices,
            SHAPE_SCENARIOS.complex.cornerRadius,
            SHAPE_SIZE
          ),
          MORPH_POINT_COUNT
        )
      ),
    [startCubics]
  );

  const progress = useSharedValue(0);
  useEffect(() => {
    // `catalog` + `morph` is driven per-cell by `CatalogMorphCell` below, not this shared
    // simple↔complex loop.
    if (mode !== 'morph' || scenario === 'catalog') return;
    progress.value = withRepeat(withTiming(1, { duration: 900 }), -1, true);
  }, [mode, scenario, progress]);

  // Per-frame lerp happens in a worklet (UI thread on native), building the interpolated `d`
  // string there rather than round-tripping to the JS thread — the closest apples-to-apples
  // comparison to Skia's native point-array interpolation this API surface allows. Quantized so
  // the (comparatively expensive) string rebuild only happens when the bucket actually changes.
  const lastBucket = useSharedValue(-1);
  const lastD = useSharedValue('');
  const morphedD = useDerivedValue(() => {
    'worklet';
    const bucket = Math.round(progress.value * MORPH_QUANTIZE_STEPS);
    if (bucket === lastBucket.value) {
      return lastD.value;
    }
    lastBucket.value = bucket;
    const bucketedProgress = bucket / MORPH_QUANTIZE_STEPS;
    const lerped: number[] = [];
    for (let i = 0; i < startCubics.length; i++) {
      lerped.push(
        startCubics[i] + (endCubics[i] - startCubics[i]) * bucketedProgress
      );
    }
    lastD.value = cubicsToSvgPath(lerped);
    return lastD.value;
  }, [startCubics, endCubics]);

  const animatedProps = useAnimatedProps(() => ({ d: morphedD.value }));

  useNativeFrameRecorder(
    (deltasMs) => onFrameDeltas?.(deltasMs, sessionId),
    Platform.OS !== 'web' && frameRecordingActive
  );

  useEffect(() => {
    if (Platform.OS !== 'web' || !frameRecordingActive || !onFrameDeltas)
      return;
    return recordWebFrames((deltasMs) => onFrameDeltas(deltasMs, sessionId));
  }, [frameRecordingActive, onFrameDeltas, sessionId]);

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
            <Svg width={SHAPE_SIZE} height={SHAPE_SIZE}>
              {mode === 'static' ? (
                <Path
                  d={catalogD ? catalogD[i] : staticD}
                  fill="#6750A4"
                />
              ) : (
                <AnimatedPath animatedProps={animatedProps} fill="#6750A4" />
              )}
            </Svg>
          </View>
        )
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', padding: 8 },
  cell: { width: SHAPE_SIZE + 8, height: SHAPE_SIZE + 8, padding: 4 },
});
