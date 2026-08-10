/**
 * Real Material 3 shape geometry, ported from AndroidX's `androidx.compose.material3.MaterialShapes`
 * / `androidx.graphics.shapes` (Apache License 2.0, Copyright 2022/2024 The Android Open Source
 * Project), fetched from:
 *   https://android.googlesource.com/platform/frameworks/support/+/androidx-main/compose/material3/material3/src/commonMain/kotlin/androidx/compose/material3/MaterialShapes.kt
 *   https://android.googlesource.com/platform/frameworks/support/+/androidx-main/graphics/graphics-shapes/src/commonMain/kotlin/androidx/graphics/shapes/Shapes.kt
 *
 * Unlike `geometry.ts`'s `SHAPE_SCENARIOS` (deliberately synthetic stand-ins — see that file's
 * header on the #4984 licensing question), this file embeds the real catalog's control-point data
 * verbatim so the FAB demo morphs into an actual MD3 `Flower`, not an approximation of one. This is
 * a one-off demo, not a resolution of the #4984 licensing question for shipping the catalog inside
 * Paper itself — see `FabFlowerDemo.tsx`'s header for that caveat.
 *
 * `doRepeat`/`customPolygon` below is a direct port of `MaterialShapes.kt`'s private helpers of the
 * same name (mirror-repeats a handful of control points around a center to build the full outline);
 * `circleVertices` ports `Shapes.kt`'s `RoundedPolygon.Companion.circle()`. Only the point-position
 * and per-vertex-rounding math is ported — not the surrounding `RoundedPolygon`/`Path` machinery,
 * which this benchmark's native renderer (`ShapeGeometry.cpp`) replaces with its own simpler
 * cubic-per-corner rounding (see the curvature-fidelity caveat in `FabFlowerDemo.tsx`).
 */

import arrowData from '../../svgToShape/figmaShapes/arrow.shape.json';
import boomData from '../../svgToShape/figmaShapes/boom.shape.json';
import bunData from '../../svgToShape/figmaShapes/bun.shape.json';
import burstData from '../../svgToShape/figmaShapes/burst.shape.json';
import diamondData from '../../svgToShape/figmaShapes/diamond.shape.json';
import eightLeafCloverData from '../../svgToShape/figmaShapes/eightLeafClover.shape.json';
import fanData from '../../svgToShape/figmaShapes/fan.shape.json';
import fourLeafCloverData from '../../svgToShape/figmaShapes/fourLeafClover.shape.json';
import fourSidedCookieData from '../../svgToShape/figmaShapes/fourSidedCookie.shape.json';
import gemData from '../../svgToShape/figmaShapes/gem.shape.json';
import ghostishData from '../../svgToShape/figmaShapes/ghostish.shape.json';
import heartData from '../../svgToShape/figmaShapes/heart.shape.json';
import hexagonData from '../../svgToShape/figmaShapes/hexagon.shape.json';
import nineSidedCookieData from '../../svgToShape/figmaShapes/nineSidedCookie.shape.json';
import ovalData from '../../svgToShape/figmaShapes/oval.shape.json';
import pentagonData from '../../svgToShape/figmaShapes/pentagon.shape.json';
import pillData from '../../svgToShape/figmaShapes/pill.shape.json';
import pixelCircleData from '../../svgToShape/figmaShapes/pixelCircle.shape.json';
import pixelTriangleData from '../../svgToShape/figmaShapes/pixelTriangle.shape.json';
import puffyData from '../../svgToShape/figmaShapes/puffy.shape.json';
import puffyDiamondData from '../../svgToShape/figmaShapes/puffyDiamond.shape.json';
import semicircleData from '../../svgToShape/figmaShapes/semicircle.shape.json';
import sevenSidedCookieData from '../../svgToShape/figmaShapes/sevenSidedCookie.shape.json';
import sixSidedCookieData from '../../svgToShape/figmaShapes/sixSidedCookie.shape.json';
import slantedData from '../../svgToShape/figmaShapes/slanted.shape.json';
import softBoomData from '../../svgToShape/figmaShapes/softBoom.shape.json';
import softBurstData from '../../svgToShape/figmaShapes/softBurst.shape.json';
import squareData from '../../svgToShape/figmaShapes/square.shape.json';
import triangleData from '../../svgToShape/figmaShapes/triangle.shape.json';
import twelveSidedCookieData from '../../svgToShape/figmaShapes/twelveSidedCookie.shape.json';
import verySunnyData from '../../svgToShape/figmaShapes/verySunny.shape.json';

