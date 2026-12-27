import {
  ArrowLeftRight,
  Bell,
  Component,
  Info,
  LayoutGrid,
  List,
  PiggyBank,
  Plus,
  Sparkles,
  Wallet,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { type ReactNode, useId } from "react";
import { Delta } from "@/components/money/delta";
import { InstitutionMark } from "@/components/money/institution-mark";
import { Money } from "@/components/money/money";
import { Monogram } from "@/components/money/monogram";
import { HubIcon } from "@/components/shell/hub-icon";
import { HUBS } from "@/components/shell/hubs";
import { ActionButton } from "@/components/ui/action-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { GlassCard } from "@/components/ui/glass-card";
import { GroupCard } from "@/components/ui/group-card";
import { IconButton } from "@/components/ui/icon-button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ListRow } from "@/components/ui/list-row";
import { NotEnoughData } from "@/components/ui/not-enough-data";
import { PillTabs } from "@/components/ui/pill-tabs";
import { Progress } from "@/components/ui/progress";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { DataTable, Demo, Files, Note, P } from "../lib/blocks";
import type { Chapter } from "../lib/chapter";
import { useMoney } from "../lib/sample";
import { Rich, type Text, useWords } from "../lib/text";

const ignore = () => undefined;

/** A component on its stage, with what it's for beside it. */
function Entry({
  name,
  title,
  purpose,
  when,
  access,
  hub,
  still,
  children,
}: {
  /** File in src/components, without the extension. */
  name: string;
  title: Text;
  purpose: Text;
  when: Text;
  access: Text;
  hub?: "home" | "money" | "plan" | "invest" | "coach";
  still?: boolean;
  children: ReactNode;
}) {
  const w = useWords();
  const facts = [
    [{ en: "Use it", es: "Úsalo" }, when],
    [{ en: "For everyone", es: "Para todos" }, access],
  ] as const;
  return (
    <article className="space-y-4">
      <div className="space-y-1">
        <h3 className="text-title text-ink-1">{w(title)}</h3>
        <p className="atlas-prose">
          <Rich>{purpose}</Rich>
        </p>
      </div>
      <Demo hub={hub} still={still} label={{ en: `\`${name}\``, es: `\`${name}\`` }}>
        {children}
      </Demo>
      <dl className="grid grid-cols-1 gap-x-8 gap-y-3 md:grid-cols-2">
        {facts.map(([term, text]) => (
          <div key={term.en}>
            <dt className="text-callout font-semibold text-ink-1">{w(term)}</dt>
            <dd className="text-body text-ink-2">
              <Rich>{text}</Rich>
            </dd>
          </div>
        ))}
      </dl>
      <Files paths={[`src/components/${name}.tsx`]} />
    </article>
  );
}

function Buttons() {
  const w = useWords();
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button>{w({ en: "Save", es: "Guardar" })}</Button>
      <Button variant="glass">{w({ en: "Cancel", es: "Cancelar" })}</Button>
      <Button variant="outline">{w({ en: "Export", es: "Exportar" })}</Button>
      <Button variant="ghost">{w({ en: "Skip", es: "Saltar" })}</Button>
      <Button variant="destructive">{w({ en: "Delete", es: "Borrar" })}</Button>
      <Button variant="link">{w({ en: "Learn more", es: "Saber más" })}</Button>
      <Button disabled>{w({ en: "Saving…", es: "Guardando…" })}</Button>
    </div>
  );
}

function RoundButtons() {
  const w = useWords();
  return (
    <div className="flex flex-wrap items-center gap-6">
      <ActionButton Icon={Plus} label={w({ en: "Trade", es: "Operar" })} primary />
      <ActionButton Icon={ArrowLeftRight} label={w({ en: "Transfer", es: "Traspasar" })} />
      <ActionButton Icon={Sparkles} label={w({ en: "Ask coach", es: "Al coach" })} />
      <IconButton label={w({ en: "Notifications", es: "Notificaciones" })}>
        <Bell />
      </IconButton>
      <IconButton
        label={w({ en: "About this figure", es: "Sobre esta cifra" })}
        variant="plain"
        size="sm"
      >
        <Info />
      </IconButton>
    </div>
  );
}

