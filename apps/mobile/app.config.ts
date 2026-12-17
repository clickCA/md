import type { ConfigContext, ExpoConfig } from "expo/config";

// Continuous Native Generation: no android/ or ios/ folders are committed;
// `make mobile-app` runs `expo prebuild` to generate them.
export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: "md",
  slug: "md",
  version: "0.1.0",
  scheme: "md",
  orientation: "portrait",
  userInterfaceStyle: "automatic",
  platforms: ["android", "ios"],
  ios: {
    bundleIdentifier: "com.clickca.md",
    supportsTablet: true,
  },
  android: {
    package: "com.clickca.md",
    // Edge-to-edge: SDK 58 targets Android 16 (targetSdk 36), where the
    // platform makes edge-to-edge the default; SDK 58's config types no
    // longer expose the earlier `edgeToEdgeEnabled` opt-in flag.
  },
  plugins: [
    "expo-router",
    "expo-dev-client",
    ["expo-build-properties", { android: { minSdkVersion: 24 } }],
    // #126: stage libvault_ffi.so into jniLibs + JNA dep at prebuild.
    "./plugins/withVaultFfi",
    // Release signing from CI env (debug keystore when unset) + arm64 packaging.
    "./plugins/withAndroidRelease",
    // #128 native integrations: WorkManager background tasks,
    // Keystore-backed credentials (the plugin also points Auto Backup
    // at its exclusion rules: fullBackupContent/dataExtractionRules),
    // and the share target for ACTION_SEND text/plain + text/markdown
    // (plugin adds the intent filters + singleTask MainActivity).
    "expo-background-task",
    "expo-secure-store",
    "expo-image",
    [
      "expo-image-picker",
      {
        photosPermission: "Allow md to access your photos to insert images into notes.",
      },
    ],
    [
      "expo-share-intent",
      {
        androidIntentFilters: ["text/plain", "text/markdown", "image/*"],
      },
    ],
  ],
});
