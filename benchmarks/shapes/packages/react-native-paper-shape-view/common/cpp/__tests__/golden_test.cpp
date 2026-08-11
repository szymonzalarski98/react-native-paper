// Host-compiled parity test: asserts ShapeGeometry's C++ port matches geometry.ts's output
// (captured in golden.json / golden_data.h) within 1e-4. Build/run via run_golden_test.sh.
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <vector>

#include "../ShapeGeometry.h"
#include "../__fixtures__/golden_data.h"

using papershapeview::alignForMorph;
using papershapeview::buildRoundedPolygon;
using papershapeview::equalizeCubicsDeCasteljau;
using papershapeview::Point;
using papershapeview::resampleForMorph;

namespace {

constexpr double kTolerance = 1e-4;
int failures = 0;

void expectClose(const char* label, std::size_t index, float actual, double expected) {
  if (std::fabs(static_cast<double>(actual) - expected) > kTolerance) {
    std::printf("MISMATCH %s[%zu]: actual=%.6f expected=%.6f\n", label, index, actual, expected);
    failures++;
  }
}

void checkScenario(const char* name, const double* vx, const double* vy, std::size_t vertexCount,
                    const double* radii, std::size_t radiiCount, double size,
                    const float* expectedCubics, std::size_t expectedCubicsLen, int morphPointCount,
                    const float* expectedResampled, std::size_t expectedResampledLen) {
  std::vector<Point> vertices(vertexCount);
  for (std::size_t i = 0; i < vertexCount; i++) vertices[i] = {vx[i], vy[i]};
  std::vector<double> radiiVec(radii, radii + radiiCount);

  auto cubics = buildRoundedPolygon(vertices, radiiVec, size);
  if (cubics.size() != expectedCubicsLen) {
    std::printf("%s: cubics length mismatch: actual=%zu expected=%zu\n", name, cubics.size(),
                expectedCubicsLen);
    failures++;
  } else {
    for (std::size_t i = 0; i < cubics.size(); i++) {
      char label[64];
      std::snprintf(label, sizeof(label), "%s.cubics", name);
      expectClose(label, i, cubics[i], expectedCubics[i]);
    }
  }

  auto resampled = resampleForMorph(cubics, morphPointCount);
  if (resampled.size() != expectedResampledLen) {
    std::printf("%s: resampled length mismatch: actual=%zu expected=%zu\n", name, resampled.size(),
                expectedResampledLen);
    failures++;
  } else {
    for (std::size_t i = 0; i < resampled.size(); i++) {
      char label[64];
      std::snprintf(label, sizeof(label), "%s.resampled", name);
      expectClose(label, i, resampled[i], expectedResampled[i]);
    }
  }
}

std::vector<float> makeFlatFromPoints(const std::vector<std::pair<float, float>>& pts) {
  // Builds a proper closed chain of straight-line cubics connecting consecutive points (same
  // shape `pushLineAsCubic` produces) rather than zeroing every control point: `alignForMorph`'s
  // reversed-winding reconstruction now copies and reverses each cubic's own control points, which
  // is only well-defined when cubic k's p3 equals cubic (k+1)'s p0 — a degenerate fixture with
  // independently-zeroed control points doesn't form that chain.
  std::vector<float> out;
  out.reserve(pts.size() * 8);
  std::size_t n = pts.size();
  for (std::size_t i = 0; i < n; i++) {
    const auto& p0 = pts[i];
    const auto& p3 = pts[(i + 1) % n];
    out.push_back(p0.first);
    out.push_back(p0.second);
    out.push_back(p0.first + (p3.first - p0.first) / 3.0f);
    out.push_back(p0.second + (p3.second - p0.second) / 3.0f);
    out.push_back(p0.first + (p3.first - p0.first) * 2.0f / 3.0f);
    out.push_back(p0.second + (p3.second - p0.second) * 2.0f / 3.0f);
    out.push_back(p3.first);
    out.push_back(p3.second);
  }
  return out;
}

}  // namespace

