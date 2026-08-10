// Host-compiled parity test: asserts ShapeGeometry's C++ port matches geometry.ts's output
// (captured in golden.json / golden_data.h) within 1e-4. Build/run via run_golden_test.sh.
#include <cmath>
#include <cstdio>
#include <vector>

#include "../ShapeGeometry.h"
#include "../__fixtures__/golden_data.h"

using papershapeview::alignForMorph;
using papershapeview::buildRoundedPolygon;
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
  // Only the (x0, y0) of each 8-float block feeds `alignForMorph`'s point extraction — the rest
  // (control points, end point) are irrelevant to what it decides, so they're left zeroed here.
  std::vector<float> out;
  out.reserve(pts.size() * 8);
  for (auto& p : pts) {
    out.push_back(p.first);
    out.push_back(p.second);
    for (int i = 0; i < 6; i++) out.push_back(0.0f);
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

