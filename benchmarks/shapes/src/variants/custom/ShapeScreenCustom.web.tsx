import React, { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import {
  SHAPE_SCENARIOS,
  alignCubicsForMorph,
  resampleCubicsForMorph,
  roundedPolygonCubics,
  type ShapeCount,
  type ShapeScenarioName,
} from '../../shared/geometry';
import { recordWebFrames } from '../../shared/metrics/frame';
import { MountTimer, type MountResult } from '../../shared/metrics/mount';
import { REAL_SHAPES, REAL_SHAPES_ORDER } from '../../shared/realShapes';

const SHAPE_SIZE = 48;
const MORPH_POINT_COUNT = 32;
const MORPH_DURATION_MS = 900;
const CATALOG_LEG_DURATION_MS = 700;
const FILL_COLOR = '#6750A4';
// Same catalog order the mount-only `catalogCubics` below cycles through, reused here so
// `catalog` + `morph` exercises the exact same 34 shapes as `catalog` + `static` does.
const CATALOG_LOOP_SHAPES = REAL_SHAPES_ORDER.map((name) => REAL_SHAPES[name]);

/**
 * Web fallback for the "custom" variant. A native Fabric component has no react-native-web
 * renderer, so this uses the literal HTML5 Canvas 2D API (`bezierCurveTo`) directly — the actual
 * web analogue of "the platform's own imperative vector-drawing API," which is what `custom`
 * means on Android (`android.graphics.Path`/`Canvas`) and iOS (`CAShapeLayer`/`CGPath`). This
 * intentionally does NOT reuse the `svg` variant's SVG-DOM approach, to keep `custom`'s identity
 * (native imperative Canvas/Path, not a retained-mode DOM) coherent across all three platforms.
 */
function drawCubics(ctx: CanvasRenderingContext2D, cubics: readonly number[]) {
  ctx.clearRect(0, 0, SHAPE_SIZE, SHAPE_SIZE);
  if (cubics.length < 8) return;
  ctx.beginPath();
  ctx.moveTo(cubics[0], cubics[1]);
  for (let i = 0; i < cubics.length; i += 8) {
    ctx.bezierCurveTo(
      cubics[i + 2],
      cubics[i + 3],
      cubics[i + 4],
      cubics[i + 5],
      cubics[i + 6],
      cubics[i + 7]
    );
  }
  ctx.closePath();
  ctx.fillStyle = FILL_COLOR;
  ctx.fill();
}

function lerpCubics(
  from: readonly number[],
  to: readonly number[],
  t: number
): number[] {
  const out = new Array<number>(from.length);
  for (let i = 0; i < from.length; i++) {
    out[i] = from[i] + (to[i] - from[i]) * t;
  }
  return out;
}

/** Triangle wave 0->1->0 over MORPH_DURATION_MS, matching the native variants' withRepeat/withTiming loop. */
function triangleProgress(elapsedMs: number): number {
  const t = (elapsedMs % (MORPH_DURATION_MS * 2)) / MORPH_DURATION_MS;
  return t <= 1 ? t : 2 - t;
}

function ShapeCanvas({
  cubics,
  onLayout,
}: {
  cubics: readonly number[];
  onLayout?: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const ctx = canvasRef.current?.getContext('2d');
    if (ctx) drawCubics(ctx, cubics);
  }, [cubics]);

  return (
    <View style={styles.cell} onLayout={onLayout}>
      {/* Plain DOM <canvas> — react-native-web/Expo web renders lowercase intrinsics via react-dom. */}
      <canvas
        ref={canvasRef}
        width={SHAPE_SIZE}
        height={SHAPE_SIZE}
        style={webCanvasStyle}
      />
    </View>
  );
}

