import TestRenderer from "react-test-renderer";
import type { ReactTestRendererJSON } from "react-test-renderer";

import Index from "../app/index";

type JsonNode = ReactTestRendererJSON | ReactTestRendererJSON[] | string | null;

function collectStrings(node: JsonNode, acc: string[]): string[] {
  if (typeof node === "string") {
    acc.push(node);
  } else if (Array.isArray(node)) {
    for (const child of node) {
      collectStrings(child, acc);
    }
  } else if (node !== null) {
    for (const child of node.children ?? []) {
      collectStrings(child, acc);
    }
  }
  return acc;
}

test("placeholder route renders the app name", () => {
  let tree!: TestRenderer.ReactTestRenderer;
  TestRenderer.act(() => {
    tree = TestRenderer.create(<Index />);
  });
  expect(collectStrings(tree.toJSON(), []).join(" ")).toContain("md");
  TestRenderer.act(() => {
    tree.unmount();
  });
});
