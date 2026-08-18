/**
 * Synthetic rounded-polygon shape generator.
 *
 * Deliberately NOT a port of MD3's real shape catalog (Cookie9, Burst, Flower, ...) — that
 * control-point data is Apache-2.0-sourced and has an open licensing question in the #4984
 * proposal this benchmark supports. These shapes only need to match the real catalog's
 * *complexity class* (point count, corner rounding, alternating-radius construction) closely
 * enough for the comparison to be representative, so they're generated from scratch instead.
 */

export type Point = { x: number; y: number };

// 'catalog' is a third, orthogonal scenario: instead of one scenario shape repeated `count`
// times, each grid cell gets a different real shape cycling through `realShapes.ts`'s
// `REAL_SHAPES_ORDER` (see that file). It is not mount-only — morph mode cycles the catalog
// per cell. Not part of `SHAPE_SCENARIOS` below; there is no single `ShapeScenario` for it.
export type ShapeScenarioName = 'simple' | 'complex' | 'catalog';

export type ShapeScenario = {
  name: ShapeScenarioName;
  /** Vertices of the base polygon, normalized into [0, 1] x [0, 1]. */
  vertices: readonly Point[];
  /**
   * Corner radius, normalized to the same [0, 1] space as vertices. Either a single value
   * applied to every vertex, or one value per vertex (same order as `vertices`) for shapes like
   * `flower` whose petal tips and valleys are rounded differently.
   */
  cornerRadius: number | readonly number[];
};

export const SHAPE_SCENARIOS: Record<'simple' | 'complex', ShapeScenario> = {
  // Stand-in for Pill / Circle: few vertices, heavy rounding -> reads as near-circular.
  simple: makeScenario('simple', 6, 0.42),
  // Stand-in for Cookie9 / Burst / Flower: an 8-petal flower, alternating pointy tips (light
  // rounding) and rounded valleys (heavy rounding) -> cusps + rounds, same complexity class as
  // the real catalog's higher-vertex-count shapes.
  complex: makeFlowerScenario('complex', 8, 0.3, 0.48, 0.32, 0.06),
};

export const SHAPE_COUNTS = [1, 20, 100] as const;
export type ShapeCount = (typeof SHAPE_COUNTS)[number];

function makeScenario(
  name: ShapeScenarioName,
  vertexCount: number,
  cornerRadius: number
): ShapeScenario {
  const vertices: Point[] = [];
  const center = 0.5;
  const radius = 0.48;

  for (let i = 0; i < vertexCount; i++) {
    const angle = (i / vertexCount) * Math.PI * 2 - Math.PI / 2;
    vertices.push({
      x: center + radius * Math.cos(angle),
      y: center + radius * Math.sin(angle),
    });
  }

  return { name, vertices, cornerRadius };
}

/**
 * Generates a `petalCount`-petal flower: vertices alternate between petal tips (radius
 * `outerRadius`, rounding `tipRounding` — small, so tips stay pointy) and the valleys between
 * petals (radius `innerRadius`, rounding `valleyRounding` — large, so the base of each petal
 * reads as a smooth curve). Stand-in for the real catalog's Flower/Burst/Cookie shapes, which use
 * the same alternating-radius, alternating-rounding construction (Apache-2.0-sourced control
 * points this benchmark deliberately doesn't port — see the file header).
 */
function makeFlowerScenario(
  name: ShapeScenarioName,
  petalCount: number,
  innerRadius: number,
  outerRadius: number,
  valleyRounding: number,
  tipRounding: number
): ShapeScenario {
  const vertices: Point[] = [];
  const cornerRadius: number[] = [];
  const center = 0.5;
  const totalVertices = petalCount * 2;

  for (let i = 0; i < totalVertices; i++) {
    const angle = (i / totalVertices) * Math.PI * 2 - Math.PI / 2;
    const isTip = i % 2 === 0;
    const radius = isTip ? outerRadius : innerRadius;
    vertices.push({
      x: center + radius * Math.cos(angle),
      y: center + radius * Math.sin(angle),
    });
    cornerRadius.push(isTip ? tipRounding : valleyRounding);
  }

  return { name, vertices, cornerRadius };
}

