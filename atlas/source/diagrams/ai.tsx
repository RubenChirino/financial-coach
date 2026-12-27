import {
  BookOpenCheck,
  Bot,
  CircleHelp,
  Gauge,
  Hash,
  MessageCircle,
  PlaneTakeoff,
  Scissors,
  ShieldCheck,
  Sparkles,
  Table2,
  TrendingUp,
  UserPen,
} from "lucide-react";
import { box, Diagram, Edge, Group, Label, Node } from "../lib/diagram";

/** Every use of a model passes the same three gates. */
export function GatewayGates() {
  const src = [44, 118, 192, 266, 340].map((y) => box(36, y, 196, 58));
  const at = (i: number) => src[i] as (typeof src)[number];
  const gates = [
    box(330, 118, 142, 206),
    box(490, 118, 142, 206),
    box(650, 118, 142, 206),
  ] as const;
  const out = [box(872, 118, 150, 62), box(872, 250, 150, 88)] as const;
  return (
    <Diagram
      id="gateway"
      w={1040}
      h={424}
      title={{ en: "One door to every model", es: "Una sola puerta a todos los modelos" }}
      desc={{
        en: "Whatever needs a model asks this one file. It settles which model, whether you agreed, and whether there's quota left, in that order, before anything is sent.",
        es: "Todo lo que necesita un modelo se lo pide a este único archivo. Decide qué modelo, si diste permiso y si queda cupo, en ese orden, antes de enviar nada.",
      }}
    >
      <Group
        at={box(20, 10, 228, 402)}
        label={{ en: "Who asks", es: "Quién pregunta" }}
        tone="server"
      />
      <Group at={box(314, 78, 494, 262)} label={{ en: "gateway.ts", es: "gateway.ts" }} tone="ai" />
      <Node
        at={at(0)}
        icon={MessageCircle}
        tone="server"
        title={{ en: "The coach", es: "El coach" }}
      />
      <Node at={at(1)} icon={Table2} tone="server" title={{ en: "Categories", es: "Categorías" }} />
      <Node
        at={at(2)}
        icon={Hash}
        tone="server"
        title={{ en: "File columns", es: "Columnas de archivos" }}
      />
      <Node
        at={at(3)}
        icon={PlaneTakeoff}
        tone="server"
        title={{ en: "Trip cities", es: "Ciudades de viajes" }}
      />
      <Node
        at={at(4)}
        icon={TrendingUp}
        tone="server"
        title={{ en: "Investments", es: "Inversiones" }}
      />
      <Node
        at={gates[0]}
        tone="ai"
        title={{ en: "1. Which model?", es: "1. ¿Qué modelo?" }}
        sub={{
          en: "Your choice in Settings, or the server's default",
          es: "El que elegiste en Ajustes, o el del servidor",
        }}
        center
      />
      <Node
        at={gates[1]}
        tone="safe"
        title={{ en: "2. Did you agree?", es: "2. ¿Diste permiso?" }}
        sub={{
          en: "For this exact provider and model. Local needs none",
          es: "Para este proveedor y modelo. El local no lo necesita",
        }}
        center
      />
      <Node
        at={gates[2]}
        tone="bank"
        title={{ en: "3. Any quota left?", es: "3. ¿Queda cupo?" }}
        sub={{ en: "Each use has its own limit", es: "Cada uso tiene su límite" }}
        center
      />
      {src.map((s) => (
        <Edge key={s.y} a={s} b={gates[0]} sides="rl" at={282} tone="server" flow />
      ))}
      <Edge a={gates[0]} b={gates[1]} sides="rl" tone="ai" />
      <Edge a={gates[1]} b={gates[2]} sides="rl" tone="ai" />
      <Node
        at={out[0]}
        icon={Bot}
        tone="data"
        title="Ollama"
        sub={{ en: "At home", es: "En casa" }}
      />
      <Node
        at={out[1]}
        icon={Sparkles}
        tone="out"
        title={{ en: "Cloud", es: "Nube" }}
        sub="Claude, OpenAI, Gemini"
      />
      <Edge a={gates[2]} b={out[0]} sides="rl" at={840} tone="data" flow />
      <Edge a={gates[2]} b={out[1]} sides="rl" at={840} tone="out" flow />
      <Label x={330} y={360} room={460}>
        {{
          en: "A refusal at any gate costs nothing: no text has left yet.",
          es: "Un no en cualquier puerta no cuesta nada: aún no ha salido ningún texto.",
        }}
      </Label>
    </Diagram>
  );
}

