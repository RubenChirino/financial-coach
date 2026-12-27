import { Hammer } from "lucide-react";
import { DeliveryPipeline } from "../diagrams/delivery";
import { Bullets, DataTable, Files, Note, P, Steps } from "../lib/blocks";
import type { Chapter } from "../lib/chapter";
import { RepoFile, Rich, type Text, useWords } from "../lib/text";

function Commands({ lines }: { lines: readonly { code: string; about: Text }[] }) {
  const w = useWords();
  return (
    <dl className="divide-y divide-stroke rounded-card glass">
      {lines.map((l) => (
        <div key={l.code} className="space-y-1 px-5 py-4">
          <dt className="overflow-x-auto font-mono text-callout whitespace-nowrap text-ink-1">
            {l.code}
          </dt>
          <dd className="text-callout text-ink-2">
            <Rich>{w(l.about)}</Rich>
          </dd>
        </div>
      ))}
    </dl>
  );
}

const TREE: readonly { path: string; depth: 0 | 1 | 2; about: Text }[] = [
  {
    path: "src/app/",
    depth: 0,
    about: {
      en: "Pages and API routes. The folder names are the addresses",
      es: "Páginas y rutas API. Los nombres de carpeta son las direcciones",
    },
  },
  {
    path: "src/components/",
    depth: 0,
    about: { en: "Everything you see", es: "Todo lo que se ve" },
  },
  {
    path: "src/components/ui/",
    depth: 1,
    about: { en: "Buttons, cards, sheets", es: "Botones, tarjetas, paneles" },
  },
  { path: "src/components/charts/", depth: 1, about: { en: "The charts", es: "Los gráficos" } },
  {
    path: "src/components/shell/",
    depth: 1,
    about: { en: "Navigation and the background tides", es: "La navegación y las mareas de fondo" },
  },
  {
    path: "src/lib/",
    depth: 0,
    about: { en: "The thinking. One folder per subject", es: "La lógica. Una carpeta por tema" },
  },
  {
    path: "src/lib/auth/",
    depth: 1,
    about: { en: "PIN, sessions, people", es: "PIN, sesiones, personas" },
  },
  {
    path: "src/lib/ingest/",
    depth: 1,
    about: { en: "The one road in for payments", es: "El único camino de entrada de pagos" },
  },
  {
    path: "src/lib/llm/",
    depth: 1,
    about: { en: "The one door to AI models", es: "La única puerta a los modelos de IA" },
  },
  {
    path: "src/lib/investments/",
    depth: 1,
    about: { en: "Ledger, plans, monitoring", es: "Libro, planes, vigilancia" },
  },
  {
    path: "src/db/",
    depth: 0,
    about: {
      en: "The design of the database and its history",
      es: "El diseño de la base de datos y su historia",
    },
  },
  {
    path: "src/styles/tides/",
    depth: 0,
    about: { en: "Colours, type, glass, motion", es: "Colores, letra, cristal, movimiento" },
  },
  {
    path: "src/messages/",
    depth: 0,
    about: { en: "Every word, in both languages", es: "Todas las palabras, en los dos idiomas" },
  },
  {
    path: "scripts/",
    depth: 0,
    about: {
      en: "Tools: migrate, seed, build icons",
      es: "Herramientas: migrar, sembrar datos, crear iconos",
    },
  },
  {
    path: "e2e/visual/",
    depth: 0,
    about: {
      en: "The photographer of the visual review",
      es: "El fotógrafo de la revisión visual",
    },
  },
  {
    path: "docs/",
    depth: 0,
    about: { en: "Security, banks, AI providers", es: "Seguridad, bancos, proveedores de IA" },
  },
  {
    path: "design/",
    depth: 0,
    about: { en: "The first design, as a prototype", es: "El primer diseño, como prototipo" },
  },
  { path: "atlas/", depth: 0, about: { en: "You are here", es: "Estás aquí" } },
];

function Tree() {
  const w = useWords();
  return (
    <ul className="list-none rounded-card glass p-3">
      {TREE.map((t) => (
        <li
          key={t.path}
          className="grid grid-cols-1 gap-x-6 gap-y-0.5 rounded-control px-3 py-2 sm:grid-cols-[17rem_1fr]"
          style={{ paddingLeft: `${0.75 + t.depth * 1.5}rem` }}
        >
          <RepoFile path={t.path} />
          <span className="text-callout text-ink-2">{w(t.about)}</span>
        </li>
      ))}
    </ul>
  );
}

