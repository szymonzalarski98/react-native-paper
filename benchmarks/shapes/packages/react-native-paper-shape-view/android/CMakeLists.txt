cmake_minimum_required(VERSION 3.13)
project(papershapegeometry)

# `ShapeGeometry.{h,cpp}` is a dependency-free port of `src/shared/geometry.ts` shared with iOS
# (see RNPaperShapeView.podspec) — no RN/JSI headers, just math, so this needs neither prefab nor
# any react-native-android header search paths. `shape_geometry_jni.cpp` is a thin JNI shim
# translating jfloatArray <-> std::vector so the Kotlin side (NativeShapeGeometry.kt) can call it.
add_library(papershapegeometry SHARED
  src/main/cpp/shape_geometry_jni.cpp
  ../common/cpp/ShapeGeometry.cpp
)

target_include_directories(papershapegeometry PRIVATE ../common/cpp)
target_link_libraries(papershapegeometry log)

set_target_properties(papershapegeometry PROPERTIES CXX_STANDARD 17 CXX_STANDARD_REQUIRED ON)