import type { Point } from './geometry';

type ControlPoint = {
  point: Point;
  /** AndroidX's `CornerRounding.radius` (the `smoothing` component has no equivalent here — see
   * the curvature-fidelity caveat in FabFlowerDemo.tsx). */
  rounding: number;
};

export type RealShape = {
  vertices: readonly Point[];
  cornerRadii: readonly number[];
};

function toRadians(degrees: number): number {
  return (degrees / 360) * 2 * Math.PI;
}

function angleDegrees(x: number, y: number): number {
  return (Math.atan2(y, x) * 180) / Math.PI;
}

function distance(x: number, y: number): number {
  return Math.hypot(x, y);
}

/**
 * Port of `MaterialShapes.kt`'s private `doRepeat(points, reps, center, mirroring = true)`: mirror
 * -repeats `points` `reps` times (i.e. `reps * 2` half-sections) around `center`, skipping the
 * duplicate seam vertex at the start of each mirrored half.
 */
function doRepeatMirrored(
  points: readonly ControlPoint[],
  reps: number,
  center: Point
): ControlPoint[] {
  const angles = points.map((p) =>
    angleDegrees(p.point.x - center.x, p.point.y - center.y)
  );
  const distances = points.map((p) =>
    distance(p.point.x - center.x, p.point.y - center.y)
  );
  const actualReps = reps * 2;
  const sectionAngle = 360 / actualReps;

  const out: ControlPoint[] = [];
  for (let rep = 0; rep < actualReps; rep++) {
    for (let index = 0; index < points.length; index++) {
      const i = rep % 2 === 0 ? index : points.length - 1 - index;
      if (i > 0 || rep % 2 === 0) {
        const a = toRadians(
          sectionAngle * rep +
            (rep % 2 === 0
              ? angles[i]
              : sectionAngle - angles[i] + 2 * angles[0])
        );
        out.push({
          point: {
            x: Math.cos(a) * distances[i] + center.x,
            y: Math.sin(a) * distances[i] + center.y,
          },
          rounding: points[i].rounding,
        });
      }
    }
  }
  return out;
}

/** Port of `MaterialShapes.kt`'s private `customPolygon(pnr, reps, center, mirroring = true)`. */
function customPolygon(
  points: readonly ControlPoint[],
  reps: number,
  center: Point = { x: 0.5, y: 0.5 }
): RealShape {
  const expanded = doRepeatMirrored(points, reps, center);
  return {
    vertices: expanded.map((p) => p.point),
    cornerRadii: expanded.map((p) => p.rounding),
  };
}

/**
 * Port of `Shapes.kt`'s `RoundedPolygon.Companion.circle(numVertices, radius, centerX, centerY)`:
 * `numVertices` evenly-spaced vertices at `radius / cos(PI / numVertices)` from center, each
 * corner-rounded with radius == the target circle radius, which is what makes the polygon draw as
 * a true circle once rounded.
 */
function circleShape(
  numVertices: number,
  radius: number,
  center: Point = { x: 0.5, y: 0.5 }
): RealShape {
  const theta = Math.PI / numVertices;
  const polygonRadius = radius / Math.cos(theta);
  const vertices: Point[] = [];
  for (let i = 0; i < numVertices; i++) {
    // -PI/2 start so the first vertex sits at 12 o'clock, matching this benchmark's other
    // scenarios (see geometry.ts's makeScenario).
    const angle = (i / numVertices) * Math.PI * 2 - Math.PI / 2;
    vertices.push({
      x: center.x + polygonRadius * Math.cos(angle),
      y: center.y + polygonRadius * Math.sin(angle),
    });
  }
  return { vertices, cornerRadii: vertices.map(() => radius) };
}

