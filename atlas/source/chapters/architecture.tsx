import { EyeOff, HeartHandshake, House, Network, ShieldHalf } from "lucide-react";
import { SystemBoard } from "../diagrams/board";
import { TwoModes } from "../diagrams/modes";
import { Bullets, Cards, DataTable, Files, Note, P } from "../lib/blocks";
import type { Chapter } from "../lib/chapter";

export const architecture: Chapter = {
  slug: "architecture",
  part: "works",
  icon: Network,
  hub: "plan",
  title: { en: "How the pieces fit together", es: "Cómo encajan las piezas" },
  short: { en: "Architecture", es: "Arquitectura" },
  summary: {
    en: "One server does all the work. Your browser talks only to it, and it decides what, if anything, ever leaves your computer.",
    es: "Un solo servidor hace todo el trabajo. Tu navegador habla solo con él, y él decide qué sale de tu ordenador, si es que sale algo.",
  },
  sections: [
    {
      id: "promises",
      title: {
        en: "Four promises that shape everything",
        es: "Cuatro promesas que dan forma a todo",
      },
      lead: {
        en: "Almost every technical choice in the project follows from these four. When two of them clash, the first one listed wins.",
        es: "Casi todas las decisiones técnicas del proyecto salen de estas cuatro. Cuando dos chocan, gana la que va antes.",
      },
      body: () => (
        <Cards
          items={[
            {
              Icon: EyeOff,
              title: {
                en: "Privacy is how it's built, not a setting",
                es: "La privacidad es la forma de construirla, no un ajuste",
              },
              body: {
                en: "By default nothing leaves your machine. Anything that does is deliberate and as small as possible, and text from your bank has its account numbers and other identifiers masked.",
                es: "Por defecto nada sale de tu máquina. Lo que sale es a propósito y lo mínimo posible, y en el texto de tu banco se ocultan números de cuenta y otros identificadores.",
              },
            },
            {
              Icon: House,
              title: {
                en: "Home first, cloud if you want it",
                es: "Primero en casa, en la nube si quieres",
              },
              body: {
                en: "The reference version is a program on your laptop with a database file beside it. The hosted version is the same code with other parts plugged in.",
                es: "La versión de referencia es un programa en tu portátil con un archivo de base de datos al lado. La versión alojada es el mismo código con otras piezas conectadas.",
              },
            },
            {
              Icon: ShieldHalf,
              title: {
                en: "A bug can only do so much",
                es: "Un fallo solo puede llegar hasta cierto punto",
              },
              body: {
                en: "Any layer may fail one day, so the others limit the damage: read-only bank access, encrypted secrets, data separated by user, and limits before anything that costs money.",
                es: "Cualquier capa puede fallar algún día, así que las demás limitan el daño: acceso bancario de solo lectura, secretos cifrados, datos separados por usuario y límites antes de todo lo que cuesta dinero.",
              },
            },
            {
              Icon: HeartHandshake,
              title: { en: "Software that's honest", es: "Software honesto" },
              body: {
                en: "The coach doesn't make up numbers, forecasts are sums you can check, and when the app doesn't know something it says so.",
                es: "El coach no se inventa números, las previsiones son sumas que puedes comprobar y, cuando la app no sabe algo, lo dice.",
              },
            },
          ]}
        />
      ),
    },
    {
      id: "board",
      title: { en: "The system on one board", es: "El sistema en un solo plano" },
      lead: {
        en: "Think of a small office: a gate, three counters, five departments behind them, and a filing cabinet. Only some departments are allowed to phone outside.",
        es: "Piensa en una oficina pequeña: una puerta, tres ventanillas, cinco departamentos detrás y un archivador. Solo algunos departamentos pueden llamar fuera.",
      },
      body: () => <SystemBoard />,
    },
    {
      id: "modes",
      title: { en: "Two ways to run the same app", es: "Dos formas de ejecutar la misma app" },
      lead: {
        en: "At home it's a private program for one household. In the cloud it's a website for family or friends. One setting, `AUTH_MODE`, chooses.",
        es: "En casa es un programa privado para un hogar. En la nube es una web para familia o amigos. Lo decide un solo ajuste, `AUTH_MODE`.",
      },
      body: () => (
        <>
          <TwoModes />
          <DataTable
            caption={{
              en: "Local and hosted mode compared",
              es: "Modo local y alojado comparados",
            }}
            head={[
              "",
              { en: "Local (the default)", es: "Local (por defecto)" },
              { en: "Hosted", es: "Alojado" },
            ]}
            rows={[
              [
                { en: "People", es: "Personas" },
                {
                  en: "1 to 8 on one computer, each with a PIN; one is the owner",
                  es: "De 1 a 8 en un ordenador, cada una con su PIN; una es la propietaria",
                },
                { en: "Many, one per sign-in account", es: "Muchas, una por cuenta de acceso" },
              ],
              [
                { en: "What opens your secrets", es: "Qué abre tus secretos" },
                {
                  en: "Your PIN **and** the server's `APP_SECRET`",
                  es: "Tu PIN **y** el `APP_SECRET` del servidor",
                },
                {
                  en: "`APP_SECRET` alone: weaker, and documented as such",
                  es: "Solo `APP_SECRET`: más débil, y así está documentado",
                },
              ],
              [
                { en: "Who can reach it", es: "Quién puede llegar a ella" },
                { en: "Only your computer (`127.0.0.1`)", es: "Solo tu ordenador (`127.0.0.1`)" },
                {
                  en: "Anyone with the address, over HTTPS",
                  es: "Cualquiera con la dirección, por HTTPS",
                },
              ],
              [
                { en: "Investments", es: "Inversiones" },
                { en: "On", es: "Activadas" },
                {
                  en: "Off unless `INVEST_ENABLED=on`",
                  es: "Desactivadas salvo con `INVEST_ENABLED=on`",
                },
              ],
              [
                { en: "Background work", es: "Trabajo de fondo" },
                { en: "A scheduler inside the server", es: "Un planificador dentro del servidor" },
                { en: "Two timed calls from Vercel", es: "Dos llamadas programadas desde Vercel" },
              ],
            ]}
          />
          <Note kind="why">
            {{
              en: "Two separate products would drift apart and double the work. Here the difference is settled at one low point, so a feature written once works in both modes. The price is a little indirection in the sign-in code.",
              es: "Dos productos separados acabarían siendo distintos y darían el doble de trabajo. Aquí la diferencia se resuelve en un único punto, muy abajo, así que una función escrita una vez sirve para los dos modos. El precio es un poco de rodeo en el código de acceso.",
            }}
          </Note>
          <Files paths={["src/lib/auth/session.ts", "src/lib/env.ts", "src/db/client.ts"]} />
        </>
      ),
    },
    {
      id: "seams",
      title: { en: "Where the differences hide", es: "Dónde se esconden las diferencias" },
      lead: {
        en: "The app supports two sign-ins, four AI providers, several bank sources and two databases. Each of those differences is settled in one place.",
        es: "La app admite dos formas de acceso, cuatro proveedores de IA, varias fuentes bancarias y dos bases de datos. Cada una de esas diferencias se resuelve en un solo sitio.",
      },
      body: () => (
        <>
          <P
            en="Programmers call such a place a **seam**: the one spot where a part can be swapped without the rest noticing. It's like a wall socket, which doesn't care where the electricity comes from."
            es="En programación, ese sitio se llama **costura** (seam, en inglés): el único punto donde se puede cambiar una pieza sin que el resto lo note. Es como un enchufe, al que le da igual de dónde viene la electricidad."
          />
          <DataTable
            caption={{ en: "The app's seams", es: "Las costuras de la app" }}
            head={[
              { en: "What varies", es: "Qué cambia" },
              { en: "Where it's settled", es: "Dónde se resuelve" },
              { en: "What everyone else gets", es: "Qué recibe el resto" },
            ]}
            rows={[
              [
                { en: "How you sign in", es: "Cómo entras" },
                "[[src/lib/auth/session.ts]]",
                {
                  en: "One session: your user id and your key",
                  es: "Una sesión: tu usuario y tu clave",
                },
              ],
              [
                { en: "Which AI answers", es: "Qué IA responde" },
                "[[src/lib/llm/gateway.ts]]",
                {
                  en: "A handle that can write text, fill in a form or stream",
                  es: "Un objeto que sabe escribir texto, rellenar un formulario o transmitir",
                },
              ],
              [
                { en: "Where transactions come from", es: "De dónde vienen los movimientos" },
                "[[src/lib/ingest/pipeline.ts]]",
                {
                  en: "The same kind of row, whatever the bank or file",
                  es: "El mismo tipo de fila, sea cual sea el banco o el archivo",
                },
              ],
              [
                { en: "Where the data lives", es: "Dónde viven los datos" },
                "[[src/db/client.ts]]",
                { en: "The same queries", es: "Las mismas consultas" },
              ],
            ]}
          />
        </>
      ),
    },
    {
      id: "boundary",
      title: { en: "What runs where", es: "Qué se ejecuta dónde" },
      lead: {
        en: "Components run on the server unless they need to react to you. That keeps the private work, and most of the code, away from the browser.",
        es: "Los componentes se ejecutan en el servidor salvo que tengan que reaccionar a ti. Así el trabajo privado, y casi todo el código, queda lejos del navegador.",
      },
      body: () => (
        <>
          <Bullets
            items={[
              {
                en: "**Server components** are the default. They can read the database and never reach the browser as code.",
                es: "**Los componentes de servidor** son lo normal. Pueden leer la base de datos y nunca llegan al navegador como código.",
              },
              {
                en: '**Client components** start with `"use client"`. They exist for clicks, typing, scrubbing a chart and reading browser settings.',
                es: '**Los componentes de cliente** empiezan con `"use client"`. Existen para clics, escritura, recorrer un gráfico y leer ajustes del navegador.',
              },
              {
                en: "**Only plain data crosses** from one to the other. Functions can't, so a server component hands over finished markup instead of, say, an icon component.",
                es: "**Solo cruzan datos simples** de uno a otro. Las funciones no pueden, así que un componente de servidor entrega el marcado ya hecho en lugar de, por ejemplo, un componente de icono.",
              },
            ]}
          />
          <Files paths={["ARCHITECTURE.md", "src/app/(app)/layout.tsx"]} />
        </>
      ),
    },
  ],
};
