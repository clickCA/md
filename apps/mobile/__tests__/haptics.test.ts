jest.mock("expo-haptics", () => ({
  ImpactFeedbackStyle: { Light: "light" },
  impactAsync: jest.fn(() => Promise.resolve()),
}));

import * as Haptics from "expo-haptics";

import { tickOnDrawerSettle } from "../src/shell/haptics";

const impactAsync = Haptics.impactAsync as jest.Mock;

beforeEach(() => {
  impactAsync.mockClear();
  impactAsync.mockImplementation(() => Promise.resolve());
});

test("drawer settle fires a light impact", () => {
  tickOnDrawerSettle();
  expect(impactAsync).toHaveBeenCalledTimes(1);
  expect(impactAsync).toHaveBeenCalledWith("light");
});

test("a rejected haptic promise is swallowed, never thrown", async () => {
  impactAsync.mockRejectedValueOnce(new Error("no haptics on this device"));
  expect(() => tickOnDrawerSettle()).not.toThrow();
  // Let the rejection settle; the wrapper's catch must absorb it.
  await Promise.resolve();
  await Promise.resolve();
});

test("a synchronous native-module failure is swallowed", () => {
  impactAsync.mockImplementationOnce(() => {
    throw new Error("native module absent");
  });
  expect(() => tickOnDrawerSettle()).not.toThrow();
});
