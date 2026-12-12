/** Where the viewer is: which story, and which of its slides. */
export interface StoryPosition {
  story: number;
  slide: number;
}

/**
 * Where the open slide is now. A refresh can remove the story (null: the
 * viewer closes) or some of its slides (the last one left is shown).
 */
export function positionOf(
  stories: readonly { key: string; slides: readonly unknown[] }[],
  open: { key: string; slide: number } | null,
): StoryPosition | null {
  const story = stories.findIndex((s) => s.key === open?.key);
  const last = (stories[story]?.slides.length ?? 0) - 1;
  return open && last >= 0 ? { story, slide: Math.min(open.slide, last) } : null;
}

/**
 * The position one slide forward or back. Going past a story's last slide
 * opens the next story; past the last story is null (close). Going back from
 * a first slide opens the previous story from its start, and the very first
 * slide stays put.
 */
export function step(
  slides: readonly number[],
  at: StoryPosition,
  by: 1 | -1,
): StoryPosition | null {
  const slide = at.slide + by;
  if (slide >= 0 && slide < (slides[at.story] ?? 0)) return { story: at.story, slide };
  return jump(slides, at, by);
}

/** The start of the next or previous story; null past the last one. */
export function jump(
  slides: readonly number[],
  at: StoryPosition,
  by: 1 | -1,
): StoryPosition | null {
  const story = at.story + by;
  if (story >= slides.length) return null;
  return { story: Math.max(0, story), slide: 0 };
}

export type StoryGesture = "back" | "next" | "previousStory" | "nextStory" | null;

const SWIPE_PX = 48;
const TAP_PX = 10;
/** Pressing longer than this is a hold: it only paused the story. */
const TAP_MS = 350;

/**
 * What a finished press means: a sideways swipe changes story, a tap on the
 * left third goes back and anywhere else goes on, and a long press or a
 * vertical drag (scrolling) does nothing.
 */
export function gestureOf(p: {
  dx: number;
  dy: number;
  ms: number;
  /** Where it started, 0 (left edge) to 1. */
  at: number;
}): StoryGesture {
  if (Math.abs(p.dx) >= SWIPE_PX && Math.abs(p.dx) > Math.abs(p.dy) * 1.5)
    return p.dx < 0 ? "nextStory" : "previousStory";
  if (p.ms > TAP_MS || Math.abs(p.dx) > TAP_PX || Math.abs(p.dy) > TAP_PX) return null;
  return p.at < 1 / 3 ? "back" : "next";
}
