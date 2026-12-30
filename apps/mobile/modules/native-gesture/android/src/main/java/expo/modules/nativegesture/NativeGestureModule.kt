package expo.modules.nativegesture

import android.graphics.Rect
import android.os.Build
import android.view.View
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Lets the sidebar edge swipe win the left screen edge over Android's system
 * back gesture (Android 10+).
 *
 * The exclusion is applied to the whole left edge of the content view: the
 * system honours at most the bottom-most 200dp per edge and ignores the rest,
 * which is also where a thumb naturally starts a swipe. Swipes that begin
 * slightly inside the edge are delivered to the app everywhere else, so the
 * system back gesture keeps working along the rest of the edge.
 */
class NativeGestureModule : Module() {
  private var excludedView: View? = null
  private var layoutListener: View.OnLayoutChangeListener? = null

  private val exclusionListener =
    View.OnLayoutChangeListener { view, _, _, _, _, _, _, _, _ ->
      // setSystemGestureExclusionRects is meant to be refreshed from layout.
      view.systemGestureExclusionRects = listOf(Rect(0, 0, view.width, view.height))
    }

  override fun definition() = ModuleDefinition {
    Name("NativeGesture")

    Function("excludeLeftEdgeFromBackGesture") { enabled: Boolean ->
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
        return@Function false
      }
      val activity = appContext.currentActivity ?: return@Function false
      activity.runOnUiThread {
        detach()
        val content = activity.findViewById<View>(android.R.id.content) ?: return@runOnUiThread
        if (enabled) {
          excludedView = content
          layoutListener = exclusionListener
          content.addOnLayoutChangeListener(exclusionListener)
          content.systemGestureExclusionRects = listOf(Rect(0, 0, content.width, content.height))
        } else {
          content.systemGestureExclusionRects = emptyList()
        }
      }
      true
    }

    OnDestroy {
      detach()
    }
  }

  private fun detach() {
    layoutListener?.let { excludedView?.removeOnLayoutChangeListener(it) }
    layoutListener = null
    excludedView = null
  }
}
