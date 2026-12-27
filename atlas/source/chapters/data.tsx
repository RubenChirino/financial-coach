import { Database } from "lucide-react";
import { BankingEntities, InvestEntities, MigrationFlow } from "../diagrams/entities";
import { Bullets, DataTable, Files, H, Note, P } from "../lib/blocks";
import type { Chapter } from "../lib/chapter";
import { TABLES } from "../lib/tables";
import { Rich, useWords } from "../lib/text";

const COUNT = TABLES.reduce((sum, f) => sum + f.tables.length, 0);

function TableList() {
  const w = useWords();
  const scope = {
    person: { en: "Yours", es: "Tuya" },
    shared: { en: "Shared", es: "Común" },
  };
  return (
    <div className="space-y-3">
      {TABLES.map((family) => (
        <details key={family.id} className="group rounded-card glass open:pb-3">
          <summary className="flex cursor-pointer items-baseline justify-between gap-4 rounded-card p-5 text-headline text-ink-1">
            {w(family.title)}
            <span className="text-callout font-normal text-ink-3">
              {family.tables.length} {w({ en: "tables", es: "tablas" })}
            </span>
          </summary>
          <dl className="space-y-4 px-5 pb-2">
            {family.tables.map((t) => (
              <div
                key={t.name}
                data-table={t.name}
                className="grid grid-cols-1 gap-x-6 gap-y-1 sm:grid-cols-[14rem_1fr_4.5rem]"
              >
                <dt className="font-mono text-callout font-semibold break-all text-ink-1">
                  {t.name}
                </dt>
                <dd className="text-body text-ink-2">
                  <Rich>{t.about}</Rich>
                </dd>
                <dd className="text-callout text-ink-3 sm:text-right">{w(scope[t.scope])}</dd>
              </div>
            ))}
          </dl>
        </details>
      ))}
    </div>
  );
}