void checkAlignForMorph() {
  auto from = makeFlatFromPoints({{0, 0}, {1, 0}, {1, 1}, {0, 1}});

  // Same square, circularly shifted by 2 (winding unchanged) — should re-derive `from`'s order.
  auto toShifted = makeFlatFromPoints({{1, 1}, {0, 1}, {0, 0}, {1, 0}});
  auto alignedShifted = alignForMorph(from, toShifted);
  for (std::size_t i = 0; i < 4; i++) {
    expectClose("alignForMorph.shifted.x", i, alignedShifted[i * 8], from[i * 8]);
    expectClose("alignForMorph.shifted.y", i, alignedShifted[i * 8 + 1], from[i * 8 + 1]);
  }

  // Same square, wound the other way starting at the same point — should undo that too.
  auto toReversed = makeFlatFromPoints({{0, 0}, {0, 1}, {1, 1}, {1, 0}});
  auto alignedReversed = alignForMorph(from, toReversed);
  for (std::size_t i = 0; i < 4; i++) {
    expectClose("alignForMorph.reversed.x", i, alignedReversed[i * 8], from[i * 8]);
    expectClose("alignForMorph.reversed.y", i, alignedReversed[i * 8 + 1], from[i * 8 + 1]);
  }

  // Already-aligned input comes back unchanged (no spurious reorder cost).
  auto alignedNoop = alignForMorph(from, from);
  for (std::size_t i = 0; i < from.size(); i++) {
    expectClose("alignForMorph.noop", i, alignedNoop[i], from[i]);
  }
}

void checkAlignForMorphPreservesCurvature() {
  // Unlike `checkAlignForMorph`'s fixtures (which zero every control point on purpose — see
  // `makeFlatFromPoints`), these two shapes have real, non-degenerate rounded corners, so a
  // reconstruction step that discards control points (rebuilding a straight line between anchor
  // points instead of copying the original cubic) would be caught here.
  std::vector<Point> squareVerts = {{0, 0}, {1, 0}, {1, 1}, {0, 1}};
  std::vector<double> squareRadii = {0.2};
  auto squareExact = buildRoundedPolygon(squareVerts, squareRadii, 10.0);

  std::vector<Point> hexVerts = {{0.5, 0}, {1, 0.25}, {1, 0.75}, {0.5, 1}, {0, 0.75}, {0, 0.25}};
  std::vector<double> hexRadii = {0.15};
  auto hexExact = buildRoundedPolygon(hexVerts, hexRadii, 10.0);

  // equalizeCubicsDeCasteljau no-op guarantee: the whole fix leans on this — a shape already at
  // or above the target count comes back byte-for-byte unchanged, not re-subdivided.
  auto noop = equalizeCubicsDeCasteljau(hexExact, 6);
  if (noop != hexExact) {
    std::printf("m3.equalize.noop: expected unchanged output when target <= current count\n");
    failures++;
  }

  int targetCount = static_cast<int>(std::max(squareExact.size(), hexExact.size()) / 8);
  auto fromEq = equalizeCubicsDeCasteljau(squareExact, targetCount);
  auto toEq = equalizeCubicsDeCasteljau(hexExact, targetCount);
  auto aligned = alignForMorph(fromEq, toEq);

  std::size_t n = aligned.size() / 8;
  for (std::size_t i = 0; i < n; i++) {
    bool matched = false;
    for (std::size_t j = 0; j < n && !matched; j++) {
      bool forward = true;
      bool reversed = true;
      for (int k = 0; k < 8; k++) {
        if (std::fabs(aligned[i * 8 + k] - toEq[j * 8 + k]) > kTolerance) forward = false;
      }
      for (int p = 0; p < 4; p++) {
        for (int c = 0; c < 2; c++) {
          if (std::fabs(aligned[i * 8 + p * 2 + c] - toEq[j * 8 + (3 - p) * 2 + c]) > kTolerance) {
            reversed = false;
          }
        }
      }
      matched = forward || reversed;
    }
    if (!matched) {
      std::printf(
          "alignForMorph.curvature: cubic %zu has no forward-or-reversed match in toEq — control "
          "points were discarded, not copied\n",
          i);
      failures++;
    }
  }
}

