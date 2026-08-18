package com.paper.shapeview

import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Path
import android.graphics.Paint
import android.view.View
import androidx.collection.LruCache
import com.facebook.react.bridge.ReadableArray

/**
 * Renders a closed cubic-Bezier ring using the platform's own vector-drawing stack
 * (`android.graphics.Path`/`Canvas`/`Paint`) instead of a bundled graphics engine (Skia's
 * CanvasKit-style runtime, or react-native-svg's JS-side SVG-DOM).
 *
 * Two prop contracts share this view:
 *  - v1 (`pathData`/`fromPathData`/`toPathData`): JS pre-builds cubic arrays via
 *    `geometry.ts`, native only caches/lerps/draws them.
 *  - v2 (`vertices`/`cornerRadii`/`shapeSize`/`shapeId`, `morphTo*`): JS hands over raw
 *    vertices, native does the corner rounding and morph resampling itself via
 *    [NativeShapeGeometry] (the same `common/cpp/ShapeGeometry` core iOS uses), and caches by
 *    the caller-supplied `shapeId` instead of hashing arrays.
 *
 * Two invariants keep this cheap at high instance counts (the thing this component exists to
 * measure, given react-native-svg's memory growth at count=100 in this benchmark):
 *  - Static-mode paths are looked up from [pathCache], a small process-wide cache keyed by
 *    content hash (v1) or `shapeId` (v2), so N identical-shape instances share one [Path] object
 *    instead of each building their own. Cached entries are NEVER mutated in place — only
 *    [morphScratch] (a private, per-instance Path) is ever `.reset()`.
 *  - Morph mode never allocates a new [Path] or [FloatArray] per frame: [morphScratch] is reset
 *    and re-appended in place on every `progress` update.
 */
class RNPaperShapeView(context: Context) : View(context) {

  private var color: Int = DEFAULT_COLOR

  // Static mode (v1 pathData, or v2 vertices/cornerRadii with no morph endpoint set).
  private var staticPath: Path? = null

  // v1 morph endpoints (already equal-point-count cubics handed over by JS).
  private var fromCubics: FloatArray? = null
  private var toCubics: FloatArray? = null

  // v2 morph endpoints: resampled (equal-point-count) cubics, built/cached natively.
  private var v2FromCubics: FloatArray? = null
  private var v2ToCubics: FloatArray? = null

  private var progress: Float = 0f
  private val morphScratch = Path()

  // Android-only: Fabric setters store props synchronously but [commitV2Update] runs in `post{}`.
  // Reanimated's `setProgress` can arrive in that gap — hold the last good frame until built.
  // Full write-up: benchmarks/shapes/docs/android-morph-pending-pair-sync.md
  private var rejectHighProgress: Boolean = false
  private var awaitingShapeCommit: Boolean = false

  // Dirty-tracking so onDraw skips the re-lerp when neither the endpoints nor progress changed
  // since the last draw (e.g. a redraw triggered by something unrelated, like a color change).
  private var lastDrawnProgress: Float? = null
  private var lastDrawnFrom: FloatArray? = null
  private var lastDrawnTo: FloatArray? = null

  // v2 raw prop storage — Fabric calls one setter per changed prop, so shape/morph construction
  // is deferred to [recomputeV2] once enough of these have arrived, rather than being computed
  // eagerly in each individual setter.
  private var shapeId: String? = null
  private var verticesRaw: ReadableArray? = null
  private var cornerRadiiRaw: ReadableArray? = null
  private var vertices: FloatArray? = null
  private var cornerRadii: FloatArray? = null
  private var shapeSize: Float = 0f
  private var morphToShapeId: String? = null
  private var morphToVerticesRaw: ReadableArray? = null
  private var morphToCornerRadiiRaw: ReadableArray? = null
  private var morphToVertices: FloatArray? = null
  private var morphToCornerRadii: FloatArray? = null
  private var morphPointCount: Int = 32
  private var morphDurationMs: Int = 900