export const data: Chapter = {
  slug: "data",
  part: "works",
  icon: Database,
  hub: "money",
  title: { en: "What it remembers", es: "Lo que recuerda" },
  short: { en: "Data", es: "Datos" },
  summary: {
    en: `One database, ${COUNT} tables, and a few strict rules about how money is written down.`,
    es: `Una base de datos, ${COUNT} tablas y unas pocas reglas estrictas sobre cómo se apunta el dinero.`,
  },
  sections: [
    {
      id: "shape",
      title: { en: "The shape of the data", es: "La forma de los datos" },
      lead: {
        en: "Nearly everything hangs from one chain: a person, a bank connection, an account, a payment.",
        es: "Casi todo cuelga de una cadena: una persona, una conexión con un banco, una cuenta, un pago.",
      },
      body: () => (
        <>
          <BankingEntities />
          <P
            en="Accounts aren't only bank accounts. Cash, a flat, a car or a loan are accounts too, with a balance you type. Debts are stored as negative numbers, so net worth is simply the sum of everything."
            es="Las cuentas no son solo cuentas bancarias. El efectivo, un piso, un coche o un préstamo también lo son, con un saldo que escribes tú. Las deudas se guardan en negativo, así que el patrimonio es simplemente la suma de todo."
          />
          <InvestEntities />
          <Files paths={["src/db/schema.ts"]} />
        </>
      ),
    },
    {
      id: "rules",
      title: { en: "How money is written down", es: "Cómo se apunta el dinero" },
      lead: {
        en: "Computers are bad at decimals: 0.1 + 0.2 comes out as 0.30000000000000004. So the app avoids them wherever a cent matters.",
        es: "A los ordenadores se les dan mal los decimales: 0,1 + 0,2 da 0,30000000000000004. Así que la app los evita allí donde importa un céntimo.",
      },
      body: () => (
        <>
          <DataTable
            caption={{ en: "How values are stored", es: "Cómo se guardan los valores" }}
            head={[
              { en: "What", es: "Qué" },
              { en: "Stored as", es: "Se guarda como" },
              { en: "Example", es: "Ejemplo" },
              { en: "Because", es: "Porque" },
            ]}
            rows={[
              [
                { en: "Money", es: "Dinero" },
                {
                  en: "Whole cents, with a currency beside them",
                  es: "Céntimos enteros, con la moneda al lado",
                },
                { en: "€12.50 → `1250` `EUR`", es: "12,50 € → `1250` `EUR`" },
                { en: "Sums are exact", es: "Las sumas son exactas" },
              ],
              [
                { en: "Fund and share units", es: "Participaciones y acciones" },
                { en: "Hundred-millionths of a unit", es: "Cienmillonésimas de unidad" },
                "2.27 → `227000000`",
                {
                  en: "Selling everything leaves exactly zero",
                  es: "Venderlo todo deja exactamente cero",
                },
              ],
              [
                { en: "Weights and interest", es: "Pesos e intereses" },
                { en: "Basis points", es: "Puntos básicos" },
                "60% → `6000`",
                { en: "No rounding surprises", es: "Sin sorpresas al redondear" },
              ],
              [
                { en: "Prices and exchange rates", es: "Precios y tipos de cambio" },
                { en: "Ordinary decimals", es: "Decimales normales" },
                "`102.3`",
                { en: "They're observations, not balances", es: "Son observaciones, no saldos" },
              ],
            ]}
          />
          <Bullets
            items={[
              {
                en: "**Different currencies are never added.** Each sum is converted at the central bank's rate. If a rate is missing, the amount is left out and the screen says so.",
                es: "**Nunca se suman monedas distintas.** Cada suma se convierte al tipo del banco central. Si falta un tipo, el importe se deja fuera y la pantalla lo dice.",
              },
              {
                en: "**What can be worked out isn't stored.** Holdings, trips, insights and forecasts are computed when you open the page, so fixing an old payment fixes everything built on it.",
                es: "**Lo que se puede calcular no se guarda.** Posiciones, viajes, avisos y previsiones se calculan al abrir la página, así que corregir un pago antiguo corrige todo lo que depende de él.",
              },
            ]}
          />
        </>
      ),
    },
    {
      id: "owner",
      title: { en: "Whose row is it?", es: "¿De quién es cada fila?" },
      lead: {
        en: "Every private row carries its owner's id, and every query asks for one owner's rows.",
        es: "Cada fila privada lleva el id de su dueño, y cada consulta pide las filas de un solo dueño.",
      },
      body: () => (
        <>
          <Note kind="why" title={{ en: "Failing closed", es: "Fallar cerrando" }}>
            {{
              en: "When the app learned to have several users, old rows had no owner. They were given owner number 0, and nobody is number 0. So a forgotten row was hidden from everyone instead of shown to everyone. When something goes wrong, the safe outcome is the default one.",
              es: "Cuando la app aprendió a tener varios usuarios, las filas antiguas no tenían dueño. Se les puso el dueño número 0, y nadie es el número 0. Así, una fila olvidada quedaba oculta para todos en vez de visible para todos. Cuando algo sale mal, lo seguro es lo que pasa por defecto.",
            }}
          </Note>
          <Files
            paths={[
              "src/db/migrations/0013_user_scoping.sql",
              "src/db/migrations/0043_user_row_guards.sql",
            ]}
          />
        </>
      ),
    },
    {
      id: "migrations",
      title: { en: "Changing the design safely", es: "Cambiar el diseño sin riesgo" },
      lead: {
        en: "The database on your computer has to grow with the app and never lose a payment on the way.",
        es: "La base de datos de tu ordenador tiene que crecer con la app sin perder un pago por el camino.",
      },
      body: () => (
        <>
          <MigrationFlow />
          <P
            en="The tool that applies the files is under a hundred lines, written for this project because the standard one didn't work with Turso. The tests build their databases with the same tool, so it's exercised on every change before it touches your data."
            es="La herramienta que aplica los archivos tiene menos de cien líneas y se escribió para este proyecto, porque la estándar no funcionaba con Turso. Las pruebas crean sus bases de datos con ella, así que se ejercita en cada cambio antes de tocar tus datos."
          />
          <Files paths={["src/db/migrator.ts", "scripts/migrate.ts", "src/db/migrations/"]} />
        </>
      ),
    },
    {
      id: "tables",
      title: { en: "Every table", es: "Todas las tablas" },
      lead: {
        en: "Grouped by what they're about. “Shared” means the rows aren't tied to one person, apart from your own category rules and scheduled jobs.",
        es: "Agrupadas por tema. «Común» significa que las filas no son de una persona, salvo tus reglas de categoría y tus tareas programadas.",
      },
      body: () => (
        <>
          <H en="Open a family to see its tables" es="Abre una familia para ver sus tablas" />
          <TableList />
        </>
      ),
    },
  ],
};
