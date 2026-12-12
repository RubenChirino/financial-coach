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

/** Records the conversation the first reply of this mount created. */
export function adoptConversation(slot: ChatSlot, id: number): ChatSlot {
  return slot.adoptedId === id ? slot : { ...slot, adoptedId: id };
}

/** The slot for the page's current active conversation; the same object if nothing changed. */
export function nextChatSlot(slot: ChatSlot, activeId: number | null): ChatSlot {
  if (activeId === slot.activeId) return slot;
  if (activeId != null && activeId === slot.adoptedId) return { ...slot, activeId };
  const generation = slot.generation + 1;
  return { activeId, adoptedId: null, key: `${activeId ?? "new"}:${generation}`, generation };
}
