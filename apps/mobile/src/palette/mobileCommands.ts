import type { PaletteCommand } from "./commandPalette";

/**
 * The mobile command set for the current shell. Deps are the real
 * routes/IPC calls so the palette stays UI-only: every entry here must
 * land on an existing screen or a working engine call (no disabled or
 * desktop-only commands).
 */
export interface MobileCommandDeps {
  openNoteBrowser(): void;
  openVaults(): void;
  openVaultHistory(): void;
  createNote(): void | Promise<void>;
  openDailyNote(): void | Promise<void>;
  refreshNotes(): void;
  syncNow(): void | Promise<void>;
}

export function buildMobileCommands(deps: MobileCommandDeps): PaletteCommand[] {
  return [
    {
      id: "browse-notes",
      label: "Browse notes",
      hint: "Search",
      group: "navigation",
      run: deps.openNoteBrowser,
    },
    {
      id: "switch-vault",
      label: "Switch vault…",
      group: "navigation",
      run: deps.openVaults,
    },
    {
      id: "vault-history",
      label: "Vault history",
      group: "navigation",
      run: deps.openVaultHistory,
    },
    {
      id: "new-note",
      label: "New note",
      group: "note",
      run: deps.createNote,
    },
    {
      id: "daily-note",
      label: "Open today's note",
      group: "note",
      run: deps.openDailyNote,
    },
    {
      id: "refresh-notes",
      label: "Refresh note list",
      group: "note",
      run: deps.refreshNotes,
    },
    {
      id: "sync-now",
      label: "Sync now",
      group: "vault",
      run: deps.syncNow,
    },
  ];
}