// MaterialShapes.kt:603-613 — `internal fun flower()`.
const FLOWER_CONTROL_POINTS: ControlPoint[] = [
  { point: { x: 0.37, y: 0.187 }, rounding: 0 },
  { point: { x: 0.416, y: 0.049 }, rounding: 0.381 },
  { point: { x: 0.479, y: 0.001 }, rounding: 0.095 },
];

/**
 * Port of `Shapes.kt`'s `RoundedPolygon.Companion.star(numVerticesPerRadius, radius, innerRadius,
 * rounding)`: `numVerticesPerRadius` outer vertices alternating with the same number of inner
 * vertices (2N total), the outer ones at angle step `2π/N * i` and each inner one offset halfway
 * between (`2π/N * i + π/N`) — same alternating-radius construction as `geometry.ts`'s
 * `makeFlowerScenario`, just parametrized the way AndroidX's `star()` is.
 *
 * AndroidX's `MaterialShapes.Sunny` is `star(numVerticesPerRadius=8, innerRadius=.8f,
 * rounding=CornerRounding(.15f))` at the library's default `radius=1f`, then put through
 * `RoundedPolygon.normalized()` (`RoundedPolygon.kt:148-156`: fit the shape's bounding box into a
 * unit square via one uniform scale + translate, not a per-axis stretch — confirmed by reading
 * that method directly). For a radially-symmetric star, that bounding box is just `2 * radius`, so
 * normalizing `radius=1` down to fit `[0,1]` is a uniform `× 0.5` — applied here directly by
 * constructing at `outerRadius = 0.5` (rather than reproducing the generic bounds-fit pass), which
 * means `innerRadius`/`rounding` need the same `× 0.5` carried over from their AndroidX values
 * (`.8 → .4`, `.15 → .075`) to stay proportionally identical to the real `Sunny` shape.
 */
function starShape(
  verticesPerRadius: number,
  outerRadius: number,
  innerRadius: number,
  rounding: number,
  center: Point = { x: 0.5, y: 0.5 }
): RealShape {
  const vertices: Point[] = [];
  for (let i = 0; i < verticesPerRadius; i++) {
    const outerAngle = ((2 * Math.PI) / verticesPerRadius) * i - Math.PI / 2;
    vertices.push({
      x: center.x + outerRadius * Math.cos(outerAngle),
      y: center.y + outerRadius * Math.sin(outerAngle),
    });
    const innerAngle = outerAngle + Math.PI / verticesPerRadius;
    vertices.push({
      x: center.x + innerRadius * Math.cos(innerAngle),
      y: center.y + innerRadius * Math.sin(innerAngle),
    });
  }
  return { vertices, cornerRadii: vertices.map(() => rounding) };
}

/**
 * `custom-v2`'s native renderer (`common/cpp/ShapeGeometry.cpp`'s `buildRoundedPolygon`) rounds
 * each corner with a naive, unclamped cut — `cut = cornerRadius * size * 0.5` toward each
 * neighbor — with no check against how much of the adjacent edge is actually free. AndroidX's
 * real `CornerRounding` radii are calibrated for its own algorithm, which auto-clamps rounding to
 * what each corner's neighboring edges can support; handed to this renderer's unclamped cut as-is,
 * several of them (e.g. the real Circle's `radius = 0.5` against its own ≈0.325 edge length, or
 * the real Flower's `0.381` against its ≈0.08–0.15 edge lengths) overshoot past the neighboring
 * corner's own cut point, producing a self-intersecting outline — which is what produced the
 * "half the space" (Android) and "jumps between two states" (iOS) rendering bugs.
 *
 * This clamps each vertex's rounding radius to a safe margin below its shortest adjacent edge
 * (`cut ≤ edge * 0.5` per corner simplifies to `radius ≤ edge` once the shared `size` factor
 * cancels — see the derivation this comment is next to), keeping the real MD3 vertex positions
 * (the actual silhouette) untouched and only recalibrating how much of each corner this simpler,
 * unclamped renderer can round without crossing itself.
 *
 * `margin` defaults close to (but just under) `1.0`: since each vertex clamps independently
 * against `min(edgeToPrev, edgeToNext)` but the two corners sharing an edge split that edge's cut
 * budget between them (`cut_i + cut_j ≤ margin * edge_ij` once both are clamped against the same
 * edge), `margin ≤ 1.0` guarantees no overlap for *any* neighbor-spacing pattern — this isn't
 * specific to a symmetric/regular polygon like the circle. Pushing `margin` this close to `1.0`
 * (vs. an earlier, more conservative `0.9`) removes nearly all of the dead-straight segment left
 * between rounded corners, which otherwise reads as visible facets — see the vertex-count comment
 * on `REAL_SHAPES.circle` below for why that flat-segment removal alone still isn't enough for the
 * circle specifically.
 */
