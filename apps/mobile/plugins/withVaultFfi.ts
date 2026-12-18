import { copyFileSync, existsSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { withAppBuildGradle, withDangerousMod, type ConfigPlugin } from "expo/config-plugins";

/**
 * Stages the Rust engine into the Expo Android app (#126):
 *
 * - adds the JNA dependency the UniFFI Kotlin bindings load
 *   `libvault_ffi.so` through (the vault-ffi library module also
 *   declares it; this makes the app-level requirement explicit at
 *   the point of packaging);
 * - copies `libvault_ffi.so` for each ABI from the staging folder
 *   `modules/vault-ffi/nativeLibs/<abi>/` (filled by
 *   `make mobile-ffi`) into the app's `jniLibs/<abi>/`.
 *
 * Missing staging files warn instead of failing prebuild: the unit
 * test path prebuilds without a prior `mobile-ffi`, and `make
 * mobile-app` always builds the engine first. A build produced
 * without the staged `.so` fails loudly at first engine load.
 */
const JNA_DEPENDENCY = 'implementation("net.java.dev.jna:jna:5.14.0@aar")';
// What `make mobile-ffi` stages by default; ANDROID_ABIS can narrow it
// (release APKs are arm64-v8a only).
const DEFAULT_ABIS = ["arm64-v8a", "x86_64"] as const;

export const withVaultFfi: ConfigPlugin = (config) => {
  config = withAppBuildGradle(config, (config) => {
    const { contents } = config.modResults;
    if (!contents.includes("net.java.dev.jna")) {
      config.modResults.contents = contents.replace(
        /dependencies\s*\{/,
        (match) => `${match}\n    ${JNA_DEPENDENCY}`,
      );
    }
    return config;
  });

  config = withDangerousMod(config, [
    "android",
    async (config) => {
      const { platformProjectRoot, projectRoot } = config.modRequest;
      const nativeLibs = join(projectRoot, "modules", "vault-ffi", "nativeLibs");
      const abis = existsSync(nativeLibs) ? readdirSync(nativeLibs) : DEFAULT_ABIS;
      for (const abi of abis) {
        const staged = join(nativeLibs, abi, "libvault_ffi.so");
        const destination = join(
          platformProjectRoot,
          "app",
          "src",
          "main",
          "jniLibs",
          abi,
          "libvault_ffi.so",
        );
        if (!existsSync(staged)) {
          console.warn(
            `[withVaultFfi] ${staged} missing — run \`make mobile-ffi\` before \`make mobile-app\`; ` +
              "the engine .so will be absent from this build.",
          );
          continue;
        }
        mkdirSync(join(platformProjectRoot, "app", "src", "main", "jniLibs", abi), {
          recursive: true,
        });
        copyFileSync(staged, destination);
      }
      return config;
    },
  ]);

  return config;
};

export default withVaultFfi;
