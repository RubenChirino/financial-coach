import { MARK_PATHS, MARK_RADIUS, MARK_SIZE, MARK_STROKE } from "@/components/brand/mark-geometry";
import { box, Diagram, Edge, Label, Node } from "../lib/diagram";
import type { Text } from "../lib/text";

/** From a raw value to a pixel, with the tests that guard each end. */
export function TokenFlow() {
  const b = {
    tokens: box(28, 40, 200, 72),
    theme: box(292, 40, 200, 72),
    utility: box(556, 40, 200, 72),
    component: box(820, 40, 196, 72),
    contrast: box(28, 172, 200, 62),
    guard: box(688, 172, 328, 62),
  };
  return (
    <Diagram
      id="token-flow"
      w={1040}
      h={254}
      title={{ en: "How a colour reaches the screen", es: "Cómo llega un color a la pantalla" }}
      desc={{
        en: "A component never names a colour. It names a role, and the role is looked up for the current theme and hub. Change one value at the left and every screen follows.",
        es: "Un componente nunca nombra un color. Nombra un papel, y ese papel se consulta para el tema y la zona actuales. Si cambias un valor a la izquierda, todas las pantallas lo siguen.",
      }}
    >
      <Node
        at={b.tokens}
        tone="server"
        title="tokens.css"
        sub={{ en: "The value: --gain: #6ff0b8", es: "El valor: --gain: #6ff0b8" }}
        center
      />
      <Node
        at={b.theme}
        tone="server"
        title="theme.css"
        sub={{ en: "Gives it a role name", es: "Le da nombre de papel" }}
        center
      />
      <Node
        at={b.utility}
        tone="data"
        title="text-gain"
        sub={{ en: "A class anyone can use", es: "Una clase para todos" }}
        center
      />
      <Node
        at={b.component}
        tone="you"
        title={{ en: "A component", es: "Un componente" }}
        sub={{ en: "▲ 8.9%", es: "▲ 8,9 %" }}
        center
      />
      <Edge a={b.tokens} b={b.theme} sides="rl" tone="server" flow />
      <Edge a={b.theme} b={b.utility} sides="rl" tone="server" flow />
      <Edge a={b.utility} b={b.component} sides="rl" tone="data" flow />
      <Node
        at={b.contrast}
        tone="safe"
        title={{ en: "Test: is it readable?", es: "Prueba: ¿se lee?" }}
        sub={{ en: "On every glass, every hub", es: "En cada cristal y zona" }}
        center
      />
      <Node
        at={b.guard}
        tone="safe"
        title={{ en: "Test: no stray colours", es: "Prueba: sin colores sueltos" }}
        sub={{
          en: "A hex value in a component fails",
          es: "Un color a mano en un componente falla",
        }}
        center
      />
      <Edge a={b.contrast} b={b.tokens} sides="tb" tone="safe" />
      <Edge a={b.guard} b={b.component} sides="tb" tone="safe" shift={66} shiftB={0} />
    </Diagram>
  );
}

/** A sheet seen at an angle: a parallelogram with a rounded feel. */
function Sheet({
  y,
  fill,
  stroke,
  label,
  sub,
}: {
  y: number;
  fill: string;
  stroke: string;
  label: Text;
  sub: Text;
}) {
  const [x, w, skew, h] = [70, 400, 120, 84];
  const d = `M${x + skew},${y} H${x + skew + w} L${x + w},${y + h} H${x} Z`;
  return (
    <g>
      <path d={d} fill={fill} stroke={stroke} strokeWidth={1.4} strokeLinejoin="round" />
      <line
        x1={x + w + skew * 0.5}
        x2={650}
        y1={y + h / 2}
        y2={y + h / 2}
        className="d-life"
        style={{ color: "var(--ink-1)" }}
      />
      <Label x={664} y={y + h / 2 - 20} strong size={14.5} room={350}>
        {label}
      </Label>
      <Label x={664} y={y + h / 2 + 2} room={350}>
        {sub}
      </Label>
    </g>
  );
}

/** The layers of a screen, pulled apart. */
export function GlassLayers() {
  return (
    <Diagram
      id="glass-layers"
      w={1040}
      h={520}
      title={{ en: "A screen, pulled apart", es: "Una pantalla, separada en capas" }}
      desc={{
        en: "Light comes from the bottom. Each layer lets some of it through, so cards take on the colour of the hub without being painted.",
        es: "La luz viene de abajo. Cada capa deja pasar un poco, así que las tarjetas toman el color de la zona sin estar pintadas.",
      }}
    >
      <Sheet
        y={410}
        fill="var(--abyss)"
        stroke="var(--stroke-strong)"
        label={{ en: "1. The deep", es: "1. El fondo" }}
        sub={{
          en: "Almost black, or pale sky in the light theme",
          es: "Casi negro, o cielo pálido en el tema claro",
        }}
      />
      <Sheet
        y={316}
        fill="color-mix(in srgb, var(--hub-accent) 34%, transparent)"
        stroke="var(--hub-accent)"
        label={{ en: "2. The tide", es: "2. La marea" }}
        sub={{
          en: "Two soft lights in the hub's colour, one of them drifting",
          es: "Dos luces suaves del color de la zona, una en movimiento",
        }}
      />
      <Sheet
        y={222}
        fill="color-mix(in srgb, var(--ink-1) 12%, transparent)"
        stroke="var(--stroke-strong)"
        label={{ en: "3. Glass cards", es: "3. Tarjetas de cristal" }}
        sub={{
          en: "Translucent, never blurred, so scrolling stays smooth",
          es: "Translúcidas, nunca desenfocadas, para que todo vaya fluido",
        }}
      />
      <Sheet
        y={128}
        fill="color-mix(in srgb, var(--ink-1) 22%, transparent)"
        stroke="var(--stroke-strong)"
        label={{ en: "4. Bars and sheets", es: "4. Barras y paneles" }}
        sub={{
          en: "Blurred glass, three at most on screen",
          es: "Cristal desenfocado, tres como mucho a la vez",
        }}
      />
      <Sheet
        y={34}
        fill="color-mix(in srgb, var(--brand) 26%, transparent)"
        stroke="var(--brand)"
        label={{ en: "5. Words and figures", es: "5. Palabras y cifras" }}
        sub={{ en: "The only fully solid layer", es: "La única capa del todo sólida" }}
      />
    </Diagram>
  );
}

