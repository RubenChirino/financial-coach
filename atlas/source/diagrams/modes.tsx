import { Bot, Cloud, Database, Fingerprint, Laptop, LogIn, Server, Sparkles } from "lucide-react";
import { box, Diagram, Edge, Group, Node } from "../lib/diagram";

const A = {
  localIn: box(44, 62, 220, 66),
  localDb: box(44, 158, 220, 66),
  localAi: box(44, 254, 220, 66),
  hostIn: box(776, 62, 220, 66),
  hostDb: box(776, 158, 220, 66),
  hostAi: box(776, 254, 220, 66),
  seam: box(400, 62, 240, 66),
  drizzle: box(400, 158, 240, 66),
  resolver: box(400, 254, 240, 66),
  app: box(400, 372, 240, 66),
};

/** Same code in the middle, two sets of parts at the sides. */
export function TwoModes() {
  return (
    <Diagram
      id="two-modes"
      w={1040}
      h={460}
      title={{ en: "One codebase, two modes", es: "Un solo código, dos modos" }}
      desc={{
        en: "The parts that differ sit at the sides. Each pair meets at one point in the middle, and everything below those points is the same code in both modes.",
        es: "Las partes que cambian están a los lados. Cada pareja se junta en un único punto en el centro, y todo lo que hay debajo es el mismo código en los dos modos.",
      }}
    >
      <Group
        at={box(24, 14, 260, 326)}
        label={{ en: "Local mode · your computer", es: "Modo local · tu ordenador" }}
        tone="server"
      />
      <Group
        at={box(756, 14, 260, 326)}
        label={{ en: "Hosted mode · the cloud", es: "Modo alojado · la nube" }}
        tone="data"
      />
      <Node
        at={A.localIn}
        icon={Fingerprint}
        tone="server"
        title={{ en: "4-digit PIN", es: "PIN de 4 cifras" }}
        sub={{ en: "Up to 8 people at home", es: "Hasta 8 personas en casa" }}
      />
      <Node
        at={A.localDb}
        icon={Laptop}
        tone="server"
        title={{ en: "SQLite file", es: "Archivo SQLite" }}
        sub={{ en: "On your disk", es: "En tu disco" }}
      />
      <Node
        at={A.localAi}
        icon={Bot}
        tone="server"
        title="Ollama"
        sub={{ en: "Free and private", es: "Gratis y privado" }}
      />
      <Node
        at={A.hostIn}
        icon={LogIn}
        tone="data"
        title={{ en: "Account sign-in", es: "Acceso con cuenta" }}
        sub="Google, Microsoft, GitHub"
      />
      <Node
        at={A.hostDb}
        icon={Cloud}
        tone="data"
        title="Turso"
        sub={{ en: "SQLite over HTTPS", es: "SQLite por HTTPS" }}
      />
      <Node
        at={A.hostAi}
        icon={Sparkles}
        tone="data"
        title="Gemini"
        sub={{ en: "Or Claude, or OpenAI", es: "O Claude, u OpenAI" }}
      />
      <Node
        at={A.seam}
        icon={Fingerprint}
        tone="safe"
        title="getCurrentSession()"
        sub={{ en: "Who are you?", es: "¿Quién eres?" }}
      />
      <Node
        at={A.drizzle}
        icon={Database}
        tone="safe"
        title="DATABASE_URL"
        sub={{ en: "Where is the data?", es: "¿Dónde están los datos?" }}
      />
      <Node
        at={A.resolver}
        icon={Bot}
        tone="safe"
        title="resolveProvider()"
        sub={{ en: "Which model answers?", es: "¿Qué modelo responde?" }}
      />
      {(
        [
          [A.localIn, A.hostIn, A.seam],
          [A.localDb, A.hostDb, A.drizzle],
          [A.localAi, A.hostAi, A.resolver],
        ] as const
      ).map(([l, r, m]) => (
        <g key={m.y}>
          <Edge a={l} b={m} sides="rl" tone="server" flow />
          <Edge a={r} b={m} sides="lr" tone="data" flow />
        </g>
      ))}
      <Edge a={A.resolver} b={A.app} sides="bt" tone="safe" />
      <Node
        at={A.app}
        icon={Server}
        tone="plain"
        title={{ en: "The rest of the app", es: "El resto de la app" }}
        sub={{ en: "Doesn't know the mode", es: "No sabe en qué modo está" }}
      />
    </Diagram>
  );
}
