import {
  ArrowLeftRight,
  Bell,
  CalendarClock,
  FileSpreadsheet,
  Landmark,
  LineChart,
  PencilLine,
  PlaneTakeoff,
  Repeat,
  TrendingUp,
} from "lucide-react";
import { box, Diagram, Edge, Group, Label, Node } from "../lib/diagram";

/** Every payment takes the same road in, whatever its source. */
export function ImportPipeline() {
  const src = [30, 104, 178].map((y) => box(28, y, 176, 58));
  const at = (i: number) => src[i] as (typeof src)[number];
  const steps = [
    {
      x: 276,
      tone: "safe",
      title: { en: "Yours?", es: "¿Es tuya?" },
      sub: { en: "The account must be", es: "La cuenta debe serlo" },
    },
    {
      x: 430,
      tone: "bank",
      title: { en: "New?", es: "¿Es nuevo?" },
      sub: { en: "Known ones skipped", es: "Los conocidos se saltan" },
    },
    {
      x: 584,
      tone: "server",
      title: { en: "Sort", es: "Clasificar" },
      sub: { en: "Rules, then shops", es: "Reglas y comercios" },
    },
    {
      x: 738,
      tone: "data",
      title: { en: "Save", es: "Guardar" },
      sub: { en: "In small groups", es: "En grupos pequeños" },
    },
    {
      x: 892,
      tone: "data",
      title: { en: "Refresh", es: "Refrescar" },
      sub: { en: "What depends on it", es: "Lo que depende" },
    },
  ] as const;
  const b = (i: number) => box(steps[i]?.x ?? 0, 92, 128, 82);
  return (
    <Diagram
      id="import"
      w={1040}
      h={278}
      title={{ en: "One road in", es: "Un solo camino de entrada" }}
      desc={{
        en: "Banks, files and payments typed by hand all go through the same five steps, in one file. Run it twice with the same data and the second run adds nothing.",
        es: "Bancos, archivos y pagos escritos a mano pasan por los mismos cinco pasos, en un solo archivo. Si se repite con los mismos datos, la segunda vez no añade nada.",
      }}
    >
      <Node at={at(0)} icon={Landmark} tone="bank" title={{ en: "Bank", es: "Banco" }} />
      <Node at={at(1)} icon={FileSpreadsheet} tone="bank" title={{ en: "File", es: "Archivo" }} />
      <Node at={at(2)} icon={PencilLine} tone="bank" title={{ en: "By hand", es: "A mano" }} />
      {src.map((s) => (
        <Edge key={s.y} a={s} b={b(0)} sides="rl" at={240} tone="bank" flow />
      ))}
      {steps.map((s, i) => (
        <g key={s.x}>
          <Node at={b(i)} tone={s.tone} title={s.title} sub={s.sub} center />
          {i > 0 ? <Edge a={b(i - 1)} b={b(i)} sides="rl" tone={s.tone} /> : null}
        </g>
      ))}
      <Label x={276} y={204} room={744}>
        {{
          en: "If the computer switches off halfway, what's saved is complete and correct. Run it again and only the missing payments go in.",
          es: "Si el ordenador se apaga a mitad, lo guardado está completo y bien. Al repetirlo, entran solo los pagos que faltan.",
        }}
      </Label>
    </Diagram>
  );
}

/** One list of payments, seven things read from it. */
export function Derived() {
  const list = box(28, 176, 190, 84);
  const items = [
    {
      icon: Repeat,
      title: { en: "Subscriptions", es: "Suscripciones" },
      sub: { en: "3 or more charges, evenly spaced", es: "3 cargos o más, a ritmo constante" },
    },
    {
      icon: ArrowLeftRight,
      title: { en: "Your own transfers", es: "Tus transferencias" },
      sub: {
        en: "Same amount, out and in, within 3 days",
        es: "Mismo importe, sale y entra, en 3 días",
      },
    },
    {
      icon: PlaneTakeoff,
      title: { en: "Trips", es: "Viajes" },
      sub: { en: "Payments away, under 14 days apart", es: "Pagos fuera, a menos de 14 días" },
    },
    {
      icon: TrendingUp,
      title: { en: "Forecast", es: "Previsión" },
      sub: { en: "Fixed + habitual + a typical month", es: "Fijo + habitual + un mes típico" },
    },
    {
      icon: LineChart,
      title: { en: "Net worth", es: "Patrimonio" },
      sub: { en: "One photo of each balance a day", es: "Una foto de cada saldo al día" },
    },
  ] as const;
  const at = (i: number) => box(330, 20 + i * 82, 320, 62);
  const out = [box(790, 102, 226, 70), box(790, 266, 226, 70)] as const;
  return (
    <Diagram
      id="derived"
      w={1040}
      h={440}
      title={{ en: "What one list of payments reveals", es: "Lo que revela una lista de pagos" }}
      desc={{
        en: "Each box is a short set of rules you could follow with a pencil. The results feed the warnings and the screens.",
        es: "Cada caja es un conjunto corto de reglas que podrías seguir con un lápiz. Los resultados alimentan los avisos y las pantallas.",
      }}
    >
      <Node
        at={list}
        tone="data"
        title={{ en: "Your payments", es: "Tus pagos" }}
        sub={{ en: "Sorted, no duplicates", es: "Clasificados, sin duplicados" }}
        center
      />
      {items.map((s, i) => (
        <g key={s.title.en}>
          <Edge a={list} b={at(i)} sides="rl" at={274} tone="data" flow />
          <Node at={at(i)} icon={s.icon} tone="data" title={s.title} sub={s.sub} />
          <Edge a={at(i)} b={i < 3 ? out[0] : out[1]} sides="rl" at={720} tone="data" />
        </g>
      ))}
      <Node
        at={out[0]}
        icon={Bell}
        tone="safe"
        title={{ en: "Warnings", es: "Avisos" }}
        sub={{ en: "“Your gym went up 18%”", es: "«Tu gimnasio ha subido un 18 %»" }}
      />
      <Node
        at={out[1]}
        icon={CalendarClock}
        tone="safe"
        title={{ en: "Screens", es: "Pantallas" }}
        sub={{ en: "Home, Predictions, Coach", es: "Inicio, Previsiones, Coach" }}
      />
    </Diagram>
  );
}

