// @ts-check
const { withAppBuildGradle } = require('@expo/config-plugins');

/**
 * Release signing and version metadata for android/app/build.gradle.
 *
 * Signing: the Expo template signs release builds with the public Android
 * debug key. That key is fine for throwaway local test builds but anyone can
 * sign an "update" with it, so release builds must use a private keystore:
 *
 *   ANDROID_KEYSTORE_FILE      path to the keystore (decoded from a CI secret)
 *   ANDROID_KEYSTORE_PASSWORD  keystore password
 *   ANDROID_KEY_ALIAS          key alias
 *   ANDROID_KEY_PASSWORD       key password
 *
 * When those are set, the release build type signs with `signingConfigs.release`.
 * When they are absent, a release task fails with a clear message unless
 * `MD_ALLOW_DEBUG_SIGNING=1` is set explicitly (CI compile checks and local
 * test builds). Debug builds keep the template debug key.
 *
 * Version: `MD_VERSION_NAME` (e.g. 0.1.0-alpha.5) and `MD_VERSION_CODE`
 * (integer) override the template's `versionName`/`versionCode` when set.
 */
const SIGNING_BLOCK = `    signingConfigs {
        release {
            def keystoreFile = System.getenv("ANDROID_KEYSTORE_FILE")
            if (keystoreFile) {
                storeFile file(keystoreFile)
                storePassword System.getenv("ANDROID_KEYSTORE_PASSWORD")
                keyAlias System.getenv("ANDROID_KEY_ALIAS")
                keyPassword System.getenv("ANDROID_KEY_PASSWORD")
            }
        }
        debug {`;

const RELEASE_SIGNING = `            def releaseKeystoreFile = System.getenv("ANDROID_KEYSTORE_FILE")
            if (releaseKeystoreFile) {
                signingConfig signingConfigs.release
            } else if (System.getenv("MD_ALLOW_DEBUG_SIGNING") == "1" || !gradle.startParameter.taskNames.any { it.toLowerCase().contains("release") }) {
                signingConfig signingConfigs.debug
            } else {
                throw new GradleException("Release signing is not configured: set ANDROID_KEYSTORE_FILE, ANDROID_KEYSTORE_PASSWORD, ANDROID_KEY_ALIAS and ANDROID_KEY_PASSWORD (or MD_ALLOW_DEBUG_SIGNING=1 for a throwaway local build).")
            }`;

/** @param {string} contents */
function applyReleaseConfig(contents, env = process.env) {
  if (!contents.includes('    signingConfigs {\n        debug {')) {
    throw new Error('withAndroidReleaseSigning: signingConfigs block not found in app/build.gradle');
  }
  let next = contents.replace('    signingConfigs {\n        debug {', SIGNING_BLOCK);

  const buildTypesIndex = next.indexOf('    buildTypes {');
  const releaseIndex = buildTypesIndex >= 0 ? next.indexOf('        release {', buildTypesIndex) : -1;
  const signingLine = '            signingConfig signingConfigs.debug';
  const signingIndex = releaseIndex >= 0 ? next.indexOf(signingLine, releaseIndex) : -1;
  if (signingIndex < 0) {
    throw new Error('withAndroidReleaseSigning: release signingConfig line not found in app/build.gradle');
  }
  next = next.slice(0, signingIndex) + RELEASE_SIGNING + next.slice(signingIndex + signingLine.length);

  const versionName = env.MD_VERSION_NAME;
  if (versionName) {
    next = next.replace(/versionName "[^"]*"/, `versionName "${versionName.replace(/"/g, '')}"`);
  }
  const versionCode = env.MD_VERSION_CODE;
  if (versionCode) {
    if (!/^\d+$/.test(versionCode)) throw new Error('MD_VERSION_CODE must be a positive integer');
    next = next.replace(/versionCode \d+/, `versionCode ${versionCode}`);
  }
  return next;
}

const withAndroidReleaseSigning = (config) =>
  withAppBuildGradle(config, (cfg) => {
    if (cfg.modResults.language !== 'groovy') return cfg;
    cfg.modResults.contents = applyReleaseConfig(cfg.modResults.contents, process.env);
    return cfg;
  });

module.exports = withAndroidReleaseSigning;
module.exports.applyReleaseConfig = applyReleaseConfig;
