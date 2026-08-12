import React, { useEffect, useMemo, useRef } from 'react';
import { Platform, StyleSheet, View, useWindowDimensions } from 'react-native';

import Animated, {
  useAnimatedProps,
  useDerivedValue,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import Svg, { G, Path } from 'react-native-svg';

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
const CELL_SIZE = SHAPE_SIZE + 8;
// Same quantization as `ShapeScreenSvg` — see that file for the rationale.
const MORPH_QUANTIZE_STEPS = 60;
const CATALOG_LEG_DURATION_MS = 700;
// Same catalog order the mount-only `catalogD` above cycles through, reused here so
// `catalog` + `morph` exercises the exact same 34 shapes as `catalog` + `static` does.
const CATALOG_LOOP_SHAPES = REAL_SHAPES_ORDER.map((name) => REAL_SHAPES[name]);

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
 * One `catalog` + `morph` `<G>`: cycles through all 34 real shapes independently of every other
 * group (own `useShapeLegCycle`, offset by `index`), same quantized `d`-string rebuild as the
 * shared `simple↔complex` morph below, just re-sampled from a fresh shape pair each leg.
 */
function CatalogMorphGroup({
  index,
  translateX,
  translateY,
}: {
  index: number;
  translateX: number;
  translateY: number;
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
    <G translateX={translateX} translateY={translateY}>
      <AnimatedPath animatedProps={animatedProps} fill="#6750A4" />
    </G>
  );
}

/**
 * Fairness variant of `ShapeScreenSvg`: one `<Svg>` holding all `count` shapes (each in its own
 * `<G transform>`), instead of one `<Svg>` per shape. At `count: 100` the per-shape-root version
 * mounts 100 SVG DOM roots against `custom`'s 100 plain native views — a container-count
 * difference, not a drawing-stack difference (see plan). Geometry/morph logic, including the
 * `MORPH_QUANTIZE_STEPS` string-rebuild throttling, is verbatim from `ShapeScreenSvg`. The
 * per-cell wrapper `<View>`s are kept (invisible) purely so `MountTimer.onShapeLayout` still fires
 * once per cell and mount timing stays comparable.
 */
export function ShapeScreenSvgSingle({
  scenario,
  count,
  mode,
  runId,
  sessionId,
  onMountResult,
  frameRecordingActive = false,
  onFrameDeltas,
}: Props) {
  const { width } = useWindowDimensions();
  const cols = Math.max(1, Math.floor(width / CELL_SIZE));
  const rows = Math.ceil(count / cols);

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
  // Realigned to `startCubics`'s point correspondence — see `ShapeScreenSvg.tsx`'s identical
  // comment and `alignCubicsForMorph`'s doc comment.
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
    // `catalog` + `morph` is driven per-group by `CatalogMorphGroup` below, not this shared
    // simple↔complex loop.
    if (mode !== 'morph' || scenario === 'catalog') return;
    progress.value = withRepeat(withTiming(1, { duration: 900 }), -1, true);
  }, [mode, scenario, progress]);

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
    <View style={styles.stack}>
      <View style={styles.grid} pointerEvents="none">
        {Array.from({ length: count }).map((_, i) => (
          <View
            key={i}
            style={styles.cell}
            onLayout={timerRef.current!.onShapeLayout}
          />
        ))}
      </View>
      <Svg width={cols * CELL_SIZE} height={rows * CELL_SIZE}>
        {Array.from({ length: count }).map((_, i) => {
          const col = i % cols;
          const row = Math.floor(i / cols);
          const translateX = col * CELL_SIZE + 4;
          const translateY = row * CELL_SIZE + 4;
          return scenario === 'catalog' && mode === 'morph' ? (
            <CatalogMorphGroup
              key={i}
              index={i}
              translateX={translateX}
              translateY={translateY}
            />
          ) : (
            <G key={i} translateX={translateX} translateY={translateY}>
              {mode === 'static' ? (
                <Path
                  d={catalogD ? catalogD[i] : staticD}
                  fill="#6750A4"
                />
              ) : (
                <AnimatedPath animatedProps={animatedProps} fill="#6750A4" />
              )}
            </G>
          );
        })}
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { flex: 1 },
  grid: {
    position: 'absolute',
    flexDirection: 'row',
    flexWrap: 'wrap',
    padding: 8,
    opacity: 0,
  },
  cell: { width: CELL_SIZE, height: CELL_SIZE },
});
