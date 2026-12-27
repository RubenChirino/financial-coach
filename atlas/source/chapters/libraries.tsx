import { Boxes } from "lucide-react";
import { StackLayers } from "../diagrams/stack";
import { Bullets, Files, Note } from "../lib/blocks";
import type { Chapter, Section } from "../lib/chapter";
import { LIBRARIES, type LibraryGroup } from "../lib/libraries";
import { Rich, useWords } from "../lib/text";

function LibraryList({ group }: { group: LibraryGroup }) {
  const w = useWords();
  return (
    <dl className="grid grid-cols-1 gap-3 md:grid-cols-2">
      {group.items.map((lib) => (
        <div key={lib.name} data-library={lib.name} className="space-y-1.5 rounded-card glass p-5">
          <dt className="font-mono text-callout font-semibold text-ink-1">{lib.name}</dt>
          <dd className="text-body text-ink-2">
            <Rich>{lib.job}</Rich>
          </dd>
          <dd className="text-callout text-ink-3">
            <span className="font-semibold">{w({ en: "Why: ", es: "Por qué: " })}</span>
            <Rich>{lib.why}</Rich>
          </dd>
        </div>
      ))}
    </dl>
  );
}

export const libraries: Chapter = {
  slug: "libraries",
  part: "works",
  icon: Boxes,
  hub: "plan",
  title: { en: "What it's made with", es: "Con qué está hecha" },
  short: { en: "Libraries", es: "Librerías" },
  summary: {
    en: "Every library the project uses directly, what it does here, and why it was picked.",
    es: "Todas las librerías que el proyecto usa directamente, qué hacen aquí y por qué se eligieron.",
  },
  sections: [
    {
      id: "stack",
      title: { en: "Four layers", es: "Cuatro capas" },
      lead: {
        en: "Boring where boring is a virtue, modern where it earns its place.",
        es: "Aburrida donde ser aburrido es una virtud, moderna donde merece la pena.",
      },
      body: () => (
        <>
          <StackLayers />
          <Note
            kind="why"
            title={{ en: "What was left out on purpose", es: "Lo que se dejó fuera a propósito" }}
          >
            {{
              en: "No charting library: the charts are drawn by hand in SVG, so they match the design and work without JavaScript. No component library: the components live in the project, where they can be changed freely. No analytics, of any kind.",
              es: "Sin librería de gráficos: se dibujan a mano en SVG, así encajan con el diseño y funcionan sin JavaScript. Sin librería de componentes: viven en el proyecto, donde se cambian con libertad. Sin analíticas, de ningún tipo.",
            }}
          </Note>
        </>
      ),
    },
    ...LIBRARIES.map(
      (group): Section => ({
        id: group.id,
        title: group.title,
        lead: group.about,
        body: () => <LibraryList group={group} />,
      }),
    ),
    {
      id: "supply",
      title: { en: "Trusting other people's code", es: "Fiarse del código de otros" },
      lead: {
        en: "Every library is a door. These rules keep the doors few and watched.",
        es: "Cada librería es una puerta. Estas reglas hacen que sean pocas y estén vigiladas.",
      },
      body: () => (
        <>
          <Bullets
            items={[
              {
                en: "**Nothing brand new.** A version must be a day old before it can be installed, which is usually long enough for a poisoned release to be noticed.",
                es: "**Nada recién salido.** Una versión debe tener un día antes de poder instalarse, tiempo que suele bastar para detectar una versión envenenada.",
              },
              {
                en: "**No scripts on install,** apart from three packages that need one.",
                es: "**Sin scripts al instalar,** salvo tres paquetes que lo necesitan.",
              },
              {
                en: "**Exact versions, written down.** Everyone installs the same files, checked against a lockfile.",
                es: "**Versiones exactas, por escrito.** Todos instalan los mismos archivos, comprobados con un lockfile.",
              },
              {
                en: "**Weekly updates and a security audit** on every change.",
                es: "**Actualizaciones semanales y auditoría de seguridad** en cada cambio.",
              },
            ]}
          />
          <Files paths={["package.json", "pnpm-workspace.yaml", ".github/dependabot.yml"]} />
        </>
      ),
    },
  ],
};
