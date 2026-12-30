// @ts-check
const { withGradleProperties, withSettingsGradle } = require('@expo/config-plugins');

/**
 * Android build tuning applied on every prebuild:
 *
 * - Release builds must not run R8: JGit loads parts of itself reflectively and
 *   the shrunk/obfuscated jar throws NoSuchMethodException at runtime. Minify
 *   stays off through gradle.properties so every prebuild is reproducible.
 * - D8 dexes in-process on AGP 9 / Gradle 9 and needs more than the template's
 *   512m Metaspace, so raise the Gradle JVM heap and Metaspace.
 * - Enable Gradle's build cache so CI runs (gradle/actions/setup-gradle) reuse
 *   compiled tasks between runs.
 * - On Windows, pin a CMake whose bundled ninja handles pnpm's long
 *   `node_modules/.pnpm/<pkg>_<hash>/...` paths (AGP's default CMake 3.22.1
 *   ships ninja 1.10.2, which fails past 260 characters). Linux/macOS keep
 *   AGP's preinstalled CMake; set MD_ANDROID_CMAKE_VERSION to force a version
 *   anywhere.
 */
const CMAKE_VERSION =
  process.env.MD_ANDROID_CMAKE_VERSION || (process.platform === 'win32' ? '3.31.6' : null);

const GRADLE_PROPERTIES = {
  'android.enableMinifyInReleaseBuilds': 'false',
  'org.gradle.jvmargs': '-Xmx4g -XX:MaxMetaspaceSize=1g',
  'org.gradle.caching': 'true',
};

const withGradlePropertiesTuning = (config) =>
  withGradleProperties(config, (cfg) => {
    for (const [key, value] of Object.entries(GRADLE_PROPERTIES)) {
      const existing = cfg.modResults.find(
        (item) => item.type === 'property' && item.key === key
      );
      if (existing) {
        existing.value = value;
      } else {
        cfg.modResults.push({ type: 'property', key, value });
      }
    }
    return cfg;
  });

const withLongPathCmake = (config) =>
  withSettingsGradle(config, (cfg) => {
    if (!CMAKE_VERSION) return cfg;
    if (!/^\d+\.\d+\.\d+$/.test(CMAKE_VERSION)) {
      throw new Error('MD_ANDROID_CMAKE_VERSION must look like 3.31.6');
    }
    if (cfg.modResults.language !== 'groovy') return cfg;
    const marker = '// md: long-path CMake pin';
    if (cfg.modResults.contents.includes(marker)) return cfg;
    if (!cfg.modResults.contents.includes("include ':app'")) {
      throw new Error("withAndroidGradleTuning: could not find `include ':app'` in android/settings.gradle");
    }

    cfg.modResults.contents += `
${marker}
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
    return cfg;
  });

/** @param {import('@expo/config-plugins').ExpoConfig} config */
module.exports = function withAndroidGradleTuning(config) {
  return withLongPathCmake(withGradlePropertiesTuning(config));
};
