import { newNotePath } from "../src/notes/newNotePath";

describe("newNotePath", () => {
  it("uses Untitled.md when free", () => {
    expect(newNotePath([])).toBe("Untitled.md");
    expect(newNotePath(["notes/a.md"])).toBe("Untitled.md");
  });

  it("never shadows an existing note", () => {
    expect(newNotePath(["Untitled.md"])).toBe("Untitled 2.md");
    expect(newNotePath(["Untitled.md", "Untitled 2.md", "Untitled 3.md"])).toBe("Untitled 4.md");
  });
});
