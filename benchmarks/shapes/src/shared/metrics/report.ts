import { Platform } from 'react-native';

import type { ShapeCount } from '../geometry';

export type Approach =
  | 'skia'
  | 'svg'
  | 'custom'
  | 'custom-v2'
  | 'skia-single'
  | 'svg-single';
export type MetricName = 'mount' | 'frame' | 'memory' | 'bundleSize';
export type BuildMode = 'release' | 'dev';
/** `process` = this approach is the only one measured since app start (force-stop between). */
export type Isolation = 'process' | 'in-session';

export type ResultRecord = {
  approach: Approach;
  scenario: 'simple' | 'complex' | 'simple-to-complex-morph' | 'catalog' | 'n/a';
  count: ShapeCount | null;
  metric: MetricName;
  value: number | null;
  unit: string;
  source: string;
  platform: 'ios' | 'android' | 'web';
  device: string;
  buildMode: BuildMode;
  rnVersion: string;
  timestamp: string;
  /** One id per app process — same value on every record from that launch. */
  runId: string;
  isolation: Isolation;
};

const RN_VERSION = '0.85.3';

/**
 * Builds one result record. `timestamp` must be supplied by the caller (e.g. from a UI text
 * input) — this module cannot call `Date.now()`/`new Date()` itself per this project's tooling
 * constraints on non-deterministic calls in generated content; the benchmark app's "Save result"
 * button is expected to stamp it interactively.
 */
export function buildResultRecord(input: {
  approach: Approach;
  scenario: ResultRecord['scenario'];
  count: ShapeCount | null;
  metric: MetricName;
  value: number | null;
  unit: string;
  source: string;
  device: string;
  buildMode: BuildMode;
  timestamp: string;
  runId: string;
  isolation: Isolation;
}): ResultRecord {
  return {
    ...input,
    platform: Platform.OS as ResultRecord['platform'],
    rnVersion: RN_VERSION,
  };
}

/**
 * The benchmark app cannot write to the repo's `results/results.json` at runtime (it's a device
 * process, not a build script). Instead it accumulates records in memory and the UI's "Export"
 * action serializes them to JSON for the operator to copy into `results/results.json` by hand —
 * see README.md for the exact workflow.
 */
export function serializeResults(records: readonly ResultRecord[]): string {
  return JSON.stringify(records, null, 2);
}