  private var animator: ValueAnimator? = null

  // Which shape pair `v2FromCubics`/`v2ToCubics` were last built for — lets `commitV2Update`
  // tell "a genuinely new morph pair arrived" apart from "the same pair got rebuilt" (e.g. a
  // resize), since only the former should force `progress` back to 0. See the reset below.
  private var lastMorphFromKey: String? = null
  private var lastMorphToKey: String? = null

  fun setPathData(cubics: FloatArray?) {
    staticPath = cubics?.let { getOrBuildPath(cacheKey(it), it) }
    invalidate()
  }

  fun setFromPathData(cubics: FloatArray?) {
    fromCubics = cubics
    invalidate()
  }

  fun setToPathData(cubics: FloatArray?) {
    toCubics = cubics
    invalidate()
  }

  /**
   * Written every frame in v1 morph mode by a Reanimated UI-thread worklet via the Fabric prop,
   * or by [animator] in v2 native-driven morph mode. Returns early when unchanged so a redundant
   * write (e.g. the animator ticking with the same rounded value) doesn't force a re-lerp.
   */
  fun setProgress(value: Float) {
    if (animator == null) {
      val pending = isPendingSync()
      if (value < progress - 0.5f) {
        awaitingShapeCommit = true
      }
      if (rejectHighProgress && value > 0.5f) return
      if (value <= 0.1f) rejectHighProgress = false
      if (awaitingShapeCommit || pending) {
        if (value == progress) return
        progress = value
        return
      }
    }
    if (value == progress) return
    progress = value
    invalidate()
  }

  fun setFillColor(color: Int) {
    this.color = color
    invalidate()
  }

  // --- v2 prop contract -----------------------------------------------------------------------
  //
  // Fabric on Android delivers each changed prop via its own `@ReactProp` setter call — one Kotlin
  // method invocation per field — rather than one batched update the way iOS's single
  // `updateProps:`/`updateV2PropsFrom:` call does. These setters therefore only ever *store* the
  // raw value; they must NOT trigger a rebuild themselves, or `recomputeV2()` runs repeatedly
  // while a single commit's props are still arriving (e.g. `setShapeId`/`setShapeSize` landing in
  // either order across both a first mount AND a later resize). An early call using a value that
  // hasn't been updated yet would build/cache geometry under whatever `shapeId` is current at that
  // moment — and since JS always bakes the real size into that key string, a later call for the
  // *same* key (now with the rest of the fields caught up) would just hit the cache and return the
  // already-wrong entry instead of rebuilding.
  //
  // An earlier version of this fix called `commitV2Update()` from
  // `ViewManager.onAfterUpdateTransaction` (a Fabric lifecycle hook guaranteed to fire once per
  // commit, after every setter below has already run) — correct, but ~2.5x slower at `count: 100`
  // (measured: 41ms vs. an 17-18ms baseline median mount time), because that hook's own per-view
  // dispatch overhead dwarfs the actual (~20µs) recompute cost. `scheduleV2Update()` gets the same
  // "wait until this commit's setters have all landed" guarantee much more cheaply: every setter
  // call below is synchronous and part of the same UI-thread call stack for one commit, so the
  // *first* setter's `post {}` enqueues a Runnable that cannot run until that whole synchronous
  // stack unwinds — by which point every other setter for this commit has already stored its
  // value. `updateScheduled` coalesces repeat setter calls within the same commit into one post.
  private var updateScheduled = false

  private fun scheduleV2Update() {
    if (updateScheduled) return
    updateScheduled = true
    post {
      updateScheduled = false
      if (isPendingSync()) invalidate()
      commitV2Update()
    }
  }

  fun setShapeId(value: String?) {
    shapeId = value
    scheduleV2Update()
  }

  fun setVertices(value: ReadableArray?) {
    verticesRaw = value
    vertices = null
    scheduleV2Update()
  }

  fun setCornerRadii(value: ReadableArray?) {
    cornerRadiiRaw = value
    cornerRadii = null
    scheduleV2Update()
  }

