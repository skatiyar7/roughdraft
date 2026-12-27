import { afterEach, describe, expect, it } from "vitest";
import {
  AUTHOR_STORAGE_KEY,
  currentUserAuthorId,
  normalizeAuthorId,
} from "./author";
import { createCriticChange, createCriticComment } from "./critic-markup";

afterEach(() => {
  delete window.__roughdraftAuthor;
  window.localStorage.removeItem(AUTHOR_STORAGE_KEY);
});

describe("normalizeAuthorId", () => {
  it("falls back to user for missing, empty, or reserved labels", () => {
    expect(normalizeAuthorId(undefined)).toBe("user");
    expect(normalizeAuthorId("   ")).toBe("user");
    expect(normalizeAuthorId("ai")).toBe("user");
  });

  it("strips characters that would break attributes or YAML", () => {
    expect(normalizeAuthorId('  Ada "L" {x}: Lovelace  ')).toBe(
      "Ada L x Lovelace",
    );
    expect(normalizeAuthorId("ada.l@example-co")).toBe("ada.l@example-co");
  });
});

describe("currentUserAuthorId", () => {
  it("defaults to user", () => {
    expect(currentUserAuthorId()).toBe("user");
  });

  it("prefers the host-provided label over localStorage", () => {
    window.localStorage.setItem(AUTHOR_STORAGE_KEY, "Stored Name");
    expect(currentUserAuthorId()).toBe("Stored Name");
    window.__roughdraftAuthor = "Host Name";
    expect(currentUserAuthorId()).toBe("Host Name");
  });
});

describe("new review feedback", () => {
  it("is attributed to the configured author", () => {
    window.__roughdraftAuthor = "Ada";
    expect(createCriticComment().authorId).toBe("Ada");
    expect(createCriticChange("addition").authorId).toBe("Ada");
  });

  it("keeps AI feedback and explicit authors untouched", () => {
    window.__roughdraftAuthor = "Ada";
    expect(createCriticComment({ authorType: "ai" }).authorId).toBeNull();
    expect(createCriticComment({ authorId: "Grace" }).authorId).toBe("Grace");
  });
});
