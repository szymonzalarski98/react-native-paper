// Thin JNI shim over ShapeGeometry — plain jni.h, no fbjni/RN headers, matching the podspec side's
// "no RN dependency" constraint. Called from com.paper.shapeview.NativeShapeGeometry.
#include <jni.h>

#include <vector>

#include "ShapeGeometry.h"

using papershapeview::Point;

namespace {

std::vector<float> ToFloatVector(JNIEnv* env, jfloatArray array) {
  jsize length = env->GetArrayLength(array);
  std::vector<float> out(static_cast<size_t>(length));
  if (length > 0) {
    jfloat* elements = env->GetFloatArrayElements(array, nullptr);
    for (jsize i = 0; i < length; i++) out[i] = elements[i];
    env->ReleaseFloatArrayElements(array, elements, JNI_ABORT);
  }
  return out;
}

jfloatArray ToJfloatArray(JNIEnv* env, std::vector<float> const& values) {
  jfloatArray result = env->NewFloatArray(static_cast<jsize>(values.size()));
  if (!values.empty()) {
    env->SetFloatArrayRegion(result, 0, static_cast<jsize>(values.size()), values.data());
  }
  return result;
}

}  // namespace

extern "C" JNIEXPORT jfloatArray JNICALL
Java_com_paper_shapeview_NativeShapeGeometry_buildRoundedPolygon(JNIEnv* env, jclass, jfloatArray vx,
                                                                  jfloatArray vy, jfloatArray radii,
                                                                  jfloat size) {
  std::vector<float> vxVec = ToFloatVector(env, vx);
  std::vector<float> vyVec = ToFloatVector(env, vy);
  std::vector<float> radiiVec = ToFloatVector(env, radii);

  std::vector<Point> points(vxVec.size());
  for (size_t i = 0; i < vxVec.size(); i++) {
    points[i] = {static_cast<double>(vxVec[i]), static_cast<double>(vyVec[i])};
  }
  std::vector<double> radiiDoubles(radiiVec.begin(), radiiVec.end());

  auto cubics = papershapeview::buildRoundedPolygon(points, radiiDoubles, static_cast<double>(size));
  return ToJfloatArray(env, cubics);
}

extern "C" JNIEXPORT jfloatArray JNICALL
Java_com_paper_shapeview_NativeShapeGeometry_resampleForMorph(JNIEnv* env, jclass, jfloatArray cubics,
                                                               jint pointCount) {
  std::vector<float> cubicsVec = ToFloatVector(env, cubics);
  auto resampled = papershapeview::resampleForMorph(cubicsVec, pointCount);
  return ToJfloatArray(env, resampled);
}

extern "C" JNIEXPORT jfloatArray JNICALL
Java_com_paper_shapeview_NativeShapeGeometry_alignForMorph(JNIEnv* env, jclass, jfloatArray from,
                                                            jfloatArray to) {
  std::vector<float> fromVec = ToFloatVector(env, from);
  std::vector<float> toVec = ToFloatVector(env, to);
  auto aligned = papershapeview::alignForMorph(fromVec, toVec);
  return ToJfloatArray(env, aligned);
}

extern "C" JNIEXPORT jfloatArray JNICALL
Java_com_paper_shapeview_NativeShapeGeometry_equalizeCubicsDeCasteljau(JNIEnv* env, jclass,
                                                                        jfloatArray cubics,
                                                                        jint targetCubicCount) {
  std::vector<float> cubicsVec = ToFloatVector(env, cubics);
  auto equalized = papershapeview::equalizeCubicsDeCasteljau(cubicsVec, targetCubicCount);
  return ToJfloatArray(env, equalized);
}
