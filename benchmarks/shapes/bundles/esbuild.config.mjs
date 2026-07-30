import { build } from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const ENTRIES = ['baseline-entry', 'skia-entry', 'svg-entry'];

// react-native-svg (and anything it pulls in) resolves platform-specific files the way Metro/
// webpack do — via a `.web.js` suffix and the `browser` package.json field — which esbuild does
// not do by default. `resolveExtensions`/`mainFields` below replicate that, and aliasing
// `react-native` -> `react-native-web` covers any transitive `View`/`StyleSheet` imports.
const sharedOptions = {
  bundle: true,
  minify: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2020',
  resolveExtensions: [
    '.web.tsx',
    '.web.ts',
    '.web.js',
    '.tsx',
    '.ts',
    '.jsx',
    '.js',
  ],
  mainFields: ['browser', 'module', 'main'],
  conditions: ['browser'],
  alias: {
    'react-native': 'react-native-web',
  },
  // Skia's web Platform shim reaches for RN's AssetRegistry (image-asset bookkeeping this
  // benchmark never exercises) and CanvasKit's UMD bundle has an unreachable Node-only branch
  // (`require('fs')`/`require('path')`) that static analysis can't prove dead. Both are safe to
  // mark external: neither path is ever actually called by the shape-drawing code under test, so
  // this doesn't change what's being measured, only what esbuild refuses to resolve.
  external: ['fs', 'path', 'react-native-web/Libraries/Image/AssetRegistry'],
  metafile: true,
  logLevel: 'info',
};

for (const entry of ENTRIES) {
  const outfile = path.join(__dirname, 'dist', `${entry}.js`);
  await build({
    ...sharedOptions,
    entryPoints: [path.join(__dirname, 'entries', `${entry}.ts`)],
    outfile,
  });
  console.log(`built ${outfile}`);
}
