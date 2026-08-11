#include "ShapeGeometry.h"

#include <cmath>

namespace papershapeview {

namespace {

Point sub(const Point& a, const Point& b) { return {a.x - b.x, a.y - b.y}; }
Point add(const Point& a, const Point& b) { return {a.x + b.x, a.y + b.y}; }
Point scale(const Point& a, double s) { return {a.x * s, a.y * s}; }

Point normalize(const Point& a) {
  double len = std::hypot(a.x, a.y);
  if (len == 0.0) len = 1.0;
  return {a.x / len, a.y / len};
}

// Straight line expressed as a degenerate cubic, matching geometry.ts's `lineAsCubic`.
void pushLineAsCubic(std::vector<double>& out, const Point& from, const Point& to) {
  Point c1 = {from.x + (to.x - from.x) / 3.0, from.y + (to.y - from.y) / 3.0};
  Point c2 = {from.x + (to.x - from.x) * 2.0 / 3.0, from.y + (to.y - from.y) * 2.0 / 3.0};
  out.push_back(from.x);
  out.push_back(from.y);
  out.push_back(c1.x);
  out.push_back(c1.y);
  out.push_back(c2.x);
  out.push_back(c2.y);
  out.push_back(to.x);
  out.push_back(to.y);
}

Point cubicPointAt(double x0, double y0, double c1x, double c1y, double c2x, double c2y,
                    double x1, double y1, double t) {
  double mt = 1.0 - t;
  double a = mt * mt * mt;
  double b = 3.0 * mt * mt * t;
  double c = 3.0 * mt * t * t;
  double d = t * t * t;
  return {a * x0 + b * c1x + c * c2x + d * x1, a * y0 + b * c1y + c * c2y + d * y1};
}

double polylineLength(const std::vector<Point>& points) {
  double total = 0.0;
  for (std::size_t i = 0; i + 1 < points.size(); i++) {
    total += std::hypot(points[i + 1].x - points[i].x, points[i + 1].y - points[i].y);
  }
  return total;
}

std::vector<float> toFloat(const std::vector<double>& v) {
  std::vector<float> out(v.size());
  for (std::size_t i = 0; i < v.size(); i++) out[i] = static_cast<float>(v[i]);
  return out;
}

}  // namespace

std::vector<float> buildRoundedPolygon(const std::vector<Point>& vertices,
                                        const std::vector<double>& radii, double size) {
  std::size_t n = vertices.size();
  auto radiusAt = [&](std::size_t i) -> double {
    // `radii` is expected to have either 1 entry (broadcast) or one per vertex, but Fabric/RN
    // delivers changed props one setter at a time — `vertices` and `cornerRadii` can transiently
    // disagree in length (e.g. `cornerRadii` still reflecting the previous, differently-sized
    // shape while `vertices` has already updated) — clamp instead of indexing out of bounds.
    if (radii.empty()) return 0.0;
    if (radii.size() == 1) return radii[0];
    return radii[i < radii.size() ? i : radii.size() - 1];
  };

  std::vector<Point> scaled(n);
  for (std::size_t i = 0; i < n; i++) {
    scaled[i] = {vertices[i].x * size, vertices[i].y * size};
  }

  struct Corner {
    Point curr;
    Point start;
    Point end;
  };

  std::vector<Corner> corners(n);
  for (std::size_t i = 0; i < n; i++) {
    const Point& curr = scaled[i];
    const Point& prev = scaled[(i + n - 1) % n];
    const Point& next = scaled[(i + 1) % n];
    Point toPrev = normalize(sub(prev, curr));
    Point toNext = normalize(sub(next, curr));
    double cut = radiusAt(i) * size * 0.5;
    corners[i] = {curr, add(curr, scale(toPrev, cut)), add(curr, scale(toNext, cut))};
  }

  std::vector<double> cubics;
  cubics.reserve(n * 16);
  for (std::size_t i = 0; i < n; i++) {
    const Corner& prevCorner = corners[(i + n - 1) % n];
    const Corner& corner = corners[i];

    // Straight edge from the previous corner's end to this corner's start.
    pushLineAsCubic(cubics, prevCorner.end, corner.start);
    // Rounded corner: a single cubic from cornerStart to cornerEnd, bulging through curr.
    cubics.push_back(corner.start.x);
    cubics.push_back(corner.start.y);
    cubics.push_back(corner.curr.x);
    cubics.push_back(corner.curr.y);
    cubics.push_back(corner.curr.x);
    cubics.push_back(corner.curr.y);
    cubics.push_back(corner.end.x);
    cubics.push_back(corner.end.y);
  }

  return toFloat(cubics);
}

std::vector<float> resampleForMorph(const std::vector<float>& cubics, int pointCount) {
  // Fabric/RN delivers changed props one setter at a time, so callers can invoke this with a
  // partially-arrived shape (e.g. `morphToShapeId` set before `morphToVertices` lands) — guard
  // rather than let `path[0]` below run on an empty vector, which segfaults instead of throwing.
  if (cubics.size() < 8 || pointCount <= 0) return {};

  std::size_t segmentCount = cubics.size() / 8;
  constexpr int stepsPerSegment = 16;

  std::vector<Point> path;
  path.reserve(segmentCount * stepsPerSegment);
  for (std::size_t s = 0; s < segmentCount; s++) {
    double x0 = cubics[s * 8 + 0];
    double y0 = cubics[s * 8 + 1];
    double c1x = cubics[s * 8 + 2];
    double c1y = cubics[s * 8 + 3];
    double c2x = cubics[s * 8 + 4];
    double c2y = cubics[s * 8 + 5];
    double x1 = cubics[s * 8 + 6];
    double y1 = cubics[s * 8 + 7];
    for (int step = 0; step < stepsPerSegment; step++) {
      double t = static_cast<double>(step) / stepsPerSegment;
      path.push_back(cubicPointAt(x0, y0, c1x, c1y, c2x, c2y, x1, y1, t));
    }
  }

  double totalLength = polylineLength(path);
  double stride = totalLength / pointCount;
  double acc = 0.0;
  std::size_t cursor = 0;

  std::vector<Point> samples;
  samples.reserve(pointCount);
  samples.push_back(path[0]);
  for (int i = 1; i < pointCount; i++) {
    double target = i * stride;
    while (acc < target && cursor < path.size() - 1) {
      acc += std::hypot(path[cursor + 1].x - path[cursor].x, path[cursor + 1].y - path[cursor].y);
      cursor++;
    }
    samples.push_back(path[cursor]);
  }

  std::vector<double> result;
  result.reserve(pointCount * 8);
  for (int i = 0; i < pointCount; i++) {
    pushLineAsCubic(result, samples[i], samples[(i + 1) % pointCount]);
  }

  return toFloat(result);
}

void lerpInto(std::vector<float>& dst, const std::vector<float>& from,
              const std::vector<float>& to, float t) {
  dst.resize(from.size());
  for (std::size_t i = 0; i < from.size(); i++) {
    dst[i] = from[i] + (to[i] - from[i]) * t;
  }
}

std::vector<float> alignForMorph(const std::vector<float>& from, const std::vector<float>& to) {
  if (to.size() != from.size() || from.size() < 8) return to;
  std::size_t n = from.size() / 8;

  std::vector<Point> fromPts(n), toPts(n);
  for (std::size_t i = 0; i < n; i++) {
    fromPts[i] = {from[i * 8], from[i * 8 + 1]};
    toPts[i] = {to[i * 8], to[i * 8 + 1]};
  }

  auto costFor = [&](std::size_t shift, bool reversed) -> double {
    double total = 0.0;
    for (std::size_t i = 0; i < n; i++) {
      std::size_t j = reversed ? (shift + n - i) % n : (shift + i) % n;
      double dx = fromPts[i].x - toPts[j].x;
      double dy = fromPts[i].y - toPts[j].y;
      total += dx * dx + dy * dy;
    }
    return total;
  };

  std::size_t bestShift = 0;
  bool bestReversed = false;
  double bestCost = costFor(0, false);
  for (bool reversed : {false, true}) {
    for (std::size_t shift = 0; shift < n; shift++) {
      if (shift == 0 && !reversed) continue;  // already have the baseline above
      double cost = costFor(shift, reversed);
      if (cost < bestCost) {
        bestCost = cost;
        bestShift = shift;
        bestReversed = reversed;
      }
    }
  }

  if (bestShift == 0 && !bestReversed) return to;

  // Copy each chosen `to` cubic wholesale (reversing its own point order when the winding
  // direction flips) rather than rebuilding a straight line between anchor points — the shift/
  // reversal search above only needs anchor positions to pick the best correspondence, but the
  // output must keep every cubic's original control points or morphing/settling into a curved
  // corner would flatten it into a straight edge.
  std::vector<float> result(to.size());
  for (std::size_t i = 0; i < n; i++) {
    std::size_t idx = bestReversed ? (bestShift + n - i - 1 + n) % n : (bestShift + i) % n;
    for (int k = 0; k < 8; k++) result[i * 8 + k] = to[idx * 8 + k];
    if (bestReversed) {
      // Reverse the cubic's 4 points end-to-end: (p0,p1,p2,p3) -> (p3,p2,p1,p0). Only 2 swaps
      // needed — looping past k=1 would swap each pair back, undoing the reversal.
      for (int k = 0; k < 2; k++) {
        std::swap(result[i * 8 + k * 2], result[i * 8 + (3 - k) * 2]);
        std::swap(result[i * 8 + k * 2 + 1], result[i * 8 + (3 - k) * 2 + 1]);
      }
    }
  }
  return result;
}

std::vector<float> equalizeCubicsDeCasteljau(const std::vector<float>& cubics, int targetCubicCount) {
  if (cubics.size() < 8 || targetCubicCount <= 0) return {};
  Shape shape = Shape::fromFlatArray(cubics);
  Shape dummy;
  dummy.cubics.resize(static_cast<size_t>(targetCubicCount));
  Shape::equalize_cubics(shape, dummy);
  return shape.toFlatArray();
}

}  // namespace papershapeview

