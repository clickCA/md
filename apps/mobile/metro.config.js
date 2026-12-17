const path = require("path");

const { getDefaultConfig } = require("expo/metro-config");
const { withNativeWind } = require("nativewind/metro");

// Workspace symlinks resolve to real paths outside this package.
const projectRoot = __dirname;
const workspaceRoot = path.resolve(projectRoot, "../..");

const config = getDefaultConfig(__dirname);
config.watchFolders = [workspaceRoot];
config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, "node_modules"),
  path.resolve(workspaceRoot, "node_modules"),
  // pnpm isolates transitive deps (expo-router's @expo/metro-runtime,
  // nativewind's react-native-css-interop) inside its virtual store, so its
  // hoist dir is a third resolution root; hierarchical lookup must stay
  // enabled for each package to resolve its own deps from there.
  path.resolve(workspaceRoot, "node_modules/.pnpm/node_modules"),
];

module.exports = withNativeWind(config, { input: "./global.css" });
