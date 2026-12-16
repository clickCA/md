/**
 * Save-state machine for the mobile editor (#155). The editor owns its
 * text while typing (uncontrolled `TextInput`), so this reducer only
 * tracks what the host shows and what the leave-guard needs: is the
 * buffer dirty, is a write in flight, did the last write fail, and did
 * the engine refuse it as `stale` (REL-7)?
 */
export type SaveStatus = "idle" | "dirty" | "saving" | "saved" | "error" | "stale";

export interface SaveState {
  status: SaveStatus;
  /** Last failure, formatted `[code] message`; null unless status is error. */
  error: string | null;
}

export const initialSaveState: SaveState = { status: "idle", error: null };

export type SaveAction =
  | { type: "edit" }
  | { type: "saveStarted" }
  | { type: "saveSucceeded" }
  | { type: "saveFailed"; error: string }
  | { type: "stale" }
  | { type: "reset" };

export function saveStateReducer(state: SaveState, action: SaveAction): SaveState {
  switch (action.type) {
    case "edit":
      // A write in flight keeps its status; a stale refusal stays visible
      // until the user reconciles it, even while they keep typing.
      if (state.status === "saving" || state.status === "stale") return state;
      return { status: "dirty", error: null };
    case "saveStarted":
      return { status: "saving", error: null };
    case "saveSucceeded":
      return { status: "saved", error: null };
    case "saveFailed":
      return { status: "error", error: action.error };
    case "stale":
      return { status: "stale", error: null };
    case "reset":
      return initialSaveState;
  }
}
