# The Atlas

A visual guide to Financial Coach, in English and Spanish: what it does, how it works, the services and libraries behind it, and its design system. It is written for someone meeting the project for the first time.

*Una guía visual de Financial Coach, en inglés y en español: qué hace, cómo funciona, los servicios y librerías que usa y su sistema de diseño.*

## Open it

It runs in the dev container, like everything else in this project:

```bash
docker compose run --rm --service-ports dev pnpm run atlas
```

Then visit <http://127.0.0.1:3000>. A container can't open your browser for you. The app's dev server uses the same port, so stop it first.

The first time, install the dependencies:

```bash
docker compose run --rm dev pnpm install --frozen-lockfile
```

## The project on one page

```mermaid
flowchart TB
  you["You, in a browser"] <--> gate

  subgraph server["The app's server (Next.js)"]
    gate["Front gate: session and security headers"]
    gate --> pages["Pages that read"]
    gate --> actions["Actions that write"]
    gate --> api["A few API routes"]
    pages & actions & api --> logic["Business logic (src/lib)"]
    jobs["Background jobs"] --> logic
  end

  logic <--> db[("SQLite file, or Turso")]
  logic -- "read only" --> banks["Banks: GoCardless, TrueLayer"]
  logic -- "bank text, masked" --> ai["AI: Ollama, Claude, OpenAI, Gemini"]
  logic -- "symbols, no amounts" --> market["Markets: EODHD, ECB, FRED, SEC, news"]
```

## What's inside

| | English | Español |
|---|---|---|
| Meet the app | Start here · What it does | Empieza aquí · Qué hace |
| How it works | Architecture · Life of a request · Outside services · Libraries · Data · Security · AI · From bank row to insight · Investments | Arquitectura · La vida de una petición · Servicios externos · Librerías · Datos · Seguridad · IA · Del banco al aviso · Inversiones |
| How it looks and feels | Design system · Components · Charts · UX patterns | Sistema de diseño · Componentes · Gráficos · Patrones de UX |
| How it's built | How it's built | Cómo se construye |

Panels marked **Live** hold the app's real React components, rendered with invented data. The colours are read from the app's own design tokens.

## Change it

Edit `source/`, never `en/`, `es/`, `assets/` or `index.html`: those are written by the build.

```bash
docker compose run --rm dev pnpm atlas:build
```

| Path | What it holds |
|---|---|
| `source/chapters/` | The text, one file per chapter. Every sentence has an `en` and an `es`; leaving one out is a type error |
| `source/diagrams/` | The diagrams, as React components that draw SVG |
| `source/lib/` | Page layout, text blocks, the diagram kit, sample data, and the lists of tables and libraries |
| `source/atlas.css`, `source/atlas.js` | Styles, and what the page does in the browser |
| `serve.mjs` | The server behind `pnpm run atlas`. It serves this folder and nothing else |

`source/atlas.test.ts` runs with the project's tests. It fails when a database table, a direct dependency, a page or a chart isn't explained here, when a file the atlas cites no longer exists, when a link is broken, or when the pages weren't rebuilt after an edit.
