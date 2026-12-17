import { withAppBuildGradle, type ConfigPlugin } from "expo/config-plugins";

/**
 * Release-build wiring for the generated Expo Android project (CNG):
 *
 * - a `release` signing config fed from the environment CI exports after
 *   decoding the keystore secret (`ANDROID_KEYSTORE_FILE`,
 *   `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`,
 *   `ANDROID_KEY_PASSWORD`; docs/RELEASING.md). The values are read at Gradle
 *   time and never written into the repo. Without them the release build keeps
 *   the Expo/RN template default: signed with the checked-out debug keystore,
 *   so the APK still installs.
 * - arm64-only packaging when Gradle runs with `-PmdAndroidAbis=arm64-v8a`
 *   (`make mobile-app-release`): filters the ABIs packaged from jniLibs, where
 *   withVaultFfi stages the engine `.so`.
 */
const SIGNING_MARKER = "mdReleaseKeystore";
const ABI_MARKER = "mdAndroidAbis";

export const withAndroidRelease: ConfigPlugin = (config) =>
  withAppBuildGradle(config, (config) => {
    let { contents } = config.modResults;

    if (!contents.includes(SIGNING_MARKER)) {
      contents = contents.replace(
        /signingConfigs\s*\{/,
        (match) => `${match}
        release {
            def mdReleaseKeystore = System.getenv("ANDROID_KEYSTORE_FILE")
            if (mdReleaseKeystore != null) {
                storeFile file(mdReleaseKeystore)
                storePassword System.getenv("ANDROID_KEYSTORE_PASSWORD")
                keyAlias System.getenv("ANDROID_KEY_ALIAS")
                keyPassword System.getenv("ANDROID_KEY_PASSWORD")
            }
        }`,
      );
      contents = contents.replace(
        /(buildTypes\s*\{[\s\S]*?release\s*\{[\s\S]*?)signingConfig signingConfigs\.debug/,
        `$1signingConfig System.getenv("ANDROID_KEYSTORE_FILE") != null ? signingConfigs.release : signingConfigs.debug`,
      );
    }

    if (!contents.includes(ABI_MARKER)) {
      contents = contents.replace(
        /defaultConfig\s*\{/,
        (match) => `${match}
        def mdAbis = (findProperty("mdAndroidAbis") ?: "").split(",").findAll { it }
        if (mdAbis) {
            ndk { abiFilters(*mdAbis) }
        }`,
      );
    }

    config.modResults.contents = contents;
    return config;
  });

export default withAndroidRelease;
