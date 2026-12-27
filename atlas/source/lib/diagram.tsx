import { type LucideIcon, Maximize2 } from "lucide-react";
import type { ReactNode } from "react";
import { type Text, useWords, type Words } from "./text";

/**
 * A small diagram kit: boxes, groups and arrows drawn as SVG with the app's
 * own design tokens, so every diagram follows the light and dark themes. The
 * author places boxes on a grid; text wrapping, elbows and arrowheads are
 * worked out here. The palette below means the same thing in every diagram.
 */
export const TONES = {
  you: "var(--ink-1)",
  server: "var(--brand)",
  data: "var(--series-2)",
  bank: "var(--series-4)",
  ai: "var(--series-5)",
  market: "var(--series-6)",
  safe: "var(--series-7)",
  out: "var(--series-3)",
  plain: "var(--series-8)",
} as const;
export type DiagramTone = keyof typeof TONES;

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
export const box = (x: number, y: number, w: number, h: number): Box => ({ x, y, w, h });

// ---------------------------------------------------------------- text

/** Rough advance width of Inter per character, in em. Errs on the wide side. */
function charWidth(ch: string): number {
  if (/[iljI.,:;'’|!()[\]·]/.test(ch)) return 0.3;
  if (/[ftr\s-]/.test(ch)) return 0.38;
  if (/[mwMW@%]/.test(ch)) return 0.9;
  if (/[A-Z0-9€&]/.test(ch)) return 0.68;
  return 0.57;
}
export const textWidth = (s: string, size: number): number =>
  [...s].reduce((sum, ch) => sum + charWidth(ch), 0) * size;

function wrap(s: string, size: number, max: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of s.split(" ")) {
    const next = line ? `${line} ${word}` : word;
    if (line && textWidth(next, size) > max) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

function Lines({
  lines,
  x,
  y,
  size,
  leading,
  className,
  anchor,
}: {
  lines: readonly string[];
  x: number;
  /** Top of the first line. */
  y: number;
  size: number;
  leading: number;
  className: string;
  anchor?: "middle" | "end";
}) {
  return lines.map((line, i) => (
    <text
      // biome-ignore lint/suspicious/noArrayIndexKey: static lines
      key={i}
      x={x}
      y={y + leading * i + size * 0.95}
      fontSize={size}
      textAnchor={anchor}
      className={className}
    >
      {line}
    </text>
  ));
}

// ---------------------------------------------------------------- frame

export function Diagram({
  id: name,
  w,
  h,
  title,
  desc,
  min = 860,
  children,
}: {
  id: string;
  w: number;
  h: number;
  title: Text;
  /** What the drawing shows, in full sentences: for screen readers, and as its caption. */
  desc: Text;
  /** Narrower than this, the drawing scrolls sideways instead of shrinking. */
  min?: number;
  children: ReactNode;
}) {
  const t = useWords();
  // Its own namespace: a section may well have the same name.
  const id = `figure-${name}`;
  return (
    <figure className="atlas-figure" id={id} data-diagram="">
      <div className="flex items-center justify-between gap-3 px-5 pt-4">
        <p className="text-headline text-ink-1">{t(title)}</p>
        <button
          type="button"
          data-expand=""
          className="atlas-icon-button"
          aria-label={`${t({ en: "Enlarge", es: "Ampliar" })}: ${t(title)}`}
        >
          <Maximize2 aria-hidden className="size-4" />
        </button>
      </div>
      <section
        className="atlas-figure-scroll"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a scroll area needs keyboard focus
        tabIndex={0}
        aria-label={t(title)}
      >
        <svg
          viewBox={`0 0 ${w} ${h}`}
          role="img"
          aria-labelledby={`${id}-t`}
          aria-describedby={`${id}-d`}
          className="atlas-svg"
          style={{ minWidth: min }}
        >
          <title id={`${id}-t`}>{t(title)}</title>
          {children}
        </svg>
      </section>
      <figcaption id={`${id}-d`} className="px-5 pb-4 text-callout text-ink-2">
        {t(desc)}
      </figcaption>
    </figure>
  );
}

// ---------------------------------------------------------------- shapes

export function Group({
  at,
  label,
  tone = "plain",
  dashed,
  below,
}: {
  at: Box;
  label: Words;
  tone?: DiagramTone;
  dashed?: boolean;
  /** Puts the label at the foot, clear of arrows that arrive from above. */
  below?: boolean;
}) {
  const t = useWords();
  return (
    <g style={{ color: TONES[tone] }}>
      <rect
        {...rect(at)}
        rx={20}
        className="d-group"
        strokeDasharray={dashed ? "5 6" : undefined}
      />
      <Lines
        lines={[t(label)]}
        x={at.x + 18}
        y={below ? at.y + at.h - 26 : at.y + 13}
        size={13}
        leading={16}
        className="d-group-label"
      />
    </g>
  );
}

const rect = ({ x, y, w, h }: Box) => ({ x, y, width: w, height: h });

export function Node({
  at,
  title,
  sub,
  icon: Icon,
  tone = "plain",
  soft,
  center,
  target,
}: {
  at: Box;
  title: Words;
  sub?: Words;
  icon?: LucideIcon;
  tone?: DiagramTone;
  /** A quieter box, for supporting detail. */
  soft?: boolean;
  center?: boolean;
  /** Makes the box a button that opens the card with this id. */
  target?: string;
}) {
  const t = useWords();
  const pad = 14;
  const iconRoom = Icon ? 38 : 0;
  const room = at.w - pad * 2 - iconRoom;
  const titles = wrap(t(title), 14.5, room);
  const subs = sub ? wrap(t(sub), 12.5, room) : [];
  const height = titles.length * 19 + (subs.length ? 3 + subs.length * 16.5 : 0);
  const top = at.y + (at.h - height) / 2;
  const x = center ? at.x + at.w / 2 : at.x + pad + iconRoom;
  const anchor = center ? "middle" : undefined;
  const shape = (
    <g style={{ color: TONES[tone] }} className={soft ? "d-node d-soft" : "d-node"}>
      <rect {...rect(at)} rx={14} className="d-base" />
      <rect {...rect(at)} rx={14} className="d-tint" />
      {Icon ? (
        <Icon x={at.x + pad} y={at.y + at.h / 2 - 13} width={26} height={26} strokeWidth={1.7} />
      ) : null}
      <Lines
        lines={titles}
        x={x}
        y={top}
        size={14.5}
        leading={19}
        className="d-title"
        anchor={anchor}
      />
      <Lines
        lines={subs}
        x={x}
        y={top + titles.length * 19 + 3}
        size={12.5}
        leading={16.5}
        className="d-sub"
        anchor={anchor}
      />
    </g>
  );
  if (!target) return shape;
  return (
    <a href={`#${target}`} data-board={target} className="d-link" aria-label={t(title)}>
      {shape}
    </a>
  );
}

/** A free line of text on the canvas. */
export function Label({
  x,
  y,
  children,
  strong,
  anchor,
  size = 12.5,
  room = 240,
}: {
  x: number;
  y: number;
  children: Words;
  strong?: boolean;
  anchor?: "middle" | "end";
  size?: number;
  room?: number;
}) {
  const t = useWords();
  return (
    <Lines
      lines={wrap(t(children), size, room)}
      x={x}
      y={y}
      size={size}
      leading={size * 1.32}
      className={strong ? "d-title" : "d-sub"}
      anchor={anchor}
    />
  );
}

// ---------------------------------------------------------------- arrows

type Pt = readonly [number, number];
type Side = "l" | "r" | "t" | "b";

function port(b: Box, side: Side, shift: number): Pt {
  switch (side) {
    case "l":
      return [b.x, b.y + b.h / 2 + shift];
    case "r":
      return [b.x + b.w, b.y + b.h / 2 + shift];
    case "t":
      return [b.x + b.w / 2 + shift, b.y];
    case "b":
      return [b.x + b.w / 2 + shift, b.y + b.h];
  }
}

const horizontal = (s: Side) => s === "l" || s === "r";

/** The corners of an elbow from one side of a box to a side of another. */
function route(a: Pt, sa: Side, b: Pt, sb: Side, at?: number): Pt[] {
  if (horizontal(sa) && horizontal(sb)) {
    if (Math.abs(a[1] - b[1]) < 1) return [a, b];
    const x = at ?? (a[0] + b[0]) / 2;
    return [a, [x, a[1]], [x, b[1]], b];
  }
  if (!horizontal(sa) && !horizontal(sb)) {
    if (Math.abs(a[0] - b[0]) < 1) return [a, b];
    const y = at ?? (a[1] + b[1]) / 2;
    return [a, [a[0], y], [b[0], y], b];
  }
  return horizontal(sa) ? [a, [b[0], a[1]], b] : [a, [a[0], b[1]], b];
}

const dist = (p: Pt, q: Pt) => Math.hypot(q[0] - p[0], q[1] - p[1]);
/** The point `d` away from `p`, toward `q`. */
const toward = (p: Pt, q: Pt, d: number): Pt => {
  const len = dist(p, q) || 1;
  return [p[0] + ((q[0] - p[0]) / len) * d, p[1] + ((q[1] - p[1]) / len) * d];
};
const n = (v: number) => Math.round(v * 10) / 10;
const pt = (p: Pt) => `${n(p[0])},${n(p[1])}`;

function rounded(points: readonly Pt[], radius = 12): string {
  let d = `M${pt(points[0] as Pt)}`;
  for (let i = 1; i < points.length - 1; i++) {
    const [prev, here, next] = [points[i - 1] as Pt, points[i] as Pt, points[i + 1] as Pt];
    const r = Math.min(radius, dist(prev, here) / 2, dist(here, next) / 2);
    d += ` L${pt(toward(here, prev, r))} Q${pt(here)} ${pt(toward(here, next, r))}`;
  }
  return `${d} L${pt(points[points.length - 1] as Pt)}`;
}

function Head({ tip, from }: { tip: Pt; from: Pt }) {
  const back = toward(tip, from, 9);
  const [dx, dy] = [(tip[0] - back[0]) / 9, (tip[1] - back[1]) / 9];
  const side = (k: number): Pt => [back[0] - dy * k, back[1] + dx * k];
  return <path d={`M${pt(tip)} L${pt(side(4.6))} L${pt(side(-4.6))} Z`} className="d-head" />;
}

export function Edge({
  a,
  b,
  sides,
  label,
  tone = "plain",
  dashed,
  flow,
  both,
  shift = 0,
  shiftB = shift,
  at,
  labelAt = 0.5,
  labelRoom = 130,
  labelLast,
}: {
  a: Box;
  b: Box;
  /** Which sides it leaves and enters, e.g. "rl" or "bt". */
  sides: `${Side}${Side}`;
  label?: Words;
  tone?: DiagramTone;
  dashed?: boolean;
  /** Dots that travel along the line, for the path that matters most. */
  flow?: boolean;
  both?: boolean;
  /** Moves the ends along their sides, to keep parallel arrows apart. */
  shift?: number;
  shiftB?: number;
  /** Where the middle stretch of an elbow runs (an x or a y). */
  at?: number;
  /** How far along its longest stretch the label sits, 0 to 1. */
  labelAt?: number;
  labelRoom?: number;
  /** Puts the label on the last stretch instead of the longest. */
  labelLast?: boolean;
}) {
  const t = useWords();
  const [sa, sb] = [sides[0] as Side, sides[1] as Side];
  const points = route(port(a, sa, shift), sa, port(b, sb, shiftB), sb, at);
  const last = points.length - 1;
  const [start, end] = [points[0] as Pt, points[last] as Pt];
  const [second, beforeEnd] = [points[1] as Pt, points[last - 1] as Pt];
  const line = [...points];
  line[last] = toward(end, beforeEnd, 7);
  if (both) line[0] = toward(start, second, 7);
  const d = rounded(line);

  let longest = labelLast ? last - 1 : 0;
  for (let i = 1; i < last && !labelLast; i++) {
    const len = dist(points[i] as Pt, points[i + 1] as Pt);
    if (len > dist(points[longest] as Pt, points[longest + 1] as Pt)) longest = i;
  }
  const [p, q] = [points[longest] as Pt, points[longest + 1] as Pt];
  const mid: Pt = [p[0] + (q[0] - p[0]) * labelAt, p[1] + (q[1] - p[1]) * labelAt];
  return (
    <g style={{ color: TONES[tone] }}>
      <path d={d} className="d-edge" strokeDasharray={dashed ? "5 5" : undefined} />
      {flow ? <path d={d} className="d-flow" /> : null}
      <Head tip={end} from={beforeEnd} />
      {both ? <Head tip={start} from={second} /> : null}
      {label ? <EdgeLabel at={mid} lines={wrap(t(label), 12, labelRoom)} /> : null}
    </g>
  );
}

function EdgeLabel({ at, lines }: { at: Pt; lines: readonly string[] }) {
  const w = Math.max(...lines.map((l) => textWidth(l, 12))) + 12;
  const h = lines.length * 15 + 6;
  return (
    <>
      <rect
        x={at[0] - w / 2}
        y={at[1] - h / 2}
        width={w}
        height={h}
        rx={6}
        className="d-label-bg"
      />
      <Lines
        lines={lines}
        x={at[0]}
        y={at[1] - h / 2 + 4}
        size={12}
        leading={15}
        className="d-label"
        anchor="middle"
      />
    </>
  );
}

// ---------------------------------------------------------------- sequences

export interface Actor {
  id: string;
  name: Words;
  tone: DiagramTone;
}
export type Message =
  | { from: string; to: string; text: Words; back?: boolean }
  /** Work that stays inside one participant. */
  | { on: string; text: Words };

const ACTOR_W = 148;
const ROW = 56;

/** Who talks to whom, top to bottom. */
export function Sequence({
  id,
  title,
  desc,
  actors,
  messages,
  w = 1040,
}: {
  id: string;
  title: Text;
  desc: Text;
  actors: readonly Actor[];
  messages: readonly Message[];
  w?: number;
}) {
  const t = useWords();
  const gap = (w - 48 - ACTOR_W) / (actors.length - 1);
  const cx = (i: number) => 24 + ACTOR_W / 2 + gap * i;
  const index = (key: string) => {
    const i = actors.findIndex((a) => a.id === key);
    if (i < 0) throw new Error(`${id}: no participant called "${key}"`);
    return i;
  };
  const top = 78;
  const h = top + messages.length * ROW + 34;
  return (
    <Diagram id={id} w={w} h={h} title={title} desc={desc}>
      {actors.map((a, i) => (
        <g key={a.id} style={{ color: TONES[a.tone] }}>
          <line x1={cx(i)} x2={cx(i)} y1={58} y2={h - 14} className="d-life" />
          <Node
            at={box(cx(i) - ACTOR_W / 2, 14, ACTOR_W, 46)}
            title={a.name}
            tone={a.tone}
            center
          />
        </g>
      ))}
      {messages.map((m, row) => {
        const y = top + row * ROW + 30;
        if ("on" in m) {
          const x = cx(index(m.on));
          const lines = wrap(t(m.text), 12.5, gap * 1.35);
          const bw = Math.max(...lines.map((l) => textWidth(l, 12.5))) + 26;
          const left = Math.min(Math.max(x - bw / 2, 6), w - bw - 6);
          const bh = lines.length * 16 + 12;
          const tone = actors[index(m.on)]?.tone ?? "plain";
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: static rows
            <g key={row} style={{ color: TONES[tone] }}>
              <rect x={left} y={y - bh / 2 - 6} width={bw} height={bh} rx={9} className="d-base" />
              <rect x={left} y={y - bh / 2 - 6} width={bw} height={bh} rx={9} className="d-tint" />
              <Lines
                lines={lines}
                x={left + bw / 2}
                y={y - bh / 2}
                size={12.5}
                leading={16}
                className="d-label"
                anchor="middle"
              />
            </g>
          );
        }
        const [i, j] = [index(m.from), index(m.to)];
        const [x1, x2] = [cx(i), cx(j)];
        const dir = x2 > x1 ? 1 : -1;
        const tone = actors[m.back ? i : j]?.tone ?? "plain";
        const lines = wrap(t(m.text), 12.5, Math.abs(x2 - x1) - 24);
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: static rows
          <g key={row} style={{ color: TONES[tone] }}>
            <path
              d={`M${n(x1 + dir * 4)},${y} L${n(x2 - dir * 10)},${y}`}
              className="d-edge"
              strokeDasharray={m.back ? "5 5" : undefined}
            />
            <Head tip={[x2 - dir * 3, y]} from={[x1, y]} />
            <Lines
              lines={lines}
              x={(x1 + x2) / 2}
              y={y - 5 - lines.length * 15}
              size={12.5}
              leading={15}
              className="d-label d-halo"
              anchor="middle"
            />
          </g>
        );
      })}
    </Diagram>
  );
}