/** Cheapest sure thing first: rules, then known shops, then a model, then you. */
export function CategoryLadder() {
  const steps = [
    box(210, 28, 230, 74),
    box(400, 128, 230, 74),
    box(590, 228, 230, 74),
    box(780, 328, 230, 74),
  ] as const;
  const start = box(24, 28, 128, 74);
  return (
    <Diagram
      id="ladder"
      w={1040}
      h={424}
      title={{ en: "How a payment gets its category", es: "Cómo consigue un pago su categoría" }}
      desc={{
        en: "Each step is tried only when the one before it had no answer. A confident answer from the model becomes a rule, so the next payment from that shop stops at the first step.",
        es: "Cada escalón se prueba solo si el anterior no supo responder. Una respuesta segura del modelo se convierte en regla, así que el siguiente pago de ese comercio se queda en el primer escalón.",
      }}
    >
      <Node at={start} icon={CircleHelp} tone="plain" title={{ en: "A payment", es: "Un pago" }} />
      <Node
        at={steps[0]}
        icon={BookOpenCheck}
        tone="server"
        title={{ en: "1. Rules", es: "1. Reglas" }}
        sub={{ en: "Yours first. Free and exact", es: "Primero las tuyas. Gratis y exactas" }}
      />
      <Node
        at={steps[1]}
        icon={Gauge}
        tone="bank"
        title={{ en: "2. Known shops", es: "2. Comercios conocidos" }}
        sub={{ en: "A built-in list. Free", es: "Una lista incluida. Gratis" }}
      />
      <Node
        at={steps[2]}
        icon={Bot}
        tone="ai"
        title={{ en: "3. The model", es: "3. El modelo" }}
        sub={{ en: "25 shops per question", es: "25 comercios por pregunta" }}
      />
      <Node
        at={steps[3]}
        icon={UserPen}
        tone="safe"
        title={{ en: "4. You", es: "4. Tú" }}
        sub={{ en: "Below 70% sure, it asks", es: "Con menos del 70 %, te pregunta" }}
      />
      <Edge a={start} b={steps[0]} sides="rl" tone="plain" flow />
      <Edge a={steps[0]} b={steps[1]} sides="rt" tone="server" />
      <Edge a={steps[1]} b={steps[2]} sides="rt" tone="bank" />
      <Edge a={steps[2]} b={steps[3]} sides="rt" tone="ai" />
      <Edge
        a={steps[2]}
        b={steps[0]}
        sides="lb"
        shiftB={-70}
        tone="ai"
        dashed
        label={{ en: "85% sure or more: new rule", es: "85 % o más: regla nueva" }}
        labelRoom={200}
      />
      <Edge
        a={steps[3]}
        b={steps[0]}
        sides="lb"
        shiftB={-96}
        tone="safe"
        dashed
        label={{ en: "“Always”: your rule, and it wins", es: "«Siempre»: tu regla, y gana" }}
        labelRoom={230}
        labelAt={0.4}
      />
    </Diagram>
  );
}

/** From your records to the few lines the coach reads. */
export function SnapshotFunnel() {
  const b = {
    all: box(28, 40, 210, 128),
    sum: box(308, 54, 184, 100),
    round: box(552, 54, 184, 100),
    out: box(806, 40, 210, 128),
  };
  return (
    <Diagram
      id="snapshot"
      w={1040}
      h={208}
      title={{ en: "What the coach knows about you", es: "Qué sabe el coach de ti" }}
      desc={{
        en: "Your payments are added up, cleaned and rounded to whole euros. The result is a short summary, rebuilt for every question.",
        es: "Tus pagos se suman, se limpian y se redondean a euros enteros. El resultado es un resumen corto que se rehace en cada pregunta.",
      }}
    >
      <Node
        at={b.all}
        tone="data"
        title={{ en: "Your records", es: "Tus registros" }}
        sub={{
          en: "Every payment, with date, shop, description and account",
          es: "Cada pago, con fecha, comercio, descripción y cuenta",
        }}
        center
      />
      <Node
        at={b.sum}
        icon={Table2}
        tone="server"
        title={{ en: "Add up", es: "Sumar" }}
        sub={{ en: "By month and category", es: "Por mes y categoría" }}
      />
      <Node
        at={b.round}
        icon={Scissors}
        tone="safe"
        title={{ en: "Clean, round", es: "Limpiar, redondear" }}
        sub={{ en: "No ids, no cents", es: "Sin ids, sin céntimos" }}
      />
      <Node
        at={b.out}
        icon={ShieldCheck}
        tone="ai"
        title={{ en: "A short summary", es: "Un resumen corto" }}
        sub={{
          en: "Three months of totals, budgets, goals, debts, forecast",
          es: "Tres meses de totales, presupuestos, metas, deudas, previsión",
        }}
      />
      <Edge a={b.all} b={b.sum} sides="rl" tone="data" flow />
      <Edge a={b.sum} b={b.round} sides="rl" tone="server" flow />
      <Edge a={b.round} b={b.out} sides="rl" tone="safe" flow />
    </Diagram>
  );
}
