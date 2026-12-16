import TestRenderer from "react-test-renderer";
import { BackHandler } from "react-native";

import { OverlayStackProvider, useBackClose } from "../src/shell/OverlayStackProvider";

/* Hook-level back matrix: the provider owns one BackHandler listener;
 * `useBackClose` overlays register in mount order, so system back
 * closes the topmost overlay first, then the one beneath, and only
 * falls through (returns false) when nothing is open. Captured
 * handlers stand in for the Android hardware back press. */

type BackListener = typeof BackHandler.addEventListener;
// RN invokes handlers with a back-press event we do not model here.
type Handler = (...args: never[]) => boolean | undefined;

let handlers: Handler[] = [];
let subscriptions: Array<{ remove: jest.Mock }>;

function pressBack(): boolean {
  // The most recently added still-live listener is the one RN calls;
  // the provider is the only listener in the stacked cases below.
  return handlers[handlers.length - 1]() === true;
}

function Overlay({ open, onClose }: { open: boolean; onClose: () => void }) {
  useBackClose(open, onClose);
  return null;
}

beforeEach(() => {
  handlers = [];
  subscriptions = [];
  const impl: BackListener = (_event, handler) => {
    handlers.push(handler as Handler);
    const subscription = { remove: jest.fn() };
    subscriptions.push(subscription);
    return subscription;
  };
  jest.spyOn(BackHandler, "addEventListener").mockImplementation(impl);
});

afterEach(() => {
  jest.restoreAllMocks();
});

test("back closes the topmost overlay, then the next, then falls through", () => {
  const closeDrawer = jest.fn();
  const closeSheet = jest.fn();
  let tree!: TestRenderer.ReactTestRenderer;
  TestRenderer.act(() => {
    tree = TestRenderer.create(
      <OverlayStackProvider>
        <Overlay open onClose={closeDrawer} />
        <Overlay open onClose={closeSheet} />
      </OverlayStackProvider>,
    );
  });
  // Exactly one BackHandler listener (the provider's).
  expect(handlers).toHaveLength(1);

  TestRenderer.act(() => {
    expect(pressBack()).toBe(true);
  });
  expect(closeSheet).toHaveBeenCalledTimes(1);
  expect(closeDrawer).not.toHaveBeenCalled();

  TestRenderer.act(() => {
    expect(pressBack()).toBe(true);
  });
  expect(closeDrawer).toHaveBeenCalledTimes(1);

  TestRenderer.act(() => {
    // Nothing open: not handled here — the router default applies
    // (pop the route, or leave the app at the root).
    expect(pressBack()).toBe(false);
  });
  TestRenderer.act(() => tree.unmount());
});

test("closing from the UI unregisters, so back reaches the overlay beneath", () => {
  const closeDrawer = jest.fn();
  const closeSheet = jest.fn();
  const scene = (sheetOpen: boolean) => (
    <OverlayStackProvider>
      <Overlay open onClose={closeDrawer} />
      <Overlay open={sheetOpen} onClose={closeSheet} />
    </OverlayStackProvider>
  );
  let tree!: TestRenderer.ReactTestRenderer;
  TestRenderer.act(() => {
    tree = TestRenderer.create(scene(true));
  });
  TestRenderer.act(() => {
    tree.update(scene(false));
  });
  TestRenderer.act(() => {
    expect(pressBack()).toBe(true);
  });
  expect(closeSheet).not.toHaveBeenCalled();
  expect(closeDrawer).toHaveBeenCalledTimes(1);
  TestRenderer.act(() => tree.unmount());
});

test("an overlay that is not open never intercepts back", () => {
  const close = jest.fn();
  let tree!: TestRenderer.ReactTestRenderer;
  TestRenderer.act(() => {
    tree = TestRenderer.create(
      <OverlayStackProvider>
        <Overlay open={false} onClose={close} />
      </OverlayStackProvider>,
    );
  });
  TestRenderer.act(() => {
    expect(pressBack()).toBe(false);
  });
  expect(close).not.toHaveBeenCalled();
  TestRenderer.act(() => tree.unmount());
});

test("without a provider, useBackClose falls back to its own listener", () => {
  const close = jest.fn();
  let tree!: TestRenderer.ReactTestRenderer;
  TestRenderer.act(() => {
    tree = TestRenderer.create(<Overlay open onClose={close} />);
  });
  expect(handlers).toHaveLength(1);
  TestRenderer.act(() => {
    expect(pressBack()).toBe(true);
  });
  expect(close).toHaveBeenCalledTimes(1);

  TestRenderer.act(() => {
    tree.update(<Overlay open={false} onClose={close} />);
  });
  expect(subscriptions[0].remove).toHaveBeenCalledTimes(1);
  TestRenderer.act(() => tree.unmount());
});