  fun setShapeSize(value: Float) {
    shapeSize = value
    scheduleV2Update()
  }

  fun setMorphToShapeId(value: String?) {
    morphToShapeId = value
    scheduleV2Update()
  }

  fun setMorphToVertices(value: ReadableArray?) {
    morphToVerticesRaw = value
    morphToVertices = null
    scheduleV2Update()
  }

  fun setMorphToCornerRadii(value: ReadableArray?) {
    morphToCornerRadiiRaw = value
    morphToCornerRadii = null
    scheduleV2Update()
  }

  fun setMorphPointCount(value: Int) {
    morphPointCount = if (value > 0) value else 32
    scheduleV2Update()
  }

  fun setMorphDurationMs(value: Int) {
    morphDurationMs = value
    scheduleV2Update()
  }

  /** Stored v2 prop keys vs the pair [commitV2Update] last finished building. */
  private fun isPendingSync(): Boolean {
    if (animator != null) return false
    if (lastMorphFromKey == null) return false
    val radii = cornerRadii ?: FloatArray(0)
    val toVerts = morphToVertices ?: FloatArray(0)
    val hasMorph = (morphToVerticesRaw?.size()?.let { it > 0 } == true) ||
      (morphToVertices?.isNotEmpty() == true) ||
      (morphToShapeId?.isNotEmpty() == true)
    if (!hasMorph || shapeSize <= 0f) return false
    val pendingFrom = shapeId ?: vertices?.let { fallbackKey(it, radii, shapeSize) } ?: return false
    val pendingTo = morphToShapeId ?: if (toVerts.isNotEmpty()) {
      fallbackKey(toVerts, morphToCornerRadii ?: FloatArray(0), shapeSize)
    } else {
      return false
    }
    return pendingFrom != lastMorphFromKey || pendingTo != lastMorphToKey
  }

  /** Runs once per commit, once the posted Runnable from `scheduleV2Update()` fires — see the note above. */
  private fun commitV2Update() {
    if (shapeSize <= 0f) return
    val hasMorph = (morphToVerticesRaw?.size()?.let { it > 0 } == true) ||
      (morphToVertices?.isNotEmpty() == true) ||
      (morphToShapeId?.isNotEmpty() == true)

    if (!hasMorph && !shapeId.isNullOrEmpty()) {
      pathForShapeId(shapeId)?.let { cached ->
        animator?.cancel()
        animator = null
        v2FromCubics = null
        v2ToCubics = null
        staticPath = cached
        clearPendingArrays()
        invalidate()
        return
      }
    }

    val radii = cornerRadiiRaw.toNonEmptyFloats() ?: cornerRadii ?: FloatArray(0)
    if (radii.isNotEmpty()) cornerRadii = radii
    val size = shapeSize

    if (hasMorph) {
      val verts = verticesRaw.toNonEmptyFloats() ?: vertices?.takeIf { it.isNotEmpty() }
      if (verts != null) vertices = verts
      val toVerts = morphToVerticesRaw.toNonEmptyFloats() ?: morphToVertices?.takeIf { it.isNotEmpty() }
      if (toVerts != null) morphToVertices = toVerts
      val toRadii = morphToCornerRadiiRaw.toNonEmptyFloats() ?: morphToCornerRadii?.takeIf { it.isNotEmpty() }
      if (toRadii != null) morphToCornerRadii = toRadii
      val fromKey = shapeId ?: verts?.let { fallbackKey(it, radii, size) } ?: return
      val toKey = morphToShapeId ?: toVerts?.let { fallbackKey(it, toRadii ?: FloatArray(0), size) } ?: return
      val isNewPair = fromKey != lastMorphFromKey || toKey != lastMorphToKey

      val fromExact = cachedExactCubics(fromKey)
        ?: verts?.let { exactCubicsFor(fromKey, it, radii, size) }
        ?: return
      val toExact = cachedExactCubics(toKey)
        ?: toVerts?.let { exactCubicsFor(toKey, it, toRadii ?: FloatArray(0), size) }
        ?: return
      val pair = alignedMorphPair(fromKey, toKey, fromExact, toExact, morphPointCount)
      v2FromCubics = pair.from
      v2ToCubics = pair.to

      // Keys only after cubics exist — updating earlier made `isPendingSync()` false while
      // `onDraw` still lerped stale endpoints (the Android-only half of the Reanimated race).
      lastMorphFromKey = fromKey
      lastMorphToKey = toKey
      awaitingShapeCommit = false

      animator?.cancel()
      if (morphDurationMs > 0) {
        // Native-driven: a per-view ValueAnimator writes `progress` and invalidates, eliminating
        // the ~100 Fabric prop updates + shadow-node clones per frame that v1's
        // Reanimated-driven `progress` write costs at count=100. The lerp + RenderNode
        // re-record still happen on the UI thread — Android has no render-thread path-morph
        // short of AnimatedVectorDrawable, which is out of scope here (see plan).
        animator = ValueAnimator.ofFloat(0f, 1f).apply {
          duration = morphDurationMs.toLong()
          repeatMode = ValueAnimator.REVERSE
          repeatCount = ValueAnimator.INFINITE
          addUpdateListener { setProgress(it.animatedValue as Float) }
          start()
        }
      } else {
        animator = null
        if (isNewPair) {
          progress = 0f
          rejectHighProgress = true
        }
        invalidate()
      }
    } else {
      animator?.cancel()
      animator = null
      v2FromCubics = null
      v2ToCubics = null
      val verts = vertices ?: verticesRaw?.toFloatArrayCopy()
      vertices = verts
      staticPath = pathForShapeId(shapeId) ?: run {
        val v = verts?.takeIf { it.isNotEmpty() } ?: return
        val key = shapeId ?: fallbackKey(v, radii, size)
        val cubics = NativeShapeGeometry.buildRoundedPolygon(evenVx(v), evenVy(v), radii, size)
        getOrBuildPath(key, cubics)
      }
      clearPendingArrays()
      invalidate()
    }
  }