/** The mark at one size; `bleed` fills the square and shrinks the glyph, as on Android. */
function Mark({ x, y, size, bleed }: { x: number; y: number; size: number; bleed?: boolean }) {
  return (
    <svg
      x={x}
      y={y}
      width={size}
      height={size}
      viewBox={`0 0 ${MARK_SIZE} ${MARK_SIZE}`}
      aria-hidden="true"
    >
      <rect width={MARK_SIZE} height={MARK_SIZE} rx={bleed ? 0 : MARK_RADIUS} fill="var(--brand)" />
      <g transform={bleed ? "translate(20 20) scale(0.85) translate(-20 -18.5)" : undefined}>
        {MARK_PATHS.map((d) => (
          <path
            key={d}
            d={d}
            fill="none"
            stroke="var(--brand-ink)"
            strokeWidth={MARK_STROKE}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ))}
      </g>
    </svg>
  );
}

/** The mark on its grid. */
export function MarkGrid() {
  const k = 7;
  const lines = Array.from({ length: MARK_SIZE / 4 + 1 }, (_, i) => i * 4 * k);
  const size = MARK_SIZE * k;
  return (
    <Diagram
      id="mark"
      w={1040}
      h={348}
      title={{ en: "The mark, on its grid", es: "El símbolo, en su cuadrícula" }}
      desc={{
        en: "Two strokes on a 40 by 40 grid: a wave that turns into a rising line, and the tip of an arrow. Every icon of the app is generated from these same numbers.",
        es: "Dos trazos en una cuadrícula de 40 por 40: una ola que se convierte en una línea que sube, y la punta de una flecha. Todos los iconos de la app se generan con estos mismos números.",
      }}
    >
      <g transform="translate(40 26)">
        <rect width={size} height={size} rx={MARK_RADIUS * k} fill="var(--brand)" />
        {lines.map((v) => (
          <g key={v} stroke="var(--brand-ink)" strokeOpacity={0.16}>
            <line x1={v} x2={v} y1={0} y2={size} />
            <line y1={v} y2={v} x1={0} x2={size} />
          </g>
        ))}
        {MARK_PATHS.map((d) => (
          <path
            key={d}
            d={d}
            transform={`scale(${k})`}
            fill="none"
            stroke="var(--brand-ink)"
            strokeWidth={MARK_STROKE}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ))}
      </g>
      <Label x={372} y={40} strong size={15} room={280}>
        {{ en: "One way to read it", es: "Una forma de leerlo" }}
      </Label>
      <Label x={372} y={66} size={13.5} room={270}>
        {{
          en: "Money comes and goes like water. The line that leaves the wave is the part that stays with you.",
          es: "El dinero va y viene como el agua. La línea que sale de la ola es la parte que se queda contigo.",
        }}
      </Label>
      <Label x={372} y={160} strong size={15} room={280}>
        {{ en: "It has to work at", es: "Tiene que funcionar a" }}
      </Label>
      {[96, 56, 32, 18].map((s, i) => (
        <Mark key={s} x={372 + [0, 116, 192, 244][i]!} y={196 + (96 - s) / 2} size={s} />
      ))}
      <Label x={712} y={40} strong size={15} room={300}>
        {{ en: "Its numbers", es: "Sus números" }}
      </Label>
      {(
        [
          [{ en: "Grid", es: "Cuadrícula" }, `${MARK_SIZE} × ${MARK_SIZE}`],
          [{ en: "Corner", es: "Esquina" }, String(MARK_RADIUS)],
          [{ en: "Stroke", es: "Trazo" }, String(MARK_STROKE)],
        ] as const
      ).map(([name, value], i) => (
        <g key={value}>
          <Label x={712} y={72 + i * 28} size={13.5}>
            {name}
          </Label>
          <Label x={836} y={72 + i * 28} strong size={13.5}>
            {value}
          </Label>
        </g>
      ))}
      <Mark x={712} y={176} size={120} bleed />
      <circle
        cx={772}
        cy={236}
        r={48}
        fill="none"
        stroke="var(--brand-ink)"
        strokeDasharray="4 5"
      />
      <Label x={850} y={206} room={170}>
        {{
          en: "On Android the square is filled and the drawing shrinks to 85%, so it fits any crop inside the dashes",
          es: "En Android se llena el cuadrado y el dibujo baja al 85 %, así cabe en cualquier recorte dentro de la línea",
        }}
      </Label>
    </Diagram>
  );
}
