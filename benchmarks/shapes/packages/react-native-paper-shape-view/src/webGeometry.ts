/**
 * Web has no Fabric renderer, so `ShapeView.web.tsx` needs its own way to turn `vertices`/
 * `cornerRadii` into a drawable path — this is a third independent port of the same rounding +
 * morph-resampling algorithm as `../../../src/shared/geometry.ts` (the JS original) and
 * `common/cpp/ShapeGeometry.cpp` (the native port), kept self-contained here rather than reaching
 * into the benchmark app's `src/shared/` — this package ships its own `src`/`android`/`ios` via
 * `files` in package.json and shouldn't depend on files outside that.
 */

type Point = { x: number; y: number };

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

function lineAsCubic(from: Point, to: Point): number[] {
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

/** One straight-edge cubic followed by one rounded-corner cubic per vertex — same layout as the
 * native/original ports, 8 floats per cubic (x0,y0,c1x,c1y,c2x,c2y,x1,y1). */
export function buildRoundedPolygonCubics(
  vertices: readonly Point[],
  cornerRadius: number | readonly number[],
  size: number
): number[] {
  const n = vertices.length;
  const scaled = vertices.map((v) => ({ x: v.x * size, y: v.y * size }));
  const radiusAt = (i: number) =>
    typeof cornerRadius === 'number' ? cornerRadius : (cornerRadius[i] ?? 0);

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
    cubics.push(...lineAsCubic(prevCorner.end, corner.start));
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

/** Resamples a closed cubic ring into `pointCount` evenly-spaced points, so two shapes with
 * different vertex counts get a correspondence-matched pair of point arrays to lerp between. */
export function resampleCubicsForMorph(
  cubics: readonly number[],
  pointCount: number
): number[] {
  const segmentCount = cubics.length / 8;
  const stepsPerSegment = 16;
  const path: Point[] = [];
  for (let s = 0; s < segmentCount; s++) {
    const [x0, y0, c1x, c1y, c2x, c2y, x1, y1] = cubics.slice(s * 8, s * 8 + 8);
    for (let step = 0; step < stepsPerSegment; step++) {
      path.push(
        cubicPointAt(x0, y0, c1x, c1y, c2x, c2y, x1, y1, step / stepsPerSegment)
      );
    }
  }

  const stride = polylineLength(path) / pointCount;
  let acc = 0;
  let cursor = 0;
  const samples: Point[] = [path[0]];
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

type Cubic = { p0: Point; p1: Point; p2: Point; p3: Point };

function cubicFromFlat(flat: readonly number[], i: number): Cubic {
  return {
    p0: { x: flat[i * 8], y: flat[i * 8 + 1] },
    p1: { x: flat[i * 8 + 2], y: flat[i * 8 + 3] },
    p2: { x: flat[i * 8 + 4], y: flat[i * 8 + 5] },
    p3: { x: flat[i * 8 + 6], y: flat[i * 8 + 7] },
  };
}

function cubicToFlat(c: Cubic): number[] {
  return [c.p0.x, c.p0.y, c.p1.x, c.p1.y, c.p2.x, c.p2.y, c.p3.x, c.p3.y];
}

function distSq(a: Point, b: Point): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return dx * dx + dy * dy;
}

/** Splits a cubic at parameter `u` via de Casteljau — the two halves together trace exactly the
 * same curve as the original (unlike resampling into straight lines), just with an extra control
 * point at the split. */
function splitCubic(c: Cubic, u: number): [Cubic, Cubic] {
  const lerpPt = (a: Point, b: Point): Point => ({
    x: a.x + (b.x - a.x) * u,
    y: a.y + (b.y - a.y) * u,
  });
  const p01 = lerpPt(c.p0, c.p1);
  const p12 = lerpPt(c.p1, c.p2);
  const p23 = lerpPt(c.p2, c.p3);
  const p012 = lerpPt(p01, p12);
  const p123 = lerpPt(p12, p23);
  const splitPoint = lerpPt(p012, p123);
  return [
    { p0: c.p0, p1: p01, p2: p012, p3: splitPoint },
    { p0: splitPoint, p1: p123, p2: p23, p3: c.p3 },
  ];
}

/** Grows `cubics` by repeatedly splitting its chord-longest cubic via de Casteljau until it has
 * at least `targetCubicCount` segments — curve-preserving (unlike `resampleCubicsForMorph`'s
 * arc-length resample into straight lines), and a no-op if already at or above the target. Mirrors
 * `common/cpp/ShapeGeometry.cpp`'s `equalizeCubicsDeCasteljau` / `M3ShapeEngine.h`'s
 * `Shape::equalize_cubics`. */
export function equalizeCubicsDeCasteljau(
  cubics: readonly number[],
  targetCubicCount: number
): number[] {
  if (cubics.length < 8 || targetCubicCount <= 0) return [];
  let list: Cubic[] = [];
  for (let i = 0; i < cubics.length / 8; i++) list.push(cubicFromFlat(cubics, i));

  while (list.length < targetCubicCount) {
    let maxIdx = 0;
    let maxDist = -1;
    for (let i = 0; i < list.length; i++) {
      const d = distSq(list[i].p0, list[i].p3);
      if (d > maxDist) {
        maxDist = d;
        maxIdx = i;
      }
    }
    const [left, right] = splitCubic(list[maxIdx], 0.5);
    list = [...list.slice(0, maxIdx), left, right, ...list.slice(maxIdx + 1)];
  }

  return list.flatMap(cubicToFlat);
}

/**
 * Finds the cyclic shift/winding-reversal of `to` that best matches `from`'s point order (by
 * anchor-point distance) and returns `to` reordered to that correspondence — every cubic's own
 * control points are copied wholesale (reversed end-to-end when winding flips), not rebuilt as a
 * straight line between anchor points, so a fully-arrived morph (`t=1`) stays curve-identical to
 * that shape's own static render instead of visibly flattening its corners.
 *
 * `from`/`to` must have the same cubic count and each form a closed chain (cubic k's `p3` equals
 * cubic `(k+1)`'s `p0`) — true for `buildRoundedPolygonCubics`/`equalizeCubicsDeCasteljau` output.
 * Mirrors `common/cpp/ShapeGeometry.cpp`'s (fixed) `alignForMorph`.
 */
export function alignCubicsForMorph(from: readonly number[], to: readonly number[]): number[] {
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
      total += distSq(fromPts[i], toPts[j]);
    }
    return total;
  };

  let bestShift = 0;
  let bestReversed = false;
  let bestCost = costFor(0, false);
  for (const reversed of [false, true]) {
    for (let shift = 0; shift < n; shift++) {
      if (shift === 0 && !reversed) continue;
      const cost = costFor(shift, reversed);
      if (cost < bestCost) {
        bestCost = cost;
        bestShift = shift;
        bestReversed = reversed;
      }
    }
  }

  if (bestShift === 0 && !bestReversed) return [...to];

  const result = new Array<number>(to.length);
  for (let i = 0; i < n; i++) {
    const idx = bestReversed ? (bestShift + n - i - 1 + n) % n : (bestShift + i) % n;
    for (let k = 0; k < 8; k++) result[i * 8 + k] = to[idx * 8 + k];
    if (bestReversed) {
      // Reverse the cubic's 4 points end-to-end: (p0,p1,p2,p3) -> (p3,p2,p1,p0). Only 2 swaps
      // needed — swapping k=2,3 too would undo k=0,1's swaps.
      for (let k = 0; k < 2; k++) {
        const a = i * 8 + k * 2;
        const b = i * 8 + (3 - k) * 2;
        [result[a], result[b]] = [result[b], result[a]];
        [result[a + 1], result[b + 1]] = [result[b + 1], result[a + 1]];
      }
    }
  }
  return result;
}

/** Builds an SVG `d` path string from a flat cubic array. */
export function cubicsToSvgPath(cubics: readonly number[]): string {
  'worklet';
  if (cubics.length < 8) return '';
  let d = `M ${cubics[0].toFixed(2)} ${cubics[1].toFixed(2)} `;
  for (let i = 0; i < cubics.length; i += 8) {
    d += `C ${cubics[i + 2].toFixed(2)} ${cubics[i + 3].toFixed(2)}, ${cubics[i + 4].toFixed(2)} ${cubics[i + 5].toFixed(2)}, ${cubics[i + 6].toFixed(2)} ${cubics[i + 7].toFixed(2)} `;
  }
  return d + 'Z';
}
