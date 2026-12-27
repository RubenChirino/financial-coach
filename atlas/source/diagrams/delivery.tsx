import {
  Camera,
  CheckCheck,
  CloudUpload,
  GitBranch,
  GitMerge,
  GitPullRequest,
  KeyRound,
  ScanSearch,
} from "lucide-react";
import { box, Diagram, Edge, Group, Node } from "../lib/diagram";

/** From a change on someone's computer to the version people use. */
export function DeliveryPipeline() {
  const b = {
    work: box(28, 138, 176, 96),
    hook: box(252, 138, 176, 96),
    pr: box(476, 138, 164, 96),
    q: box(700, 34, 316, 68),
    s: box(700, 108, 316, 62),
    c: box(700, 180, 316, 62),
    v: box(700, 252, 316, 62),
    merge: box(476, 360, 164, 72),
    live: box(700, 360, 316, 72),
  };
  return (
    <Diagram
      id="pipeline"
      w={1040}
      h={456}
      title={{ en: "From an idea to everyone's copy", es: "De una idea a la copia de todos" }}
      desc={{
        en: "Four independent checks look at every proposed change at the same time. A person reads it before it's merged.",
        es: "Cuatro comprobaciones independientes miran cada cambio propuesto a la vez. Una persona lo lee antes de unirlo.",
      }}
    >
      <Group
        at={box(684, 4, 348, 324)}
        label={{ en: "GitHub Actions", es: "GitHub Actions" }}
        tone="safe"
      />
      <Node
        at={b.work}
        icon={GitBranch}
        tone="you"
        title={{ en: "A branch", es: "Una rama" }}
        sub={{ en: "One small thing", es: "Una cosa pequeña" }}
      />
      <Node
        at={b.hook}
        icon={KeyRound}
        tone="safe"
        title={{ en: "Before saving", es: "Antes de guardar" }}
        sub={{ en: "Secrets, style, types", es: "Secretos, estilo, tipos" }}
      />
      <Node
        at={b.pr}
        icon={GitPullRequest}
        tone="server"
        title={{ en: "Pull request", es: "Pull request" }}
        sub={{ en: "What and why", es: "Qué y por qué" }}
      />
      <Edge a={b.work} b={b.hook} sides="rl" tone="you" flow />
      <Edge a={b.hook} b={b.pr} sides="rl" tone="safe" flow />
      <Node
        at={b.q}
        icon={CheckCheck}
        tone="safe"
        title={{ en: "Quality", es: "Calidad" }}
        sub={{
          en: "Lint, types, tests, audit, build",
          es: "Estilo, tipos, pruebas, auditoría, construcción",
        }}
      />
      <Node
        at={b.s}
        icon={KeyRound}
        tone="safe"
        title="gitleaks"
        sub={{ en: "No secret in any commit", es: "Ningún secreto en ningún commit" }}
      />
      <Node
        at={b.c}
        icon={ScanSearch}
        tone="safe"
        title="CodeQL"
        sub={{ en: "Known kinds of security mistake", es: "Tipos conocidos de fallo de seguridad" }}
      />
      <Node
        at={b.v}
        icon={Camera}
        tone="safe"
        title={{ en: "Visual review", es: "Revisión visual" }}
        sub={{ en: "Every page, before and after", es: "Cada página, antes y después" }}
      />
      {[b.q, b.s, b.c, b.v].map((t) => (
        <Edge key={t.y} a={b.pr} b={t} sides="rl" at={662} tone="server" />
      ))}
      <Node
        at={b.merge}
        icon={GitMerge}
        tone="server"
        title={{ en: "Merged", es: "Unido" }}
        sub={{ en: "Into main", es: "A main" }}
      />
      <Edge
        a={b.pr}
        b={b.merge}
        sides="bt"
        tone="server"
        flow
        label={{ en: "all green, and read", es: "todo en verde, y leído" }}
        labelRoom={150}
      />
      <Node
        at={b.live}
        icon={CloudUpload}
        tone="data"
        title={{ en: "In use", es: "En uso" }}
        sub={{
          en: "Your next update at home, or Vercel for a hosted copy",
          es: "Tu próxima actualización en casa, o Vercel en una copia alojada",
        }}
      />
      <Edge a={b.merge} b={b.live} sides="rl" tone="data" flow />
    </Diagram>
  );
}
