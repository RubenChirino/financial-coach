import {
  BellRing,
  BookMarked,
  Brain,
  Calculator,
  ClipboardCheck,
  Clock3,
  Database,
  Eye,
  History,
  Newspaper,
  PenLine,
  Scale,
  Sigma,
} from "lucide-react";
import { bandsOf, sleeveTargets, TIER_SPECS } from "@/lib/investments/tiers";
import { SLEEVES, type Sleeve, TIERS } from "@/lib/investments/types";
import { box, Diagram, type DiagramTone, Edge, Group, Label, Node, TONES } from "../lib/diagram";
import { type Text, useWords } from "../lib/text";

/** The analysis in the order it runs: who does each step. */
export function AnalysisPipeline() {
  const steps: readonly { icon: typeof Clock3; tone: DiagramTone; title: Text; sub: Text }[] = [
    {
      icon: Database,
      tone: "market",
      title: { en: "1. Prices", es: "1. Precios" },
      sub: {
        en: "Refresh what's old, within a daily budget",
        es: "Actualiza lo viejo, dentro de un cupo diario",
      },
    },
    {
      icon: Sigma,
      tone: "server",
      title: { en: "2. Statistics", es: "2. Estadísticas" },
      sub: {
        en: "Trend, risk, how things move together",
        es: "Tendencia, riesgo, qué se mueve junto",
      },
    },
    {
      icon: Newspaper,
      tone: "market",
      title: { en: "3. Headlines", es: "3. Titulares" },
      sub: { en: "Fixed topics, the same for everyone", es: "Temas fijos, iguales para todos" },
    },
    {
      icon: Calculator,
      tone: "server",
      title: { en: "4. A plan by rules", es: "4. Un plan con reglas" },
      sub: { en: "Then an optimizer, if data allows", es: "Y un optimizador, si hay datos" },
    },
    {
      icon: Brain,
      tone: "ai",
      title: { en: "5. The model", es: "5. El modelo" },
      sub: { en: "Opines, explains, and is checked", es: "Opina, explica y se le comprueba" },
    },
    {
      icon: Scale,
      tone: "server",
      title: { en: "6. Worth changing?", es: "6. ¿Merece cambiar?" },
      sub: { en: "Only if it beats fees and tax", es: "Solo si supera comisiones e impuestos" },
    },
    {
      icon: BookMarked,
      tone: "data",
      title: { en: "7. Write it down", es: "7. Anotarlo" },
      sub: { en: "Plan, reasons, cost: all in one go", es: "Plan, motivos, coste: todo a la vez" },
    },
  ];
  const at = (i: number) =>
    i < 4 ? box(24 + i * 256, 26, 224, 92) : box(24 + (6 - i) * 256 + 256, 186, 224, 92);
  return (
    <Diagram
      id="analysis"
      w={1040}
      h={312}
      title={{ en: "How a plan is made", es: "Cómo se hace un plan" }}
      desc={{
        en: "Seven steps, in the background. Only the purple one uses AI, and without it the other six still produce a plan.",
        es: "Siete pasos, en segundo plano. Solo el morado usa IA, y sin él los otros seis siguen dando un plan.",
      }}
    >
      {steps.map((s, i) => (
        <Node key={s.title.en} at={at(i)} icon={s.icon} tone={s.tone} title={s.title} sub={s.sub} />
      ))}
      <Edge a={at(0)} b={at(1)} sides="rl" tone="market" flow />
      <Edge a={at(1)} b={at(2)} sides="rl" tone="server" flow />
      <Edge a={at(2)} b={at(3)} sides="rl" tone="market" flow />
      <Edge a={at(3)} b={at(4)} sides="bt" tone="server" flow />
      <Edge a={at(4)} b={at(5)} sides="lr" tone="ai" flow />
      <Edge a={at(5)} b={at(6)} sides="lr" tone="server" flow />
      <Node
        at={box(24, 186, 224, 92)}
        soft
        icon={Eye}
        title={{ en: "You see it", es: "Lo ves" }}
        sub={{ en: "With the evidence behind it", es: "Con las pruebas detrás" }}
      />
      <Edge a={at(6)} b={box(24, 186, 224, 92)} sides="lr" tone="data" />
    </Diagram>
  );
}

