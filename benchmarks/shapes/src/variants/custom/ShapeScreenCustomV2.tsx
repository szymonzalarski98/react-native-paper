import React, { useRef } from 'react';
import { StyleSheet, View } from 'react-native';

import { ShapeView, type Shape } from 'react-native-paper-shape-view';

import {
  SHAPE_SCENARIOS,
  type ShapeCount,
  type ShapeScenarioName,
} from '../../shared/geometry';
import { useNativeFrameRecorder } from '../../shared/metrics/frame';
import { MountTimer, type MountResult } from '../../shared/metrics/mount';
import { REAL_SHAPES, REAL_SHAPES_ORDER } from '../../shared/realShapes';

const SHAPE_SIZE = 48;
const MORPH_DURATION_MS = 900;

// Module scope, not `useMemo`: `ShapeView` keys native's path cache by shape object identity, so
// these have to stay the same objects across benchmark runs for mount timings to reflect a warm
// cache rather than a rebuild per remount. Only 'simple'/'complex' — 'catalog' is served straight
// from `REAL_SHAPES` below (also module-scope stable exported consts, so the same identity
// requirement holds without needing a third entry here).
const SHAPES: Record<'simple' | 'complex', Shape> = {
  simple: {
    vertices: SHAPE_SCENARIOS.simple.vertices,
    cornerRadii: SHAPE_SCENARIOS.simple.cornerRadius,
  },
  complex: {
    vertices: SHAPE_SCENARIOS.complex.vertices,
    cornerRadii: SHAPE_SCENARIOS.complex.cornerRadius,
  },
};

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
 * v2 of the "custom" renderer: hands native raw vertices/corner-radii instead of pre-built
 * cubic arrays, so no `roundedPolygonCubics`/`resampleCubicsForMorph` call happens in JS at all —
 * native does the rounding, resampling, and (in morph mode) the interpolation itself, driven by a
 * single `morphDuration` prop rather than a per-frame `progress` write. See the package's
 * `ShapeView.tsx` and its `common/cpp/ShapeGeometry` core.
 */
export function ShapeScreenCustomV2({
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
          {mode === 'static' ? (
            <ShapeView
              size={SHAPE_SIZE}
              // 'catalog' cycles a different real shape per cell instead of repeating one
              // scenario shape `count` times — see `realShapes.ts`'s `REAL_SHAPES_ORDER` doc
              // comment. Morph mode below is untouched and still always morphs simple ↔ complex.
              shape={
                scenario === 'catalog'
                  ? REAL_SHAPES[REAL_SHAPES_ORDER[i % REAL_SHAPES_ORDER.length]]
                  : SHAPES[scenario]
              }
              color="#6750A4"
            />
          ) : (
            <ShapeView
              size={SHAPE_SIZE}
              shape={SHAPES.simple}
              morphTo={SHAPES.complex}
              morphDuration={MORPH_DURATION_MS}
              color="#6750A4"
            />
          )}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', padding: 8 },
  cell: { width: SHAPE_SIZE + 8, height: SHAPE_SIZE + 8, padding: 4 },
});