function clampCornerRadii(shape: RealShape, margin = 0.98): RealShape {
  const n = shape.vertices.length;
  const cornerRadii = shape.cornerRadii.map((radius, i) => {
    const prev = shape.vertices[(i - 1 + n) % n];
    const next = shape.vertices[(i + 1) % n];
    const curr = shape.vertices[i];
    const edgeToPrev = distance(curr.x - prev.x, curr.y - prev.y);
    const edgeToNext = distance(curr.x - next.x, curr.y - next.y);
    return Math.min(radius, margin * Math.min(edgeToPrev, edgeToNext));
  });
  return { vertices: shape.vertices, cornerRadii };
}

type FlatShape = { vertices: readonly number[]; cornerRadii: readonly number[] };

/**
 * Adapter for `svgToShape/svg-to-shape.js`'s JSON output (`figmaShapes/*.shape.json`): its
 * `vertices` is a flat `[x0,y0,x1,y1,...]` array (the same encoding native props take), not
 * `Point[]` — pair them up here so these shapes fit the same `RealShape` authoring format as the
 * hand-ported AndroidX ones above. `cornerRadii` is already one-entry-per-vertex, no conversion
 * needed (currently a flat guessed `0.08` for every vertex — the script's default, not a real
 * per-vertex MD3 rounding value).
 */
function fromFlatShape(flat: FlatShape): RealShape {
  const vertices: Point[] = [];
  for (let i = 0; i < flat.vertices.length; i += 2) {
    vertices.push({ x: flat.vertices[i], y: flat.vertices[i + 1] });
  }
  return { vertices, cornerRadii: flat.cornerRadii };
}

