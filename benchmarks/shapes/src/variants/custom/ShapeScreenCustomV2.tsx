import React, { useEffect, useMemo, useRef } from 'react';
import { StyleSheet, View } from 'react-native';

import { ShapeView } from 'react-native-paper-shape-view';
import {
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';

import {
  SHAPE_SCENARIOS,
  type ShapeCount,
  type ShapeScenarioName,
} from '../../shared/geometry';
import { useNativeFrameRecorder } from '../../shared/metrics/frame';
import { MountTimer, type MountResult } from '../../shared/metrics/mount';
import { REAL_SHAPES, REAL_SHAPES_ORDER } from '../../shared/realShapes';
import { useShapeLegCycle } from '../../shared/useShapeLegCycle';

const SHAPE_SIZE = 48;
const CATALOG_LEG_DURATION_MS = 700;
// Same catalog order the mount-only `catalogShapes` above cycles through, reused here so
// `catalog` + `morph` exercises the exact same 34 shapes (and cache-eviction pressure) as
// `catalog` + `static` does.
const CATALOG_LOOP_SHAPES = REAL_SHAPES_ORDER.map((name) => REAL_SHAPES[name]);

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
 * other cell (own `useShapeLegCycle`, offset by `index`). The native `ShapeView` builds, caches,
 * and interpolates the endpoint geometry itself, so JS only passes the raw `shape`/`morphTo`
 * definitions and a `SharedValue` progress.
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

  return (
    <View style={styles.cell} onLayout={onLayout}>
      <ShapeView
        size={SHAPE_SIZE}
        shape={fromShape}
        morphTo={toShape}
        progress={progress}
        morphDuration={0}
        color="#6750A4"
      />
    </View>
  );
}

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

  // `'catalog'` cycles a different real shape per grid cell instead of repeating one scenario
  // shape `count` times — see `realShapes.ts`'s `REAL_SHAPES_ORDER` doc comment. Mount-only: the
  // morph branch below is untouched and still always morphs `simple` ↔ `complex`.
  const catalogShapes = useMemo(() => {
    if (scenario !== 'catalog') return null;
    return Array.from({ length: count }, (_, i) => {
      const shape = REAL_SHAPES[REAL_SHAPES_ORDER[i % REAL_SHAPES_ORDER.length]];
      return shape;
    });
  }, [scenario, count]);

  const staticShape = useMemo(() => {
    if (scenario === 'catalog') return null;
    return SHAPE_SCENARIOS[scenario];
  }, [scenario]);

  const progress = useSharedValue(0);
  useEffect(() => {
    // `catalog` + `morph` is driven per-cell by `CatalogMorphCell` below, not this shared
    // simple↔complex loop.
    if (mode !== 'morph' || scenario === 'catalog') return;
    progress.value = withRepeat(withTiming(1, { duration: 900 }), -1, true);
  }, [mode, scenario, progress]);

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
              <ShapeView
                size={SHAPE_SIZE}
                shape={catalogShapes ? catalogShapes[i] : staticShape!}
                color="#6750A4"
              />
            ) : (
              <ShapeView
                size={SHAPE_SIZE}
                shape={SHAPE_SCENARIOS.simple}
                morphTo={SHAPE_SCENARIOS.complex}
                progress={progress}
                morphDuration={0}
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
});
