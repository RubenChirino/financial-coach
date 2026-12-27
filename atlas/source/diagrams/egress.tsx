import {
  Building2,
  CandlestickChart,
  Coins,
  House,
  Landmark,
  LockKeyhole,
  Mail,
  Newspaper,
  ShieldCheck,
  Sparkles,
  UserCheck,
} from "lucide-react";
import { box, Diagram, Edge, Group, Node } from "../lib/diagram";

const HOME = box(36, 204, 210, 112);
const FILTER = box(322, 204, 180, 112);
const OUT = [70, 146, 222, 298, 374, 450].map((y) => box(752, y, 268, 60));

/** Everything that can leave the server, and in what shape. */
export function EgressMap() {
  const at = (i: number) => OUT[i] as (typeof OUT)[number];
  return (
    <Diagram
      id="egress"
      w={1040}
      h={540}
      title={{
        en: "What can leave, and what it looks like",
        es: "Qué puede salir, y con qué aspecto",
      }}
      desc={{
        en: "All traffic starts at the app's server, never in your browser. The words on each line sum up what that service receives. Ollama isn't here because it runs on your own computer.",
        es: "Todo el tráfico sale del servidor de la app, nunca de tu navegador. Las palabras de cada línea resumen lo que recibe ese servicio. Ollama no aparece porque funciona en tu propio ordenador.",
      }}
    >
      <Group
        at={box(20, 14, 496, 512)}
        label={{
          en: "Your computer (or your hosted copy)",
          es: "Tu ordenador (o tu copia alojada)",
        }}
        tone="server"
      />
      <Group
        at={box(736, 14, 300, 512)}
        label={{ en: "Other people's computers", es: "Ordenadores de otros" }}
        tone="out"
        dashed
      />
      <Node
        at={HOME}
        icon={House}
        tone="server"
        title={{ en: "Your full data", es: "Todos tus datos" }}
        sub={{
          en: "Balances, payments, names, holdings",
          es: "Saldos, pagos, nombres, posiciones",
        }}
      />
      <Node
        at={FILTER}
        icon={ShieldCheck}
        tone="safe"
        title={{ en: "Only what's needed", es: "Solo lo necesario" }}
        sub={{ en: "Redact, round, or don't send", es: "Depurar, redondear o no enviar" }}
      />
      <Edge a={HOME} b={FILTER} sides="rl" tone="server" flow />
      <Node
        at={at(0)}
        icon={Landmark}
        tone="bank"
        title="GoCardless · TrueLayer"
        sub={{ en: "Bank balances and payments", es: "Saldos y pagos de tus bancos" }}
      />
      <Node
        at={at(1)}
        icon={Sparkles}
        tone="ai"
        title="Claude · OpenAI · Gemini"
        sub={{ en: "If you choose a cloud model", es: "Si eliges un modelo en la nube" }}
      />
      <Node
        at={at(2)}
        icon={CandlestickChart}
        tone="market"
        title="EODHD"
        sub={{ en: "Prices, splits, dividends", es: "Precios, splits, dividendos" }}
      />
      <Node
        at={at(3)}
        icon={Coins}
        tone="market"
        title={{ en: "ECB · FRED", es: "BCE · FRED" }}
        sub={{ en: "Exchange and interest rates", es: "Tipos de cambio y de interés" }}
      />
      <Node
        at={at(4)}
        icon={Newspaper}
        tone="market"
        title={{ en: "SEC · Google News", es: "SEC · Google News" }}
        sub={{ en: "Company filings, headlines", es: "Cuentas de empresas, titulares" }}
      />
      <Node
        at={at(5)}
        icon={Mail}
        tone="plain"
        title="Resend"
        sub={{ en: "Hosted mode, if you opt in", es: "Modo alojado, si lo permites" }}
      />
      <Edge
        a={FILTER}
        b={at(0)}
        sides="rl"
        at={560}
        labelLast
        labelAt={0.46}
        tone="bank"
        labelRoom={150}
        label={{ en: "permission to read", es: "permiso de lectura" }}
      />
      <Edge
        a={FILTER}
        b={at(1)}
        sides="rl"
        at={560}
        labelLast
        labelAt={0.46}
        tone="ai"
        labelRoom={150}
        label={{
          en: "masked bank text, your questions",
          es: "texto con datos ocultos, tus preguntas",
        }}
      />
      <Edge
        a={FILTER}
        b={at(2)}
        sides="rl"
        at={560}
        labelLast
        labelAt={0.46}
        tone="market"
        labelRoom={150}
        label={{ en: "ticker symbols", es: "símbolos" }}
      />
      <Edge
        a={FILTER}
        b={at(3)}
        sides="rl"
        at={560}
        labelLast
        labelAt={0.46}
        tone="market"
        labelRoom={150}
        label={{ en: "fixed series names", es: "series fijas" }}
      />
      <Edge
        a={FILTER}
        b={at(4)}
        sides="rl"
        at={560}
        labelLast
        labelAt={0.46}
        tone="market"
        labelRoom={150}
        label={{ en: "a fixed list, same for all", es: "lista fija, igual para todos" }}
      />
      <Edge
        a={FILTER}
        b={at(5)}
        sides="rl"
        at={560}
        labelLast
        labelAt={0.46}
        tone="plain"
        labelRoom={150}
        label={{ en: "insight summaries", es: "resumen de avisos" }}
      />
    </Diagram>
  );
}

