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
  resampleCubicsForMorph,
  roundedPolygonCubics,
  type ShapeCount,
  type ShapeScenarioName,
} from '../../shared/geometry';
import { useNativeFrameRecorder } from '../../shared/metrics/frame';
import { MountTimer, type MountResult } from '../../shared/metrics/mount';

const SHAPE_SIZE = 48;
const MORPH_POINT_COUNT = 32;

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

  const staticCubics = useMemo(() => {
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
  const matchedEnd = useMemo(
    () =>
      resampleCubicsForMorph(
        roundedPolygonCubics(
          SHAPE_SCENARIOS.complex.vertices,
          SHAPE_SCENARIOS.complex.cornerRadius,
          NATIVE_SHAPE_SIZE
        ),
        MORPH_POINT_COUNT
      ),
    []
  );

  const progress = useSharedValue(0);
  useEffect(() => {
    if (mode !== 'morph') return;
    progress.value = withRepeat(withTiming(1, { duration: 900 }), -1, true);
  }, [mode, progress]);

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
      {Array.from({ length: count }).map((_, i) => (
        <View
          key={i}
          style={styles.cell}
          onLayout={timerRef.current!.onShapeLayout}
        >
          {mode === 'static' ? (
            <RNPaperShapeView
              style={styles.canvas}
              pathData={staticCubics}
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
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', padding: 8 },
  cell: { width: SHAPE_SIZE + 8, height: SHAPE_SIZE + 8, padding: 4 },
  canvas: { width: SHAPE_SIZE, height: SHAPE_SIZE },
});
