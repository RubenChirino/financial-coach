import { describe, expect, it } from "vitest";
import { adoptConversation, initialChatSlot, nextChatSlot, resetChatSlot } from "./chat-slot";

describe("chat slot", () => {
  it("keeps the same mount while the page's conversation doesn't change", () => {
    const slot = initialChatSlot(7);
    expect(nextChatSlot(slot, 7)).toBe(slot);
  });

  it("keeps the new chat mounted when the page catches up with the conversation it created", () => {
    // The first reply names conversation 12; the refresh that follows makes it
    // the page's active one. A draft typed meanwhile lives in this mount.
    const fresh = initialChatSlot(null);
    const adopted = adoptConversation(fresh, fresh.key, 12);
    const refreshed = nextChatSlot(adopted, 12);
    expect(refreshed.key).toBe(fresh.key);
    expect(refreshed.activeId).toBe(12);
  });

  it("remounts for New conversation after a failed first reply, once the page has caught up", () => {
    // The reply failed after naming conversation 12. The refresh still runs,
    // keeps this mount (and its error), and lets `c=new` change the slot.
    const failed = nextChatSlot(adoptConversation(initialChatSlot(null), "new:0", 12), 12);
    expect(failed.key).toBe("new:0");
    expect(nextChatSlot(failed, null).key).not.toBe(failed.key);
  });

  it("remounts when the page moves to another conversation", () => {
    const slot = initialChatSlot(3);
    const next = nextChatSlot(slot, 5);
    expect(next.key).not.toBe(slot.key);
    expect(next.activeId).toBe(5);
  });

  it("remounts for a new conversation after one was created", () => {
    const created = nextChatSlot(adoptConversation(initialChatSlot(null), "new:0", 12), 12);
    const fresh = nextChatSlot(created, null);
    expect(fresh.key).not.toBe(created.key);
    expect(fresh.activeId).toBeNull();
  });

  it("forgets the created conversation once it remounts, so returning to it remounts too", () => {
    const created = nextChatSlot(adoptConversation(initialChatSlot(null), "new:0", 12), 12);
    const other = nextChatSlot(created, 4);
    expect(other.adoptedId).toBeNull();
    const back = nextChatSlot(other, 12);
    expect(back.key).not.toBe(other.key);
  });

  it("remounts when an existing conversation is reopened by a different id than it created", () => {
    const adopted = adoptConversation(initialChatSlot(null), "new:0", 12);
    expect(nextChatSlot(adopted, 9).key).not.toBe(adopted.key);
  });

  it("resets for New conversation before the page has caught up with the created one", () => {
    // Mid-stream (or while the refresh is pending) the page still reports no
    // active conversation, the same as `c=new`, so only the reset remounts.
    const adopted = adoptConversation(initialChatSlot(null), "new:0", 12);
    expect(nextChatSlot(adopted, null)).toBe(adopted);
    const reset = resetChatSlot(adopted, null);
    expect(reset.key).not.toBe(adopted.key);
    expect(reset.adoptedId).toBeNull();
    // The page then arrives at `c=new`: same mount.
    expect(nextChatSlot(reset, null)).toBe(reset);
  });

  it("ignores a reply from a mount that was already replaced", () => {
    const reset = resetChatSlot(initialChatSlot(null), null);
    expect(adoptConversation(reset, "new:0", 12)).toBe(reset);
    // So a late refresh onto 12 remounts instead of showing it in the fresh chat.
    expect(nextChatSlot(reset, 12).key).not.toBe(reset.key);
  });

  it("leaves an active conversation to the navigation instead of resetting early", () => {
    // Reconciled against the page's conversation 7, an early reset would just
    // remount on 7, where a question could still be sent before `c=new` lands.
    const slot = initialChatSlot(7);
    expect(resetChatSlot(slot, 7)).toBe(slot);
    expect(nextChatSlot(slot, null).key).not.toBe(slot.key);
  });
});
