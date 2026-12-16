import { createOverlayStack } from "../src/shell/overlayStack";

/* The pure stack behind `useBackClose`: last registered closes first,
 * UI-initiated closes unregister silently, and an empty stack reports
 * "not handled" so the router default (pop route / leave app) applies. */

describe("overlay stack order", () => {
  it("pops the topmost overlay first, then the next, then reports empty", () => {
    const stack = createOverlayStack();
    const closeDrawer = jest.fn();
    const closeSheet = jest.fn();
    const closeDialog = jest.fn();
    stack.push({ id: "drawer", close: closeDrawer });
    stack.push({ id: "sheet", close: closeSheet });
    stack.push({ id: "dialog", close: closeDialog });

    expect(stack.size).toBe(3);
    expect(stack.peek()).toBe("dialog");

    expect(stack.popTop()).toBe(true);
    expect(closeDialog).toHaveBeenCalledTimes(1);
    expect(closeSheet).not.toHaveBeenCalled();
    expect(stack.peek()).toBe("sheet");

    expect(stack.popTop()).toBe(true);
    expect(closeSheet).toHaveBeenCalledTimes(1);
    expect(closeDrawer).not.toHaveBeenCalled();

    expect(stack.popTop()).toBe(true);
    expect(closeDrawer).toHaveBeenCalledTimes(1);

    expect(stack.popTop()).toBe(false);
    expect(stack.size).toBe(0);
    expect(stack.peek()).toBeNull();
  });

  it("removing an entry (UI-initiated close) never invokes its callback", () => {
    const stack = createOverlayStack();
    const closeDrawer = jest.fn();
    const closeSheet = jest.fn();
    stack.push({ id: "drawer", close: closeDrawer });
    stack.push({ id: "sheet", close: closeSheet });

    expect(stack.remove("sheet")).toBe(true);
    expect(closeSheet).not.toHaveBeenCalled();
    expect(stack.remove("sheet")).toBe(false);
    expect(stack.remove("never-registered")).toBe(false);

    // Back now reaches the drawer underneath.
    expect(stack.popTop()).toBe(true);
    expect(closeDrawer).toHaveBeenCalledTimes(1);
  });

  it("re-pushing an id refreshes its callback and moves it to the top", () => {
    const stack = createOverlayStack();
    const stale = jest.fn();
    const fresh = jest.fn();
    const sheet = jest.fn();
    stack.push({ id: "drawer", close: stale });
    stack.push({ id: "sheet", close: sheet });
    stack.push({ id: "drawer", close: fresh });

    expect(stack.size).toBe(2);
    expect(stack.peek()).toBe("drawer");
    expect(stack.popTop()).toBe(true);
    expect(fresh).toHaveBeenCalledTimes(1);
    expect(stale).not.toHaveBeenCalled();
    expect(stack.popTop()).toBe(true);
    expect(sheet).toHaveBeenCalledTimes(1);
  });

  it("clear drops everything without invoking callbacks", () => {
    const stack = createOverlayStack();
    const close = jest.fn();
    stack.push({ id: "drawer", close });
    stack.clear();
    expect(stack.size).toBe(0);
    expect(stack.popTop()).toBe(false);
    expect(close).not.toHaveBeenCalled();
  });
});
