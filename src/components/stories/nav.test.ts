import { describe, expect, it } from "vitest";
import { gestureOf, jump, positionOf, step } from "./nav";

const SLIDES = [3, 1, 1];

describe("step", () => {
  it("moves within a story, then on to the next one, then closes", () => {
    expect(step(SLIDES, { story: 0, slide: 0 }, 1)).toEqual({ story: 0, slide: 1 });
    expect(step(SLIDES, { story: 0, slide: 2 }, 1)).toEqual({ story: 1, slide: 0 });
    expect(step(SLIDES, { story: 2, slide: 0 }, 1)).toBeNull();
  });

  it("goes back, and stays on the very first slide", () => {
    expect(step(SLIDES, { story: 0, slide: 2 }, -1)).toEqual({ story: 0, slide: 1 });
    expect(step(SLIDES, { story: 1, slide: 0 }, -1)).toEqual({ story: 0, slide: 0 });
    expect(step(SLIDES, { story: 0, slide: 0 }, -1)).toEqual({ story: 0, slide: 0 });
  });

  it("jumps whole stories", () => {
    expect(jump(SLIDES, { story: 0, slide: 1 }, 1)).toEqual({ story: 1, slide: 0 });
    expect(jump(SLIDES, { story: 2, slide: 0 }, 1)).toBeNull();
  });
});

describe("positionOf", () => {
  const recap = (slides: number) => ({ key: "recap", slides: Array(slides).fill("slide") });

  it("follows the open story, and stays on a slide that still exists", () => {
    const goal = { key: "goal", slides: ["slide"] };
    expect(positionOf([goal, recap(6)], { key: "recap", slide: 5 })).toEqual({
      story: 1,
      slide: 5,
    });
    expect(positionOf([recap(5)], { key: "recap", slide: 5 })).toEqual({ story: 0, slide: 4 });
  });

  it("closes when the story is gone or empty", () => {
    expect(positionOf([recap(1)], { key: "goal", slide: 0 })).toBeNull();
    expect(positionOf([recap(0)], { key: "recap", slide: 0 })).toBeNull();
    expect(positionOf([recap(1)], null)).toBeNull();
  });
});

describe("gestureOf", () => {
  const press = (p: Partial<Parameters<typeof gestureOf>[0]>) =>
    gestureOf({ dx: 0, dy: 0, ms: 100, at: 0.5, ...p });

  it("taps back on the left third and on elsewhere", () => {
    expect(press({ at: 0.2 })).toBe("back");
    expect(press({ at: 0.5 })).toBe("next");
  });

  it("changes story on a sideways swipe only", () => {
    expect(press({ dx: -80, ms: 600 })).toBe("nextStory");
    expect(press({ dx: 80, dy: 20 })).toBe("previousStory");
    expect(press({ dx: 60, dy: 90 })).toBeNull(); // scrolling
  });

  it("does nothing after a hold", () => {
    expect(press({ ms: 900 })).toBeNull();
  });
});
