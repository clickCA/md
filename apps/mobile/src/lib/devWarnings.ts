import { LogBox } from "react-native";

// Imported first by index.ts so it runs before any dependency module emits
// warnings. Dev-only noise from a dependency's splash background component;
// release builds never show LogBox.
LogBox.ignoreLogs(["ImageBackground is deprecated"]);
