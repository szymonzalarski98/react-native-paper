// SVG entry: baseline + react-native-svg's web target + geometry.
import React from 'react';

import { createRoot } from 'react-dom/client';
import { Svg, Path } from 'react-native-svg';

import {
  SHAPE_SCENARIOS,
  cubicsToSvgPath,
  roundedPolygonCubics,
} from '../../src/shared/geometry';

function SvgBundleEntry() {
  const d = cubicsToSvgPath(
    roundedPolygonCubics(
      SHAPE_SCENARIOS.complex.vertices,
      SHAPE_SCENARIOS.complex.cornerRadius,
      48
    )
  );
  return React.createElement(
    Svg,
    { width: 48, height: 48 },
    React.createElement(Path, { d, fill: '#6750A4' })
  );
}

const root = document.getElementById('root');
if (root) createRoot(root).render(React.createElement(SvgBundleEntry));
