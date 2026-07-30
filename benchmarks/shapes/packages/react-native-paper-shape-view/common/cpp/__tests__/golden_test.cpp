// Host-compiled parity test: asserts ShapeGeometry's C++ port matches geometry.ts's output
// (captured in golden.json / golden_data.h) within 1e-4. Build/run via run_golden_test.sh.
#include <cmath>
#include <cstdio>
#include <vector>

#include "../ShapeGeometry.h"
#include "../__fixtures__/golden_data.h"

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

}  // namespace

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

int main() {
  checkEmptyInputsDoNotCrash();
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
