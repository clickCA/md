import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { useFlushOnHide } from "./useFlushOnHide";

function Harness({ flush }: { flush: () => void }) {
  useFlushOnHide(flush);
  return <p>harness</p>;
}

function setVisibility(state: "visible" | "hidden") {
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    value: state,
  });
}

describe("useFlushOnHide", () => {
  it("flushes when the app is hidden, not when it becomes visible", async () => {
    const flush = vi.fn();
    await render(<Harness flush={flush} />);

    setVisibility("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    expect(flush).toHaveBeenCalledTimes(1);

    setVisibility("visible");
    document.dispatchEvent(new Event("visibilitychange"));
    expect(flush).toHaveBeenCalledTimes(1);
  });

  it("flushes on pagehide (teardown path)", async () => {
    const flush = vi.fn();
    await render(<Harness flush={flush} />);

    window.dispatchEvent(new Event("pagehide"));
    expect(flush).toHaveBeenCalledTimes(1);
  });

  it("always calls the latest flush closure", async () => {
    const first = vi.fn();
    const second = vi.fn();
    const screen = await render(<Harness flush={first} />);
    await screen.rerender(<Harness flush={second} />);

    window.dispatchEvent(new Event("pagehide"));
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it("removes its listeners on unmount", async () => {
    const flush = vi.fn();
    const screen = await render(<Harness flush={flush} />);
    await screen.unmount();

    window.dispatchEvent(new Event("pagehide"));
    setVisibility("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    expect(flush).not.toHaveBeenCalled();
  });
});
