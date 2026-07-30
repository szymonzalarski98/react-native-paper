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
