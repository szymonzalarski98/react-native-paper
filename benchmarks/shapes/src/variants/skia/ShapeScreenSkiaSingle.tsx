import React, { useEffect, useMemo, useRef } from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';

import {
  Canvas,
  Group,
  Path,
  Skia,
  type SkPath,
} from '@shopify/react-native-skia';
import {
  useDerivedValue,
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

const SHAPE_SIZE = 48;
const MORPH_POINT_COUNT = 32;
const CELL_SIZE = SHAPE_SIZE + 8;

function buildPath(cubics: readonly number[]): SkPath {
  const path = Skia.Path.Make();
  path.moveTo(cubics[0], cubics[1]);
  for (let i = 0; i < cubics.length; i += 8) {
    path.cubicTo(
      cubics[i + 2],
      cubics[i + 3],
      cubics[i + 4],
      cubics[i + 5],
      cubics[i + 6],
      cubics[i + 7]
    );
  }
  path.close();
  return path;
}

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
 * Fairness variant of `ShapeScreenSkia`: one `<Canvas>` holding all `count` shapes (positioned by
 * transform), instead of one `<Canvas>` per shape. At `count: 100` the per-shape-root version
 * mounts 100 Skia surfaces against `custom`'s 100 plain native views — a container-count
 * difference, not a drawing-stack difference (see plan). Geometry/morph logic is verbatim from
 * `ShapeScreenSkia`. The per-cell wrapper `<View>`s are kept (invisible) purely so
 * `MountTimer.onShapeLayout` still fires once per cell and mount timing stays comparable.
 */
export function ShapeScreenSkiaSingle({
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

  const startCubics = useMemo(
    () =>
      roundedPolygonCubics(
        SHAPE_SCENARIOS.simple.vertices,
        SHAPE_SCENARIOS.simple.cornerRadius,
        SHAPE_SIZE
      ),
    []
  );
  const endCubics = useMemo(
    () =>
      roundedPolygonCubics(
        SHAPE_SCENARIOS.complex.vertices,
        SHAPE_SCENARIOS.complex.cornerRadius,
        SHAPE_SIZE
      ),
    []
  );

  // `'catalog'` cycles a different real shape per grid cell instead of repeating one scenario
  // shape `count` times — see `realShapes.ts`'s `REAL_SHAPES_ORDER` doc comment. Mount-only: the
  // morph branch below is untouched and still always morphs `simple` ↔ `complex`.
  const catalogPaths = useMemo(() => {
    if (scenario !== 'catalog') return null;
    return Array.from({ length: count }, (_, i) => {
      const shape = REAL_SHAPES[REAL_SHAPES_ORDER[i % REAL_SHAPES_ORDER.length]];
      return buildPath(
        roundedPolygonCubics(shape.vertices, shape.cornerRadii, SHAPE_SIZE)
      );
    });
  }, [scenario, count]);

  const staticPath = useMemo(() => {
    if (scenario === 'catalog') return null;
    const scenarioDef = SHAPE_SCENARIOS[scenario];
    return buildPath(
      roundedPolygonCubics(
        scenarioDef.vertices,
        scenarioDef.cornerRadius,
        SHAPE_SIZE
      )
    );
  }, [scenario]);

  const startResampled = useMemo(
    () => resampleCubicsForMorph(startCubics, MORPH_POINT_COUNT),
    [startCubics]
  );
  // See `ShapeScreenSkia.tsx`'s identical comment: realign `end` to `start`'s point
  // correspondence or the morph visibly flips through itself instead of staying flat 2D.
  const endResampled = useMemo(
    () =>
      alignCubicsForMorph(
        startResampled,
        resampleCubicsForMorph(endCubics, MORPH_POINT_COUNT)
      ),
    [startResampled, endCubics]
  );
  const matchedStart = useMemo(
    () => buildPath(startResampled),
    [startResampled]
  );
  const matchedEnd = useMemo(() => buildPath(endResampled), [endResampled]);

  const progress = useSharedValue(0);
  useEffect(() => {
    if (mode !== 'morph') return;
    progress.value = withRepeat(withTiming(1, { duration: 900 }), -1, true);
  }, [mode, progress]);

  const morphedPath = useDerivedValue(() => {
    'worklet';
    return matchedEnd.interpolate(matchedStart, progress.value) ?? matchedEnd;
  }, [matchedStart, matchedEnd]);

  useNativeFrameRecorder(
    (deltasMs) => onFrameDeltas?.(deltasMs, sessionId),
    frameRecordingActive
  );

  const path = mode === 'static' ? staticPath : morphedPath;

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
      <Canvas style={{ width: cols * CELL_SIZE, height: rows * CELL_SIZE }}>
        {Array.from({ length: count }).map((_, i) => {
          const col = i % cols;
          const row = Math.floor(i / cols);
          return (
            <Group
              key={i}
              transform={[
                {
                  translateX: col * CELL_SIZE + 4,
                  translateY: row * CELL_SIZE + 4,
                },
              ]}
            >
              <Path
                path={
                  mode === 'static' && catalogPaths ? catalogPaths[i] : path!
                }
                color="#6750A4"
              />
            </Group>
          );
        })}
      </Canvas>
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