function MorphingShapeCanvas({
  matchedStart,
  matchedEnd,
  active,
}: {
  matchedStart: readonly number[];
  matchedEnd: readonly number[];
  active: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!active) return;
    let rafId: number;
    let startTs: number | null = null;
    const tick = (ts: number) => {
      if (startTs === null) startTs = ts;
      const ctx = canvasRef.current?.getContext('2d');
      if (ctx) {
        const progress = triangleProgress(ts - startTs);
        drawCubics(ctx, lerpCubics(matchedStart, matchedEnd, progress));
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [active, matchedStart, matchedEnd]);

  return (
    <canvas
      ref={canvasRef}
      width={SHAPE_SIZE}
      height={SHAPE_SIZE}
      style={webCanvasStyle}
    />
  );
}

/**
 * One `catalog` + `morph` grid cell: cycles through all 34 real shapes independently of every
 * other cell (own `legIndex`, offset by `index`), one-directional per leg (not the shared
 * triangle-wave `MorphingShapeCanvas` uses for the fixed `simple↔complex` pair) — each leg
 * finishing advances to the next shape instead of reversing back to the previous one.
 */
function CatalogMorphCanvas({
  index,
  onLayout,
}: {
  index: number;
  onLayout?: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [legIndex, setLegIndex] = useState(
    () => index % CATALOG_LOOP_SHAPES.length
  );
  const toIndex = (legIndex + 1) % CATALOG_LOOP_SHAPES.length;

  const fromCubics = useMemo(() => {
    const shape = CATALOG_LOOP_SHAPES[legIndex];
    return resampleCubicsForMorph(
      roundedPolygonCubics(shape.vertices, shape.cornerRadii, SHAPE_SIZE),
      MORPH_POINT_COUNT
    );
  }, [legIndex]);
  const toCubics = useMemo(() => {
    const shape = CATALOG_LOOP_SHAPES[toIndex];
    return alignCubicsForMorph(
      fromCubics,
      resampleCubicsForMorph(
        roundedPolygonCubics(shape.vertices, shape.cornerRadii, SHAPE_SIZE),
        MORPH_POINT_COUNT
      )
    );
  }, [fromCubics, toIndex]);

  useEffect(() => {
    let rafId: number;
    let startTs: number | null = null;
    const tick = (ts: number) => {
      if (startTs === null) startTs = ts;
      const t = Math.min((ts - startTs) / CATALOG_LEG_DURATION_MS, 1);
      const ctx = canvasRef.current?.getContext('2d');
      if (ctx) drawCubics(ctx, lerpCubics(fromCubics, toCubics, t));
      if (t >= 1) {
        setLegIndex(toIndex);
        return; // effect re-runs for the next leg once `legIndex` advances above
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [fromCubics, toCubics, toIndex]);

  return (
    <View style={styles.cell} onLayout={onLayout}>
      <canvas
        ref={canvasRef}
        width={SHAPE_SIZE}
        height={SHAPE_SIZE}
        style={webCanvasStyle}
      />
    </View>
  );
}

type Props = {
  scenario: ShapeScenarioName;
  count: ShapeCount;
  mode: 'static' | 'morph';
  runId: string;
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

  // `'catalog'` cycles a different real shape per grid cell instead of repeating one scenario
  // shape `count` times — see `realShapes.ts`'s `REAL_SHAPES_ORDER` doc comment. Mount-only: the
  // morph branch below is untouched and still always morphs `simple` ↔ `complex`.
  const catalogCubics = useMemo(() => {
    if (scenario !== 'catalog') return null;
    return Array.from({ length: count }, (_, i) => {
      const shape = REAL_SHAPES[REAL_SHAPES_ORDER[i % REAL_SHAPES_ORDER.length]];
      return roundedPolygonCubics(shape.vertices, shape.cornerRadii, SHAPE_SIZE);
    });
  }, [scenario, count]);

  const staticCubics = useMemo(() => {
    if (scenario === 'catalog') return null;
    const scenarioDef = SHAPE_SCENARIOS[scenario];
    return roundedPolygonCubics(
      scenarioDef.vertices,
      scenarioDef.cornerRadius,
      SHAPE_SIZE
    );
  }, [scenario]);

  const matchedStart = useMemo(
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
  // Realigned to `matchedStart`'s point correspondence — see `alignCubicsForMorph`'s doc comment;
  // this canvas only lerps by index, so mismatched correspondence would flip the outline through
  // itself instead of morphing flat in 2D.
  const matchedEnd = useMemo(
    () =>
      alignCubicsForMorph(
        matchedStart,
        resampleCubicsForMorph(
          roundedPolygonCubics(
            SHAPE_SCENARIOS.complex.vertices,
            SHAPE_SCENARIOS.complex.cornerRadius,
            SHAPE_SIZE
          ),
          MORPH_POINT_COUNT
        )
      ),
    [matchedStart]
  );

  useEffect(() => {
    if (!frameRecordingActive || !onFrameDeltas) return;
    return recordWebFrames((deltasMs) => onFrameDeltas(deltasMs, sessionId));
  }, [frameRecordingActive, onFrameDeltas, sessionId]);

  return (
    <View style={styles.grid}>
      {Array.from({ length: count }).map((_, i) =>
        scenario === 'catalog' && mode === 'morph' ? (
          <CatalogMorphCanvas
            key={i}
            index={i}
            onLayout={timerRef.current!.onShapeLayout}
          />
        ) : mode === 'static' ? (
          <ShapeCanvas
            key={i}
            cubics={catalogCubics ? catalogCubics[i] : staticCubics!}
            onLayout={timerRef.current!.onShapeLayout}
          />
        ) : (
          <View
            key={i}
            style={styles.cell}
            onLayout={timerRef.current!.onShapeLayout}
          >
            <MorphingShapeCanvas
              matchedStart={matchedStart}
              matchedEnd={matchedEnd}
              active={mode === 'morph'}
            />
          </View>
        )
      )}
    </View>
  );
}

const webCanvasStyle = { width: SHAPE_SIZE, height: SHAPE_SIZE };

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', padding: 8 },
  cell: { width: SHAPE_SIZE + 8, height: SHAPE_SIZE + 8, padding: 4 },
});
