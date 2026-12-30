package expo.modules.nativeappicon

import android.content.ComponentName
import android.content.pm.PackageManager
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Switches the launcher icon between the accent variants declared as
 * activity-alias entries (IconBlue, IconViolet, ...) by
 * plugins/withAndroidIconVariants.js. The ids mirror src/theme/accents.json.
 *
 * Only one alias is enabled at a time; launchers pick up the change when the
 * component enabled state of the package changes. Toggling with DONT_KILL_APP
 * keeps the current task alive so the theme switches in place.
 */
class NativeAppIconModule : Module() {
  // Mirrors src/theme/accents.json (default orange first, then the swatches in drawer order).
  private val variantIds =
    listOf("orange", "amber", "rose", "violet", "blue", "teal", "emerald", "graphite")

  override fun definition() = ModuleDefinition {
    Name("NativeAppIcon")

    AsyncFunction("setIconVariant") { variant: String ->
      val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
      val id = variant.lowercase()
      if (id !in variantIds) {
        throw IllegalArgumentException("Unknown icon variant: $variant")
      }

      val packageName = context.packageName
      val pm = context.packageManager
      val components = variantIds.associateWith { variantId ->
        ComponentName(
          packageName,
          "$packageName.Icon${variantId.replaceFirstChar { it.uppercase() }}"
        )
      }
      val target = components.getValue(id)

      // Throws if the alias is missing from the manifest (a build without the
      // plugin). Inactive aliases are disabled in the manifest, so the lookup
      // needs MATCH_DISABLED_COMPONENTS or it would throw for every non-current
      // variant on Android 12+.
      pm.getActivityInfo(target, PackageManager.MATCH_DISABLED_COMPONENTS)

      // Disable every other alias first, then enable the selected one.
      for ((variantId, component) in components) {
        if (variantId == id) continue
        if (isEnabled(pm, component)) {
          pm.setComponentEnabledSetting(
            component,
            PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
            PackageManager.DONT_KILL_APP
          )
        }
      }
      if (!isEnabled(pm, target)) {
        pm.setComponentEnabledSetting(
          target,
          PackageManager.COMPONENT_ENABLED_STATE_ENABLED,
          PackageManager.DONT_KILL_APP
        )
      }
      true
    }
  }

  private fun isEnabled(pm: PackageManager, component: ComponentName): Boolean =
    when (pm.getComponentEnabledSetting(component)) {
      PackageManager.COMPONENT_ENABLED_STATE_ENABLED -> true
      PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
      PackageManager.COMPONENT_ENABLED_STATE_DISABLED_USER,
      PackageManager.COMPONENT_ENABLED_STATE_DISABLED_UNTIL_USED -> false
      else -> try {
        pm.getActivityInfo(component, PackageManager.MATCH_DISABLED_COMPONENTS).enabled
      } catch (e: PackageManager.NameNotFoundException) {
        false
      }
    }
}
