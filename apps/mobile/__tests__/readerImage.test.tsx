import React from "react";
import TestRenderer from "react-test-renderer";
import { Image } from "react-native";

import { ReaderImage } from "../src/reader/ReaderImage";
import { ThemeProvider } from "../src/theme/ThemeProvider";

async function flush(rounds = 10): Promise<void> {
  for (let i = 0; i < rounds; i++) {
    await TestRenderer.act(async () => {});
  }
}

async function renderImage(props: {
  src: string;
  alt: string;
  resolveImage(src: string): Promise<string>;
  onOpen(src: string, alt: string): void;
}): Promise<TestRenderer.ReactTestRenderer> {
  let tree!: TestRenderer.ReactTestRenderer;
  await TestRenderer.act(async () => {
    tree = TestRenderer.create(
      <ThemeProvider schemeOverride="light">
        <ReaderImage {...props} />
      </ThemeProvider>,
    );
  });
  await flush(2);
  return tree;
}

describe("ReaderImage", () => {
  it("resolves the vault path into a full-width image", async () => {
    const resolveImage = jest.fn(async () => "data:image/png;base64,aGk=");
    const tree = await renderImage({
      src: "assets/pic.png",
      alt: "Pic",
      resolveImage,
      onOpen: jest.fn(),
    });
    expect(resolveImage).toHaveBeenCalledWith("assets/pic.png");
    const images = tree.root.findAllByType(Image);
    expect(images).toHaveLength(1);
    expect(images[0].props.source).toEqual({ uri: "data:image/png;base64,aGk=" });
    // The sliver bug (#236): a percentage image width inside an auto-width
    // Pressable collapses to its borders. The wrapper must claim the row.
    expect(images[0].props.style).toMatchObject({ width: "100%", height: 220 });
    const pressable = tree.root
      .findAllByProps({ accessibilityLabel: "Open image Pic" })
      .find((node) => typeof node.props.onPress === "function");
    expect(pressable?.props.className).toContain("w-full");
    TestRenderer.act(() => tree.unmount());
  });

  it("shows the alt-text stand-in when resolution fails", async () => {
    const tree = await renderImage({
      src: "assets/missing.png",
      alt: "Missing",
      resolveImage: jest.fn(async () => {
        throw { code: "io", message: "no such file" };
      }),
      onOpen: jest.fn(),
    });
    expect(tree.root.findAllByType(Image)).toHaveLength(0);
    const standin = tree.root.findAllByProps({ selectable: true })[0];
    expect(standin?.props.children).toBe("Missing");
    TestRenderer.act(() => tree.unmount());
  });

  it("tapping the image hands the raw src and alt to the viewer", async () => {
    const onOpen = jest.fn();
    const tree = await renderImage({
      src: "assets/pic.png",
      alt: "Pic",
      resolveImage: jest.fn(async () => "data:image/png;base64,aGk="),
      onOpen,
    });
    const pressable = tree.root
      .findAllByProps({ accessibilityLabel: "Open image Pic" })
      .find((node) => typeof node.props.onPress === "function");
    await TestRenderer.act(async () => {
      pressable?.props.onPress();
    });
    expect(onOpen).toHaveBeenCalledWith("assets/pic.png", "Pic");
    TestRenderer.act(() => tree.unmount());
  });
});
