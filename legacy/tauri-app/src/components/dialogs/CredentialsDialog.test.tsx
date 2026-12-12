import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { page, userEvent } from "vitest/browser";
import CredentialsDialog from "./CredentialsDialog";

async function renderDialog(purpose: "sync" | "clone" = "sync") {
  const onSignIn = vi.fn();
  const onOpenChange = vi.fn();
  await render(
    <CredentialsDialog open onOpenChange={onOpenChange} onSignIn={onSignIn} purpose={purpose} />,
  );
  return { onSignIn, onOpenChange };
}

/** Base UI's focus guard intercepts real clicks in the test page; dispatch
 *  the click event directly, as the typography dialog suite does. */
function press(name: string | RegExp) {
  page
    .getByRole("button", { name })
    .element()
    .dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
}

function inputs() {
  const [user, pass] = document.querySelectorAll("input");
  return {
    user: user as HTMLInputElement,
    pass: pass as HTMLInputElement,
  };
}

describe("CredentialsDialog", () => {
  it("names the operation it is gating", async () => {
    await renderDialog("sync");
    await expect.element(page.getByText("Sign in to sync")).toBeInTheDocument();
    await expect.element(page.getByRole("button", { name: "Sign in & sync" })).toBeInTheDocument();
  });

  it("asks for clone credentials when cloning", async () => {
    await renderDialog("clone");
    await expect.element(page.getByText("Sign in to clone")).toBeInTheDocument();
    await expect.element(page.getByRole("button", { name: "Sign in & clone" })).toBeInTheDocument();
  });

  it("submits only when both fields are filled, then closes", async () => {
    const { onSignIn, onOpenChange } = await renderDialog();
    const submit = page.getByRole("button", { name: "Sign in & sync" });
    expect(submit.element()).toBeDisabled();

    const { user, pass } = inputs();
    await userEvent.fill(user, "alice");
    expect(submit.element()).toBeDisabled();
    await userEvent.fill(pass, "secret-token");

    press("Sign in & sync");
    expect(onSignIn).toHaveBeenCalledWith({
      username: "alice",
      password: "secret-token",
    });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("submits on Enter from the token field", async () => {
    const { onSignIn } = await renderDialog();
    const { user, pass } = inputs();
    await userEvent.fill(user, "bob");
    await userEvent.fill(pass, "token");
    await userEvent.keyboard("{Enter}");
    expect(onSignIn).toHaveBeenCalledWith({
      username: "bob",
      password: "token",
    });
  });

  it("cancels without signing in", async () => {
    const { onSignIn, onOpenChange } = await renderDialog();
    press("Cancel");
    expect(onSignIn).not.toHaveBeenCalled();
    expect(onOpenChange.mock.calls[0][0]).toBe(false);
  });
});
