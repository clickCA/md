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
  ],
});
