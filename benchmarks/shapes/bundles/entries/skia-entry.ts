// Skia entry: baseline + @shopify/react-native-skia's web (CanvasKit) target + geometry.
//
// This measures the JS/glue bundle Skia adds to a web build — NOT the ~2.9MB CanvasKit WASM
// binary itself, which is a separate runtime download, not bundled JS. That split is deliberate:
// the #4984 proposal's own architecture never ships Skia on web (native gets Skia, web gets CSS
// clip-path), so this number is informational context for "what would it cost if we did," not a
// number that feeds the shipping decision the way the native app-size figures do.
import React from 'react';

import { LoadSkiaWeb } from '@shopify/react-native-skia/lib/module/web';
import { createRoot } from 'react-dom/client';
// Path documented by @shopify/react-native-skia for web usage; adjust if the installed version's
// export map differs — this file is only exercised by `yarn bundles`, not the app.

import {
  SHAPE_SCENARIOS,
  roundedPolygonCubics,
} from '../../src/shared/geometry';

function SkiaBundleEntry() {
  const cubics = roundedPolygonCubics(
    SHAPE_SCENARIOS.complex.vertices,
    SHAPE_SCENARIOS.complex.cornerRadius,
    48
  );
  return React.createElement('div', { 'data-cubic-count': cubics.length / 8 });
}

LoadSkiaWeb().then(() => {
  const root = document.getElementById('root');
  if (root) createRoot(root).render(React.createElement(SkiaBundleEntry));
});
