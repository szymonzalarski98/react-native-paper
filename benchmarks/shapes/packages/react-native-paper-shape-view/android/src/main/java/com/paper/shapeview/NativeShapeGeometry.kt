package com.paper.shapeview

/**
 * JNI bridge to `common/cpp/ShapeGeometry.{h,cpp}` (built as `libpapershapegeometry.so` via
 * `android/CMakeLists.txt`), the shared port of `src/shared/geometry.ts` also used by iOS. Kept
 * separate from [RNPaperShapeView] so the native-library loading concern doesn't leak into view
 * logic.
 */
object NativeShapeGeometry {
  init {
    System.loadLibrary("papershapegeometry")
  }

  /** Mirrors `roundedPolygonCubics`. `radii` is either length 1 (broadcast) or one per vertex. */
  external fun buildRoundedPolygon(vx: FloatArray, vy: FloatArray, radii: FloatArray, size: Float): FloatArray

  /** Mirrors `resampleCubicsForMorph`. */
  external fun resampleForMorph(cubics: FloatArray, pointCount: Int): FloatArray

  /** Mirrors `alignCubicsForMorph`. */
  external fun alignForMorph(from: FloatArray, to: FloatArray): FloatArray

  /** Grows `cubics` via de Casteljau subdivision until it has at least `targetCubicCount`
   *  segments, preserving the exact curve (no-op if already at or above the target). */
  external fun equalizeCubicsDeCasteljau(cubics: FloatArray, targetCubicCount: Int): FloatArray
}
