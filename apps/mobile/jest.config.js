module.exports = {
  preset: "jest-expo",
  testPathIgnorePatterns: ["/node_modules/", "/__tests__/mocks/"],
  // lucide-react-native's `react-native` export condition resolves to an
  // ESM .mjs entry that Jest (CJS) cannot load; map it to the package's
  // CJS build for tests. Metro in the real app still uses the ESM entry.
  moduleNameMapper: {
    "^lucide-react-native$":
      "<rootDir>/node_modules/lucide-react-native/dist/cjs/lucide-react-native.js",
    "^@md/shared$": "<rootDir>/../../packages/shared/src/index.ts",
    "^@shopify/flash-list$": "<rootDir>/__tests__/mocks/flashListMock.tsx",
  },
};
