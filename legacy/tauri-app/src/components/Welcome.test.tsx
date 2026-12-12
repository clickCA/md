import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { page, userEvent } from "vitest/browser";
import { Welcome } from "./Welcome";

async function renderWelcome(overrides: Partial<Parameters<typeof Welcome>[0]> = {}) {
  const props = {
    busy: false,
    dark: false,
    isMobile: false,
    defaultDir: "/home/user/Notes",
    vaultsHome: "/data/vaults",
    vaultCount: 0,
    onToggleTheme: vi.fn(),
    onOpenFolder: vi.fn(),
    onCreateVault: vi.fn(),
    onCreateRequested: vi.fn(),
    onCloneRequested: vi.fn(),
    onListVaults: vi.fn(),
    ...overrides,
  };
  await render(<Welcome {...props} />);
  return props;
}

describe("Welcome", () => {
  it("desktop: creates a vault or opens a folder", async () => {
    const props = await renderWelcome();
    await userEvent.click(page.getByRole("button", { name: /Create new vault/ }));
    expect(props.onCreateVault).toHaveBeenCalled();
    await userEvent.click(page.getByRole("button", { name: /Open folder/ }));
    expect(props.onOpenFolder).toHaveBeenCalled();
    await expect.element(page.getByText(/first vault lands in/)).toBeInTheDocument();
  });

  it("mobile: offers create, clone and the vault list only when vaults exist", async () => {
    const props = await renderWelcome({ isMobile: true, vaultCount: 2 });
    await userEvent.click(page.getByRole("button", { name: /Create new vault/ }));
    expect(props.onCreateRequested).toHaveBeenCalled();
    await userEvent.click(page.getByRole("button", { name: /Clone from URL/ }));
    expect(props.onCloneRequested).toHaveBeenCalled();
    await userEvent.click(page.getByRole("button", { name: /Vaults \(2\)/ }));
    expect(props.onListVaults).toHaveBeenCalled();
    expect(page.getByRole("button", { name: /Open folder/ }).elements().length).toBe(0);
  });

  it("mobile: hides the vault list when there is nothing to list", async () => {
    await renderWelcome({ isMobile: true, vaultCount: 0 });
    expect(page.getByRole("button", { name: /Vaults/ }).elements().length).toBe(0);
  });

  it("disables the actions while busy", async () => {
    await renderWelcome({ busy: true });
    expect(page.getByRole("button", { name: /Create new vault/ }).element()).toBeDisabled();
    expect(page.getByRole("button", { name: /Open folder/ }).element()).toBeDisabled();
  });

  it("toggles the theme from the corner button", async () => {
    const props = await renderWelcome({ dark: true });
    const toggle = page.getByRole("button", { name: "Switch to light mode" });
    await userEvent.click(toggle);
    expect(props.onToggleTheme).toHaveBeenCalled();
  });
});