  private fun clearPendingArrays() {
    verticesRaw = null
    cornerRadiiRaw = null
    morphToVerticesRaw = null
    morphToCornerRadiiRaw = null
  }

  override fun onDraw(canvas: Canvas) {
    super.onDraw(canvas)
    val pending = awaitingShapeCommit || isPendingSync()
    val drawProgress = if (pending) 1f else progress
    val from = v2FromCubics ?: fromCubics
    val to = v2ToCubics ?: toCubics
    val path = if (from != null && to != null && from.size == to.size) {
      if (drawProgress != lastDrawnProgress || from !== lastDrawnFrom || to !== lastDrawnTo) {
        lerpInto(morphScratch, from, to, drawProgress)
        lastDrawnProgress = drawProgress
        lastDrawnFrom = from
        lastDrawnTo = to
      }
      morphScratch
    } else {
      staticPath
    }
    if (path != null) {
      sharedPaint.color = color
      canvas.drawPath(path, sharedPaint)
    }
  }

  override fun onDetachedFromWindow() {
    super.onDetachedFromWindow()
    animator?.cancel()
    animator = null
  }

  companion object {
    private const val DEFAULT_COLOR = 0xFF6750A4.toInt()

    // Shared across all instances: draws are serialized on one thread (the UI thread owns
    // Canvas/Paint here), so mutating `color` immediately before `drawPath` is safe and avoids
    // one Paint allocation per view instance.
    private val sharedPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      style = Paint.Style.FILL
      color = DEFAULT_COLOR
    }

    /**
     * Process-wide cache of built [Path]s, keyed by a content hash (v1 `pathData`) or by the
     * caller-supplied `shapeId` (v2) — every `count`-many instance of the same scenario+size
     * shares one cached [Path] instead of building `count` identical ones, the direct fix for
     * the memory-growth pattern seen in this benchmark's SVG results. The descriptor
     * ([FloatArray]) lives inside the cache entry itself so eviction reclaims both the [Path]
     * and the array together — no separate unbounded side table (see plan item 3: the old
     * `pathCacheData` `HashMap` was never evicted).
     */
    private val pathCache = object : LruCache<String, PathEntry>(128) {}

