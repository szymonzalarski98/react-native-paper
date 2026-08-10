import React, { useEffect, useMemo, useRef } from 'react';
import { StyleSheet, View } from 'react-native';

import { Canvas, Path, Skia, type SkPath } from '@shopify/react-native-skia';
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
import { REAL_SHAPES, REAL_SHAPES_ORDER } from '../../shared/realShapes';
import { MountTimer, type MountResult } from '../../shared/metrics/mount';

const SHAPE_SIZE = 48;
const MORPH_POINT_COUNT = 32;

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

export function ShapeScreenSkia({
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
  // shape `count` times — see `realShapes.ts`'s `REAL_SHAPES_ORDER` doc comment. Mount-only: this
  // screen's morph branch below is untouched and still always morphs `simple` ↔ `complex`.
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
  // `startCubics`/`endCubics` each resample starting from their own shape's vertex 0/winding,
  // which is arbitrary and independent of the other — realign `end` to `start` here or the
  // per-frame interpolation below pairs up points across the shape and it visibly flips through
  // itself instead of morphing flat in 2D. See `alignCubicsForMorph`'s doc comment.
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

  return (
    <View style={styles.grid}>
      {Array.from({ length: count }).map((_, i) => (
        <View
          key={i}
          style={styles.cell}
          onLayout={timerRef.current!.onShapeLayout}
        >
          <Canvas style={styles.canvas}>
            {mode === 'static' ? (
              <Path
                path={catalogPaths ? catalogPaths[i] : staticPath!}
                color="#6750A4"
              />
            ) : (
              <Path path={morphedPath} color="#6750A4" />
            )}
          </Canvas>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', padding: 8 },
  cell: { width: SHAPE_SIZE + 8, height: SHAPE_SIZE + 8, padding: 4 },
  canvas: { width: SHAPE_SIZE, height: SHAPE_SIZE },
});
