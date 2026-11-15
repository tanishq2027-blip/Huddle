package com.huddle.server

import android.app.Activity
import android.media.projection.MediaProjectionManager
import android.hardware.camera2.CameraAccessException
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import android.util.Log
import android.view.WindowInsets
import android.view.WindowManager
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

private const val CAPTURE_REQUEST = 4101

class HuddleServerModule : Module() {
  private var server: HuddleServer? = null

  override fun definition() = ModuleDefinition {
    Name("HuddleServer")

    Function("start") {
      val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
      val running = server ?: HuddleServer(context).also {
        it.launch()
        server = it
      }
      running.guestUrl()
    }

    Function("stop") {
      server?.shutDown()
      server = null
    }

    Function("startSharing") {
      val activity = appContext.currentActivity ?: throw Exceptions.MissingActivity()
      val manager = activity.getSystemService(MediaProjectionManager::class.java)
      activity.startActivityForResult(manager.createScreenCaptureIntent(), CAPTURE_REQUEST)
    }

    /** Blinks the camera flash; the light show caps how often this is called. */
    Function("setTorch") { on: Boolean ->
      val activity = appContext.currentActivity ?: return@Function
      val cameras = activity.getSystemService(CameraManager::class.java)
      val camera = cameras.cameraIdList.firstOrNull {
        cameras.getCameraCharacteristics(it).get(CameraCharacteristics.FLASH_INFO_AVAILABLE) == true
      } ?: return@Function
      try {
        cameras.setTorchMode(camera, on)
      } catch (error: CameraAccessException) {
        Log.w("HuddleTorch", "Torch unavailable", error)
      }
    }

    /** Raises only this app's screen brightness; the phone's own setting is untouched. */
    Function("setFullBrightness") { on: Boolean ->
      val activity = appContext.currentActivity ?: return@Function
      activity.runOnUiThread {
        val attributes = activity.window.attributes
        attributes.screenBrightness = if (on) 1f else WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE
        activity.window.attributes = attributes
      }
    }

    /**
     * Asks for the panel's fastest mode. Newer Android drops ordinary app animation to
     * 60 Hz on 120 Hz screens unless the window asks for more.
     */
    Function("preferHighRefreshRate") {
      val activity = appContext.currentActivity ?: return@Function null
      activity.runOnUiThread(Runnable {
        val window = activity.window
        val current = activity.display?.mode
        val fastest = activity.display?.supportedModes
          ?.filter { it.physicalWidth == current?.physicalWidth && it.physicalHeight == current.physicalHeight }
          ?.maxByOrNull { it.refreshRate }
        if (fastest != null) {
          val attributes = window.attributes
          attributes.preferredDisplayModeId = fastest.modeId
          attributes.preferredRefreshRate = fastest.refreshRate
          window.attributes = attributes
        }
        // No grey scrim behind the status and navigation bars; the app paints its own colours there.
        window.isStatusBarContrastEnforced = false
        window.isNavigationBarContrastEnforced = false
        @Suppress("DEPRECATION")
        window.statusBarColor = android.graphics.Color.TRANSPARENT
        @Suppress("DEPRECATION")
        window.navigationBarColor = android.graphics.Color.TRANSPARENT
        if (android.os.Build.VERSION.SDK_INT >= 35) {
          window.decorView.setRequestedFrameRate(android.view.View.REQUESTED_FRAME_RATE_CATEGORY_HIGH)
        }
      })
    }

    /** System bar heights in dp, read from the live window so they are never stale. */
    Function("systemInsets") {
      val activity = appContext.currentActivity
      val insets = activity?.window?.decorView?.rootWindowInsets?.getInsets(WindowInsets.Type.systemBars())
      val density = activity?.resources?.displayMetrics?.density ?: 1f
      mapOf(
        "top" to (insets?.top ?: 0) / density,
        "bottom" to (insets?.bottom ?: 0) / density,
      )
    }

    Function("stopSharing") {
      val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
      CaptureService.stop(context)
    }

    OnActivityResult { _, payload ->
      val context = appContext.reactContext
      val data = payload.data
      if (payload.requestCode == CAPTURE_REQUEST && payload.resultCode == Activity.RESULT_OK && data != null && context != null) {
        CaptureService.start(context, payload.resultCode, data)
      }
    }

    OnDestroy {
      server?.shutDown()
      server = null
    }
  }
}
