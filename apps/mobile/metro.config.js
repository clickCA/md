const path = require("path");

const { getDefaultConfig } = require("expo/metro-config");
const { withNativeWind } = require("nativewind/metro");

// pnpm workspace: watch the whole monorepo and resolve from both node_modules.
const projectRoot = __dirname;
const workspaceRoot = path.resolve(projectRoot, "../..");

const config = getDefaultConfig(projectRoot);

config.watchFolders = [workspaceRoot];
config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, "node_modules"),
  path.resolve(workspaceRoot, "node_modules"),
  // pnpm isolates transitive deps (nativewind's react-native-css-interop)
  // inside its virtual store, so its hoist dir is a third resolution root.
  path.resolve(workspaceRoot, "node_modules/.pnpm/node_modules"),
];

module.exports = withNativeWind(config, { input: "./global.css" });
