import { ShieldCheck } from "lucide-react";
import { redact } from "@/lib/redact";
import { Defences, KeyEnvelope, SessionSplit } from "../diagrams/security";
import { Bullets, DataTable, Files, Note, P } from "../lib/blocks";
import type { Chapter } from "../lib/chapter";
import { type Text, useWords } from "../lib/text";

/** Documentation examples, not anyone's data. */
const RAW: Text = {
  en: "Transfer to Ana, ES91 2100 0418 4502 0005 1332, ana@example.com, ID 12345678Z, card 4111 1111 1111 1111, 28001 Madrid",
  es: "Transferencia a Ana, ES91 2100 0418 4502 0005 1332, ana@example.com, DNI 12345678Z, tarjeta 4111 1111 1111 1111, 28001 Madrid",
};

function Redaction() {
  const w = useWords();
  const boxes = [
    [{ en: "What the bank wrote", es: "Lo que escribió el banco" }, w(RAW), "text-loss"],
    [{ en: "What a model receives", es: "Lo que recibe un modelo" }, redact(w(RAW)), "text-gain"],
  ] as const;
  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
      {boxes.map(([label, text, tone]) => (
        <figure key={label.en} className="space-y-3 rounded-card glass p-5">
          <figcaption className={`text-callout font-semibold ${tone}`}>{w(label)}</figcaption>
          <p className="font-mono text-callout break-words text-ink-1">{text}</p>
        </figure>
      ))}
    </div>
  );
}

