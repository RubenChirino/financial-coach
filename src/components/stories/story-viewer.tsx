"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { ArrowRight, ChevronLeft, ChevronRight, Pause, Play, X } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import {
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { HubId } from "@/components/shell/hubs";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { RememberOpener, useReturnFocus } from "@/components/ui/return-focus";
import { cn } from "@/lib/utils";
import { gestureOf, jump, type StoryPosition, step } from "./nav";

export interface StorySlide {
  key: string;
  /** Rendered on the server. */
  content: ReactNode;
}

export interface Story {
  key: string;
  title: string;
  /** Whose tide it is drawn on. */
  hub: HubId;
  icon: ReactNode;
  slides: readonly StorySlide[];
  action?: { href: string; label: string };
  dismissible?: boolean;
}

const SLIDE_MS = 6_000;

/**
 * Stories full screen, one slide at a time. Slides advance on their own after
 * six seconds and wait while pressed, hovered, focused or paused; with motion
 * reduced they never advance alone. Tap the sides, swipe, use the arrow keys
 * or the buttons to move, Space to pause, Escape to close.
 */
export function StoryViewer({
  stories,
  at,
  onMove,
  onDismiss,
}: {
  stories: readonly Story[];
  /** Null while closed. */
  at: StoryPosition | null;
  onMove: (to: StoryPosition | null) => void;
  onDismiss: (key: string) => void;
}) {
  // The tiles are plain buttons, not Radix triggers: the focus goes back by hand.
  const { opener, onCloseAutoFocus } = useReturnFocus();
  return (
    <Dialog.Root open={at !== null} onOpenChange={(open) => !open && onMove(null)}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-scrim data-[state=open]:animate-fade-in data-[state=closed]:animate-fade-out" />
        {at ? (
          <Player
            stories={stories}
            at={at}
            onMove={onMove}
            onDismiss={onDismiss}
            opener={opener}
            onCloseAutoFocus={onCloseAutoFocus}
          />
        ) : null}
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** The prefs script keeps this current, also when the OS setting changes. */
const motionReduced = () => document.documentElement.dataset.motion === "reduce";

/** Beside the card on a wide screen; on a phone, only for the keyboard and screen readers. */
const NAV = "max-md:not-focus-visible:sr-only max-md:fixed max-md:z-10";

function Player({
  stories,
  at,
  onMove,
  onDismiss,
  opener,
  onCloseAutoFocus,
}: {
  stories: readonly Story[];
  at: StoryPosition;
  onMove: (to: StoryPosition | null) => void;
  onDismiss: (key: string) => void;
  opener: RefObject<HTMLElement | null>;
  onCloseAutoFocus: (e: Event) => void;
}) {
  const t = useTranslations("stories");
  const content = useRef<HTMLDivElement>(null);
  const [paused, setPaused] = useState(false);
  const [held, setHeld] = useState(false);
  const [over, setOver] = useState(false);
  const [focused, setFocused] = useState(false);
  // The finger that started the gesture: a second one can't take it over.
  const press = useRef<{ id: number; x: number; y: number; time: number; at: number } | null>(null);
  const scroller = useRef<HTMLElement>(null);

  const story = stories[at.story];
  const slide = story?.slides[at.slide];
  // A new slide starts at its top, not where the last one was scrolled to.
  const slideId = story && slide ? `${story.key}:${slide.key}` : "";
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs on each new slide
  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollTop = 0;
  }, [slideId]);
  if (!story || !slide) return null;

  // Safe to read while rendering: the viewer only renders after a click.
  const still = motionReduced();
  const waiting = paused || held || over || focused;
  const counts = stories.map((s) => s.slides.length);
  const go = (by: 1 | -1) => onMove(step(counts, at, by));

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "ArrowRight") go(1);
    else if (e.key === "ArrowLeft") go(-1);
    else if (e.key === " " && !(e.target as HTMLElement).closest("a, button, summary"))
      setPaused((p) => !p);
    else return;
    e.preventDefault();
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest("a, button, details")) return;
    if (press.current) return;
    const box = e.currentTarget.getBoundingClientRect();
    press.current = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      time: e.timeStamp,
      at: (e.clientX - box.left) / box.width,
    };
    setHeld(true);
  };
  const release = (e: PointerEvent) => {
    if (press.current?.id !== e.pointerId) return;
    press.current = null;
    setHeld(false);
  };
  const onPointerUp = (e: PointerEvent) => {
    const p = press.current;
    if (!p || p.id !== e.pointerId) return;
    release(e);
    const gesture = gestureOf({
      dx: e.clientX - p.x,
      dy: e.clientY - p.y,
      ms: e.timeStamp - p.time,
      at: p.at,
    });
    if (gesture === "next") go(1);
    else if (gesture === "back") go(-1);
    else if (gesture) onMove(jump(counts, at, gesture === "nextStory" ? 1 : -1));
  };

  return (
    <Dialog.Content
      ref={content}
      aria-describedby={undefined}
      onCloseAutoFocus={onCloseAutoFocus}
      onOpenAutoFocus={(e) => {
        // On the panel, not its first button: a focused button pauses the story.
        e.preventDefault();
        content.current?.focus();
      }}
      onKeyDown={onKeyDown}
      // On the whole panel: Previous and Next are outside the card.
      onFocus={(e) =>
        setFocused(e.target !== content.current && e.target.matches(":focus-visible"))
      }
      onBlur={() => setFocused(false)}
      // The panel fills the screen, so the dark area around the card is part of it.
      onClick={(e) => e.target === e.currentTarget && onMove(null)}
      className="fixed inset-0 z-50 flex items-center justify-center gap-4 outline-none data-[state=open]:animate-dialog-in data-[state=closed]:animate-dialog-out"
    >
      <RememberOpener opener={opener} />
      <IconButton label={t("previous")} onClick={() => go(-1)} className={cn(NAV, "max-md:left-2")}>
        <ChevronLeft aria-hidden />
      </IconButton>
      <div
        data-hub={story.hub}
        onPointerEnter={(e) => e.pointerType === "mouse" && setOver(true)}
        onPointerLeave={() => setOver(false)}
        className="relative isolate flex h-dvh w-full flex-col overflow-hidden bg-abyss pt-[max(env(safe-area-inset-top),0.75rem)] pb-[max(env(safe-area-inset-bottom),1rem)] text-ink-1 md:h-[min(46rem,calc(100dvh-4rem))] md:w-[26rem] md:rounded-group md:border md:border-stroke md:shadow-float"
      >
        <div aria-hidden className="absolute inset-0 -z-10 bg-tide" />
        <div aria-hidden className="flex gap-1 px-4">
          {story.slides.map((s, i) => (
            <span key={s.key} className="h-1 flex-1 overflow-hidden rounded-full bg-glass-3">
              {i > at.slide ? null : (
                <span
                  // A new key per slide restarts the bar.
                  key={`${story.key}:${at.slide}`}
                  className="block h-full origin-left rounded-full bg-ink-1"
                  style={
                    i === at.slide && !still
                      ? {
                          animation: `fc-progress ${SLIDE_MS}ms linear both`,
                          animationPlayState: waiting ? "paused" : "running",
                        }
                      : undefined
                  }
                  // Turning reduced motion on mid-slide ends the animation at once:
                  // that isn't the six seconds passing.
                  onAnimationEnd={
                    i === at.slide ? () => (motionReduced() ? setPaused(true) : go(1)) : undefined
                  }
                />
              )}
            </span>
          ))}
        </div>
        <header className="flex items-center gap-3 px-4 pt-3">
          {story.icon}
          <Dialog.Title className="min-w-0 flex-1 truncate text-callout font-semibold">
            {story.title}
          </Dialog.Title>
          {still ? null : (
            <IconButton
              label={paused ? t("play") : t("pause")}
              variant="plain"
              size="sm"
              onClick={() => setPaused(!paused)}
            >
              {paused ? <Play aria-hidden /> : <Pause aria-hidden />}
            </IconButton>
          )}
          <Dialog.Close asChild>
            <IconButton label={t("close")} variant="plain" size="sm">
              <X aria-hidden />
            </IconButton>
          </Dialog.Close>
        </header>
        {/* Keys and buttons do the same as these presses. */}
        <section
          ref={scroller}
          aria-roledescription={t("slide")}
          aria-label={t("position", { n: at.slide + 1, total: story.slides.length })}
          aria-live={waiting || still ? "polite" : "off"}
          onPointerDown={onPointerDown}
          onPointerUp={onPointerUp}
          onPointerCancel={release}
          onPointerLeave={release}
          className="flex min-h-0 flex-1 touch-pan-y flex-col overflow-y-auto overscroll-contain px-5 py-6 select-none"
        >
          <div key={`${story.key}:${slide.key}`} className="my-auto animate-rise">
            {slide.content}
          </div>
        </section>
        {story.action || story.dismissible ? (
          <footer className="flex gap-2 px-4 pt-2">
            {story.action ? (
              <Button asChild className="flex-1">
                <Link href={story.action.href}>
                  {story.action.label}
                  <ArrowRight aria-hidden />
                </Link>
              </Button>
            ) : null}
            {story.dismissible ? (
              <Button variant="glass" onClick={() => onDismiss(story.key)}>
                {t("dismiss")}
              </Button>
            ) : null}
          </footer>
        ) : null}
      </div>
      <IconButton label={t("next")} onClick={() => go(1)} className={cn(NAV, "max-md:right-2")}>
        <ChevronRight aria-hidden />
      </IconButton>
    </Dialog.Content>
  );
}