function Rows() {
  const w = useWords();
  const m = useMoney();
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <GroupCard
        collapsible
        title="Bróker Sur"
        subtitle={w({ en: "2 holdings", es: "2 posiciones" })}
        leading={<InstitutionMark name="Bróker Sur" />}
        trailing={<Money cents={655_760} {...m} />}
      >
        <ListRow
          leading={<Monogram name="World fund" code="WLD" />}
          title={w({ en: "World share fund", es: "Fondo de bolsa mundial" })}
          subtitle={w({ en: "61.4 units · €102.30", es: "61,4 part. · 102,30 €" })}
          value={<Money cents={628_120} {...m} />}
          valueSub={<Delta ratio={0.124} intlLocale={m.intlLocale} />}
        />
        <ListRow
          leading={<Monogram name="Gold" code="XAU" />}
          title={w({ en: "Gold", es: "Oro" })}
          subtitle={w({ en: "0.12 oz", es: "0,12 oz" })}
          value={<Money cents={27_640} {...m} />}
          valueSub={<Delta ratio={-0.018} intlLocale={m.intlLocale} />}
        />
      </GroupCard>
      <GroupCard
        title={w({ en: "Emergency fund", es: "Fondo de emergencia" })}
        subtitle={w({ en: "4.2 months covered", es: "4,2 meses cubiertos" })}
        leading={
          <span className="flex size-10 items-center justify-center rounded-control bg-glass-2 text-hub-accent">
            <PiggyBank className="size-5" />
          </span>
        }
        trailing={<Money cents={780_000} {...m} />}
      >
        <div className="space-y-3 px-3 py-2">
          <Progress
            value={0.7}
            label={w({ en: "Emergency fund", es: "Fondo de emergencia" })}
            valueText={w({ en: "70% of six months", es: "70 % de seis meses" })}
            tone="hub"
          />
          <div className="flex flex-wrap gap-2">
            <Badge tone="gain">{w({ en: "On track", es: "Vas bien" })}</Badge>
            <Badge tone="loss">{w({ en: "Overspent", es: "Te has pasado" })}</Badge>
            <Badge tone="warn">{w({ en: "Price up", es: "Ha subido" })}</Badge>
            <Badge tone="brand">{w({ en: "New", es: "Nuevo" })}</Badge>
            <Badge>{w({ en: "Imported", es: "Importado" })}</Badge>
          </div>
        </div>
      </GroupCard>
    </div>
  );
}

function Choices() {
  const w = useWords();
  return (
    <div className="space-y-5">
      <PillTabs
        label={w({ en: "Investments", es: "Inversiones" })}
        idBase="atlas-tabs"
        value="portfolio"
        onChange={ignore}
        tabs={[
          { value: "portfolio", label: w({ en: "Portfolio", es: "Cartera" }) },
          { value: "ideas", label: w({ en: "Ideas", es: "Ideas" }) },
          { value: "history", label: w({ en: "History", es: "Historial" }) },
          { value: "alerts", label: w({ en: "Alerts", es: "Alertas" }) },
        ]}
      />
      <SegmentedControl
        label={w({ en: "Group by", es: "Agrupar por" })}
        value="broker"
        onChange={ignore}
        options={[
          { value: "broker", label: w({ en: "Broker", es: "Bróker" }), Icon: LayoutGrid },
          { value: "asset", label: w({ en: "Asset", es: "Activo" }), Icon: List },
        ]}
      />
    </div>
  );
}