/**
 * Rounds a polygon's vertices into a closed cubic-Bézier ring, one cubic per corner, using a
 * quadratic-through-two-controls approximation of a circular corner cut. This is intentionally
 * simple (no upstream RoundedPolygon port) — it only needs to produce a *plausible* rounded shape
 * with a stable, equal cubic count across scenarios of the same vertex count, which is what the
 * morph benchmark actually exercises.
 */
export function roundedPolygonCubics(
  vertices: readonly Point[],
  cornerRadius: number | readonly number[],
  size: number
): number[] {
  const n = vertices.length;
  const scaled = vertices.map((v) => ({ x: v.x * size, y: v.y * size }));
  const radiusAt = (i: number) =>
    typeof cornerRadius === 'number' ? cornerRadius : cornerRadius[i];

  const corners = scaled.map((curr, i) => {
    const prev = scaled[(i - 1 + n) % n];
    const next = scaled[(i + 1) % n];
    const toPrev = normalize(sub(prev, curr));
    const toNext = normalize(sub(next, curr));
    const cut = radiusAt(i) * size * 0.5;

    return {
      curr,
      start: add(curr, scale(toPrev, cut)),
      end: add(curr, scale(toNext, cut)),
    };
  });

  const cubics: number[] = [];
  for (let i = 0; i < n; i++) {
    const prevCorner = corners[(i - 1 + n) % n];
    const corner = corners[i];

    // Straight edge from the previous corner's end to this corner's start.
    cubics.push(...lineAsCubic(prevCorner.end, corner.start));
    // Rounded corner: a single cubic from cornerStart to cornerEnd, bulging through curr.
    cubics.push(
      corner.start.x,
      corner.start.y,
      corner.curr.x,
      corner.curr.y,
      corner.curr.x,
      corner.curr.y,
      corner.end.x,
      corner.end.y
    );
  }

  return cubics;
}

function lineAsCubic(from: Point, to: Point): number[] {
  // A straight line expressed as a degenerate cubic (control points on the line), so every
  // scenario has a uniform "N cubics per shape" structure regardless of how much of each edge
  // is a straight run vs. a rounded corner.
  const c1 = {
    x: from.x + (to.x - from.x) / 3,
    y: from.y + (to.y - from.y) / 3,
  };
  const c2 = {
    x: from.x + ((to.x - from.x) * 2) / 3,
    y: from.y + ((to.y - from.y) * 2) / 3,
  };
  return [from.x, from.y, c1.x, c1.y, c2.x, c2.y, to.x, to.y];
}

function sub(a: Point, b: Point): Point {
  return { x: a.x - b.x, y: a.y - b.y };
}
function add(a: Point, b: Point): Point {
  return { x: a.x + b.x, y: a.y + b.y };
}
function scale(a: Point, s: number): Point {
  return { x: a.x * s, y: a.y * s };
}
function normalize(a: Point): Point {
  const len = Math.hypot(a.x, a.y) || 1;
  return { x: a.x / len, y: a.y / len };
}

/**
 * Resamples a closed cubic ring into `pointCount` evenly-spaced points along its outline, then
 * re-expresses those points as `pointCount` degenerate (straight-line) cubics.
 *
 * This is the "pre-sample into equal-length, correspondence-matched point arrays" step both the
 * Skia and SVG morph implementations need: `simple` (6 vertices) and `complex` (16 vertices) have
 * different native cubic counts, so morphing between them requires a shared point count before
 * either `SkPath.interpolate`-by-construction or a per-frame array lerp is meaningful.
 */
export function resampleCubicsForMorph(
  cubics: readonly number[],
  pointCount: number
): number[] {
  const segmentCount = cubics.length / 8;
  const samples: Point[] = [];
  const stepsPerSegment = 16;

  const path: Point[] = [];
  for (let s = 0; s < segmentCount; s++) {
    const [x0, y0, c1x, c1y, c2x, c2y, x1, y1] = cubics.slice(s * 8, s * 8 + 8);
    for (let step = 0; step < stepsPerSegment; step++) {
      const t = step / stepsPerSegment;
      path.push(cubicPointAt(x0, y0, c1x, c1y, c2x, c2y, x1, y1, t));
    }
  }

  const totalLength = polylineLength(path);
  const stride = totalLength / pointCount;
  let acc = 0;
  let cursor = 0;
  samples.push(path[0]);
  for (let i = 1; i < pointCount; i++) {
    const target = i * stride;
    while (acc < target && cursor < path.length - 1) {
      acc += Math.hypot(
        path[cursor + 1].x - path[cursor].x,
        path[cursor + 1].y - path[cursor].y
      );
      cursor++;
    }
    samples.push(path[cursor]);
  }

  const result: number[] = [];
  for (let i = 0; i < pointCount; i++) {
    result.push(...lineAsCubic(samples[i], samples[(i + 1) % pointCount]));
  }
  return result;
}

