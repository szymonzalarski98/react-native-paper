#!/usr/bin/env node
/**
 * Extracts the authoritative pre-morph-sync-fix baseline slice from results/results.json
 * into results/baseline/results.json.
 *
 * Keeps the final 2026-07-30 pair of Release runs (note: "post v2 geometry-cache fix"):
 * 108 Android (Xiaomi Mi A2 Lite) + 108 iOS (iPhone 17 Pro simulator).
 *
 * Usage:
 *   node scripts/extract-baseline.mjs
 *   node scripts/extract-baseline.mjs --include-catalog   # also keep any catalog rows tagged baseline
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const resultsPath = join(root, 'results', 'results.json');
const baselinePath = join(root, 'results', 'baseline', 'results.json');

const includeCatalog = process.argv.includes('--include-catalog');

const all = JSON.parse(readFileSync(resultsPath, 'utf8'));

const geometryCacheFix = all.filter((r) => r.note === 'post v2 geometry-cache fix');
const catalogBaseline = includeCatalog
  ? all.filter((r) => r.note === 'pre-morph-sync-fix' && r.scenario === 'catalog')
  : [];

const baseline = [...geometryCacheFix, ...catalogBaseline].map((r) => ({
  ...r,
  note: r.note === 'post v2 geometry-cache fix' ? 'pre-morph-sync-fix' : r.note,
}));

writeFileSync(baselinePath, `${JSON.stringify(baseline, null, 2)}\n`);

console.log(
  `Wrote ${baseline.length} baseline record(s) to results/baseline/results.json` +
    (geometryCacheFix.length ? ` (${geometryCacheFix.length} from geometry-cache fix run)` : '') +
    (catalogBaseline.length ? ` + ${catalogBaseline.length} catalog baseline` : '')
);
