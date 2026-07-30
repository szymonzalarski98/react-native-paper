import { readFileSync, existsSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.join(__dirname, 'dist');
const resultsPath = path.join(__dirname, '..', 'results', 'results.json');

if (!existsSync(distDir)) {
  console.error(`${distDir} does not exist — run "yarn bundles:build" first.`);
  process.exit(1);
}

const files = readdirSync(distDir).filter((f) => f.endsWith('.js'));
const sizes = {};

for (const file of files) {
  const contents = readFileSync(path.join(distDir, file));
  const gzipped = gzipSync(contents);
  const name = file.replace(/-entry\.js$/, ''); // 'baseline' | 'skia' | 'svg'
  sizes[name] = { rawBytes: contents.length, gzipBytes: gzipped.length };
  console.log(
    `${file}: ${contents.length} bytes raw / ${gzipped.length} bytes gzip`
  );
}

const baselineGzip = sizes.baseline?.gzipBytes ?? 0;
for (const [name, size] of Object.entries(sizes)) {
  console.log(
    `${name}: +${size.gzipBytes - baselineGzip} bytes gzip vs. baseline`
  );
}

// Timestamp is required at the call site rather than computed here (this project's tooling
// disallows non-deterministic calls like Date.now() inside generated scripts); pass one via
// BENCHMARK_TIMESTAMP so a run stays reproducible if ever wired into CI.
const timestamp = process.env.BENCHMARK_TIMESTAMP ?? '1970-01-01T00:00:00.000Z';
const existing = existsSync(resultsPath)
  ? JSON.parse(readFileSync(resultsPath, 'utf8'))
  : [];

// 'baseline' (React + geometry, no shape library) isn't one of the three approaches under
// comparison — it's the floor every approach's delta is measured against. Keep it as its own
// pseudo-approach label here rather than forcing it into 'skia'/'svg'/'custom'.
const newRecords = Object.entries(sizes).map(([name, size]) => ({
  approach: name,
  scenario: 'n/a',
  count: null,
  metric: 'bundleSize',
  value: size.gzipBytes,
  unit: 'bytes-gzip',
  source: name === 'baseline' ? 'baseline-no-shape-lib' : `${name}-web-entry`,
  platform: 'web',
  device: 'esbuild-minified-bundle',
  buildMode: 'release',
  rnVersion: '0.85.3',
  timestamp,
}));

const merged = [...existing, ...newRecords];
writeFileSync(resultsPath, JSON.stringify(merged, null, 2) + '\n');
console.log(
  `Appended ${newRecords.length} bundleSize records to ${resultsPath}`
);
