import React, { useRef } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { ShapeView, type Shape } from 'react-native-paper-shape-view';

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
const MORPH_DURATION_MS = 900;
const CATALOG_LEG_DURATION_MS = 700;
// Same catalog order 'static' mode above cycles through, reused here so `catalog` + `morph`
// exercises the exact same 34 shapes (and cache-eviction pressure) as `catalog` + `static` does.
const CATALOG_LOOP_SHAPES = REAL_SHAPES_ORDER.map((name) => REAL_SHAPES[name]);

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
 * One `catalog` + `morph` grid cell: cycles through all 34 real shapes independently of every
 * other cell (own `useShapeLegCycle`, offset by `index`). Uses `ShapeView`'s externally-driven
 * `progress` path (`morphDuration` omitted, same as `LoadingIndicatorDemo`) rather than the
 * native `morphDuration` autoreverse loop below — that loop only ever pings-pongs between the
 * two endpoints it started with, it can't advance forward through a longer sequence. This is
 * what exercises `alignForMorph`/`equalizeCubicsDeCasteljau` on every leg change instead of once
 * per 5s frame-recording window, at real (non-uniform) catalog vertex counts.
 */
function CatalogMorphCell({
  index,
  onLayout,
}: {
  index: number;
  onLayout: () => void;
}) {
  const { fromShape, toShape, progress, legIndex, toIndex } = useShapeLegCycle(
    CATALOG_LOOP_SHAPES,
    CATALOG_LEG_DURATION_MS,
    index
  );

  return (
    <View style={styles.debugCell} onLayout={onLayout}>
      <ShapeView
        size={SHAPE_SIZE}
        shape={fromShape}
        morphTo={toShape}
        progress={progress}
        color="#6750A4"
      />
      {/* DEBUG: this cell's own index plus what its JS state thinks it's showing right now — if
       * the rendered shape doesn't match this text, the bug is in native rendering; if this text
       * itself jumps/repeats oddly, the bug is in the React/JS state instead. */}
      <Text style={styles.debugText}>
        #{index} {legIndex}{'→'}
        {toIndex}
      </Text>
    </View>
  );
}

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
    <View style={styles.screen}>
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
                // 'catalog' cycles a different real shape per cell instead of repeating one
                // scenario shape `count` times — see `realShapes.ts`'s `REAL_SHAPES_ORDER` doc
                // comment.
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
        )
      )}
    </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', padding: 8 },
  cell: { width: SHAPE_SIZE + 8, height: SHAPE_SIZE + 8, padding: 4 },
  // DEBUG: taller than `cell` to fit CatalogMorphCell's leg-index label under the shape.
  debugCell: { width: SHAPE_SIZE + 8, height: SHAPE_SIZE + 24, padding: 4 },
  debugText: { fontSize: 8, color: '#B3261E', textAlign: 'center' },
});
