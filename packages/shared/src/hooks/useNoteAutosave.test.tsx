import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { useNoteAutosave } from "./useNoteAutosave";

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

type Api = ReturnType<typeof useNoteAutosave>;
type Options = Parameters<typeof useNoteAutosave>[0];

/** Exposes the hook's handle so a test can drive it like the editor does. */
function Harness(props: Options & { api: { current: Api | null } }) {
  const api = useNoteAutosave(props);
  // Test-only harness: hand the hook handle back to the test body.
  // oxlint-disable-next-line react/immutability
  props.api.current = api;
  return <p>autosave</p>;
}

async function mount(overrides: Partial<Options> = {}) {
  const api: { current: Api | null } = { current: null };
  const onContent = vi.fn();
  const onSave = vi.fn();
  const screen = await render(
    <Harness path="notes/a.md" onContent={onContent} onSave={onSave} api={api} {...overrides} />,
  );
  return { screen, api: api.current!, onContent, onSave };
}

// Real timers: the debounces are short and fake timers fight the browser
// renderer's awaits. Each wait is just past the 700 ms save debounce.
const PAST_SAVE = 750;

describe("useNoteAutosave", () => {
  it("typing lands in React state first, then on disk after the debounce", async () => {
    const { api, onContent, onSave } = await mount();

    api.onChange("hello");
    expect(onSave).not.toHaveBeenCalled();
    expect(api.pending.current?.content).toBe("hello");

    await sleep(300);
    expect(onContent).toHaveBeenCalledWith("notes/a.md", "hello");
    expect(onSave).not.toHaveBeenCalled();

    await sleep(PAST_SAVE);
    expect(onSave).toHaveBeenCalledExactlyOnceWith("notes/a.md", "hello");
    expect(api.pending.current).toBeNull();
  });

  it("switching notes flushes the pending buffer immediately, once", async () => {
    const { api, onSave } = await mount();

    api.onChange("half-written");
    api.flush();
    expect(onSave).toHaveBeenCalledExactlyOnceWith("notes/a.md", "half-written");

    // The debounce timer was cancelled: no duplicate save afterwards.
    await sleep(PAST_SAVE);
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it("unmounting flushes instead of dropping the last keystrokes", async () => {
    const { screen, api, onSave } = await mount();

    api.onChange("unsaved draft");
    await screen.unmount();

    expect(onSave).toHaveBeenCalledExactlyOnceWith("notes/a.md", "unsaved draft");
  });

  it("always saves through the latest callbacks (note switch changes them)", async () => {
    const { screen, api, onSave } = await mount();

    const next = vi.fn();
    await screen.rerender(
      <Harness path="notes/a.md" onContent={vi.fn()} onSave={next} api={{ current: api }} />,
    );

    api.onChange("draft");
    api.flush();
    expect(onSave).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledExactlyOnceWith("notes/a.md", "draft");
  });

  it("does nothing while no note is open", async () => {
    const { api, onContent, onSave } = await mount({ path: null });

    api.onChange("orphan");
    api.flush();

    expect(onContent).not.toHaveBeenCalled();
    expect(onSave).not.toHaveBeenCalled();
  });
});
