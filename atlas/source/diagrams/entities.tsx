import { box, Diagram, type DiagramTone, Edge, Group, Node } from "../lib/diagram";
import type { Text } from "../lib/text";

const ONE_MANY: Text = { en: "many", es: "varias" };

/** The path from a person to their payments, and what hangs from it. */
export function BankingEntities() {
  const b = {
    users: box(28, 150, 150, 62),
    req: box(262, 150, 164, 62),
    inst: box(262, 40, 164, 56),
    acc: box(500, 147, 184, 68),
    tx: box(772, 150, 240, 62),
    cat: box(772, 40, 240, 56),
    hist: box(440, 280, 150, 56),
    rates: box(606, 280, 150, 56),
    batch: box(790, 280, 222, 56),
    ses: box(28, 280, 150, 56),
  };
  return (
    <Diagram
      id="banking-tables"
      w={1040}
      h={362}
      title={{ en: "From a person to a payment", es: "De una persona a un pago" }}
      desc={{
        en: "A person has bank connections, a connection has accounts, an account has payments. Each payment also carries its owner's id, so finding your payments is one quick lookup.",
        es: "Una persona tiene conexiones con bancos, una conexión tiene cuentas y una cuenta tiene pagos. Cada pago lleva además el id de su dueño, así que encontrar los tuyos es una sola búsqueda rápida.",
      }}
    >
      <Node at={b.users} tone="safe" title="users" sub={{ en: "You", es: "Tú" }} center />
      <Node
        at={b.inst}
        tone="bank"
        title="institutions"
        sub={{ en: "The bank", es: "El banco" }}
        center
      />
      <Node
        at={b.req}
        tone="bank"
        title="requisitions"
        sub={{ en: "The connection", es: "La conexión" }}
        center
      />
      <Node
        at={b.acc}
        tone="bank"
        title="accounts"
        sub={{ en: "Anything with a balance", es: "Lo que tiene saldo" }}
        center
      />
      <Node
        at={b.tx}
        tone="data"
        title="transactions"
        sub={{ en: "Every payment", es: "Cada pago" }}
        center
      />
      <Node
        at={b.cat}
        tone="data"
        title="categories"
        sub={{ en: "Shared by everyone", es: "Comunes a todos" }}
        center
      />
      <Node at={b.ses} soft title="sessions" center />
      <Node at={b.hist} soft title="balance_history" center />
      <Node
        at={b.rates}
        soft
        title={{ en: "account_ interest_rates", es: "account_ interest_rates" }}
        center
      />
      <Node
        at={b.batch}
        soft
        title="import_batches"
        sub={{ en: "The file it came from", es: "El archivo de origen" }}
        center
      />
      <Edge a={b.users} b={b.req} sides="rl" tone="safe" label={ONE_MANY} />
      <Edge a={b.inst} b={b.req} sides="bt" tone="bank" />
      <Edge a={b.req} b={b.acc} sides="rl" tone="bank" label={ONE_MANY} />
      <Edge a={b.acc} b={b.tx} sides="rl" tone="data" label={ONE_MANY} flow />
      <Edge a={b.cat} b={b.tx} sides="bt" tone="data" />
      <Edge a={b.users} b={b.ses} sides="bt" />
      <Edge a={b.acc} b={b.hist} sides="bt" shift={-20} shiftB={0} />
      <Edge a={b.acc} b={b.rates} sides="bt" shift={20} shiftB={0} />
      <Edge a={b.batch} b={b.tx} sides="tb" />
    </Diagram>
  );
}