export const security: Chapter = {
  slug: "security",
  part: "works",
  icon: ShieldCheck,
  hub: "coach",
  title: { en: "How it keeps your data safe", es: "Cómo protege tus datos" },
  short: { en: "Security", es: "Seguridad" },
  summary: {
    en: "Layers that don't trust each other, secrets sealed with a key only you can rebuild, and a plain list of what isn't covered.",
    es: "Capas que no se fían unas de otras, secretos cerrados con una clave que solo tú puedes rehacer, y una lista clara de lo que no cubre.",
  },
  sections: [
    {
      id: "layers",
      title: { en: "Layers", es: "Capas" },
      lead: {
        en: "A castle has a moat, a wall and a locked chest. The chest matters most, because it still works after the rest has failed.",
        es: "Un castillo tiene foso, muralla y un cofre cerrado. El cofre es lo más importante, porque sigue funcionando cuando lo demás ha fallado.",
      },
      body: () => (
        <>
          <Defences />
          <Files paths={["src/proxy.ts", "src/lib/security/csrf.ts", "docs/security.md"]} />
        </>
      ),
    },
    {
      id: "keys",
      title: {
        en: "Your PIN never opens the data directly",
        es: "Tu PIN nunca abre los datos directamente",
      },
      lead: {
        en: "It opens an envelope that holds the real key. That small detour is what makes the rest possible.",
        es: "Abre un sobre que contiene la clave real. Ese pequeño rodeo hace posible todo lo demás.",
      },
      body: () => (
        <>
          <KeyEnvelope />
          <Bullets
            items={[
              {
                en: "**A PIN is short, so guessing is made slow.** From the fourth wrong try the app makes you wait: 5 seconds, then 15, 30, 60, and 5 minutes from there on.",
                es: "**Un PIN es corto, así que adivinar se hace lento.** Desde el cuarto fallo la app te hace esperar: 5 segundos, luego 15, 30, 60, y 5 minutos a partir de ahí.",
              },
              {
                en: "**Every sealed value knows its place.** Copy it to another column or another person and it no longer opens.",
                es: "**Cada valor cerrado sabe cuál es su sitio.** Si se copia a otra columna o a otra persona, ya no se abre.",
              },
              {
                en: "**In hosted mode there's no PIN,** so the server's secret alone opens the envelope. That's weaker, and the reason local mode is the default.",
                es: "**En modo alojado no hay PIN,** así que el secreto del servidor basta para abrir el sobre. Es más débil, y por eso el modo local es el normal.",
              },
            ]}
          />
          <Note
            kind="watch"
            title={{ en: "What is and isn't encrypted", es: "Qué se cifra y qué no" }}
          >
            {{
              en: "Sealed: bank permissions, provider keys, account references. Not sealed: amounts, descriptions, goals, chats and holdings, which the app needs to search and add up. Anyone who can read the database file can read those, so protect the computer itself with a password and disk encryption.",
              es: "Cerrado: permisos bancarios, claves de proveedores, referencias de cuentas. Sin cerrar: importes, descripciones, metas, chats y posiciones, porque la app necesita buscarlos y sumarlos. Quien pueda leer el archivo de la base de datos puede leerlos, así que protege también el ordenador con contraseña y cifrado de disco.",
            }}
          </Note>
          <Files
            paths={["src/lib/crypto.ts", "src/lib/auth/keys.ts", "src/lib/security/rate-limit.ts"]}
          />
        </>
      ),
    },
    {
      id: "sessions",
      title: { en: "Staying signed in", es: "Seguir dentro" },
      lead: {
        en: "After 15 minutes without activity, the app locks itself.",
        es: "Tras 15 minutos sin actividad, la app se bloquea sola.",
      },
      body: () => (
        <>
          <SessionSplit />
          <P
            en="In hosted mode the cookie is a signed pass instead. It lasts 24 hours at most, renewed every 6 while you use it. The usual default is 30 days, too long for something that can read bank data."
            es="En modo alojado, la cookie es un pase firmado. Dura 24 horas como mucho y se renueva cada 6 mientras la usas. Lo habitual son 30 días, demasiado para algo que puede leer datos bancarios."
          />
          <Files paths={["src/lib/auth/session.ts", "src/lib/auth/oauth-config.ts"]} />
        </>
      ),
    },
    {
      id: "redaction",
      title: {
        en: "Cleaning text before any AI sees it",
        es: "Limpiar el texto antes de que lo vea una IA",
      },
      lead: {
        en: "Text from your bank is full of personal details. Account and card numbers, emails, phones, ID numbers and postcodes are masked before a model sees it, even one on your own computer.",
        es: "El texto de tu banco está lleno de datos personales. Los números de cuenta y tarjeta, correos, teléfonos, documentos de identidad y códigos postales se ocultan antes de que lo vea un modelo, incluso uno en tu propio ordenador.",
      },
      body: () => (
        <>
          <Redaction />
          <P
            en="The right-hand box isn't a mock-up: the app's own function produced it when this page was built. Notice that the name “Ana” is still there. The function looks for numbers and addresses, not for people's names. The coach never sees descriptions, only shops, totals and categories. But two tasks do send cleaned descriptions and amounts: sorting a payment from an unknown shop, and reading the first 25 lines of an unfamiliar bank file. A name in a transfer can go with them. With a model on your own computer, none of this leaves it."
            es="El recuadro de la derecha no es un dibujo: lo generó la función real de la app al construir esta página. Fíjate en que el nombre «Ana» sigue ahí. La función busca números y direcciones, no nombres de personas. El coach nunca ve descripciones, solo comercios, totales y categorías. Pero dos tareas sí envían descripciones limpias e importes: clasificar un pago de un comercio desconocido y leer las 25 primeras líneas de un archivo de banco desconocido. El nombre de una transferencia puede ir con ellas. Con un modelo en tu propio ordenador, nada de esto sale de él."
          />
          <Note kind="why">
            {{
              en: "It prefers to remove too much. Hiding an innocent number costs nothing; letting an account number through can't be undone. The type system helps too: a prompt won't accept bank text that hasn't been through this function.",
              es: "Prefiere quitar de más. Ocultar un número inocente no cuesta nada; dejar pasar un número de cuenta no tiene vuelta atrás. El sistema de tipos también ayuda: una instrucción no acepta texto del banco que no haya pasado por esta función.",
            }}
          </Note>
          <Note kind="watch" title={{ en: "What isn't masked", es: "Lo que no se oculta" }}>
            {{
              en: "What you type to the coach, the names you give your goals, and photos or scans of a trade confirmation. They reach the model as they are. A PDF with readable text is masked first.",
              es: "Lo que escribes al coach, los nombres que pones a tus metas y las fotos o escaneos de un justificante de compra. Llegan al modelo tal cual. En un PDF con texto legible, los datos se ocultan antes.",
            }}
          </Note>
          <Files
            paths={[
              "src/lib/redact.ts",
              "src/lib/llm/boundary.test.ts",
              "src/lib/investments/invoice/read.ts",
            ]}
          />
        </>
      ),
    },
    {
      id: "threats",
      title: { en: "“What if…?”", es: "«¿Y si…?»" },
      lead: {
        en: "The situations the design had in mind, and what happens in each.",
        es: "Las situaciones que se tuvieron en cuenta, y qué pasa en cada una.",
      },
      body: () => (
        <>
          <DataTable
            wide
            caption={{ en: "Threats and what happens", es: "Amenazas y qué ocurre" }}
            head={[
              { en: "What if…", es: "¿Y si…" },
              { en: "Then", es: "Entonces" },
            ]}
            rows={[
              [
                {
                  en: "someone copies the database file?",
                  es: "alguien copia el archivo de la base de datos?",
                },
                {
                  en: "They can read payments, but not bank permissions or keys. They can't guess the PIN from it either: that also needs the server's secret.",
                  es: "Puede leer los pagos, pero no los permisos bancarios ni las claves. Tampoco puede deducir el PIN: hace falta además el secreto del servidor.",
                },
              ],
              [
                {
                  en: "a website tries to act in my name?",
                  es: "una web intenta actuar en mi nombre?",
                },
                {
                  en: "Writes from any other site are refused.",
                  es: "Se rechazan las escrituras desde cualquier otro sitio.",
                },
              ],
              [
                {
                  en: "a malicious script gets into a page?",
                  es: "un script malicioso se cuela en una página?",
                },
                {
                  en: "The browser runs only scripts that carry that response's one-time code, so an injected one doesn't start. Ordinary requests to other sites are blocked too.",
                  es: "El navegador solo ejecuta scripts que llevan el código de un solo uso de esa respuesta, así que uno inyectado no arranca. Las peticiones normales a otros sitios también se bloquean.",
                },
              ],
              [
                {
                  en: "a shop's name contains orders for the AI?",
                  es: "el nombre de un comercio contiene órdenes para la IA?",
                },
                {
                  en: "The coach can't change your data: its only tool draws a chart. For investments, code decides every weight.",
                  es: "El coach no puede cambiar tus datos: su única herramienta dibuja un gráfico. En inversiones, el código decide cada peso.",
                },
              ],
              [
                { en: "a library turns malicious?", es: "una librería se vuelve maliciosa?" },
                {
                  en: "New versions wait a day, install scripts are blocked, and development runs inside a container.",
                  es: "Las versiones nuevas esperan un día, los scripts de instalación están bloqueados y el desarrollo se hace dentro de un contenedor.",
                },
              ],
              [
                { en: "I forget my PIN?", es: "olvido mi PIN?" },
                {
                  en: "The owner can reset someone else's: history stays, bank connections must be made again. Nobody can reset the owner's, so keep a backup and your `APP_SECRET`.",
                  es: "La persona propietaria puede restablecer el de otra: el historial se queda, las conexiones se rehacen. Nadie puede restablecer el suyo, así que guarda una copia y tu `APP_SECRET`.",
                },
              ],
              [
                {
                  en: "I share the computer with someone I don't trust?",
                  es: "comparto el ordenador con alguien de quien no me fío?",
                },
                {
                  en: "Use separate installs. Between people on one install, the app keeps the wall, not cryptography.",
                  es: "Usad instalaciones separadas. Entre personas de una misma instalación, el muro lo pone la app, no la criptografía.",
                },
              ],
            ]}
          />
          <P
            en="The project also looked at quantum computers: everything it encrypts itself uses methods that hold up. The notes are in [[docs/pqc-readiness.md]]. The full threat model is in [[docs/security.md]]."
            es="El proyecto también ha mirado los ordenadores cuánticos: todo lo que cifra por su cuenta usa métodos que aguantan. Las notas están en [[docs/pqc-readiness.md]]. El modelo de amenazas completo, en [[docs/security.md]]."
          />
        </>
      ),
    },
  ],
};