void checkEmptyInputsDoNotCrash() {
  // Regression test: Fabric/RN delivers props one setter at a time, so native can transiently
  // see a shape with vertices but no morph endpoint yet (or vice versa) — this must degrade to an
  // empty result, not segfault on `path[0]` of an empty vector (see resampleForMorph's guard).
  std::vector<Point> emptyVertices;
  std::vector<double> emptyRadii;
  auto emptyCubics = buildRoundedPolygon(emptyVertices, emptyRadii, 48.0);
  if (!emptyCubics.empty()) {
    std::printf("checkEmptyInputsDoNotCrash: expected empty cubics from empty vertices\n");
    failures++;
  }
  auto resampledFromEmpty = resampleForMorph(emptyCubics, 32);
  if (!resampledFromEmpty.empty()) {
    std::printf("checkEmptyInputsDoNotCrash: expected empty resample from empty cubics\n");
    failures++;
  }
  auto resampledZeroPointCount = resampleForMorph(std::vector<float>(8, 0.0f), 0);
  if (!resampledZeroPointCount.empty()) {
    std::printf("checkEmptyInputsDoNotCrash: expected empty resample for pointCount <= 0\n");
    failures++;
  }
}

void checkM3EngineDeCasteljau() {
  using papershapeview::Cubic;
  using papershapeview::Morph;
  using papershapeview::Point2D;
  using papershapeview::Shape;

  // Split cubic test via de Casteljau
  Cubic c = {{0.0f, 0.0f}, {0.0f, 10.0f}, {10.0f, 10.0f}, {10.0f, 0.0f}};
  auto [left, right] = c.split(0.5f);
  expectClose("m3.split.left.p3.x", 0, left.p3.x, 5.0);
  expectClose("m3.split.left.p3.y", 0, left.p3.y, 7.5);

  // Equalize cubics test
  Shape s1 = Shape::fromFlatArray({0, 0, 0, 10, 10, 10, 10, 0});
  Shape s2 = Shape::fromFlatArray({0, 0, 1, 1, 2, 2, 3, 3, 3, 3, 4, 4, 5, 5, 6, 6});
  Shape::equalize_cubics(s1, s2);
  if (s1.cubics.size() != 2 || s2.cubics.size() != 2) {
    std::printf("m3.equalize: expected 2 cubics each, got s1=%zu s2=%zu\n", s1.cubics.size(),
                s2.cubics.size());
    failures++;
  }

  // Morph evaluate t=0.5 test
  Morph morph(s1, s2);
  auto mid = morph.evaluate(0.5f);
  if (mid.size() != 2) {
    std::printf("m3.morph: expected 2 cubics evaluated, got %zu\n", mid.size());
    failures++;
  }
}

int main() {
  checkEmptyInputsDoNotCrash();
  checkAlignForMorph();
  checkAlignForMorphPreservesCurvature();
  checkM3EngineDeCasteljau();
  checkScenario("simple", simple_vx, simple_vy, simple_vx_len, simple_radii, simple_radii_len,
                simple_size, simple_cubics, simple_cubics_len, simple_morphPointCount,
                simple_resampled, simple_resampled_len);
  checkScenario("complex", complex_vx, complex_vy, complex_vx_len, complex_radii, complex_radii_len,
                complex_size, complex_cubics, complex_cubics_len, complex_morphPointCount,
                complex_resampled, complex_resampled_len);

  if (failures == 0) {
    std::printf("OK: all golden vectors matched within %g\n", kTolerance);
    return 0;
  }
  std::printf("FAILED: %d mismatches\n", failures);
  return 1;
}