    private class PathEntry(val cubics: FloatArray, val path: Path)

    // Equalize+align is O(n²) and runs on every catalog leg. Same pair (circle→flower @ size)
    // comes back every 34×700 ms — cache the result. 64 holds one full catalog cycle.
    private class AlignedPair(val from: FloatArray, val to: FloatArray)
    private val alignedPairCache = object : LruCache<String, AlignedPair>(64) {}

    private fun alignedMorphPair(
      fromKey: String,
      toKey: String,
      fromExact: FloatArray,
      toExact: FloatArray,
      pointCount: Int,
    ): AlignedPair {
      val cap = pointCount.coerceAtLeast(1)
      val cacheKey = "$fromKey->$toKey@$cap"
      alignedPairCache.get(cacheKey)?.let { return it }
      val fromSrc =
        if (fromExact.size / 8 > cap) NativeShapeGeometry.resampleForMorph(fromExact, cap)
        else fromExact
      val toSrc =
        if (toExact.size / 8 > cap) NativeShapeGeometry.resampleForMorph(toExact, cap)
        else toExact
      val targetCount = maxOf(fromSrc.size, toSrc.size) / 8
      val fromEq = NativeShapeGeometry.equalizeCubicsDeCasteljau(fromSrc, targetCount)
      val toEq = NativeShapeGeometry.equalizeCubicsDeCasteljau(toSrc, targetCount)
      val pair = AlignedPair(fromEq, NativeShapeGeometry.alignForMorph(fromEq, toEq))
      alignedPairCache.put(cacheKey, pair)
      return pair
    }

    /**
     * Verifies the cached entry's own descriptor before trusting a key match — [cacheKey] is a
     * 32-bit content hash, and for these arrays a collision is not hypothetical but *systematic*:
     * `java.util.Arrays.hashCode(float[])` accumulates `31 * result + floatToIntBits(e)`, and
     * doubling a (normal, non-zero) float adds exactly `2^23` to its bit pattern, so scaling a
     * whole path by 2x shifts the hash by `2^23 * sum(31^k for k in 0 until n)` (mod 2^32). For
     * both path lengths this component produces (960 floats for a 60-vertex shape, 640 for 40),
     * that sum is divisible by 512, which makes the shift `2^23 * 512 = 2^32 ≡ 0` — an *identical*
     * hash, and the lengths match too, so the keys are equal.
     *
     * That is exactly the case a resize hits: a shape whose box goes 100dp -> 200dp asks for the
     * same geometry at 2x, collides with its own smaller entry, and gets handed the stale [Path]
     * while its view is already the new size — it renders at half scale (or overflows, going the
     * other way). Comparing contents costs one array scan on a hit, still far cheaper than
     * rebuilding the [Path], and makes the cache correct rather than merely fast.
     */
    private fun getOrBuildPath(key: String, cubics: FloatArray): Path {
      val existing = pathCache.get(key)
      if (existing != null && existing.cubics.contentEquals(cubics)) return existing.path
      val entry = PathEntry(cubics, buildPath(cubics))
      pathCache.put(key, entry)
      return entry.path
    }

    /**
     * Cache lookup for the v2 static path that does **not** need the built geometry in hand, so a
     * hit can skip [NativeShapeGeometry.buildRoundedPolygon] altogether.
     *
     * Only safe for a caller-supplied [shapeId], never for [fallbackKey]: `shapeId` is minted by
     * `ShapeView.tsx` as `` `${shape-identity}@${nativeSize}` `` and therefore already encodes
     * every input the geometry depends on, so equal ids imply equal geometry by construction. A
     * content-hash key carries no such guarantee — that's exactly the collision [getOrBuildPath]
     * guards against above — so a null/absent id falls through to the build-then-verify path.
     */
    private fun pathForShapeId(shapeId: String?): Path? {
      if (shapeId.isNullOrEmpty()) return null
      return pathCache.get(shapeId)?.path
    }