const GLOSSARY: readonly (readonly [string | Text, Text])[] = [
  [
    "AIS / PIS",
    {
      en: "Permission to read an account / permission to pay from it. The app only ever asks for the first.",
      es: "Permiso para leer una cuenta / permiso para pagar desde ella. La app solo pide el primero.",
    },
  ],
  [
    "CSP",
    {
      en: "Content Security Policy: a list the browser enforces of which scripts may run.",
      es: "Content Security Policy: una lista que aplica el navegador con los scripts que pueden ejecutarse.",
    },
  ],
  [
    "CSRF",
    {
      en: "A trick where another website makes your browser act in your name.",
      es: "Un truco en el que otra web hace que tu navegador actúe en tu nombre.",
    },
  ],
  [
    { en: "Data key (DEK)", es: "Clave de datos (DEK)" },
    {
      en: "The random key that encrypts one person's secrets.",
      es: "La clave aleatoria que cifra los secretos de una persona.",
    },
  ],
  [
    "FIFO",
    {
      en: "First in, first out: the units you bought first are the ones you sell first.",
      es: "Primero en entrar, primero en salir: lo primero que compraste es lo primero que vendes.",
    },
  ],
  [
    { en: "Hub", es: "Zona (hub)" },
    { en: "One of the five places of the app.", es: "Uno de los cinco sitios de la app." },
  ],
  [
    { en: "Idempotent", es: "Idempotente" },
    {
      en: "Doing it twice has the same effect as doing it once.",
      es: "Hacerlo dos veces tiene el mismo efecto que hacerlo una.",
    },
  ],
  [
    { en: "Ledger", es: "Libro de operaciones" },
    {
      en: "A list of what happened, from which everything else is worked out.",
      es: "Una lista de lo que ha pasado, de la que se calcula todo lo demás.",
    },
  ],
  [
    "LLM",
    {
      en: "Large language model: the kind of AI that writes text.",
      es: "Gran modelo de lenguaje: el tipo de IA que escribe texto.",
    },
  ],
  [
    { en: "Migration", es: "Migración" },
    {
      en: "A numbered step that changes the shape of the database.",
      es: "Un paso numerado que cambia la forma de la base de datos.",
    },
  ],
  [
    "PSD2",
    {
      en: "The European rules that let you share your bank data with an app you choose.",
      es: "Las normas europeas que te permiten compartir tus datos bancarios con la app que elijas.",
    },
  ],
  [
    { en: "Redaction", es: "Depuración" },
    {
      en: "Removing personal details from a text before it goes anywhere.",
      es: "Quitar los datos personales de un texto antes de enviarlo.",
    },
  ],
  [
    "RSC",
    {
      en: "React Server Component: a piece of page that runs on the server and arrives as HTML.",
      es: "React Server Component: un trozo de página que se ejecuta en el servidor y llega como HTML.",
    },
  ],
  [
    { en: "Seam", es: "Costura" },
    {
      en: "The single place where a part can be swapped.",
      es: "El único sitio donde se puede cambiar una pieza.",
    },
  ],
  [
    { en: "Sleeve", es: "Parte de la cartera (sleeve)" },
    {
      en: "One part of an investment plan, such as bonds or cash.",
      es: "Una parte de un plan de inversión, como bonos o efectivo.",
    },
  ],
  [
    { en: "Token (design)", es: "Token (de diseño)" },
    {
      en: "A named design value, such as `--gain`.",
      es: "Un valor de diseño con nombre, como `--gain`.",
    },
  ],
];

