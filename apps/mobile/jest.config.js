module.exports = {
  preset: "jest-expo",
  // lucide-react-native's `react-native` export condition resolves to an
  // ESM .mjs entry that Jest (CJS) cannot load; map it to the package's
  // CJS build for tests. Metro in the real app still uses the ESM entry.
  moduleNameMapper: {
    "^lucide-react-native$":
      "<rootDir>/node_modules/lucide-react-native/dist/cjs/lucide-react-native.js",
    // `@md/shared` is a workspace package (source TS, ESM); map it to
    // its real path so babel-jest transforms it like app sources.
    "^@md/shared$": "<rootDir>/../../packages/shared/src/index.ts",
  },
};
