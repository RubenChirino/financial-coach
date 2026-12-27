import {
  Cookie,
  Database,
  FileKey,
  Fingerprint,
  KeyRound,
  LockKeyhole,
  Server,
  ShieldAlert,
  Vault,
} from "lucide-react";
import { box, Diagram, Edge, Group, Label, Node } from "../lib/diagram";

/** Envelope encryption: a key that opens the key that opens the secrets. */
export function KeyEnvelope() {
  const b = {
    pin: box(40, 60, 200, 72),
    secret: box(40, 172, 200, 72),
    kek: box(336, 114, 200, 78),
    dek: box(614, 114, 196, 78),
    secrets: box(862, 114, 158, 78),
  };
  return (
    <Diagram
      id="envelope"
      w={1040}
      h={326}
      title={{ en: "A key inside an envelope", es: "Una llave dentro de un sobre" }}
      desc={{
        en: "Your PIN and the server's secret together make the key that opens the envelope. Inside is your data key, which opens your secrets. Someone who steals the database gets a sealed envelope and neither half of what opens it.",
        es: "Tu PIN y el secreto del servidor forman juntos la llave que abre el sobre. Dentro está tu clave de datos, que abre tus secretos. Quien robe la base de datos se lleva un sobre cerrado y ninguna de las dos mitades que lo abren.",
      }}
    >
      <Group
        at={box(20, 20, 240, 240)}
        label={{ en: "Not in the database", es: "Fuera de la base de datos" }}
        tone="safe"
        dashed
      />
      <Group
        at={box(600, 20, 432, 240)}
        label={{ en: "In the database, sealed", es: "En la base de datos, cerrado" }}
        tone="data"
      />
      <Node
        at={b.pin}
        icon={Fingerprint}
        tone="safe"
        title={{ en: "Your PIN", es: "Tu PIN" }}
        sub={{ en: "Only you know it", es: "Solo lo sabes tú" }}
      />
      <Node
        at={b.secret}
        icon={FileKey}
        tone="safe"
        title="APP_SECRET"
        sub={{ en: "Only the server has it", es: "Solo lo tiene el servidor" }}
      />
      <Node
        at={b.kek}
        icon={KeyRound}
        tone="server"
        title={{ en: "Envelope key", es: "Llave del sobre" }}
        sub={{ en: "Made each time, never saved", es: "Se crea cada vez, no se guarda" }}
      />
      <Node
        at={b.dek}
        icon={LockKeyhole}
        tone="data"
        title={{ en: "Data key", es: "Clave de datos" }}
        sub={{ en: "Random, one each", es: "Aleatoria, una por persona" }}
      />
      <Node
        at={b.secrets}
        icon={Vault}
        tone="data"
        title={{ en: "Secrets", es: "Secretos" }}
        sub={{ en: "Bank tokens, API keys", es: "Permisos, claves" }}
      />
      <Edge a={b.pin} b={b.kek} sides="rl" tone="safe" flow shiftB={-12} />
      <Edge a={b.secret} b={b.kek} sides="rl" tone="safe" flow shiftB={12} />
      <Edge a={b.kek} b={b.dek} sides="rl" tone="server" flow label={{ en: "opens", es: "abre" }} />
      <Edge a={b.dek} b={b.secrets} sides="rl" tone="data" flow />
      <Label x={300} y={208} size={12.5} room={270}>
        {{
          en: "scrypt makes each try slow on purpose, and without the server's secret no try can even be checked.",
          es: "scrypt hace lento cada intento a propósito, y sin el secreto del servidor ni siquiera se puede comprobar.",
        }}
      </Label>
      <Label x={24} y={284} size={12.5} room={980}>
        {{
          en: "Change your PIN and only the envelope is sealed again. The secrets inside aren't touched, so bank connections keep working.",
          es: "Si cambias el PIN, solo se vuelve a cerrar el sobre. Los secretos de dentro no se tocan, así que las conexiones con los bancos siguen funcionando.",
        }}
      </Label>
    </Diagram>
  );
}

