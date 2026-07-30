import { Platform } from 'react-native';

export type MemorySample = {
  valueBytes: number | null;
  source:
    | 'chrome-performance-memory'
    | 'hermes-instrumented-stats'
    | 'unsupported';
};

declare const global: {
  HermesInternal?: {
    getInstrumentedStats?: () => Record<string, number>;
  };
};

/**
 * Cross-platform JS-level memory sample. Never fabricates a number: reports `"unsupported"`
 * with `valueBytes: null` on any runtime lacking the relevant API (Safari/Firefox on web,
 * non-Hermes on native), so an unsupported run can never be misread as a real zero.
 */
export function sampleMemory(): MemorySample {
  if (Platform.OS === 'web') {
    const perf = performance as Performance & {
      memory?: { usedJSHeapSize: number };
    };
    if (perf.memory?.usedJSHeapSize != null) {
      return {
        valueBytes: perf.memory.usedJSHeapSize,
        source: 'chrome-performance-memory',
      };
    }
    return { valueBytes: null, source: 'unsupported' };
  }

  const stats = global.HermesInternal?.getInstrumentedStats?.();
  if (stats && typeof stats['js_heapSize'] === 'number') {
    return {
      valueBytes: stats['js_heapSize'],
      source: 'hermes-instrumented-stats',
    };
  }
  return { valueBytes: null, source: 'unsupported' };
}

export type MemoryProfile = {
  beforeMount: MemorySample;
  afterMount: MemorySample;
  afterAnimationCycle: MemorySample;
  afterUnmount: MemorySample;
};

/** Waits for a GC-friendly delay before sampling after unmount. */
export function delayForGc(ms = 500): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
