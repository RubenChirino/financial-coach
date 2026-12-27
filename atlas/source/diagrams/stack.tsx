import { box, Diagram, type DiagramTone, Group, Node } from "../lib/diagram";
import type { Text } from "../lib/text";

const LAYERS: readonly {
  label: Text;
  tone: DiagramTone;
  items: readonly (readonly [string, Text])[];
}[] = [
  {
    label: { en: "What you see", es: "Lo que ves" },
    tone: "you",
    items: [
      ["Tides + Tailwind", { en: "Colour, type, glass", es: "Color, letra, cristal" }],
      ["Radix", { en: "Dialogs that behave", es: "Diálogos que se portan bien" }],
      ["Lucide", { en: "Icons", es: "Iconos" }],
      ["next-intl", { en: "Two languages", es: "Dos idiomas" }],
    ],
  },
  {
    label: { en: "What runs it", es: "Lo que la mueve" },
    tone: "server",
    items: [
      ["Next.js 16", { en: "Pages and actions", es: "Páginas y acciones" }],
      ["React 19", { en: "Components", es: "Componentes" }],
      ["Node.js 24", { en: "The engine", es: "El motor" }],
      ["TypeScript", { en: "The language", es: "El lenguaje" }],
    ],
  },
  {
    label: { en: "What it thinks with", es: "Con lo que piensa" },
    tone: "ai",
    items: [
      ["AI SDK", { en: "One way to ask", es: "Una forma de preguntar" }],
      ["Ollama", { en: "At home", es: "En casa" }],
      ["Claude, OpenAI", { en: "In the cloud", es: "En la nube" }],
      ["Gemini", { en: "Cloud default", es: "Por defecto en la nube" }],
    ],
  },
  {
    label: { en: "What it remembers with", es: "Con lo que recuerda" },
    tone: "data",
    items: [
      ["Drizzle", { en: "Typed queries", es: "Consultas con tipos" }],
      ["libSQL", { en: "The driver", es: "El conector" }],
      ["SQLite or Turso", { en: "The database", es: "La base de datos" }],
      ["zod", { en: "Checks the shape", es: "Comprueba la forma" }],
    ],
  },
];

/** The main technologies, from the surface down. */
export function StackLayers() {
  return (
    <Diagram
      id="stack"
      w={1040}
      h={478}
      title={{ en: "The stack, from the surface down", es: "La pila, de la superficie al fondo" }}
      desc={{
        en: "Each layer rests on the one below. The full list, with the reason for each choice, follows.",
        es: "Cada capa se apoya en la de abajo. Después viene la lista completa, con el motivo de cada elección.",
      }}
    >
      {LAYERS.map((layer, i) => {
        const y = 12 + i * 116;
        return (
          <g key={layer.tone}>
            <Group at={box(16, y, 1008, 104)} label={layer.label} tone={layer.tone} />
            {layer.items.map(([name, about], j) => (
              <Node
                key={name}
                at={box(32 + j * 246, y + 36, 236, 54)}
                tone={layer.tone}
                title={name}
                sub={about}
                center
              />
            ))}
          </g>
        );
      })}
    </Diagram>
  );
}