const T = [40, 370, 700] as const;

/** The three things that must line up for a charge to count as recurring. */
export function RecurringTest() {
  const days = [0, 30, 61, 91, 122];
  const x = (d: number) => 60 + (d / 122) * 900;
  return (
    <Diagram
      id="recurring"
      w={1040}
      h={262}
      title={{ en: "Is this a subscription?", es: "¿Esto es una suscripción?" }}
      desc={{
        en: "The gaps are 30, 31, 30 and 31 days, close enough to a month. The amounts barely change. Both tests pass, so it's a monthly subscription.",
        es: "Los intervalos son de 30, 31, 30 y 31 días, lo bastante cerca de un mes. Los importes casi no cambian. Pasa las dos pruebas, así que es una suscripción mensual.",
      }}
    >
      <line
        x1={40}
        x2={1000}
        y1={92}
        y2={92}
        className="d-life"
        style={{ color: "var(--ink-1)" }}
      />
      {days.map((d, i) => (
        <g key={d} style={{ color: "var(--series-2)" }}>
          <circle cx={x(d)} cy={92} r={9} className="d-head" />
          <Label x={x(d)} y={58} strong anchor="middle" size={13.5}>
            {i === 4 ? { en: "€13.99", es: "13,99 €" } : { en: "€12.99", es: "12,99 €" }}
          </Label>
          {i > 0 ? (
            <Label x={(x(d) + x(days[i - 1] ?? 0)) / 2} y={108} anchor="middle">
              {{ en: `${d - (days[i - 1] ?? 0)} days`, es: `${d - (days[i - 1] ?? 0)} días` }}
            </Label>
          ) : null}
        </g>
      ))}
      <Node
        at={box(T[0], 160, 300, 78)}
        tone="data"
        title={{ en: "At least 3 times", es: "Al menos 3 veces" }}
        sub={{ en: "Two could be a coincidence", es: "Dos podría ser casualidad" }}
        center
      />
      <Node
        at={box(T[1], 160, 300, 78)}
        tone="data"
        title={{ en: "A known rhythm, ±15%", es: "Un ritmo conocido, ±15 %" }}
        sub={{ en: "Every 7, 14, 30, 90 or 365 days", es: "Cada 7, 14, 30, 90 o 365 días" }}
        center
      />
      <Node
        at={box(T[2], 160, 300, 78)}
        tone="data"
        title={{ en: "A steady amount", es: "Un importe estable" }}
        sub={{
          en: "Varies 15% at most, or 5% for income",
          es: "Varía un 15 % como mucho, o un 5 % en ingresos",
        }}
        center
      />
    </Diagram>
  );
}

/** Why the two halves of a transfer must not be counted as spending and income. */
export function TransferPair() {
  const b = {
    a: box(60, 66, 260, 78),
    b: box(720, 66, 260, 78),
  };
  return (
    <Diagram
      id="transfer"
      w={1040}
      h={206}
      title={{
        en: "Moving €500 to savings isn't spending €500",
        es: "Pasar 500 € a ahorro no es gastar 500 €",
      }}
      desc={{
        en: "The bank shows two movements. The app pairs them and leaves both out of income and spending. The balances still change, as they should.",
        es: "El banco muestra dos movimientos. La app los empareja y deja ambos fuera de ingresos y gastos. Los saldos sí cambian, como debe ser.",
      }}
    >
      <Group
        at={box(24, 16, 992, 172)}
        label={{ en: "All your own accounts", es: "Todas las cuentas son tuyas" }}
        tone="data"
        dashed
      />
      <Node
        at={b.a}
        icon={Landmark}
        tone="bank"
        title={{ en: "Everyday: −€500", es: "Diaria: −500 €" }}
        sub={{ en: "12 December", es: "12 de diciembre" }}
      />
      <Node
        at={b.b}
        icon={Landmark}
        tone="bank"
        title={{ en: "Savings: +€500", es: "Ahorro: +500 €" }}
        sub={{ en: "13 December", es: "13 de diciembre" }}
      />
      <Edge
        a={b.a}
        b={b.b}
        sides="rl"
        tone="data"
        flow
        both
        label={{
          en: "same amount, a day apart: one transfer",
          es: "mismo importe, un día de diferencia: una transferencia",
        }}
        labelRoom={330}
      />
    </Diagram>
  );
}
