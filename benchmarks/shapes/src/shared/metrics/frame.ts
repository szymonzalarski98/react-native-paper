import { useEffect } from 'react';
import { Platform } from 'react-native';

import {
  runOnJS,
  useFrameCallback,
  useSharedValue,
  type FrameInfo,
} from 'react-native-reanimated';

export type FrameTimingSummary = {
  averageFps: number;
  p10Fps: number;
  droppedFramePercent: number;
  sampleCount: number;
  /** 'ui-thread-frame-callback' (native) vs. 'request-animation-frame' (web) — different clocks;
   *  see README for why cross-platform FPS is directional, not bit-for-bit, comparable. */
  clockSource: 'ui-thread-frame-callback' | 'request-animation-frame';
};

const WINDOW_MS = 5000;
const TARGET_FRAME_MS = 1000 / 60;
const DROPPED_FRAME_THRESHOLD_MS = TARGET_FRAME_MS * 1.5; // > 25ms at 60fps

export function summarizeFrameDeltas(
  deltasMs: readonly number[],
  clockSource: FrameTimingSummary['clockSource']
): FrameTimingSummary {
  if (deltasMs.length === 0) {
    return {
      averageFps: 0,
      p10Fps: 0,
      droppedFramePercent: 0,
      sampleCount: 0,
      clockSource,
    };
  }
  const fpsSamples = deltasMs.map((d) => 1000 / d).sort((a, b) => a - b);
  const avg = fpsSamples.reduce((sum, v) => sum + v, 0) / fpsSamples.length;
  const p10Index = Math.floor(fpsSamples.length * 0.1);
  const dropped = deltasMs.filter((d) => d > DROPPED_FRAME_THRESHOLD_MS).length;
  return {
    averageFps: avg,
    p10Fps: fpsSamples[p10Index],
    droppedFramePercent: (dropped / deltasMs.length) * 100,
    sampleCount: deltasMs.length,
    clockSource,
  };
}

/**
 * Native frame-timing hook. Runs on the UI thread via Reanimated's `useFrameCallback`, immune to
 * JS-thread jank. Deltas accumulate in a shared value (persists across UI-thread frame callbacks
 * without re-creation) for `WINDOW_MS`, then cross to JS once via `runOnJS` — a per-frame bridge
 * hop would itself skew the measurement.
 */
export function useNativeFrameRecorder(
  onDone: (deltasMs: number[]) => void,
  active: boolean
) {
  const deltas = useSharedValue<number[]>([]);
  const lastTs = useSharedValue<number | null>(null);
  const startTs = useSharedValue<number | null>(null);
  const done = useSharedValue(false);

  // `frameCallback.setActive` is a plain JS-thread closure (it talks to a JS-thread-only
  // registry — see react-native-reanimated's `useFrameCallback` source), not a worklet. Calling
  // it directly from inside the UI-thread callback below crashes once the 5s window elapses.
  // `finishOnJs` runs via `runOnJS`, so `setActive` executes back on the JS thread where it
  // belongs; the worklet itself only ever touches shared values.
  const finishOnJs = (collectedDeltasMs: number[]) => {
    frameCallback.setActive(false);
    onDone(collectedDeltasMs);
  };

  const frameCallback = useFrameCallback((frame: FrameInfo) => {
    if (done.value) return;
    const ts = frame.timestamp;
    if (startTs.value === null) startTs.value = ts;
    if (lastTs.value !== null) deltas.value.push(ts - lastTs.value);
    lastTs.value = ts;

    if (ts - startTs.value >= WINDOW_MS) {
      done.value = true;
      runOnJS(finishOnJs)(deltas.value);
    }
  }, false);

  useEffect(() => {
    if (active) {
      deltas.value = [];
      lastTs.value = null;
      startTs.value = null;
      done.value = false;
    }
    frameCallback.setActive(active);
    return () => frameCallback.setActive(false);
  }, [active, frameCallback, deltas, lastTs, startTs, done]);
}

/**
 * Web frame-timing recorder. Plain `requestAnimationFrame` loop — Reanimated's web shim is not
 * UI-thread-accurate, so this is the correct idiomatic-web measurement, not a compromise.
 */
export function recordWebFrames(
  onDone: (deltasMs: number[]) => void
): () => void {
  if (Platform.OS !== 'web') {
    throw new Error(
      'recordWebFrames is web-only; use useNativeFrameRecorder on native'
    );
  }
  const deltas: number[] = [];
  let lastTs: number | null = null;
  let startTs: number | null = null;
  let rafId: number;
  let cancelled = false;

  const tick = (ts: number) => {
    if (cancelled) return;
    if (startTs === null) startTs = ts;
    if (lastTs !== null) deltas.push(ts - lastTs);
    lastTs = ts;

    if (ts - startTs >= WINDOW_MS) {
      onDone(deltas);
      return;
    }
    rafId = requestAnimationFrame(tick);
  };
  rafId = requestAnimationFrame(tick);

  return () => {
    cancelled = true;
    cancelAnimationFrame(rafId);
  };
}
