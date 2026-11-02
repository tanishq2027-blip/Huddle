package com.huddle.server

import android.app.Activity
import android.media.projection.MediaProjectionManager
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