/** Layers a request or an attacker has to pass. */
export function Defences() {
  const layers = [
    {
      en: "Reach: only this computer (127.0.0.1), or HTTPS when hosted",
      es: "Alcance: solo este ordenador (127.0.0.1), o HTTPS si está alojada",
    },
    {
      en: "Gate: a session cookie, or the lock screen",
      es: "Puerta: una cookie de sesión, o la pantalla de bloqueo",
    },
    {
      en: "Origin: writes must come from the app's own pages",
      es: "Origen: solo se escribe desde las páginas de la app",
    },
    {
      en: "Identity: the server decides who you are, every time",
      es: "Identidad: el servidor decide quién eres, cada vez",
    },
    {
      en: "Ownership: every query is limited to your rows",
      es: "Propiedad: cada consulta se limita a tus filas",
    },
  ];
  return (
    <Diagram
      id="defences"
      w={1040}
      h={392}
      title={{
        en: "What stands between a stranger and your secrets",
        es: "Qué hay entre un extraño y tus secretos",
      }}
      desc={{
        en: "Each layer assumes the one outside it may have failed. The innermost holds even if someone walks off with the file.",
        es: "Cada capa supone que la de fuera puede haber fallado. La más interna aguanta aunque alguien se lleve el archivo.",
      }}
    >
      {layers.map((label, i) => (
        <Group
          key={label.en}
          at={box(20 + i * 36, 12 + i * 38, 1000 - i * 72, 366 - i * 48)}
          label={label}
          tone={i < 2 ? "server" : "safe"}
        />
      ))}
      <Node
        at={box(262, 214, 516, 78)}
        icon={Vault}
        tone="data"
        title={{
          en: "Encryption: secrets are sealed with your own key",
          es: "Cifrado: los secretos se cierran con tu propia clave",
        }}
        sub={{
          en: "Bank tokens, provider keys and account references",
          es: "Permisos bancarios, claves de proveedores y referencias de cuentas",
        }}
      />
    </Diagram>
  );
}

/** What the browser holds and what the database holds about one session. */
export function SessionSplit() {
  const b = {
    cookie: box(40, 72, 250, 66),
    server: box(400, 72, 240, 66),
    row: box(750, 72, 250, 66),
    thief: box(750, 178, 250, 72),
  };
  return (
    <Diagram
      id="session"
      w={1040}
      h={266}
      title={{ en: "One session, two halves", es: "Una sesión, dos mitades" }}
      desc={{
        en: "The browser holds a random token and the database holds only its fingerprint. Neither half is enough on its own.",
        es: "El navegador guarda un código aleatorio y la base de datos solo su huella. Ninguna mitad basta por sí sola.",
      }}
    >
      <Group
        at={box(20, 20, 290, 138)}
        label={{ en: "In your browser", es: "En tu navegador" }}
        tone="you"
      />
      <Group
        at={box(730, 20, 290, 242)}
        label={{ en: "In the database", es: "En la base de datos" }}
        tone="data"
      />
      <Node
        at={b.cookie}
        icon={Cookie}
        tone="you"
        title={{ en: "A random token", es: "Un código aleatorio" }}
        sub={{ en: "256 bits, in a cookie", es: "256 bits, en una cookie" }}
      />
      <Node
        at={b.server}
        icon={Server}
        tone="server"
        title={{ en: "Compares fingerprints", es: "Compara huellas" }}
        sub={{ en: "SHA-256, on every request", es: "SHA-256, en cada petición" }}
      />
      <Node
        at={b.row}
        icon={Database}
        tone="data"
        title={{ en: "The fingerprint", es: "La huella" }}
        sub={{ en: "And your sealed data key", es: "Y tu clave de datos, cerrada" }}
      />
      <Node
        at={b.thief}
        icon={ShieldAlert}
        tone="out"
        title={{ en: "A stolen copy", es: "Una copia robada" }}
        sub={{ en: "Can't be turned into a cookie", es: "No se puede convertir en cookie" }}
      />
      <Edge a={b.cookie} b={b.server} sides="rl" tone="you" flow />
      <Edge a={b.row} b={b.server} sides="lr" tone="data" flow />
      <Edge a={b.row} b={b.thief} sides="bt" tone="out" dashed />
    </Diagram>
  );
}
