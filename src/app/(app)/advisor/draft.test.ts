import { describe, expect, it } from "vitest";
import { clearSentDraft, draftKey, readDraft, saveDraft } from "./draft";

/** A tab's `sessionStorage`. */
function tabStorage() {
  const items = new Map<string, string>();
  return {
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => void items.set(k, v),
    removeItem: (k: string) => void items.delete(k),
    items,
  };
}

describe("the Coach's unsent question", () => {
  it("comes back for the same person and conversation only", () => {
    const storage = tabStorage();
    saveDraft(storage, draftKey("1", 7), "¿Cuánto gasté en marzo?");

    // Another tab switched person; this one reloaded. Back as person 1:
    expect(readDraft(storage, draftKey("1", 7))).toBe("¿Cuánto gasté en marzo?");
    // Someone else, or another conversation, never sees it.
    expect(readDraft(storage, draftKey("2", 7))).toBe("");
    expect(readDraft(storage, draftKey("1", 8))).toBe("");
    expect(readDraft(storage, draftKey("1", null))).toBe("");
  });

  it("isn't kept on a page about no one", () => {
    const storage = tabStorage();
    expect(draftKey(null, 7)).toBeNull();
    saveDraft(storage, draftKey(null, 7), "hola");
    expect(storage.items.size).toBe(0);
  });

  it("is forgotten once sent, unless the person typed another since", () => {
    const storage = tabStorage();
    const key = draftKey("1", null);
    saveDraft(storage, key, "first question ");
    clearSentDraft(storage, key, "first question");
    expect(readDraft(storage, key)).toBe("");

    saveDraft(storage, key, "next question");
    clearSentDraft(storage, key, "first question");
    expect(readDraft(storage, key)).toBe("next question");

    // Emptied by hand: removed, not stored blank.
    saveDraft(storage, key, "  ");
    expect(storage.items.size).toBe(0);
  });

  it("survives storage that refuses to work", () => {
    const broken = {
      getItem: () => {
        throw new Error("SecurityError");
      },
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
      removeItem: () => {},
    };
    expect(() => saveDraft(broken, "k", "x")).not.toThrow();
    expect(readDraft(broken, "k")).toBe("");
  });
});