const SLEEVE: Record<Sleeve, { name: Text; tone: DiagramTone }> = {
  core_equity: { name: { en: "World shares", es: "Bolsa mundial" }, tone: "server" },
  satellite: { name: { en: "Themes, single shares", es: "Temas y acciones sueltas" }, tone: "ai" },
  fixed_income: { name: { en: "Bonds", es: "Bonos" }, tone: "data" },
  real_assets: { name: { en: "Gold and the like", es: "Oro y similares" }, tone: "bank" },
  cash: { name: { en: "Cash", es: "Efectivo" }, tone: "plain" },
};
const TIER_NAME: Record<(typeof TIERS)[number], Text> = {
  conservative: { en: "Conservative", es: "Conservador" },
  moderate: { en: "Moderate", es: "Moderado" },
  aggressive: { en: "Aggressive", es: "Agresivo" },
};

/** The three model portfolios, drawn from the app's own constants. */
export function TierBars() {
  const w = useWords();
  return (
    <div className="space-y-6 rounded-card glass p-5 md:p-6">
      {TIERS.map((tier) => {
        const spec = TIER_SPECS[tier];
        const targets = sleeveTargets(spec, "model");
        const equity = bandsOf(spec).equity.target;
        return (
          <div key={tier} className="space-y-2">
            <div className="flex items-baseline justify-between gap-4">
              <h4 className="text-headline text-ink-1">{w(TIER_NAME[tier])}</h4>
              <p className="text-callout text-ink-2 tnum">
                {w({
                  en: `${equity / 100}% shares · for ${spec.horizonYears.min} to ${spec.horizonYears.max} years`,
                  es: `${equity / 100} % en bolsa · para ${spec.horizonYears.min} a ${spec.horizonYears.max} años`,
                })}
              </p>
            </div>
            <div aria-hidden className="flex h-9 gap-1 overflow-hidden rounded-control">
              {SLEEVES.filter((s) => targets[s] > 0).map((s) => (
                <div
                  key={s}
                  className="flex min-w-0 items-center justify-center text-caption font-semibold text-abyss tnum"
                  style={{ flexGrow: targets[s], flexBasis: 0, background: TONES[SLEEVE[s].tone] }}
                >
                  {targets[s] >= 500 ? `${targets[s] / 100}` : ""}
                </div>
              ))}
            </div>
            <p className="sr-only">
              {SLEEVES.map((s) => `${w(SLEEVE[s].name)}: ${targets[s] / 100}%`).join(", ")}
            </p>
          </div>
        );
      })}
      <ul className="flex list-none flex-wrap gap-x-5 gap-y-2 p-0 text-callout text-ink-2">
        {SLEEVES.map((s) => (
          <li key={s} className="flex items-center gap-2">
            <span
              aria-hidden
              className="size-3 rounded-sm"
              style={{ background: TONES[SLEEVE[s].tone] }}
            />
            {w(SLEEVE[s].name)}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The clock inside the server, and what it wakes. */
export function MonitorLoop() {
  const clock = box(28, 130, 190, 92);
  const jobs: readonly { title: Text; sub: Text; tone: DiagramTone }[] = [
    {
      tone: "market",
      title: { en: "Prices", es: "Precios" },
      sub: {
        en: "Every 15 min while its market is open",
        es: "Cada 15 min con el mercado abierto",
      },
    },
    {
      tone: "market",
      title: { en: "History", es: "Historial" },
      sub: { en: "Every 6 hours", es: "Cada 6 horas" },
    },
    {
      tone: "market",
      title: { en: "Company news", es: "Noticias de empresas" },
      sub: { en: "Every 2 hours, if you hold shares", es: "Cada 2 horas, si tienes acciones" },
    },
    {
      tone: "server",
      title: { en: "Review", es: "Revisión" },
      sub: {
        en: "Every 6 hours, or at once if it's serious",
        es: "Cada 6 horas, o ya mismo si es serio",
      },
    },
    {
      tone: "ai",
      title: { en: "New analysis", es: "Análisis nuevo" },
      sub: {
        en: "At 23:30 in Madrid, after Wall Street",
        es: "A las 23:30 en Madrid, tras Wall Street",
      },
    },
    {
      tone: "data",
      title: { en: "Backup", es: "Copia" },
      sub: { en: "Weekly, keeping the last eight", es: "Semanal, se guardan las ocho últimas" },
    },
  ];
  const at = (i: number) => box(312, 14 + i * 58, 336, 50);
  const review = at(3);
  const alert = box(748, 160, 268, 62);
  const you = box(748, 278, 268, 62);
  return (
    <Diagram
      id="monitor"
      w={1040}
      h={376}
      title={{ en: "The clock in the server", es: "El reloj del servidor" }}
      desc={{
        en: "It wakes once a minute and starts whatever is due. If something fails it waits longer each time, up to six hours. These are the default times; most can be changed.",
        es: "Despierta una vez por minuto y pone en marcha lo que toca. Si algo falla, espera cada vez más, hasta seis horas. Son los horarios por defecto; casi todos se pueden cambiar.",
      }}
    >
      <Node
        at={clock}
        icon={Clock3}
        tone="plain"
        title={{ en: "Every minute", es: "Cada minuto" }}
        sub={{ en: "What's due?", es: "¿Qué toca?" }}
      />
      {jobs.map((j, i) => (
        <g key={j.title.en}>
          <Edge a={clock} b={at(i)} sides="rl" at={264} tone={j.tone} />
          <Node at={at(i)} tone={j.tone} title={j.title} sub={j.sub} />
        </g>
      ))}
      <Node
        at={alert}
        icon={BellRing}
        tone="out"
        title={{ en: "Alert", es: "Alerta" }}
        sub={{ en: "One per cause, never repeated", es: "Una por causa, sin repetir" }}
      />
      <Node
        at={you}
        icon={PenLine}
        tone="safe"
        title={{ en: "What you do", es: "Lo que haces" }}
        sub={{ en: "Is remembered next time", es: "Se recuerda la próxima vez" }}
      />
      <Edge a={review} b={alert} sides="rl" tone="out" flow />
      <Edge a={alert} b={you} sides="bt" tone="safe" flow />
    </Diagram>
  );
}

/** One sale matched against the oldest purchases. */
export function FifoLots() {
  const lot = (x: number, w: number) => box(x, 62, w, 70);
  const a = lot(40, 300);
  const b = lot(352, 300);
  const sale = box(40, 208, 450, 66);
  return (
    <Diagram
      id="fifo"
      w={1040}
      h={300}
      title={{ en: "Which units did you sell?", es: "¿Qué participaciones vendiste?" }}
      desc={{
        en: "You sell 15 units at €120. The first 10 came from March and the other 5 from June, so the gain is 10 × €20 plus 5 × €10: €250 before fees.",
        es: "Vendes 15 participaciones a 120 €. Las 10 primeras son de marzo y las otras 5 de junio, así que la ganancia es 10 × 20 € más 5 × 10 €: 250 € antes de comisiones.",
      }}
    >
      <Label x={40} y={26} strong size={13.5}>
        {{ en: "What you bought, oldest first", es: "Lo que compraste, lo más antiguo primero" }}
      </Label>
      <Node
        at={a}
        icon={History}
        tone="market"
        title={{ en: "March: 10 at €100", es: "Marzo: 10 a 100 €" }}
        sub={{ en: "All sold", es: "Todas vendidas" }}
      />
      <Node
        at={b}
        icon={History}
        tone="market"
        title={{ en: "June: 10 at €110", es: "Junio: 10 a 110 €" }}
        sub={{ en: "5 sold, 5 still yours", es: "5 vendidas, 5 siguen siendo tuyas" }}
      />
      <Node
        at={sale}
        icon={ClipboardCheck}
        tone="server"
        title={{ en: "You sell 15 at €120", es: "Vendes 15 a 120 €" }}
        sub={{
          en: "Oldest first, whichever broker holds them",
          es: "Primero lo más antiguo, esté en el bróker que esté",
        }}
      />
      <Edge a={sale} b={a} sides="tb" tone="server" shift={-75} shiftB={0} />
      <Edge a={sale} b={b} sides="tb" tone="server" shift={120} shiftB={-60} />
      <Group
        at={box(690, 48, 326, 226)}
        label={{ en: "Your gain", es: "Tu ganancia" }}
        tone="market"
      />
      <Label x={712} y={92}>
        {{ en: "10 × (€120 − €100) = €200", es: "10 × (120 € − 100 €) = 200 €" }}
      </Label>
      <Label x={712} y={120}>
        {{ en: "5 × (€120 − €110) = €50", es: "5 × (120 € − 110 €) = 50 €" }}
      </Label>
      <Label x={712} y={154} strong size={20}>
        {{ en: "€250", es: "250 €" }}
      </Label>
      <Label x={712} y={194} room={280}>
        {{
          en: "Correct the March price a year later and this figure corrects itself.",
          es: "Corrige el precio de marzo un año después y esta cifra se corrige sola.",
        }}
      </Label>
    </Diagram>
  );
}
