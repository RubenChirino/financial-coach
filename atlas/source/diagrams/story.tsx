import {
  BellRing,
  Compass,
  FileSpreadsheet,
  Landmark,
  ListChecks,
  PencilLine,
  Repeat,
  Sparkles,
  Target,
  TrendingUp,
} from "lucide-react";
import { box, Diagram, type DiagramTone, Edge, Group, Node, TONES } from "../lib/diagram";
import { type Text, useWords } from "../lib/text";

/** What the app does with your money's trail, left to right. */
export function Story() {
  const src = [box(36, 52, 206, 68), box(36, 132, 206, 68), box(36, 212, 206, 68)] as const;
  const list = box(318, 111, 200, 110);
  const mid = [box(594, 52, 200, 68), box(594, 132, 200, 68), box(594, 212, 200, 68)] as const;
  const end = [box(870, 52, 150, 68), box(870, 132, 150, 68), box(870, 212, 150, 68)] as const;
  return (
    <Diagram
      id="story"
      w={1040}
      h={312}
      title={{
        en: "What the app does, start to finish",
        es: "Qué hace la app, de principio a fin",
      }}
      desc={{
        en: "Your transactions come in from three places, become one tidy list, and that list turns into patterns, answers and warnings.",
        es: "Tus movimientos entran por tres sitios, se convierten en una sola lista ordenada, y de esa lista salen patrones, respuestas y avisos.",
      }}
    >
      <Group at={box(20, 14, 238, 280)} label={{ en: "It gathers", es: "Reúne" }} tone="bank" />
      <Group at={box(302, 14, 232, 280)} label={{ en: "It tidies", es: "Ordena" }} tone="server" />
      <Group
        at={box(578, 14, 232, 280)}
        label={{ en: "It understands", es: "Entiende" }}
        tone="data"
      />
      <Group
        at={box(854, 14, 182, 280)}
        label={{ en: "You decide", es: "Tú decides" }}
        tone="safe"
      />
      <Node
        at={src[0]}
        icon={Landmark}
        tone="bank"
        title={{ en: "Your banks", es: "Tus bancos" }}
        sub={{ en: "Read only", es: "Solo lectura" }}
      />
      <Node
        at={src[1]}
        icon={FileSpreadsheet}
        tone="bank"
        title={{ en: "A CSV or Excel file", es: "Un CSV o Excel" }}
      />
      <Node
        at={src[2]}
        icon={PencilLine}
        tone="bank"
        title={{ en: "Typed by you", es: "Escrito por ti" }}
        sub={{ en: "Cash, a house, a loan", es: "Efectivo, casa, préstamo" }}
      />
      <Node
        at={list}
        icon={ListChecks}
        tone="server"
        title={{ en: "One clean list", es: "Una lista limpia" }}
        sub={{
          en: "No duplicates, each in its category",
          es: "Sin duplicados, cada uno en su categoría",
        }}
      />
      <Node
        at={mid[0]}
        icon={Repeat}
        tone="data"
        title={{ en: "Patterns", es: "Patrones" }}
        sub={{ en: "Subscriptions, trips", es: "Suscripciones, viajes" }}
      />
      <Node
        at={mid[1]}
        icon={Target}
        tone="data"
        title={{ en: "Plans", es: "Planes" }}
        sub={{ en: "Budgets, goals, debts", es: "Presupuestos, metas" }}
      />
      <Node
        at={mid[2]}
        icon={TrendingUp}
        tone="data"
        title={{ en: "What's next", es: "Lo que viene" }}
        sub={{ en: "Forecast, investments", es: "Previsión, inversiones" }}
      />
      <Node at={end[0]} icon={Compass} tone="safe" title={{ en: "Home", es: "Inicio" }} />
      <Node at={end[1]} icon={BellRing} tone="safe" title={{ en: "Alerts", es: "Avisos" }} />
      <Node at={end[2]} icon={Sparkles} tone="safe" title={{ en: "The coach", es: "El coach" }} />
      {src.map((s) => (
        <Edge key={s.y} a={s} b={list} sides="rl" tone="bank" flow />
      ))}
      {mid.map((m) => (
        <Edge key={m.y} a={list} b={m} sides="rl" tone="server" flow />
      ))}
      {mid.map((m, i) => (
        <Edge key={m.y} a={m} b={end[i] ?? m} sides="rl" tone="data" flow />
      ))}
    </Diagram>
  );
}

const MEANING: readonly { tone: DiagramTone; text: Text }[] = [
  { tone: "you", text: { en: "You and your browser", es: "Tú y tu navegador" } },
  { tone: "server", text: { en: "The app's server", es: "El servidor de la app" } },
  {
    tone: "data",
    text: {
      en: "Stored data and what's derived from it",
      es: "Datos guardados y lo que se deduce",
    },
  },
  { tone: "bank", text: { en: "Banks and transactions", es: "Bancos y movimientos" } },
  { tone: "ai", text: { en: "Artificial intelligence", es: "Inteligencia artificial" } },
  { tone: "market", text: { en: "Markets and investments", es: "Mercados e inversiones" } },
  {
    tone: "safe",
    text: { en: "Identity, keys and decisions", es: "Identidad, claves y decisiones" },
  },
  { tone: "out", text: { en: "Outside, or stop", es: "Fuera, o alto" } },
  { tone: "plain", text: { en: "Supporting parts", es: "Piezas de apoyo" } },
];

/** The meaning of each colour, the same in every diagram. */
export function ToneLegend() {
  const w = useWords();
  return (
    <ul className="grid list-none grid-cols-1 gap-x-6 gap-y-3 rounded-card glass p-5 sm:grid-cols-2 lg:grid-cols-3">
      {MEANING.map(({ tone, text }) => (
        <li key={tone} className="flex items-center gap-3 text-body text-ink-2">
          <span
            aria-hidden
            className="size-5 shrink-0 rounded-md border"
            style={{
              borderColor: TONES[tone],
              background: `color-mix(in srgb, ${TONES[tone]} 30%, transparent)`,
            }}
          />
          {w(text)}
        </li>
      ))}
    </ul>
  );
}
