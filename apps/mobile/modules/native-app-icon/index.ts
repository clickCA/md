import { requireOptionalNativeModule } from 'expo-modules-core';

/**
 * Android-only helper from modules/native-app-icon. Switches the enabled
 * launcher activity-alias (IconBlue, IconViolet, ...) so the home-screen icon
 * matches the theme colour. Other platforms return null and the call is a
 * no-op: iOS does not allow changing the app icon from JS in this project.
 */
interface NativeAppIconModule {
  setIconVariant(variant: string): Promise<boolean>;
}

const NativeAppIcon = requireOptionalNativeModule<NativeAppIconModule>('NativeAppIcon');

/** True when this build can swap the launcher icon at runtime. */
export const launcherIconVariantsSupported = NativeAppIcon != null;

/**
 * Ask Android to show the launcher icon for `variant` (an accent id). Resolves
 * to true when the alias switch succeeded; false on unsupported platforms or
 * when the native call fails, so callers can keep the theme change and just
 * skip the icon update.
 */
export async function setLauncherIconVariant(variant: string): Promise<boolean> {
  if (!NativeAppIcon) return false;
  try {
    return await NativeAppIcon.setIconVariant(variant);
  } catch (error) {
    console.warn('[md] could not switch the launcher icon', error);
    return false;
  }
}
