import type { Text } from "./text";

export interface Library {
  /** The exact name in package.json. */
  name: string;
  job: Text;
  why: Text;
}

export interface LibraryGroup {
  id: string;
  title: Text;
  about: Text;
  items: readonly Library[];
}

/** Every direct dependency. The atlas test compares this with package.json. */
export const LIBRARIES: readonly LibraryGroup[] = [
  {
    id: "lib-frame",
    title: { en: "The frame", es: "El armazón" },
    about: {
      en: "What turns the code into pages.",
      es: "Lo que convierte el código en páginas.",
    },
    items: [
      {
        name: "next",
        job: {
          en: "The web framework. Runs the server, draws pages, handles forms and builds the app.",
          es: "El framework web. Ejecuta el servidor, dibuja páginas, atiende formularios y construye la app.",
        },
        why: {
          en: "Its server components let a page query the database directly, with no API to build or protect.",
          es: "Sus componentes de servidor dejan que una página consulte la base de datos, sin API que construir ni proteger.",
        },
      },
      {
        name: "react",
        job: {
          en: "Describes the interface as components that can be combined.",
          es: "Describe la interfaz como componentes que se combinan.",
        },
        why: { en: "Next.js is built on it.", es: "Next.js se apoya en ella." },
      },
      {
        name: "react-dom",
        job: {
          en: "Turns React components into HTML, on the server and in the browser.",
          es: "Convierte los componentes de React en HTML, en el servidor y en el navegador.",
        },
        why: { en: "React's other half on the web.", es: "La otra mitad de React en la web." },
      },
      {
        name: "server-only",
        job: {
          en: "One line that makes the build fail if private code would reach the browser.",
          es: "Una línea que hace fallar la construcción si código privado fuera a llegar al navegador.",
        },
        why: {
          en: "A mistake is caught by a machine instead of a reviewer.",
          es: "El error lo pilla una máquina en vez de un revisor.",
        },
      },
    ],
  },
  {
    id: "lib-data",
    title: { en: "Data", es: "Datos" },
    about: { en: "Storing it and checking it.", es: "Guardarlos y comprobarlos." },
    items: [
      {
        name: "drizzle-orm",
        job: {
          en: "Writes database queries in TypeScript that read like SQL.",
          es: "Escribe consultas en TypeScript que se leen como SQL.",
        },
        why: {
          en: "A wrong column name is caught while typing, and you can still see the SQL.",
          es: "Un nombre de columna mal escrito salta al teclear, y el SQL sigue a la vista.",
        },
      },
      {
        name: "@libsql/client",
        job: { en: "Talks to the database.", es: "Habla con la base de datos." },
        why: {
          en: "The same driver opens a file on your disk or a Turso database in the cloud.",
          es: "El mismo conector abre un archivo de tu disco o una base de datos Turso en la nube.",
        },
      },
      {
        name: "zod",
        job: {
          en: "Checks that data has the expected shape: forms, settings, AI answers.",
          es: "Comprueba que los datos tienen la forma esperada: formularios, ajustes, respuestas de la IA.",
        },
        why: {
          en: "One description gives both the check and the type.",
          es: "Una sola descripción da la comprobación y el tipo.",
        },
      },
    ],
  },
  {
    id: "lib-ai",
    title: { en: "Artificial intelligence", es: "Inteligencia artificial" },
    about: {
      en: "Four providers behind one interface. Only [[src/lib/llm/gateway.ts]] may import the parts that call a model.",
      es: "Cuatro proveedores tras una misma interfaz. Solo [[src/lib/llm/gateway.ts]] puede importar las piezas que llaman a un modelo.",
    },
    items: [
      {
        name: "ai",
        job: {
          en: "The Vercel AI SDK: ask for text, for structured data, or for a stream.",
          es: "El AI SDK de Vercel: pide texto, datos con estructura o una transmisión.",
        },
        why: {
          en: "Four vendors with four protocols become one.",
          es: "Cuatro empresas con cuatro protocolos pasan a ser uno.",
        },
      },
      {
        name: "@ai-sdk/react",
        job: {
          en: "Shows the coach's answer in the browser as it arrives.",
          es: "Muestra en el navegador la respuesta del coach según llega.",
        },
        why: {
          en: "It speaks the SDK's streaming format.",
          es: "Habla el formato de transmisión del SDK.",
        },
      },
      {
        name: "@ai-sdk/anthropic",
        job: { en: "Connects to Claude.", es: "Conecta con Claude." },
        why: { en: "One of the three cloud choices.", es: "Una de las tres opciones en la nube." },
      },
      {
        name: "@ai-sdk/openai",
        job: { en: "Connects to OpenAI's models.", es: "Conecta con los modelos de OpenAI." },
        why: { en: "Another cloud choice.", es: "Otra opción en la nube." },
      },
      {
        name: "@ai-sdk/google",
        job: { en: "Connects to Gemini.", es: "Conecta con Gemini." },
        why: {
          en: "The default in hosted mode, thanks to its free tier.",
          es: "La opción por defecto en modo alojado, por su plan gratuito.",
        },
      },
      {
        name: "ollama-ai-provider-v2",
        job: {
          en: "Connects to Ollama, on your computer.",
          es: "Conecta con Ollama, en tu ordenador.",
        },
        why: {
          en: "The maintained successor of the original, which was archived.",
          es: "El sucesor mantenido del original, que se archivó.",
        },
      },
      {
        name: "react-markdown",
        job: {
          en: "Turns the coach's formatted text into page elements.",
          es: "Convierte el texto con formato del coach en elementos de la página.",
        },
        why: {
          en: "It never injects raw HTML, so an answer can't smuggle in a script.",
          es: "Nunca inserta HTML en bruto, así que una respuesta no puede colar un script.",
        },
      },
      {
        name: "remark-gfm",
        job: {
          en: "Adds tables and task lists to that text.",
          es: "Añade tablas y listas de tareas a ese texto.",
        },
        why: {
          en: "Models like to answer with tables.",
          es: "A los modelos les gusta responder con tablas.",
        },
      },
    ],
  },
  {
    id: "lib-ui",
    title: { en: "The interface", es: "La interfaz" },
    about: {
      en: "The look is the project's own; these supply behaviour and small utilities.",
      es: "El aspecto es propio del proyecto; estas aportan comportamiento y utilidades.",
    },
    items: [
      {
        name: "@radix-ui/react-dialog",
        job: {
          en: "The behaviour of dialogs and sheets: focus stays inside, Escape closes.",
          es: "El comportamiento de diálogos y paneles: el foco se queda dentro, Escape cierra.",
        },
        why: {
          en: "Hard to get right for keyboards and screen readers. It brings no looks of its own.",
          es: "Es difícil hacerlo bien para teclado y lectores de pantalla. No impone aspecto.",
        },
      },
      {
        name: "@radix-ui/react-toast",
        job: {
          en: "Brief messages that announce themselves.",
          es: "Mensajes breves que se anuncian.",
        },
        why: { en: "The same reason.", es: "La misma razón." },
      },
      {
        name: "@radix-ui/react-label",
        job: { en: "Ties a label to its field.", es: "Une una etiqueta con su campo." },
        why: { en: "The same reason.", es: "La misma razón." },
      },
      {
        name: "@radix-ui/react-slot",
        job: {
          en: "Lets a button's looks be given to a link, or any other element.",
          es: "Permite dar el aspecto de un botón a un enlace u otro elemento.",
        },
        why: {
          en: "One design, the right HTML element each time.",
          es: "Un solo diseño, el elemento HTML correcto en cada caso.",
        },
      },
      {
        name: "lucide-react",
        job: { en: "The icons.", es: "Los iconos." },
        why: {
          en: "One consistent line style, and only the icons in use are shipped.",
          es: "Un trazo coherente, y solo se envían los iconos que se usan.",
        },
      },
      {
        name: "next-intl",
        job: {
          en: "Spanish and English: words, plurals, dates and amounts.",
          es: "Español e inglés: palabras, plurales, fechas e importes.",
        },
        why: {
          en: "It understands server components, so most translation happens before the page is sent.",
          es: "Entiende los componentes de servidor, así que casi todo se traduce antes de enviar la página.",
        },
      },
      {
        name: "next-themes",
        job: {
          en: "Remembers light, dark or automatic.",
          es: "Recuerda claro, oscuro o automático.",
        },
        why: {
          en: "It applies the theme before the first paint, so nothing flashes.",
          es: "Aplica el tema antes del primer dibujo, así nada parpadea.",
        },
      },
      {
        name: "zustand",
        job: {
          en: "Small shared memory in the browser: the display currency and the progress of long tasks.",
          es: "Pequeña memoria compartida en el navegador: la moneda visible y el progreso de tareas largas.",
        },
        why: {
          en: "A few lines, with nothing to wrap the app in.",
          es: "Pocas líneas, sin tener que envolver la app en nada.",
        },
      },
      {
        name: "driver.js",
        job: {
          en: "The guided tour that points at each part of a page.",
          es: "La visita guiada que señala cada parte de una página.",
        },
        why: {
          en: "Light, and dressed in the Tides design.",
          es: "Ligera, y vestida con el diseño Tides.",
        },
      },
      {
        name: "class-variance-authority",
        job: {
          en: "Lists a component's versions: primary, glass, small, large.",
          es: "Enumera las versiones de un componente: principal, cristal, pequeño, grande.",
        },
        why: {
          en: "Typed, so a version that doesn't exist won't compile.",
          es: "Con tipos: una versión que no existe no compila.",
        },
      },
      {
        name: "clsx",
        job: {
          en: "Joins style names, some of them conditional.",
          es: "Une nombres de estilo, algunos condicionales.",
        },
        why: { en: "Tiny and readable.", es: "Diminuta y legible." },
      },
      {
        name: "tailwind-merge",
        job: {
          en: "When two styles clash, keeps the last one.",
          es: "Cuando dos estilos chocan, se queda con el último.",
        },
        why: {
          en: "A component's defaults can be overridden safely.",
          es: "Se pueden cambiar los valores de un componente sin sorpresas.",
        },
      },
    ],
  },
  {
    id: "lib-files",
    title: { en: "Files and sign-in", es: "Archivos y acceso" },
    about: { en: "Reading, writing and letting people in.", es: "Leer, escribir y dejar entrar." },
    items: [
      {
        name: "xlsx",
        job: {
          en: "Reads Excel bank statements, on the server.",
          es: "Lee extractos en Excel, en el servidor.",
        },
        why: {
          en: "Installed from its maker's site, because the copy on npm is old and has known flaws.",
          es: "Se instala desde la web de su autor, porque la copia de npm es antigua y tiene fallos conocidos.",
        },
      },
      {
        name: "unpdf",
        job: {
          en: "Reads the text of a PDF trade confirmation.",
          es: "Lee el texto de un justificante de compra en PDF.",
        },
        why: {
          en: "Works on a server with no browser.",
          es: "Funciona en un servidor sin navegador.",
        },
      },
      {
        name: "jspdf",
        job: { en: "Writes the PDF exports.", es: "Escribe los PDF que exportas." },
        why: {
          en: "No outside service sees your payments.",
          es: "Ningún servicio externo ve tus pagos.",
        },
      },
      {
        name: "jspdf-autotable",
        job: { en: "Draws the tables in them.", es: "Dibuja sus tablas." },
        why: { en: "Handles page breaks.", es: "Se ocupa de los saltos de página." },
      },
      {
        name: "next-auth",
        job: {
          en: "Sign-in with Google, Microsoft and GitHub, in hosted mode.",
          es: "Acceso con Google, Microsoft y GitHub, en modo alojado.",
        },
        why: {
          en: "A signed cookie identifies you with no database lookup.",
          es: "Una cookie firmada te identifica sin consultar la base de datos.",
        },
      },
    ],
  },
  {
    id: "lib-tools",
    title: { en: "The workshop", es: "El taller" },
    about: {
      en: "Used to build and check the app. None of these are part of what you run.",
      es: "Sirven para construir y comprobar la app. Ninguna forma parte de lo que ejecutas.",
    },
    items: [
      {
        name: "typescript",
        job: {
          en: "Checks types across the whole project.",
          es: "Comprueba los tipos en todo el proyecto.",
        },
        why: {
          en: "In a money app, “this can be empty” should be a compiler's warning, not a surprise.",
          es: "En una app de dinero, «esto puede estar vacío» debe avisarlo el compilador, no ser una sorpresa.",
        },
      },
      {
        name: "tailwindcss",
        job: {
          en: "Styles written as small class names.",
          es: "Estilos escritos como nombres de clase cortos.",
        },
        why: {
          en: "The Tides tokens become the vocabulary: `text-ink-2`, `bg-glass-1`.",
          es: "Los tokens de Tides se vuelven el vocabulario: `text-ink-2`, `bg-glass-1`.",
        },
      },
      {
        name: "@tailwindcss/postcss",
        job: { en: "Plugs Tailwind into the build.", es: "Conecta Tailwind con la construcción." },
        why: { en: "Next.js expects it this way.", es: "Next.js lo espera así." },
      },
      {
        name: "@biomejs/biome",
        job: {
          en: "Finds mistakes and formats code.",
          es: "Encuentra errores y da formato al código.",
        },
        why: {
          en: "One fast tool instead of two that disagree.",
          es: "Una herramienta rápida en vez de dos que discuten.",
        },
      },
      {
        name: "vitest",
        job: { en: "Runs the automated tests.", es: "Ejecuta las pruebas automáticas." },
        why: {
          en: "Fast, and can test against a real database in memory.",
          es: "Rápido, y prueba con una base de datos real en memoria.",
        },
      },
      {
        name: "@vitest/ui",
        job: {
          en: "Shows the tests in a browser page.",
          es: "Muestra las pruebas en una página del navegador.",
        },
        why: { en: "Handy when one fails.", es: "Útil cuando una falla." },
      },
      {
        name: "vite",
        job: { en: "The engine under Vitest.", es: "El motor de Vitest." },
        why: { en: "Pinned so both move together.", es: "Fijado para que avancen juntos." },
      },
      {
        name: "@playwright/test",
        job: {
          en: "Drives a real browser to photograph every page before and after a change.",
          es: "Maneja un navegador real para fotografiar cada página antes y después de un cambio.",
        },
        why: {
          en: "Reviewers see what a change looks like.",
          es: "Quien revisa ve cómo queda el cambio.",
        },
      },
      {
        name: "drizzle-kit",
        job: {
          en: "Writes the SQL that updates the database when its design changes.",
          es: "Escribe el SQL que actualiza la base de datos cuando cambia su diseño.",
        },
        why: {
          en: "Plain files anyone can read.",
          es: "Archivos simples que cualquiera puede leer.",
        },
      },
      {
        name: "tsx",
        job: {
          en: "Runs TypeScript scripts directly, this atlas included.",
          es: "Ejecuta scripts en TypeScript, incluido este atlas.",
        },
        why: {
          en: "No build step for small tools.",
          es: "Sin paso de construcción para herramientas pequeñas.",
        },
      },
      {
        name: "@types/node",
        job: { en: "Type descriptions for Node.js.", es: "Descripciones de tipos de Node.js." },
        why: { en: "TypeScript needs them.", es: "TypeScript las necesita." },
      },
      {
        name: "@types/react",
        job: { en: "Type descriptions for React.", es: "Descripciones de tipos de React." },
        why: { en: "TypeScript needs them.", es: "TypeScript las necesita." },
      },
      {
        name: "@types/react-dom",
        job: {
          en: "Type descriptions for React on the web.",
          es: "Descripciones de tipos de React en la web.",
        },
        why: { en: "TypeScript needs them.", es: "TypeScript las necesita." },
      },
    ],
  },
];