export const delivery: Chapter = {
  slug: "delivery",
  part: "built",
  icon: Hammer,
  hub: "neutral",
  title: { en: "How it's built and kept healthy", es: "Cómo se construye y se cuida" },
  short: { en: "How it's built", es: "Cómo se construye" },
  summary: {
    en: "How a change gets in, what stops a bad one, where each thing lives, and how to run it yourself.",
    es: "Cómo entra un cambio, qué frena uno malo, dónde vive cada cosa y cómo ponerla en marcha.",
  },
  sections: [
    {
      id: "pipeline",
      title: { en: "The road to main", es: "El camino hasta main" },
      lead: {
        en: "Changes arrive as pull requests, the author's own included, and four checks meet each one.",
        es: "Los cambios llegan como pull requests, también los del autor, y cuatro comprobaciones reciben a cada uno.",
      },
      body: () => (
        <>
          <DeliveryPipeline />
          <Files
            paths={[
              ".github/workflows/ci.yml",
              ".github/workflows/codeql.yml",
              ".githooks/pre-commit",
            ]}
          />
        </>
      ),
    },
    {
      id: "tests",
      title: { en: "What gets tested, and why there", es: "Qué se prueba, y por qué ahí" },
      lead: {
        en: "Effort goes where a mistake would hurt: money, keys and privacy.",
        es: "El esfuerzo va donde un error haría daño: dinero, claves y privacidad.",
      },
      body: () => (
        <>
          <DataTable
            caption={{ en: "Kinds of checks", es: "Tipos de comprobación" }}
            head={[
              { en: "Check", es: "Comprobación" },
              { en: "Question it answers", es: "Pregunta que responde" },
            ]}
            rows={[
              [
                { en: "Unit tests", es: "Pruebas unitarias" },
                {
                  en: "Is the arithmetic right? Encryption, redaction, dates, lots, tax",
                  es: "¿Está bien la aritmética? Cifrado, depuración, fechas, lotes, impuestos",
                },
              ],
              [
                { en: "Database tests", es: "Pruebas de base de datos" },
                {
                  en: "Does it work on a real database? A fresh one in memory each time",
                  es: "¿Funciona en una base de datos real? Una nueva en memoria cada vez",
                },
              ],
              [
                { en: "Boundary tests", es: "Pruebas de fronteras" },
                {
                  en: "Did anyone call a model from outside the gateway? Is there a stray colour?",
                  es: "¿Alguien llamó a un modelo fuera de la pasarela? ¿Hay un color suelto?",
                },
              ],
              [
                { en: "Contrast test", es: "Prueba de contraste" },
                {
                  en: "Can every text be read, on every background?",
                  es: "¿Se lee cada texto, sobre cada fondo?",
                },
              ],
              [
                { en: "Visual review", es: "Revisión visual" },
                {
                  en: "Did any page change its looks? It shows; a person decides",
                  es: "¿Ha cambiado de aspecto alguna página? Lo enseña; decide una persona",
                },
              ],
              [
                { en: "AI evaluation", es: "Evaluación de la IA" },
                {
                  en: "How well does a model follow the rules? Run by hand, on invented cases",
                  es: "¿Cómo de bien sigue un modelo las reglas? Se lanza a mano, con casos inventados",
                },
              ],
              [
                { en: "The atlas test", es: "La prueba del atlas" },
                {
                  en: "Is every table, library, page and chart explained here?",
                  es: "¿Están explicadas aquí todas las tablas, librerías, páginas y gráficos?",
                },
              ],
            ]}
          />
          <Files
            paths={[
              "src/test/db-fixture.ts",
              "src/lib/llm/boundary.test.ts",
              "e2e/visual/README.md",
              "evals/invest.eval.ts",
            ]}
          />
        </>
      ),
    },
    {
      id: "containers",
      title: {
        en: "Nothing runs on the bare computer",
        es: "Nada se ejecuta directamente en el ordenador",
      },
      lead: {
        en: "Development happens inside a container: a sealed room with the project in it and nothing else of yours.",
        es: "Se desarrolla dentro de un contenedor: una habitación cerrada con el proyecto dentro y nada más tuyo.",
      },
      body: () => (
        <>
          <Bullets
            items={[
              {
                en: "**A bad library can only reach the project,** not your photos, passwords or other work.",
                es: "**Una librería maliciosa solo llega al proyecto,** no a tus fotos, contraseñas ni otros trabajos.",
              },
              {
                en: "**The history is read-only** in there, so nothing can plant a trap that Git would run later.",
                es: "**El historial es de solo lectura** ahí dentro, así nada puede dejar una trampa que Git ejecute después.",
              },
              {
                en: "**The checks before a commit are stricter still:** no network, no secrets, and only a snapshot of what's being saved.",
                es: "**Las comprobaciones previas a un commit son aún más estrictas:** sin red, sin secretos, y solo con una copia de lo que se guarda.",
              },
            ]}
          />
          <Files paths={["compose.yaml", "compose.hooks.yaml", ".devcontainer/Dockerfile"]} />
        </>
      ),
    },
    {
      id: "run",
      title: { en: "Run it yourself", es: "Ponla en marcha" },
      lead: {
        en: "With Docker installed, five commands. The full guide, step by step, is [[SETUP.md]].",
        es: "Con Docker instalado, cinco comandos. La guía completa, paso a paso, es [[SETUP.md]].",
      },
      body: () => (
        <>
          <Commands
            lines={[
              {
                code: "cp .env.example .env.local",
                about: {
                  en: "Then set `APP_SECRET` in it: a long random text, at least 32 characters. Keep a copy somewhere safe.",
                  es: "Después, pon en él `APP_SECRET`: un texto aleatorio largo, de 32 caracteres o más. Guarda una copia en lugar seguro.",
                },
              },
              {
                code: "docker compose run --rm dev pnpm install --frozen-lockfile",
                about: {
                  en: "Installs the libraries, inside the container.",
                  es: "Instala las librerías, dentro del contenedor.",
                },
              },
              {
                code: "docker compose run --rm dev pnpm db:migrate",
                about: { en: "Creates the database.", es: "Crea la base de datos." },
              },
              {
                code: "docker compose up dev",
                about: {
                  en: "Starts the app at `http://127.0.0.1:3000`.",
                  es: "Arranca la app en `http://127.0.0.1:3000`.",
                },
              },
              {
                code: "docker compose run --rm --service-ports dev pnpm run atlas",
                about: {
                  en: "Opens this atlas at the same address. Stop the app first: both use port 3000.",
                  es: "Abre este atlas en la misma dirección. Para antes la app: ambos usan el puerto 3000.",
                },
              },
            ]}
          />
          <Note kind="watch" title={{ en: "About APP_SECRET", es: "Sobre APP_SECRET" }}>
            {{
              en: "It's half of what opens your encrypted data and your backups. Lose it and they can't be opened, by you or anyone.",
              es: "Es la mitad de lo que abre tus datos cifrados y tus copias. Si lo pierdes, no se podrán abrir, ni tú ni nadie.",
            }}
          </Note>
        </>
      ),
    },
    {
      id: "map",
      title: { en: "Where things live", es: "Dónde vive cada cosa" },
      lead: {
        en: "Looking for something? What you see is in `components`; why it behaves that way is in `lib`.",
        es: "¿Buscas algo? Lo que se ve está en `components`; por qué se comporta así, en `lib`.",
      },
      body: () => <Tree />,
    },
    {
      id: "change",
      title: { en: "Making a change", es: "Hacer un cambio" },
      lead: {
        en: "Small and focused beats big and sprawling.",
        es: "Pequeño y centrado mejor que grande y disperso.",
      },
      body: () => (
        <>
          <Steps
            items={[
              {
                title: { en: "Start a branch from main", es: "Crea una rama desde main" },
                body: {
                  en: "Named after what it does: `feat/…`, `fix/…`, `docs/…`.",
                  es: "Con el nombre de lo que hace: `feat/…`, `fix/…`, `docs/…`.",
                },
              },
              {
                title: { en: "Find the one place", es: "Busca el sitio único" },
                body: {
                  en: "Most things have one: the gateway, the import road, the list of hubs. Change it there.",
                  es: "Casi todo tiene uno: la pasarela, el camino de entrada, la lista de zonas. Cámbialo ahí.",
                },
              },
              {
                title: { en: "Write both languages", es: "Escribe los dos idiomas" },
                body: {
                  en: "Spanish and English, in the same change.",
                  es: "Español e inglés, en el mismo cambio.",
                },
              },
              {
                title: { en: "Test what could hurt", es: "Prueba lo que puede hacer daño" },
                body: {
                  en: "Money, keys, privacy and imports always come with tests.",
                  es: "Dinero, claves, privacidad e importaciones siempre llevan pruebas.",
                },
              },
              {
                title: { en: "Explain why", es: "Explica por qué" },
                body: {
                  en: "The change shows what. The pull request should say why.",
                  es: "El cambio enseña qué. La pull request debe decir por qué.",
                },
              },
            ]}
          />
          <P
            en="If your change adds a table, a library, a page or a chart, describe it here too, in `atlas/source/`, then run `pnpm atlas:build` in the container. A test will remind you."
            es="Si tu cambio añade una tabla, una librería, una página o un gráfico, cuéntalo también aquí, en `atlas/source/`, y ejecuta `pnpm atlas:build` en el contenedor. Una prueba te lo recordará."
          />
          <Files paths={["CONTRIBUTING.md", "atlas/README.md"]} />
        </>
      ),
    },
    {
      id: "glossary",
      title: { en: "Glossary", es: "Glosario" },
      lead: {
        en: "The words that kept coming up.",
        es: "Las palabras que más han salido.",
      },
      body: () => (
        <DataTable
          caption={{ en: "Glossary", es: "Glosario" }}
          head={[
            { en: "Word", es: "Palabra" },
            { en: "Meaning", es: "Significado" },
          ]}
          rows={GLOSSARY}
        />
      ),
    },
  ],
};
