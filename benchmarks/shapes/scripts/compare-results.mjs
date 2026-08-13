#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const baseline = JSON.parse(
  readFileSync(join(root, 'results/baseline/results.json'), 'utf8')
);
const newer = JSON.parse(
  readFileSync(join(root, 'results/new/results.json'), 'utf8')
);

const key = (r) =>
  `${r.platform}|${r.approach}|${r.scenario}|${r.count}|${r.metric}`;

function index(data) {
  const m = new Map();
  for (const r of data) {
    if (r.buildMode !== 'release') continue;
    m.set(key(r), r);
  }
  return m;
}

function pctChange(oldV, newV) {
  if (oldV == null || newV == null || oldV === 0) return null;
  return ((newV - oldV) / oldV) * 100;
}

function fmtDelta(oldV, newV, unit) {
  const d = newV - oldV;
  const p = pctChange(oldV, newV);
  const sign = d >= 0 ? '+' : '';
  const pStr = p == null ? '' : `, ${sign}${p.toFixed(1)}%`;
  if (unit === 'ms')
    return `${oldV.toFixed(1)} → ${newV.toFixed(1)} ms (${sign}${d.toFixed(1)}${pStr})`;
  if (unit === 'fps')
    return `${oldV.toFixed(1)} → ${newV.toFixed(1)} fps (${sign}${d.toFixed(1)}${pStr})`;
  if (unit === 'bytes')
    return `${(oldV / 1e6).toFixed(1)} → ${(newV / 1e6).toFixed(1)} MB (${sign}${((newV - oldV) / 1e6).toFixed(1)}${pStr})`;
  return `${oldV} → ${newV}`;
}

function comparePlatform(platform) {
  const b = index(baseline.filter((r) => r.platform === platform));
  const n = index(newer.filter((r) => r.platform === platform));
  const overlapKeys = [...b.keys()].filter((k) => n.has(k));
  const newOnly = [...n.keys()].filter((k) => !b.has(k));

  const rows = overlapKeys.map((k) => {
    const br = b.get(k);
    const nr = n.get(k);
    const parts = k.split('|');
    return {
      approach: parts[1],
      scenario: parts[2],
      count: Number(parts[3]),
      metric: parts[4],
      old: br.value,
      new: nr.value,
      unit: br.unit,
      pct: pctChange(br.value, nr.value),
      fmt: fmtDelta(br.value, nr.value, br.unit),
    };
  });

  console.log(`\n${'='.repeat(60)}\n${platform.toUpperCase()} — ${overlapKeys.length} overlapping cells\n${'='.repeat(60)}`);

  for (const metric of ['mount', 'frame', 'memory']) {
    console.log(`\n--- ${metric.toUpperCase()} ---`);
    for (const count of [1, 20, 100]) {
      const byCount = rows.filter((r) => r.metric === metric && r.count === count);
      if (!byCount.length) continue;
      console.log(`\ncount=${count}:`);
      for (const approach of [
        'skia',
        'svg',
        'custom',
        'custom-v2',
        'skia-single',
        'svg-single',
      ]) {
        const cells = byCount.filter((r) => r.approach === approach);
        if (!cells.length) continue;
        for (const c of cells) {
          console.log(`  ${approach.padEnd(12)} ${c.scenario.padEnd(26)} ${c.fmt}`);
        }
      }
    }
  }

  console.log(`\n--- TOP SWINGS (${platform}, overlap only) ---`);
  rows
    .sort((a, b) => Math.abs(b.pct ?? 0) - Math.abs(a.pct ?? 0))
    .slice(0, 8)
    .forEach((r) => {
      console.log(
        `  ${r.approach}/${r.scenario}/c${r.count}/${r.metric}: ${r.fmt}`
      );
    });

  if (newOnly.length) {
    console.log(`\n--- NEW ONLY (${newOnly.length} cells, no baseline) ---`);
    const catalogRows = newOnly.map((k) => n.get(k));
    for (const count of [1, 20, 100]) {
      console.log(`\ncount=${count} catalog:`);
      for (const approach of [
        'skia',
        'svg',
        'custom',
        'custom-v2',
        'skia-single',
        'svg-single',
      ]) {
        const cells = catalogRows.filter(
          (r) => r.approach === approach && r.count === count
        );
        if (!cells.length) continue;
        const parts = cells.map((r) => {
          if (r.metric === 'memory')
            return `mem ${(r.value / 1e6).toFixed(1)}MB`;
          if (r.metric === 'frame') return `fps ${r.value.toFixed(1)}`;
          return `mount ${r.value.toFixed(1)}ms`;
        });
        console.log(`  ${approach.padEnd(12)} ${parts.join(' | ')}`);
      }
    }
  }

  return { overlap: overlapKeys.length, baselineSize: b.size, newSize: n.size };
}

console.log('BASELINE:', baseline.length, 'records');
console.log('  devices:', [...new Set(baseline.map((r) => r.device))].join(' | '));
console.log('  note:', [...new Set(baseline.map((r) => r.note).filter(Boolean))].join(', ') || '(none)');
console.log('NEW:', newer.length, 'records');
console.log('  devices:', [...new Set(newer.map((r) => r.device))].join(' | '));
console.log('  scenarios:', [...new Set(newer.map((r) => r.scenario))].sort().join(', '));

comparePlatform('ios');

const bAnd = index(baseline.filter((r) => r.platform === 'android'));
const nAnd = index(newer.filter((r) => r.platform === 'android'));
if (nAnd.size === 0) {
  console.log('\n⚠ Android: baseline has data, new file has none — no Android comparison.');
}