export const REAL_SHAPES = {
  // Deliberately NOT `Shapes.kt:39-59`'s literal `numVertices = 10` — AndroidX's `circle()` only
  // reads as a perfect circle at 10 vertices because AndroidX's own corner algorithm draws true
  // tangent circular arcs. This renderer's `buildRoundedPolygon` approximates each corner with a
  // single cubic whose control points sit on the raw vertex itself (a "bulge," not a true arc) —
  // at only 10 corners that bulge is coarse enough to read as a decagon, not a circle, no matter
  // how the rounding radius is tuned. Unlike `Flower`'s control points (where the exact vertex
  // positions/count *are* the shape's identity), a circle has no such constraint — any vertex
  // count still means "a circle" — so this uses 60 to make each corner bulge imperceptibly small
  // at typical FAB sizes, while keeping the same `circleShape()` construction (still a real,
  // mathematically-correct circle, just resolved at a vertex count this simplified renderer can
  // draw smoothly instead of AndroidX's arc-optimized choice of 10).
  circle: clampCornerRadii(circleShape(60, 0.5)),
  // MaterialShapes.kt:603-613 — `reps = 8, mirroring = true` → 40 vertices.
  flower: clampCornerRadii(customPolygon(FLOWER_CONTROL_POINTS, 8)),
  // MaterialShapes.kt:459-465 — `star(numVerticesPerRadius=8, innerRadius=.8f, rounding=.15f)`,
  // scaled per the derivation in starShape()'s doc comment.
  sunny: clampCornerRadii(starShape(8, 0.5, 0.4, 0.075)),

  // Everything below is sampled from Figma SVG exports via `svgToShape/svg-to-shape.js`, not
  // hand-ported from AndroidX like the three above — approximate silhouettes (60 evenly-sampled
  // points, uniform 0.08 corner rounding guessed by the script), not exact MD3 control-point data.
  // Provenance/license of the source Figma files hasn't been verified — confirm with whoever
  // supplied them before citing benchmark numbers built on these shapes in #4984 itself (see
  // `geometry.ts`'s header for why the synthetic scenarios exist in the first place: the same
  // open licensing question).
  arrow: clampCornerRadii(fromFlatShape(arrowData)),
  boom: clampCornerRadii(fromFlatShape(boomData)),
  bun: clampCornerRadii(fromFlatShape(bunData)),
  burst: clampCornerRadii(fromFlatShape(burstData)),
  diamond: clampCornerRadii(fromFlatShape(diamondData)),
  eightLeafClover: clampCornerRadii(fromFlatShape(eightLeafCloverData)),
  fan: clampCornerRadii(fromFlatShape(fanData)),
  fourLeafClover: clampCornerRadii(fromFlatShape(fourLeafCloverData)),
  fourSidedCookie: clampCornerRadii(fromFlatShape(fourSidedCookieData)),
  gem: clampCornerRadii(fromFlatShape(gemData)),
  ghostish: clampCornerRadii(fromFlatShape(ghostishData)),
  heart: clampCornerRadii(fromFlatShape(heartData)),
  hexagon: clampCornerRadii(fromFlatShape(hexagonData)),
  nineSidedCookie: clampCornerRadii(fromFlatShape(nineSidedCookieData)),
  oval: clampCornerRadii(fromFlatShape(ovalData)),
  pentagon: clampCornerRadii(fromFlatShape(pentagonData)),
  pill: clampCornerRadii(fromFlatShape(pillData)),
  pixelCircle: clampCornerRadii(fromFlatShape(pixelCircleData)),
  pixelTriangle: clampCornerRadii(fromFlatShape(pixelTriangleData)),
  puffy: clampCornerRadii(fromFlatShape(puffyData)),
  puffyDiamond: clampCornerRadii(fromFlatShape(puffyDiamondData)),
  semicircle: clampCornerRadii(fromFlatShape(semicircleData)),
  sevenSidedCookie: clampCornerRadii(fromFlatShape(sevenSidedCookieData)),
  sixSidedCookie: clampCornerRadii(fromFlatShape(sixSidedCookieData)),
  slanted: clampCornerRadii(fromFlatShape(slantedData)),
  softBoom: clampCornerRadii(fromFlatShape(softBoomData)),
  softBurst: clampCornerRadii(fromFlatShape(softBurstData)),
  square: clampCornerRadii(fromFlatShape(squareData)),
  triangle: clampCornerRadii(fromFlatShape(triangleData)),
  twelveSidedCookie: clampCornerRadii(fromFlatShape(twelveSidedCookieData)),
  verySunny: clampCornerRadii(fromFlatShape(verySunnyData)),
} satisfies Record<string, RealShape>;

/**
 * Stable cycling order for the `'catalog'` benchmark scenario (see `geometry.ts`) — one shape
 * per grid cell, `REAL_SHAPES_ORDER[i % REAL_SHAPES_ORDER.length]`, instead of the same 1-2
 * shapes repeated `count` times. Deliberately >32 entries: `RNPaperShapeView.kt`/`.mm`'s native
 * path cache (`LruCache`/`NSCache`) is capacity 32, so cycling through all of `REAL_SHAPES`
 * guarantees real cache-eviction churn at scale, which `simple`/`complex` alone can never
 * trigger.
 */
export const REAL_SHAPES_ORDER = Object.keys(
  REAL_SHAPES
) as (keyof typeof REAL_SHAPES)[];
