import { NativeModule, requireNativeModule } from "expo";

import type { VaultFfiModuleEvents } from "./VaultFfi.types";

/**
 * Native surface of the vault-ffi Expo module (Android/Kotlin):
 * blocking engine calls settle promises from a background executor,
 * so these are all async except the cheap `defaultVaultDir` lookup.
 * Rejections carry a `code` in the `docs/api.md` vocabulary; the app
 * adapter (`src/lib/ipc.ts`) normalizes them to `{ code, message }`.
 */
declare class VaultFfiModule extends NativeModule<VaultFfiModuleEvents> {
  /** Stateless dispatch: `vault_invoke(command, argsJson)` in Rust. */
  invoke(command: string, argsJson: string): Promise<string>;
  /** Open a vault session; resolves with its root path. */
  sessionOpen(root: string): Promise<string>;
  /** Dispatch against the open session's vault. */
  sessionInvoke(command: string, argsJson: string): Promise<string>;
  /** Stop the event poll and free the session. */
  sessionClose(): Promise<void>;
  /** App-sandbox vault home (`filesDir/vaults/default`). */
  defaultVaultDir(): string;
  /**
   * `md_parse_spans(text)` in Rust, as a JSON array string of
   * `{kind, startUtf16, endUtf16, …}` (editor spike #130; parse
   * with `parseSpansJson` in `src/editor/spans.ts`).
   */
  mdParseSpans(text: string): Promise<string>;
}

// This call loads the native module object from the JSI.
export default requireNativeModule<VaultFfiModule>("VaultFfi");
