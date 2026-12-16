import { Channel, invoke } from "@tauri-apps/api/core";
import { registerInvoke } from "@md/shared";
import { mountMdApp } from "@md/ui/mount";

// Register the real Tauri transport for the shared IPC contract before
// mounting (every `invoke`/`Channel` in the UI resolves through it).
registerInvoke(invoke, Channel);

mountMdApp();