export type CubicPoints = { p0: Point; p1: Point; p2: Point; p3: Point };

export function splitCubicDeCasteljau(
  c: CubicPoints,
  u: number
): [CubicPoints, CubicPoints] {
  const p01 = { x: c.p0.x * (1 - u) + c.p1.x * u, y: c.p0.y * (1 - u) + c.p1.y * u };
  const p12 = { x: c.p1.x * (1 - u) + c.p2.x * u, y: c.p1.y * (1 - u) + c.p2.y * u };
  const p23 = { x: c.p2.x * (1 - u) + c.p3.x * u, y: c.p2.y * (1 - u) + c.p3.y * u };

  const p012 = { x: p01.x * (1 - u) + p12.x * u, y: p01.y * (1 - u) + p12.y * u };
  const p123 = { x: p12.x * (1 - u) + p23.x * u, y: p12.y * (1 - u) + p23.y * u };

  const pSplit = {
    x: p012.x * (1 - u) + p123.x * u,
    y: p012.y * (1 - u) + p123.y * u,
  };

  return [
    { p0: c.p0, p1: p01, p2: p012, p3: pSplit },
    { p0: pSplit, p1: p123, p2: p23, p3: c.p3 },
  ];
}

/**
  * Equalizes cubic segment count by repeatedly splitting the longest cubic curve via
  * de Casteljau's algorithm until `targetCubicCount` is reached.
  */
export function equalizeCubicsDeCasteljau(
  cubics: readonly number[],
  targetCubicCount: number
): number[] {
  if (cubics.length < 8 || targetCubicCount <= 0) return [...cubics];
  const list: CubicPoints[] = [];
  for (let i = 0; i < cubics.length; i += 8) {
    list.push({
      p0: { x: cubics[i], y: cubics[i + 1] },
      p1: { x: cubics[i + 2], y: cubics[i + 3] },
      p2: { x: cubics[i + 4], y: cubics[i + 5] },
      p3: { x: cubics[i + 6], y: cubics[i + 7] },
    });
  }

  while (list.length < targetCubicCount) {
    let maxIdx = 0;
    let maxDist = -1;
    for (let i = 0; i < list.length; i++) {
      const dx = list[i].p3.x - list[i].p0.x;
      const dy = list[i].p3.y - list[i].p0.y;
      const dist = dx * dx + dy * dy;
      if (dist > maxDist) {
        maxDist = dist;
        maxIdx = i;
      }
    }
    const [left, right] = splitCubicDeCasteljau(list[maxIdx], 0.5);
    list[maxIdx] = left;
    list.splice(maxIdx + 1, 0, right);
  }

  const result: number[] = [];
  for (const c of list) {
    result.push(c.p0.x, c.p0.y, c.p1.x, c.p1.y, c.p2.x, c.p2.y, c.p3.x, c.p3.y);
  }
  return result;
}


/**
 * Reorders `to`'s point correspondence with `from` (both outputs of `resampleCubicsForMorph` at
 * the same `pointCount`) by circular shift and/or winding reversal, picking whichever minimizes
 * total point-to-point distance. Two independently-authored shapes (arbitrary SVG start point/
 * winding direction) otherwise pair point i (`from`) with whatever point happened to land at
 * index i in `to`'s own resample — which can be on the opposite side of the shape. When it is,
 * every point sweeps across the interior in a coordinated rotation instead of following its
 * nearest edge, which reads as the shape flipping through a third dimension rather than morphing
 * flat in 2D.
 */
