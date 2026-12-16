import { Text } from "react-native";
import TestRenderer from "react-test-renderer";

import Index from "../app/index";

test("placeholder route renders the app name", () => {
  const tree = TestRenderer.create(<Index />);
  const texts = tree.root.findAllByType(Text).map((node) => node.children.join(""));
  expect(texts.join(" ")).toContain("md");
  tree.unmount();
});
