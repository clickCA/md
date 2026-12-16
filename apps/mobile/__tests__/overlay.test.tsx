import { BackHandler, Text } from "react-native";
import TestRenderer from "react-test-renderer";

import {
  OverlayStackProvider,
  useRegisterOverlay,
  useOverlayStack,
} from "../src/shell/OverlayStackProvider";
import { createOverlayStack } from "../src/shell/overlayStack";

/* Back-handling matrix (#141): drawer open, overlay open, nested
 * overlays, nothing open — plus the provider wiring that turns a
 * hardware back press into stack.handleBack(). */

describe("OverlayStack ordering", () => {
  it("empty stack lets the press fall through (app may leave)", () => {
    const stack = createOverlayStack();
    expect(stack.handleBack()).toBe(false);
    expect(stack.size).toBe(0);
  });

  it("closes only the topmost overlay per press, then the next", () => {
    const stack = createOverlayStack();
    const closed: string[] = [];
    stack.register("drawer", () => closed.push("drawer"));
    stack.register("sheet", () => closed.push("sheet"));
    stack.register("palette", () => closed.push("palette"));

    expect(stack.handleBack()).toBe(true);
    expect(closed).toEqual(["palette"]);
    expect(stack.ids()).toEqual(["drawer", "sheet"]);

    expect(stack.handleBack()).toBe(true);
    expect(stack.handleBack()).toBe(true);
    expect(closed).toEqual(["palette", "sheet", "drawer"]);

    expect(stack.handleBack()).toBe(false);
  });

  it("unregistering a middle overlay keeps the rest of the order", () => {
    const stack = createOverlayStack();
    const closed: string[] = [];
    stack.register("drawer", () => closed.push("drawer"));
    const unregisterSheet = stack.register("sheet", () => closed.push("sheet"));
    stack.register("palette", () => closed.push("palette"));

    unregisterSheet();
    expect(stack.ids()).toEqual(["drawer", "palette"]);
    expect(stack.topId()).toBe("palette");

    expect(stack.handleBack()).toBe(true);
    expect(stack.handleBack()).toBe(true);
    expect(closed).toEqual(["palette", "drawer"]);
  });

  it("re-registering an id moves it to the top with the new callback", () => {
    const stack = createOverlayStack();
    const closed: string[] = [];
    stack.register("drawer", () => closed.push("old-drawer"));
    stack.register("sheet", () => closed.push("sheet"));
    stack.register("drawer", () => closed.push("new-drawer"));

    expect(stack.ids()).toEqual(["sheet", "drawer"]);
    expect(stack.handleBack()).toBe(true);
    expect(closed).toEqual(["new-drawer"]);
  });

  it("unregister return value is idempotent and reports removal", () => {
    const stack = createOverlayStack();
    const unregister = stack.register("drawer", () => undefined);
    unregister();
    unregister();
    expect(stack.has("drawer")).toBe(false);
    expect(stack.unregister("drawer")).toBe(false);
    expect(stack.unregister("missing")).toBe(false);
  });

  it("a stale unregister does not remove a later registration of the same id", () => {
    const stack = createOverlayStack();
    const stale = stack.register("drawer", () => undefined);
    stack.register("drawer", () => undefined);
    stale();
    expect(stack.has("drawer")).toBe(true);
    expect(stack.size).toBe(1);
  });
});

/* Provider + hook integration: capture the single BackHandler the
 * provider installs, then drive it like the OS would. */

type BackListener = () => boolean;

function captureBackHandler(): { listener: () => BackListener; remove: jest.Mock } {
  let listener: BackListener = () => false;
  const remove = jest.fn();
  jest.spyOn(BackHandler, "addEventListener").mockImplementation(((_event, cb) => {
    listener = cb as BackListener;
    return { remove };
  }) as typeof BackHandler.addEventListener);
  return { listener: () => listener, remove };
}

function ProbeStacks({
  onStack,
}: {
  onStack: (stack: ReturnType<typeof useOverlayStack>) => void;
}) {
  const stack = useOverlayStack();
  onStack(stack);
  return null;
}

