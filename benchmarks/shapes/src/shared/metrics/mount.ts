import { Platform } from 'react-native';

/**
 * Mount-latency harness. `T0` is captured at the screen's root effect; `T1` is captured once the
 * Nth (last) shape's `onLayout` fires. On native this is a layout-commit approximation, not true
 * GPU paint time — RN has no cross-platform paint-complete callback. On web, a double-rAF sample
 * is captured as a closer paint proxy and reported alongside the layout timestamp rather than
 * replacing it, so native and web numbers are never silently conflated.
 */
export class MountTimer {
  private markPrefix: string;
  private layoutCount = 0;
  private expectedCount: number;
  private resolveLayout?: (value: MountResult) => void;

  constructor(runId: string, expectedCount: number) {
    this.markPrefix = `mount-${runId}`;
    this.expectedCount = expectedCount;
    performance.mark(`${this.markPrefix}-start`);
  }

  /** Call from each shape's `onLayout`. Resolves once every shape has laid out. */
  onShapeLayout = (): void => {
    this.layoutCount++;
    if (this.layoutCount >= this.expectedCount) {
      this.finish();
    }
  };

  private finish(): void {
    performance.mark(`${this.markPrefix}-layout-end`);
    const layoutMeasure = performance.measure(
      `${this.markPrefix}-layout`,
      `${this.markPrefix}-start`,
      `${this.markPrefix}-layout-end`
    );
    const layoutDurationMs = layoutMeasure.duration;

    if (Platform.OS === 'web') {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          performance.mark(`${this.markPrefix}-paint-end`);
          const paintMeasure = performance.measure(
            `${this.markPrefix}-paint`,
            `${this.markPrefix}-start`,
            `${this.markPrefix}-paint-end`
          );
          this.resolveLayout?.({
            layoutDurationMs,
            paintDurationMs: paintMeasure.duration,
          });
        });
      });
    } else {
      this.resolveLayout?.({ layoutDurationMs, paintDurationMs: null });
    }
  }

  wait(): Promise<MountResult> {
    return new Promise((resolve) => {
      this.resolveLayout = resolve;
    });
  }
}

export type MountResult = {
  layoutDurationMs: number;
  /** Only populated on web (double-rAF paint proxy). `null` on native. */
  paintDurationMs: number | null;
};

export type MountRunSummary = {
  medianLayoutMs: number;
  p90LayoutMs: number;
  medianPaintMs: number | null;
  p90PaintMs: number | null;
  sampleCount: number;
  discardedWarmupSamples: number;
};

const WARMUP_SAMPLES_TO_DISCARD = 3;

export function summarizeMountRuns(
  results: readonly MountResult[]
): MountRunSummary {
  const warm = results.slice(WARMUP_SAMPLES_TO_DISCARD);
  const layoutMs = warm.map((r) => r.layoutDurationMs).sort((a, b) => a - b);
  const paintSamples = warm
    .map((r) => r.paintDurationMs)
    .filter((v): v is number => v !== null);
  const paintMs =
    paintSamples.length > 0 ? paintSamples.sort((a, b) => a - b) : null;

  return {
    medianLayoutMs: percentile(layoutMs, 0.5),
    p90LayoutMs: percentile(layoutMs, 0.9),
    medianPaintMs: paintMs ? percentile(paintMs, 0.5) : null,
    p90PaintMs: paintMs ? percentile(paintMs, 0.9) : null,
    sampleCount: warm.length,
    discardedWarmupSamples: Math.min(WARMUP_SAMPLES_TO_DISCARD, results.length),
  };
}

function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return NaN;
  const index = Math.min(sorted.length - 1, Math.floor(p * sorted.length));
  return sorted[index];
}