const A = {
  you: box(28, 116, 150, 72),
  app: box(262, 116, 168, 72),
  agg: box(514, 116, 190, 72),
  bank: box(800, 116, 212, 72),
  consent: box(514, 240, 190, 72),
};

/** How a bank gets connected, and the one permission it gives. */
export function BankLink() {
  return (
    <Diagram
      id="bank-link"
      w={1040}
      h={334}
      title={{ en: "Connecting a bank", es: "Conectar un banco" }}
      desc={{
        en: "You sign in on your bank's own page, so the app never sees your bank password. What comes back is a permission to read that expires by itself.",
        es: "Entras en la página de tu propio banco, así que la app nunca ve tu contraseña bancaria. Lo que vuelve es un permiso de lectura que caduca solo.",
      }}
    >
      <Node
        at={A.you}
        icon={UserCheck}
        tone="you"
        title={{ en: "You", es: "Tú" }}
        sub={{ en: "Pick a bank", es: "Eliges banco" }}
      />
      <Node
        at={A.app}
        icon={House}
        tone="server"
        title={{ en: "The app", es: "La app" }}
        sub={{ en: "Asks to read", es: "Pide leer" }}
      />
      <Node
        at={A.agg}
        icon={Building2}
        tone="bank"
        title={{ en: "Aggregator", es: "Agregador" }}
        sub="GoCardless / TrueLayer"
      />
      <Node
        at={A.bank}
        icon={Landmark}
        tone="bank"
        title={{ en: "Your bank", es: "Tu banco" }}
        sub={{ en: "You approve there", es: "Allí lo apruebas" }}
      />
      <Edge a={A.you} b={A.app} sides="rl" tone="you" flow label="1" />
      <Edge a={A.app} b={A.agg} sides="rl" tone="server" flow label="2" />
      <Edge a={A.agg} b={A.bank} sides="rl" tone="bank" flow label="3" />
      <Node
        at={A.consent}
        icon={ShieldCheck}
        tone="safe"
        title={{ en: "Consent", es: "Consentimiento" }}
        sub={{ en: "Read only, with an end date", es: "Solo lectura, con fecha de fin" }}
      />
      <Edge a={A.bank} b={A.consent} sides="br" tone="safe" label="4" />
      <Edge
        a={A.consent}
        b={A.app}
        sides="lb"
        tone="safe"
        flow
        label={{ en: "5 · stored encrypted", es: "5 · se guarda cifrado" }}
        labelRoom={170}
      />
      <Group
        at={box(496, 74, 532, 130)}
        label={{ en: "Regulated companies (PSD2)", es: "Empresas reguladas (PSD2)" }}
        tone="bank"
        dashed
      />
      <Node
        at={box(28, 16, 402, 48)}
        icon={LockKeyhole}
        soft
        title={{
          en: "Your bank password never passes through here",
          es: "Tu contraseña del banco nunca pasa por aquí",
        }}
      />
    </Diagram>
  );
}