export function alignCubicsForMorph(
  from: readonly number[],
  to: readonly number[]
): number[] {
  if (to.length !== from.length || from.length < 8) return [...to];
  const n = from.length / 8;

  const fromPts: Point[] = [];
  const toPts: Point[] = [];
  for (let i = 0; i < n; i++) {
    fromPts.push({ x: from[i * 8], y: from[i * 8 + 1] });
    toPts.push({ x: to[i * 8], y: to[i * 8 + 1] });
  }

  const costFor = (shift: number, reversed: boolean): number => {
    let total = 0;
    for (let i = 0; i < n; i++) {
      const j = reversed ? (shift + n - i) % n : (shift + i) % n;
      const dx = fromPts[i].x - toPts[j].x;
      const dy = fromPts[i].y - toPts[j].y;
      total += dx * dx + dy * dy;
    }
    return total;
  };

  let bestShift = 0;
  let bestReversed = false;
  let bestCost = costFor(0, false);
  for (const reversed of [false, true]) {
    for (let shift = 0; shift < n; shift++) {
      if (shift === 0 && !reversed) continue; // already have the baseline above
      const cost = costFor(shift, reversed);
      if (cost < bestCost) {
        bestCost = cost;
        bestShift = shift;
        bestReversed = reversed;
      }
    }
  }

  if (bestShift === 0 && !bestReversed) return [...to];

  // Copy each chosen `to` cubic wholesale (reversing its own point order when the winding
  // direction flips) rather than rebuilding a straight line between anchor points — the shift/
  // reversal search above only needs anchor positions to pick the best correspondence, but the
  // output must keep every cubic's original control points or morphing/settling into a curved
  // corner would flatten it into a straight edge. Mirrors `ShapeGeometry.cpp`'s `alignForMorph`.
  const result: number[] = new Array(to.length);
  for (let i = 0; i < n; i++) {
    const idx = bestReversed ? (bestShift + n - i - 1 + n) % n : (bestShift + i) % n;
    for (let k = 0; k < 8; k++) result[i * 8 + k] = to[idx * 8 + k];
    if (bestReversed) {
      // Reverse the cubic's 4 points end-to-end: (p0,p1,p2,p3) -> (p3,p2,p1,p0). Only 2 swaps
      // needed — looping past k=1 would swap each pair back, undoing the reversal.
      for (let k = 0; k < 2; k++) {
        [result[i * 8 + k * 2], result[i * 8 + (3 - k) * 2]] = [
          result[i * 8 + (3 - k) * 2],
          result[i * 8 + k * 2],
        ];
        [result[i * 8 + k * 2 + 1], result[i * 8 + (3 - k) * 2 + 1]] = [
          result[i * 8 + (3 - k) * 2 + 1],
          result[i * 8 + k * 2 + 1],
        ];
      }
    }
  }
  return result;
}

function cubicPointAt(
  x0: number,
  y0: number,
  c1x: number,
  c1y: number,
  c2x: number,
  c2y: number,
  x1: number,
  y1: number,
  t: number
): Point {
  const mt = 1 - t;
  const a = mt * mt * mt;
  const b = 3 * mt * mt * t;
  const c = 3 * mt * t * t;
  const d = t * t * t;
  return {
    x: a * x0 + b * c1x + c * c2x + d * x1,
    y: a * y0 + b * c1y + c * c2y + d * y1,
  };
}

function polylineLength(points: readonly Point[]): number {
  let total = 0;
  for (let i = 0; i < points.length - 1; i++) {
    total += Math.hypot(
      points[i + 1].x - points[i].x,
      points[i + 1].y - points[i].y
    );
  }
  return total;
}

/**
 * Builds an SVG `d` path string from a flat cubic array (used by both the Skia and SVG variants).
 * Coordinates are rounded to 2 decimal places — full float64 precision (~17 significant digits)
 * produces much longer strings for no visual benefit, and at `count: 100` with `complex`
 * (32-point) shapes mid-morph, rebuilding ~25,600 unrounded number-to-string conversions per
 * frame is a real source of GC/allocation pressure that can tip Android into an OOM-style crash.
 */
export function cubicsToSvgPath(cubics: readonly number[]): string {
  'worklet';
  if (cubics.length < 8) return '';
  let d = `M ${cubics[0].toFixed(2)} ${cubics[1].toFixed(2)} `;
  for (let i = 0; i < cubics.length; i += 8) {
    d += `C ${cubics[i + 2].toFixed(2)} ${cubics[i + 3].toFixed(2)}, ${cubics[i + 4].toFixed(2)} ${cubics[i + 5].toFixed(2)}, ${cubics[i + 6].toFixed(2)} ${cubics[i + 7].toFixed(2)} `;
  }
  return d + 'Z';
}
