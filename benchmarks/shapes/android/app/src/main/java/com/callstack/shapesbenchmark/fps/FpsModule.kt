package com.callstack.shapesbenchmark.fps

import android.os.Handler
import android.os.Looper
import android.view.Choreographer
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.modules.core.DeviceEventManagerModule
import java.util.concurrent.TimeUnit

/**
 * Tiny native module that reports the real UI-thread frame rate by counting Choreographer
 * doFrame callbacks. This is what the user actually perceives as smoothness, independent of any
 * JS-thread measurements.
 *
 * Usage from JS:
 *   NativeModules.FpsModule.start()
 *   new NativeEventEmitter(NativeModules.FpsModule).addListener('fpsUpdate', fps => ...)
 *   NativeModules.FpsModule.stop()
 */
class FpsModule(reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext), Choreographer.FrameCallback {

  override fun getName() = "FpsModule"

  private val handler = Handler(Looper.getMainLooper())
  private var choreographer: Choreographer? = null

  private var running = false
  private var frameCount = 0
  private var windowStartNs = System.nanoTime()

  private var updateRunnable: Runnable? = null

  @ReactMethod
  fun start() {
    if (running) return
    running = true
    frameCount = 0
    windowStartNs = System.nanoTime()

    // Choreographer must be obtained on a thread that has a Looper. Native modules can be
    // constructed on a background thread, so defer initialization until start() and make sure
    // it runs on the main thread.
    handler.post {
      if (!running) return@post
      val instance = Choreographer.getInstance()
      choreographer = instance
      instance.postFrameCallback(this)
    }

    updateRunnable = object : Runnable {
      override fun run() {
        if (!running) return
        val now = System.nanoTime()
        val elapsedMs = TimeUnit.NANOSECONDS.toMillis(now - windowStartNs).coerceAtLeast(1)
        val fps = frameCount * 1000.0 / elapsedMs

        reactApplicationContext
          .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
          ?.emit("fpsUpdate", fps)

        frameCount = 0
        windowStartNs = now
        handler.postDelayed(this, REPORT_INTERVAL_MS)
      }
    }
    handler.postDelayed(updateRunnable!!, REPORT_INTERVAL_MS)
  }

  @ReactMethod
  fun stop() {
    running = false
    handler.post { choreographer?.removeFrameCallback(this) }
    updateRunnable?.let { handler.removeCallbacks(it) }
    updateRunnable = null
  }

  override fun doFrame(frameTimeNanos: Long) {
    if (!running) return
    frameCount++
    choreographer?.postFrameCallback(this)
  }

  companion object {
    private const val REPORT_INTERVAL_MS = 500L
  }
}