    /** Cache hit for exact cubics by [shapeId] — no vertex arrays required. */
    private fun cachedExactCubics(key: String): FloatArray? = pathCache.get(key)?.cubics

    /** Exact (un-resampled) cubics for `key`, reusing [pathCache]'s cached descriptor when a morph
     *  endpoint has already been built as a static shape (or vice versa) — one cache for both,
     *  so a morph's endpoint and the static path it later settles into are the same cached
     *  geometry, not just visually equal ones. */
    private fun exactCubicsFor(key: String, vertices: FloatArray, radii: FloatArray, size: Float): FloatArray {
      pathCache.get(key)?.let { return it.cubics }
      val cubics = NativeShapeGeometry.buildRoundedPolygon(evenVx(vertices), evenVy(vertices), radii, size)
      getOrBuildPath(key, cubics)
      return cubics
    }

    private fun evenVx(vertices: FloatArray): FloatArray {
      val out = FloatArray(vertices.size / 2)
      for (i in out.indices) out[i] = vertices[i * 2]
      return out
    }

    private fun evenVy(vertices: FloatArray): FloatArray {
      val out = FloatArray(vertices.size / 2)
      for (i in out.indices) out[i] = vertices[i * 2 + 1]
      return out
    }

    private fun fallbackKey(vertices: FloatArray, radii: FloatArray, size: Float): String {
      // No stable id supplied — fall back to a content hash, same approach as the legacy
      // `pathData` cache key. Exists for robustness only: every real v2 caller in this
      // benchmark supplies `shapeId`.
      var hash = vertices.size * 31 + radii.size
      hash = hash * 31 + java.util.Arrays.hashCode(vertices)
      hash = hash * 31 + java.util.Arrays.hashCode(radii)
      hash = hash * 31 + size.hashCode()
      return "v2:$hash"
    }

    private fun cacheKey(cubics: FloatArray): String = "${cubics.size}:${java.util.Arrays.hashCode(cubics)}"

    private fun buildPath(cubics: FloatArray): Path {
      val path = Path()
      if (cubics.size < 8) return path
      path.moveTo(cubics[0], cubics[1])
      var i = 0
      while (i < cubics.size) {
        path.cubicTo(cubics[i + 2], cubics[i + 3], cubics[i + 4], cubics[i + 5], cubics[i + 6], cubics[i + 7])
        i += 8
      }
      path.close()
      return path
    }

    /** Rebuilds [scratch] in place (reset + re-append) — never allocates a new Path per frame. */
    private fun lerpInto(scratch: Path, from: FloatArray, to: FloatArray, t: Float) {
      scratch.reset()
      if (from.size < 8) return
      val x0 = from[0] + (to[0] - from[0]) * t
      val y0 = from[1] + (to[1] - from[1]) * t
      scratch.moveTo(x0, y0)
      var i = 0
      while (i < from.size) {
        scratch.cubicTo(
          from[i + 2] + (to[i + 2] - from[i + 2]) * t,
          from[i + 3] + (to[i + 3] - from[i + 3]) * t,
          from[i + 4] + (to[i + 4] - from[i + 4]) * t,
          from[i + 5] + (to[i + 5] - from[i + 5]) * t,
          from[i + 6] + (to[i + 6] - from[i + 6]) * t,
          from[i + 7] + (to[i + 7] - from[i + 7]) * t
        )
        i += 8
      }
      scratch.close()
    }
  }
}

private fun ReadableArray.toFloatArrayCopy(): FloatArray =
  FloatArray(size()) { i -> getDouble(i).toFloat() }

private fun ReadableArray?.toNonEmptyFloats(): FloatArray? {
  if (this == null || size() == 0) return null
  return toFloatArrayCopy()
}
