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
  resampleCubicsForMorph,
  roundedPolygonCubics,
  type ShapeCount,
  type ShapeScenarioName,
} from '../../shared/geometry';
import { useNativeFrameRecorder } from '../../shared/metrics/frame';
import { MountTimer, type MountResult } from '../../shared/metrics/mount';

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

  const staticPath = useMemo(() => {
    const scenarioDef = SHAPE_SCENARIOS[scenario];
    return buildPath(
      roundedPolygonCubics(
        scenarioDef.vertices,
        scenarioDef.cornerRadius,
        SHAPE_SIZE
      )
    );
  }, [scenario]);

  const matchedStart = useMemo(
    () => buildPath(resampleCubicsForMorph(startCubics, MORPH_POINT_COUNT)),
    [startCubics]
  );
  const matchedEnd = useMemo(
    () => buildPath(resampleCubicsForMorph(endCubics, MORPH_POINT_COUNT)),
    [endCubics]
  );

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
              <Path path={path} color="#6750A4" />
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
