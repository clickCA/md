// NativeWind's preset (react-native-css-interop/babel) adds three plugins:
// the className interop plugin, @babel/plugin-transform-react-jsx with the
// css-interop runtime, and "react-native-reanimated/plugin".
//
// md does not use Reanimated (NativeWind's animated style helpers are unused;
// the drawer uses React Native's Animated). Reanimated is excluded from
// native autolinking, so the plugin cannot resolve from this package — take
// the preset's other two plugins and drop it.
module.exports = function (api) {
  api.cache(true);
  const interop = require("nativewind/babel")(api);
  return {
    presets: [["babel-preset-expo", { jsxImportSource: "nativewind" }]],
    plugins: interop.plugins.filter((plugin) => plugin !== "react-native-reanimated/plugin"),
  };
};