function Fields() {
  const w = useWords();
  const id = useId();
  return (
    <GlassCard className="grid grid-cols-1 gap-4 md:grid-cols-3">
      <div className="space-y-1.5">
        <Label htmlFor={`${id}-name`}>{w({ en: "Name", es: "Nombre" })}</Label>
        <Input id={`${id}-name`} placeholder={w({ en: "Holiday fund", es: "Vacaciones" })} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${id}-kind`}>{w({ en: "What it's for", es: "Para qué es" })}</Label>
        <Select id={`${id}-kind`} defaultValue="savings">
          <option value="spending">{w({ en: "Day to day", es: "Día a día" })}</option>
          <option value="savings">{w({ en: "Savings", es: "Ahorro" })}</option>
          <option value="emergency">
            {w({ en: "Emergency fund", es: "Fondo de emergencia" })}
          </option>
        </Select>
      </div>
      <div className="flex items-center justify-between gap-3 self-end rounded-control border border-stroke px-3.5 py-2.5 text-callout">
        <label htmlFor={`${id}-count`}>
          {w({ en: "Count in net worth", es: "Contar en el patrimonio" })}
        </label>
        <Switch id={`${id}-count`} defaultChecked />
      </div>
    </GlassCard>
  );
}

function States() {
  const w = useWords();
  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
      <GlassCard className="space-y-3">
        <Skeleton className="h-4 w-24" />
        <Skeleton className="h-10 w-40" />
        <Skeleton className="h-24 w-full" />
      </GlassCard>
      <GlassCard padding="sm">
        <NotEnoughData />
      </GlassCard>
      <GlassCard padding="none">
        <EmptyState
          compact
          Icon={Wallet}
          title={w({ en: "No accounts yet", es: "Aún no hay cuentas" })}
          description={w({
            en: "Connect a bank or add one by hand.",
            es: "Conecta un banco o añade una a mano.",
          })}
          action={<Button size="sm">{w({ en: "Add account", es: "Añadir cuenta" })}</Button>}
        />
      </GlassCard>
    </div>
  );
}

function Amounts() {
  const w = useWords();
  const m = useMoney();
  return (
    <div className="flex flex-wrap items-baseline gap-x-10 gap-y-4 text-title">
      <Money cents={104_430} {...m} />
      <Money cents={104_430} {...m} round />
      <Money cents={15_440} {...m} signDisplay="exceptZero" className="text-gain" />
      <Money cents={-3_250} {...m} className="text-loss" />
      <button
        type="button"
        data-privacy-toggle=""
        aria-pressed="false"
        className="cursor-pointer rounded-full border border-stroke bg-glass-2 px-5 py-2 text-callout font-semibold hover:bg-glass-3"
      >
        {w({ en: "Try privacy mode", es: "Prueba el modo privado" })}
      </button>
    </div>
  );
}

/** The navigation, drawn from the app's own map of hubs. */
function NavShapes() {
  const t = useTranslations();
  const item = (active: boolean) =>
    `flex items-center justify-center rounded-full ${active ? "bg-brand-soft text-brand" : ""}`;
  return (
    <div className="flex flex-wrap items-center justify-center gap-10">
      <div className="flex w-19 flex-col items-center gap-3 rounded-card border border-stroke bg-glass-1 py-4">
        {HUBS.map((h, i) => (
          <span
            key={h.id}
            className={`flex flex-col items-center gap-1 text-caption font-medium ${i === 1 ? "text-ink-1" : "text-ink-2"}`}
          >
            <span className={`h-8 w-12 ${item(i === 1)}`}>
              <HubIcon name={h.icon} className="size-5" />
            </span>
            {t(h.label)}
          </span>
        ))}
      </div>
      <div className="flex h-16 w-full max-w-90 items-stretch rounded-full border border-stroke bg-glass-2 px-1.5 shadow-float">
        {HUBS.map((h, i) => (
          <span
            key={h.id}
            className={`flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 text-caption font-medium ${i === 1 ? "text-ink-1" : "text-ink-2"}`}
          >
            <span className={`h-7 w-11 ${item(i === 1)}`}>
              <HubIcon name={h.icon} className="size-5" />
            </span>
            <span className="max-w-full truncate px-1">{t(h.label)}</span>
          </span>
        ))}
      </div>
    </div>
  );
}

export const components: Chapter = {
  slug: "components",
  part: "looks",
  icon: Component,
  hub: "invest",
  title: { en: "The components", es: "Los componentes" },
  short: { en: "Components", es: "Componentes" },
  summary: {
    en: "The pieces every screen is built from: what each one is for, when to use it, and how it works for people who can't see it or can't use a mouse.",
    es: "Las piezas con las que se hace cada pantalla: para qué sirve cada una, cuándo usarla y cómo funciona para quien no la ve o no usa ratón.",
  },
  sections: [
    {
      id: "actions",
      title: { en: "Doing something", es: "Hacer algo" },
      lead: {
        en: "One main button per view. If two things look equally important, neither is.",
        es: "Un botón principal por vista. Si dos cosas parecen igual de importantes, ninguna lo es.",
      },
      body: () => (
        <div className="space-y-12">
          <Entry
            name="ui/button"
            title={{ en: "Button", es: "Botón" }}
            purpose={{
              en: "Starts an action. The aqua one is the thing you most likely came to do.",
              es: "Inicia una acción. El aguamarina es lo que seguramente has venido a hacer.",
            }}
            when={{
              en: "Aqua for the main action, glass for the alternative, coral only for deleting. Say what happens: “Add account”, not “OK”.",
              es: "Aguamarina para la acción principal, cristal para la alternativa, coral solo para borrar. Di lo que pasa: «Añadir cuenta», no «Aceptar».",
            }}
            access={{
              en: "A visible ring when reached with the keyboard. It shrinks a little when pressed, so touch feels answered.",
              es: "Un anillo visible al llegar con el teclado. Se encoge un poco al pulsarlo, para que el toque tenga respuesta.",
            }}
          >
            <Buttons />
          </Entry>
          <Entry
            name="ui/action-button"
            title={{ en: "Round actions", es: "Acciones redondas" }}
            purpose={{
              en: "The few things you do most with a figure, right under it.",
              es: "Las pocas cosas que más haces con una cifra, justo debajo de ella.",
            }}
            when={{
              en: "Up to four under a hero figure. For a lone icon in a bar, use `icon-button`.",
              es: "Hasta cuatro bajo una cifra principal. Para un icono suelto en una barra, usa `icon-button`.",
            }}
            access={{
              en: "A label under each icon. Where there's no room for one, the component insists on a hidden name.",
              es: "Una etiqueta bajo cada icono. Donde no cabe, el componente exige un nombre oculto.",
            }}
            hub="invest"
          >
            <RoundButtons />
          </Entry>
        </div>
      ),
    },
    {
      id: "show",
      title: { en: "Showing things", es: "Mostrar cosas" },
      lead: {
        en: "Cards hold one idea each. Rows hold one thing each.",
        es: "Cada tarjeta contiene una idea. Cada fila, una cosa.",
      },
      body: () => (
        <div className="space-y-12">
          <Entry
            name="ui/group-card"
            title={{ en: "Group card and rows", es: "Tarjeta de grupo y filas" }}
            purpose={{
              en: "A heading with a total, and what adds up to it. Every row reads the same way: who, what, how much, how it's going.",
              es: "Un encabezado con un total, y lo que suma ese total. Todas las filas se leen igual: quién, qué, cuánto, cómo va.",
            }}
            when={{
              en: "Any list of money: accounts, holdings, payments. Use a plain `glass-card` for a single idea.",
              es: "Cualquier lista de dinero: cuentas, posiciones, pagos. Para una sola idea, una `glass-card` simple.",
            }}
            access={{
              en: "It folds using the browser's own mechanism, so it works by keyboard and without JavaScript. Try it.",
              es: "Se pliega con el mecanismo del propio navegador, así que funciona con teclado y sin JavaScript. Pruébalo.",
            }}
            hub="invest"
          >
            <Rows />
          </Entry>
          <Entry
            name="money/money"
            title={{ en: "Money", es: "Dinero" }}
            purpose={{
              en: "Every amount in the app is this component. It writes the figure the way your language does, converts it if you're viewing another currency, and blurs it in privacy mode.",
              es: "Todos los importes de la app son este componente. Escribe la cifra como se hace en tu idioma, la convierte si ves otra moneda y la difumina en modo privado.",
            }}
            when={{
              en: "Always. A hand-written “€” would miss all three.",
              es: "Siempre. Un «€» escrito a mano se saltaría las tres cosas.",
            }}
            access={{
              en: "In privacy mode a screen reader says the amount is hidden instead of reading it aloud.",
              es: "En modo privado, un lector de pantalla dice que el importe está oculto en vez de leerlo en voz alta.",
            }}
          >
            <Amounts />
          </Entry>
        </div>
      ),
    },
    {
      id: "choose",
      title: { en: "Choosing", es: "Elegir" },
      lead: {
        en: "Two controls that look related and mean different things.",
        es: "Dos controles que se parecen y significan cosas distintas.",
      },
      body: () => (
        <div className="space-y-12">
          <Entry
            name="ui/pill-tabs"
            title={{ en: "Pill tabs and segments", es: "Pestañas y segmentos" }}
            purpose={{
              en: "**Pills** take you to other content. **Segments** show the same content another way.",
              es: "**Las pestañas** te llevan a otro contenido. **Los segmentos** muestran el mismo de otra forma.",
            }}
            when={{
              en: "Pills for sections. A `segmented-control` for two to six short options, such as a time range.",
              es: "Pestañas para secciones. Un `segmented-control` para entre dos y seis opciones cortas, como un periodo.",
            }}
            access={{
              en: "Pills are real tabs: one stop with Tab, then the arrow keys. Segments are real radio buttons underneath.",
              es: "Las pestañas son pestañas de verdad: una parada con Tab y luego las flechas. Los segmentos son botones de opción reales por debajo.",
            }}
            hub="invest"
          >
            <Choices />
          </Entry>
          <Entry
            name="ui/input"
            title={{ en: "Fields", es: "Campos" }}
            purpose={{
              en: "Text, a list, a switch. Each with a visible label.",
              es: "Texto, una lista, un interruptor. Cada uno con su etiqueta visible.",
            }}
            when={{
              en: "A switch for something that takes effect at once. A list when there are more options than fit in segments.",
              es: "Un interruptor para algo que actúa al momento. Una lista cuando hay más opciones de las que caben en segmentos.",
            }}
            access={{
              en: "The list and the switch are the browser's own controls restyled, so a phone shows its usual picker.",
              es: "La lista y el interruptor son los del navegador con otro aspecto, así que el móvil muestra su selector de siempre.",
            }}
          >
            <Fields />
          </Entry>
        </div>
      ),
    },
    {
      id: "states",
      title: { en: "When there's nothing to show", es: "Cuando no hay nada que mostrar" },
      lead: {
        en: "Loading, too little data and empty are three situations. Each one says which it is.",
        es: "Cargando, pocos datos y vacío son tres situaciones. Cada una dice cuál es.",
      },
      body: () => (
        <div className="space-y-12">
          <Entry
            name="ui/empty-state"
            title={{ en: "Waiting, not enough, empty", es: "Esperando, insuficiente, vacío" }}
            purpose={{
              en: "A grey shape where content will land, an honest “not enough data yet”, or an invitation to begin.",
              es: "Una silueta gris donde llegará el contenido, un honesto «aún no hay datos suficientes» o una invitación a empezar.",
            }}
            when={{
              en: "Never draw a chart from two points. Never leave an empty page without its next step.",
              es: "Nunca dibujes un gráfico con dos puntos. Nunca dejes una página vacía sin su siguiente paso.",
            }}
            access={{
              en: "Loading shapes are hidden from screen readers; the other two are read as normal text.",
              es: "Las siluetas de carga se ocultan a los lectores de pantalla; las otras dos se leen como texto normal.",
            }}
            hub="money"
            still
          >
            <States />
          </Entry>
        </div>
      ),
    },
    {
      id: "overlays",
      title: { en: "On top of the page", es: "Encima de la página" },
      lead: {
        en: "From the lightest interruption to the heaviest. Use the lightest one that works.",
        es: "De la interrupción más ligera a la más pesada. Usa la más ligera que sirva.",
      },
      body: () => (
        <>
          <DataTable
            caption={{ en: "Overlays compared", es: "Comparación de capas" }}
            head={[
              { en: "Piece", es: "Pieza" },
              { en: "It is", es: "Es" },
              { en: "Use it for", es: "Úsala para" },
            ]}
            rows={[
              [
                "`toast`",
                {
                  en: "A brief message that leaves by itself",
                  es: "Un mensaje breve que se va solo",
                },
                {
                  en: "“Saved.” Something went well, or it can be retried",
                  es: "«Guardado.» Algo ha ido bien, o se puede reintentar",
                },
              ],
              [
                "`popover`",
                {
                  en: "A small panel attached to a button",
                  es: "Un panel pequeño pegado a un botón",
                },
                {
                  en: "What's in this figure, the bell, a short menu",
                  es: "Qué incluye esta cifra, la campana, un menú corto",
                },
              ],
              [
                "`sheet`",
                {
                  en: "A panel: from below on phones, from the right on wide screens",
                  es: "Un panel: desde abajo en el móvil, desde la derecha en pantallas anchas",
                },
                {
                  en: "Forms, details and filters. Your place in the page is kept",
                  es: "Formularios, detalles y filtros. No pierdes tu sitio en la página",
                },
              ],
              [
                "`route-sheet`",
                { en: "A sheet with its own address", es: "Un panel con su propia dirección" },
                {
                  en: "A trip or a category you may want to open again",
                  es: "Un viaje o una categoría que quizá quieras volver a abrir",
                },
              ],
              [
                "`dialog`",
                { en: "A box in the centre", es: "Una caja en el centro" },
                {
                  en: "A short task that needs your full attention",
                  es: "Una tarea corta que necesita toda tu atención",
                },
              ],
              [
                "`confirm-dialog`",
                { en: "A question", es: "Una pregunta" },
                {
                  en: "Before something that can't be undone",
                  es: "Antes de algo que no se puede deshacer",
                },
              ],
            ]}
          />
          <P
            en="Sheets and dialogs keep the keyboard inside while they're open, close with Escape, and put you back on the button that opened them. A small helper, `return-focus`, looks after that last part."
            es="Los paneles y diálogos mantienen el teclado dentro mientras están abiertos, se cierran con Escape y te devuelven al botón que los abrió. De eso último se ocupa una pequeña ayuda, `return-focus`."
          />
          <Files
            paths={[
              "src/components/ui/sheet.tsx",
              "src/components/ui/popover.tsx",
              "src/components/ui/toast.tsx",
              "src/components/ui/dialog.tsx",
              "src/components/ui/confirm-dialog.tsx",
              "src/components/ui/route-sheet.tsx",
              "src/components/ui/return-focus.tsx",
            ]}
          />
        </>
      ),
    },
    {
      id: "nav",
      title: { en: "Getting around", es: "Moverse" },
      lead: {
        en: "The same five places on every device, where the hand expects them.",
        es: "Los mismos cinco sitios en todos los dispositivos, donde la mano los espera.",
      },
      body: () => (
        <>
          <Demo
            still
            drawn
            hub="money"
            label={{
              en: "The rail on wide screens, and the floating bar on phones",
              es: "La barra lateral en pantallas anchas y la barra flotante en el móvil",
            }}
          >
            <NavShapes />
          </Demo>
          <Note
            kind="tip"
            title={{ en: "One list feeds them all", es: "Una lista los alimenta a todos" }}
          >
            {{
              en: "The rail, the phone bar, the pill tabs, the page titles, the background colour and ⌘K all read the same short file. Add a page there and it appears everywhere, in both languages.",
              es: "La barra lateral, la del móvil, las pestañas, los títulos, el color de fondo y ⌘K leen el mismo archivo corto. Añade ahí una página y aparece en todas partes, en los dos idiomas.",
            }}
          </Note>
          <Files paths={["src/components/shell/hubs.ts", "src/components/shell/hub-nav.tsx"]} />
        </>
      ),
    },
    {
      id: "workshop",
      title: { en: "See them all in the app", es: "Verlos todos en la app" },
      lead: {
        en: "While developing, the page `/dev/kit` shows every component with invented data, on any hub.",
        es: "Durante el desarrollo, la página `/dev/kit` muestra todos los componentes con datos inventados, en cualquier zona.",
      },
      body: () => (
        <>
          <P
            en="It exists only in development; the finished app answers “not found”. If you add a component, add it there too: it's the quickest way to see it in both themes and on all five tides."
            es="Solo existe en desarrollo; la app terminada responde «no encontrado». Si añades un componente, ponlo también ahí: es la forma más rápida de verlo en los dos temas y las cinco mareas."
          />
          <Files paths={["src/app/dev/kit/kit-gallery.tsx"]} />
        </>
      ),
    },
  ],
};
