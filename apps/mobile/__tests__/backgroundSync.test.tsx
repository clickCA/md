jest.mock("../modules/vault-ffi/src/VaultFfiModule", () => ({
  __esModule: true,
  default: {
    invoke: jest.fn(async () => "null"),
    sessionOpen: jest.fn(async (root: string) => root),
    sessionInvoke: jest.fn(async () => "null"),
    sessionClose: jest.fn(async () => undefined),
    defaultVaultDir: jest.fn(() => "/data/files/vaults/default"),
    addListener: jest.fn(() => ({ remove: jest.fn() })),
  },
}));

import TestRenderer from "react-test-renderer";

import type { BackgroundSyncStatus } from "../src/lib/backgroundSync";
import { BackgroundSyncSection } from "../src/sync/BackgroundSyncSection";

const AT = 1_700_000_000_000;

const status: BackgroundSyncStatus = {
  enabled: true,
  registered: true,
  osStatus: "available",
  lastRun: { at: AT, elapsedMs: 12, outcome: { kind: "synced", action: "pushed" } },
};

async function flush(): Promise<void> {
  await TestRenderer.act(async () => {});
}

function renderedText(tree: TestRenderer.ReactTestRenderer): string {
  return JSON.stringify(tree.toJSON());
}

test("renders the honest status lines and the Doze caveat", async () => {
  let tree!: TestRenderer.ReactTestRenderer;
  await TestRenderer.act(async () => {
    tree = TestRenderer.create(
      <BackgroundSyncSection
        deps={{ readStatus: async () => status, setEnabled: async () => "ok", now: () => AT }}
      />,
    );
  });
  await flush();
  const text = renderedText(tree);
  expect(text).toContain("Background sync: on");
  expect(text).toContain("Registered with Android");
  expect(text).toContain("last background sync: just now — synced (pushed)");
  expect(text).toContain("Doze");
});

test("a failed run is shown as failed, never as success", async () => {
  let tree!: TestRenderer.ReactTestRenderer;
  await TestRenderer.act(async () => {
    tree = TestRenderer.create(
      <BackgroundSyncSection
        deps={{
          readStatus: async () => ({
            ...status,
            lastRun: {
              at: AT,
              elapsedMs: 3,
              outcome: { kind: "failed", code: "auth", message: "bad token" },
            },
          }),
          setEnabled: async () => "ok",
          now: () => AT,
        }}
      />,
    );
  });
  await flush();
  expect(renderedText(tree)).toContain("failed [auth] bad token");
});

test("toggling opts in with the inverse of the current state and refreshes", async () => {
  let current: BackgroundSyncStatus = { ...status, enabled: false };
  const setEnabled = jest.fn(async (enabled: boolean) => {
    current = { ...current, enabled };
    return "ok";
  });
  let tree!: TestRenderer.ReactTestRenderer;
  await TestRenderer.act(async () => {
    tree = TestRenderer.create(
      <BackgroundSyncSection
        deps={{ readStatus: async () => current, setEnabled, now: () => AT }}
      />,
    );
  });
  await flush();

  const [toggle] = tree.root.findAllByProps({ accessibilityLabel: "Background sync" });
  await TestRenderer.act(async () => {
    toggle.props.onPress();
  });
  await flush();

  expect(setEnabled).toHaveBeenCalledWith(true);
  expect(
    tree.root.findAll((node) => node.props.accessibilityState?.checked === true).length,
  ).toBeGreaterThan(0);
});
