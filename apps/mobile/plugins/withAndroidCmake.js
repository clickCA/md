// @ts-check
const { withSettingsGradle } = require('@expo/config-plugins');

/**
 * Pin a CMake whose bundled ninja supports Windows long paths, for every
 * module that builds native code (app, expo, expo-modules-core, ...).
 *
 * React Native's native build encodes the full source path into CMake object
 * file names, and pnpm's `node_modules/.pnpm/<pkg>_<hash>/node_modules/...`
 * layout pushes those names past 260 characters. The ninja bundled with AGP's
 * default CMake (3.22.1 -> ninja 1.10.2) cannot open such paths and fails with
 * "Filename longer than 260 characters". CMake 3.31.6 ships ninja 1.12, which
 * handles them once Windows long paths are enabled.
 *
 * The pin has to happen right after the Android plugin is applied and before
 * AGP reads the DSL. settings.gradle is the only build script evaluated before
 * every project (the app is configured before the root project here), so the
 * hook lives there.
 *
 * Only Windows needs the pin (CI on Linux/macOS keeps AGP's preinstalled
 * CMake). Set MD_ANDROID_CMAKE_VERSION to force a version anywhere.
 */
const CMAKE_VERSION =
  process.env.MD_ANDROID_CMAKE_VERSION || (process.platform === 'win32' ? '3.31.6' : null);

const withAndroidCmake = (config) =>
  withSettingsGradle(config, (config) => {
    if (!CMAKE_VERSION) return config;
    if (config.modResults.language !== 'groovy') return config;

    if (!config.modResults.contents.includes("include ':app'")) {
      throw new Error("withAndroidCmake: could not find `include ':app'` in android/settings.gradle");
    }

    config.modResults.contents += `
// Give every module with native code the same long-path-capable CMake.
gradle.beforeProject { project ->
  def pinCmake = { target ->
    def androidExtension = target.extensions.findByName('android')
    if (androidExtension != null) {
      androidExtension.externalNativeBuild.cmake.version = '${CMAKE_VERSION}'
    }
  }
  project.plugins.withId('com.android.library') { pinCmake(project) }
  project.plugins.withId('com.android.application') { pinCmake(project) }
}
`;
    return config;
  });

module.exports = withAndroidCmake;
