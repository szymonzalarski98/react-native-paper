#pragma once

#include <cstddef>
#include <vector>
#include "M3ShapeEngine.h"

namespace papershapeview {

struct Point {
  double x;
  double y;
};

// Direct port of geometry.ts's `roundedPolygonCubics`. `radii` must have either exactly one entry
// (applied to every vertex, mirroring the `number` branch of `cornerRadius`) or one entry per
// vertex. `size` scales `vertices`, which are expected normalized into [0, 1].
//
// Output is a flat cubic-control-point array, 8 floats per cubic (x0,y0,c1x,c1y,c2x,c2y,x1,y1),
// one straight-edge cubic followed by one rounded-corner cubic per input vertex, same as the JS
// original.
std::vector<float> buildRoundedPolygon(const std::vector<Point>& vertices,
                                        const std::vector<double>& radii, double size);

// Direct port of geometry.ts's `resampleCubicsForMorph`. `cubics` is a flat cubic array (a
// multiple of 8 floats). Returns `pointCount` degenerate (straight-line) cubics evenly spaced by
// arc length along the input outline.
std::vector<float> resampleForMorph(const std::vector<float>& cubics, int pointCount);

// Linearly interpolates two same-length flat cubic arrays into `dst` at parameter `t`. `from` and
// `to` must have equal length; `dst` is resized to match.
void lerpInto(std::vector<float>& dst, const std::vector<float>& from,
              const std::vector<float>& to, float t);

// Returns `to` reordered (circular shift, optionally reversed) to whichever correspondence
// minimizes total point-to-point distance against `from`.
std::vector<float> alignForMorph(const std::vector<float>& from, const std::vector<float>& to);

// De Casteljau cubic equalization: splits existing Bézier curves until target cubic count is reached.
std::vector<float> equalizeCubicsDeCasteljau(const std::vector<float>& cubics, int targetCubicCount);

}  // namespace papershapeview

