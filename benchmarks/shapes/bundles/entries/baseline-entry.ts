// Baseline entry: React + ReactDOM + the shared geometry generator, no shape-drawing library.
// This is the "cost of React itself" floor every other entry's size is diffed against.
import React from 'react';

import { createRoot } from 'react-dom/client';

import {
  SHAPE_SCENARIOS,
  roundedPolygonCubics,
} from '../../src/shared/geometry';

function Baseline() {
  const cubics = roundedPolygonCubics(
    SHAPE_SCENARIOS.simple.vertices,
    SHAPE_SCENARIOS.simple.cornerRadius,
    48
  );
  return React.createElement('div', { 'data-cubic-count': cubics.length / 8 });
}

const root = document.getElementById('root');
if (root) createRoot(root).render(React.createElement(Baseline));
