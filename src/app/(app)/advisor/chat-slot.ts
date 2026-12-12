/**
 * Which mount of the Coach chat the page shows. The chat remounts when the
 * page moves to another conversation, so it never shows one conversation's
 * state under another. It stays mounted when the page only catches up with
 * the conversation its own first reply created: a remount then would drop a
 * follow-up the user is already typing.
 */
export interface ChatSlot {
  /** The page's active conversation this slot was last reconciled with. */
  activeId: number | null;
  /** The conversation this mount created with its first reply, if any. */
  adoptedId: number | null;
  /** React key, and `useChat` id, of this mount. */
  key: string;
  /** Mounts so far, so going back to the same conversation still remounts. */
  generation: number;
}

export function initialChatSlot(activeId: number | null): ChatSlot {
  return { activeId, adoptedId: null, key: `${activeId ?? "new"}:0`, generation: 0 };
}

/**
 * Records the conversation the first reply of mount `key` created. A reply
 * from a mount that was already replaced (New conversation mid-stream) is
 * ignored, so it can't claim the fresh mount.
 */
export function adoptConversation(slot: ChatSlot, key: string, id: number): ChatSlot {
  if (slot.key !== key || slot.adoptedId === id) return slot;
  return { ...slot, adoptedId: id };
}

/**
 * A fresh, empty mount for "New conversation". Explicit, because until the
 * page catches up with the conversation this mount created it still reports
 * no active conversation, the same as `c=new`, and `nextChatSlot` alone would
 * keep the old transcript.
 */
export function resetChatSlot(slot: ChatSlot): ChatSlot {
  const generation = slot.generation + 1;
  return { activeId: null, adoptedId: null, key: `new:${generation}`, generation };
}

/** The slot for the page's current active conversation; the same object if nothing changed. */
export function nextChatSlot(slot: ChatSlot, activeId: number | null): ChatSlot {
  if (activeId === slot.activeId) return slot;
  if (activeId != null && activeId === slot.adoptedId) return { ...slot, activeId };
  const generation = slot.generation + 1;
  return { activeId, adoptedId: null, key: `${activeId ?? "new"}:${generation}`, generation };
}
