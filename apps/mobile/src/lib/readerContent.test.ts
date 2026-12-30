import { describe, expect, it } from "vitest";
import {
  classifyReaderHref,
  prepareReaderContent,
  resolveImageUri,
  resolveNoteTarget,
} from "./readerContent";

const NOTES = [
  "index.md",
  "projects/alpha.md",
  "notes/meeting.md",
  "assets/diagram.png",
];
const VAULT_URI = "file:///data/user/0/app/files/my-vault";

describe("classifyReaderHref", () => {
  it.each([
    "https://example.com/docs",
    "http://example.com/page",
    "HTTPS://EXAMPLE.COM/UPPER",
    "mailto:someone@example.com",
    "MailTo:someone@example.com",
  ])("treats %s as an external link", (href) => {
    expect(classifyReaderHref(href, "index.md", NOTES)).toEqual({
      type: "external",
      url: href,
    });
  });

  it.each([
    "javascript:alert(1)",
    "JavaScript:alert(1)",
    "file:///etc/passwd",
    "FILE:///data/user/0/app/files/secret.txt",
    "data:text/html,<h1>hi</h1>",
    "intent://scan/#Intent;scheme=zxing;end",
    "tel:+123456789",
    "md://open/note",
    "custom-scheme:value",
  ])("ignores unsafe scheme %s", (href) => {
    expect(classifyReaderHref(href, "index.md", NOTES)).toEqual({ type: "ignore" });
  });

  it("resolves wikilinks to notes", () => {
    expect(classifyReaderHref("#wiki:alpha", "index.md", NOTES)).toEqual({
      type: "note",
      path: "projects/alpha.md",
    });
    expect(classifyReaderHref("#wiki:meeting%7CMeeting%20notes", "index.md", NOTES)).toEqual({
      type: "note",
      path: "notes/meeting.md",
    });
    expect(classifyReaderHref("#wiki:missing", "index.md", NOTES)).toEqual({
      type: "unresolved",
      target: "missing",
    });
  });

  it("keeps note resolution and anchors working", () => {
    expect(classifyReaderHref("alpha", "projects/index.md", NOTES)).toEqual({
      type: "note",
      path: "projects/alpha.md",
    });
    expect(classifyReaderHref("#heading", "index.md", NOTES)).toEqual({ type: "ignore" });
    expect(resolveNoteTarget("notes/meeting.md#standup", "index.md", NOTES)).toBe(
      "notes/meeting.md",
    );
  });
});

describe("resolveImageUri", () => {
  it("allows http and https remote images", () => {
    expect(resolveImageUri("https://example.com/a.png", "index.md", VAULT_URI, NOTES)).toBe(
      "https://example.com/a.png",
    );
    expect(resolveImageUri("http://example.com/a.png", "index.md", VAULT_URI, NOTES)).toBe(
      "http://example.com/a.png",
    );
  });

  it.each([
    "file:///etc/passwd",
    "file:///data/user/0/app/files/x.png",
    "data:image/png;base64,AAAA",
    "javascript:alert(1)",
    "content://media/external/images/1",
    "intent://scan/#Intent;scheme=zxing;end",
    "ftp://example.com/a.png",
  ])("rejects disallowed image src %s", (src) => {
    expect(resolveImageUri(src, "index.md", VAULT_URI, NOTES)).toBeNull();
  });

  it("resolves vault-relative asset paths", () => {
    expect(resolveImageUri("assets/diagram.png", "index.md", VAULT_URI, NOTES)).toBe(
      `${VAULT_URI}/assets/diagram.png`,
    );
    expect(resolveImageUri("./assets/diagram.png", "index.md", VAULT_URI, NOTES)).toBe(
      `${VAULT_URI}/assets/diagram.png`,
    );
    expect(
      resolveImageUri("../assets/diagram.png", "projects/alpha.md", VAULT_URI, NOTES),
    ).toBe(`${VAULT_URI}/assets/diagram.png`);
    expect(
      resolveImageUri("assets/my diagram.png", "index.md", VAULT_URI, ["assets/my diagram.png"]),
    ).toBe(`${VAULT_URI}/assets/my%20diagram.png`);
  });

  it("returns null for blank sources", () => {
    expect(resolveImageUri("   ", "index.md", VAULT_URI, NOTES)).toBeNull();
  });
});

describe("prepareReaderContent embeds", () => {
  it("turns image embeds into markdown images resolved by the embed resolver", () => {
    expect(
      prepareReaderContent(
        "![[diagram.png]]",
        (src) => resolveNoteTarget(src, "index.md", NOTES) ?? src,
      ),
    ).toBe("![](<assets/diagram.png>)");
  });

  it("keeps standard markdown images unchanged", () => {
    expect(prepareReaderContent("![alt](assets/diagram.png)")).toBe(
      "![alt](assets/diagram.png)",
    );
  });
});
