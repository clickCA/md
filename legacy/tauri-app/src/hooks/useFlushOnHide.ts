import { useEffect, useRef } from "react";

/**
 * Run `flush` when the app is being hidden or torn down (Android
 * backgrounding, tab switch, page hide). Pending debounced work — the
 * editor's 700 ms autosave in particular — must land before the OS may kill
 * the webview. `visibilitychange` covers a paused activity, `pagehide` the
 * teardown path.
 *
 * The callback is read through a ref so listeners registered once always see
 * the latest closure (flush depends on the active file and vault).
 */
export function useFlushOnHide(flush: () => void) {
  const flushRef = useRef(flush);
  useEffect(() => {
    flushRef.current = flush;
  });

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flushRef.current();
    };
    const onPageHide = () => flushRef.current();
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onPageHide);
    };
  }, []);
}