/** What the Investments tool stores: a shared market, and your own records. */
export function InvestEntities() {
  const row = (x: number, y: number, w = 190) => box(x, y, w, 50);
  const m = {
    sec: row(40, 60),
    list: row(40, 146),
    bars: row(40, 232),
    act: row(40, 298),
    news: box(258, 52, 190, 44),
    fund: box(258, 104, 190, 44),
    fx: row(258, 232),
    macro: row(258, 298),
  };
  const y = {
    tx: box(560, 146, 210, 62),
    brokers: box(560, 60, 210, 50),
    analyses: box(818, 60, 196, 50),
    recs: box(818, 146, 196, 62),
    alerts: box(818, 244, 196, 50),
    journal: box(560, 298, 454, 50),
  };
  const shared = (at: ReturnType<typeof box>, title: string, sub?: Text) => (
    <Node at={at} tone="market" title={title} sub={sub} center />
  );
  return (
    <Diagram
      id="invest-tables"
      w={1040}
      h={378}
      title={{
        en: "A shared market, and your own ledger",
        es: "Un mercado común y tu propio libro",
      }}
      desc={{
        en: "Prices and news are the same for everyone, so they're stored once. What you bought, what was advised and what you did about it belong to you.",
        es: "Los precios y las noticias son iguales para todos, así que se guardan una vez. Lo que compraste, lo que se aconsejó y lo que hiciste te pertenecen.",
      }}
    >
      <Group
        at={box(20, 16, 450, 348)}
        label={{ en: "The market (shared)", es: "El mercado (común)" }}
        tone="market"
      />
      <Group at={box(540, 16, 492, 348)} label={{ en: "Yours", es: "Tuyo" }} tone="data" />
      {shared(m.sec, "invest_securities")}
      {shared(m.list, "invest_listings")}
      {shared(m.bars, "invest_price_bars")}
      {shared(m.act, "invest_corporate_actions")}
      {shared(m.news, "invest_news")}
      {shared(m.fund, "invest_fundamentals")}
      {shared(m.fx, "invest_fx_rates")}
      {shared(m.macro, "invest_macro_points")}
      <Node
        at={y.tx}
        tone="data"
        title="invest_transactions"
        sub={{ en: "The ledger", es: "El libro" }}
        center
      />
      <Node at={y.brokers} tone="data" title="invest_brokers" center />
      <Node at={y.analyses} tone="ai" title="invest_analyses" center />
      <Node
        at={y.recs}
        tone="ai"
        title={{ en: "invest_ recommendations", es: "invest_ recommendations" }}
        center
      />
      <Node at={y.alerts} tone="out" title="invest_alerts" center />
      <Node
        at={y.journal}
        tone="safe"
        title="invest_journal"
        sub={{ en: "Remembers all of it", es: "Lo recuerda todo" }}
        center
      />
      <Edge a={m.sec} b={m.list} sides="bt" tone="market" />
      <Edge a={m.list} b={m.bars} sides="bt" tone="market" />
      <Edge a={m.sec} b={m.news} sides="rl" tone="market" />
      <Edge a={m.sec} b={m.fund} sides="rl" tone="market" at={244} />
      <Edge
        a={m.list}
        b={y.tx}
        sides="rl"
        tone="data"
        flow
        at={514}
        label={{ en: "what was traded", es: "qué se compró" }}
        labelAt={0.62}
      />
      <Edge a={y.brokers} b={y.tx} sides="bt" tone="data" />
      <Edge a={y.analyses} b={y.recs} sides="bt" tone="ai" />
      <Edge a={y.recs} b={y.tx} sides="lr" tone="ai" />
      <Edge a={y.tx} b={y.journal} sides="bt" tone="safe" shift={0} shiftB={-122} />
      <Edge a={y.recs} b={y.alerts} sides="bt" tone="out" dashed />
      <Edge a={y.alerts} b={box(818, 298, 196, 50)} sides="bt" tone="safe" />
    </Diagram>
  );
}

const FLOW: readonly { title: Text; sub: Text; tone: DiagramTone }[] = [
  {
    tone: "plain",
    title: { en: "Edit schema.ts", es: "Editar schema.ts" },
    sub: { en: "The design, in TypeScript", es: "El diseño, en TypeScript" },
  },
  {
    tone: "data",
    title: { en: "Generate SQL", es: "Generar SQL" },
    sub: { en: "A file you can read", es: "Un archivo legible" },
  },
  {
    tone: "safe",
    title: { en: "Review it", es: "Revisarlo" },
    sub: { en: "By eye, in the pull request", es: "A ojo, en la pull request" },
  },
  {
    tone: "server",
    title: { en: "Apply it whole", es: "Aplicarlo entero" },
    sub: { en: "Or not at all", es: "O nada" },
  },
];

/** How the database changes shape without losing anything. */
export function MigrationFlow() {
  const at = (i: number) => box(24 + i * 256, 28, 218, 64);
  return (
    <Diagram
      id="migrations"
      w={1040}
      h={120}
      title={{ en: "How the database changes shape", es: "Cómo cambia de forma la base de datos" }}
      desc={{
        en: "Each change is a numbered file. The steps of one file and the note that it ran are saved together, so a crash can't leave it half done.",
        es: "Cada cambio es un archivo numerado. Los pasos de un archivo y la nota de que se aplicó se guardan juntos, así que un corte no puede dejarlo a medias.",
      }}
    >
      {FLOW.map((s, i) => (
        <g key={s.title.en}>
          <Node at={at(i)} tone={s.tone} title={s.title} sub={s.sub} center />
          {i > 0 ? <Edge a={at(i - 1)} b={at(i)} sides="rl" tone={s.tone} flow /> : null}
        </g>
      ))}
    </Diagram>
  );
}