function OverlayProbe({
  id,
  active,
  onClose,
}: {
  id: string;
  active: boolean;
  onClose: () => void;
}) {
  useRegisterOverlay(id, active, onClose);
  return null;
}

describe("OverlayStackProvider + useRegisterOverlay", () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("hardware back pops the topmost registered overlay, then falls through", () => {
    const { listener, remove } = captureBackHandler();
    const closed: string[] = [];
    let seenStack: ReturnType<typeof useOverlayStack> | undefined;

    let tree!: TestRenderer.ReactTestRenderer;
    TestRenderer.act(() => {
      tree = TestRenderer.create(
        <OverlayStackProvider>
          <ProbeStacks onStack={(stack) => (seenStack = stack)} />
          <OverlayProbe id="drawer" active onClose={() => closed.push("drawer")} />
          <OverlayProbe id="sheet" active onClose={() => closed.push("sheet")} />
        </OverlayStackProvider>,
      );
    });
    expect(seenStack?.ids()).toEqual(["drawer", "sheet"]);

    let backResult = false;
    TestRenderer.act(() => {
      backResult = listener()();
    });
    expect(backResult).toBe(true);
    expect(closed).toEqual(["sheet"]);

    TestRenderer.act(() => {
      backResult = listener()();
    });
    expect(backResult).toBe(true);
    expect(closed).toEqual(["sheet", "drawer"]);

    TestRenderer.act(() => {
      backResult = listener()();
    });
    expect(backResult).toBe(false);

    TestRenderer.act(() => {
      tree.unmount();
    });
    expect(remove).toHaveBeenCalled();
  });

  it("inactive overlays are not registered; deactivating unregisters", () => {
    captureBackHandler();
    const closed: string[] = [];
    let seenStack: ReturnType<typeof useOverlayStack> | undefined;

    let tree!: TestRenderer.ReactTestRenderer;
    TestRenderer.act(() => {
      tree = TestRenderer.create(
        <OverlayStackProvider>
          <ProbeStacks onStack={(stack) => (seenStack = stack)} />
          <OverlayProbe id="drawer" active={false} onClose={() => closed.push("drawer")} />
        </OverlayStackProvider>,
      );
    });
    expect(seenStack?.ids()).toEqual([]);

    TestRenderer.act(() => {
      tree.update(
        <OverlayStackProvider>
          <ProbeStacks onStack={(stack) => (seenStack = stack)} />
          <OverlayProbe id="drawer" active onClose={() => closed.push("drawer")} />
        </OverlayStackProvider>,
      );
    });
    // Effects have flushed by now, so the registration is visible.
    expect(seenStack?.ids()).toEqual(["drawer"]);

    TestRenderer.act(() => {
      tree.update(
        <OverlayStackProvider>
          <ProbeStacks onStack={(stack) => (seenStack = stack)} />
          <OverlayProbe id="drawer" active={false} onClose={() => closed.push("drawer")} />
        </OverlayStackProvider>,
      );
    });
    expect(seenStack?.ids()).toEqual([]);
    expect(closed).toEqual([]);

    TestRenderer.act(() => {
      tree.unmount();
    });
  });

  it("useRegisterOverlay throws outside a provider", () => {
    captureBackHandler();
    expect(() => {
      TestRenderer.act(() => {
        TestRenderer.create(<OverlayProbe id="drawer" active onClose={() => undefined} />);
      });
    }).toThrow(/OverlayStackProvider/);
  });

  it("renders children", () => {
    captureBackHandler();
    let tree!: TestRenderer.ReactTestRenderer;
    TestRenderer.act(() => {
      tree = TestRenderer.create(
        <OverlayStackProvider>
          <Text>hello</Text>
        </OverlayStackProvider>,
      );
    });
    expect(JSON.stringify(tree.toJSON())).toContain("hello");
    TestRenderer.act(() => {
      tree.unmount();
    });
  });
});
