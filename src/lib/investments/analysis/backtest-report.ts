import {
  type BacktestResult,
  CAVEATS,
  type FactorResult,
  MIN_BACKTEST_MONTHS,
  type Performance,
  type Verdict,
} from "./backtest";

/** The backtest as plain text, for the terminal. Pure. */

const pct = (v: number) => `${(v * 100).toFixed(1)}%`;
const num = (v: number | null, digits = 2) => (v === null ? "–" : v.toFixed(digits));
const signed = (v: number | null, digits = 2) =>
  v === null ? "–" : `${v >= 0 ? "+" : ""}${v.toFixed(digits)}`;

function table(head: readonly string[], rows: readonly (readonly string[])[]): string[] {
  const widths = head.map((h, i) => Math.max(h.length, ...rows.map((r) => (r[i] ?? "").length)));
  const line = (cells: readonly string[]) =>
    cells
      .map((c, i) => (i === 0 ? c.padEnd(widths[i] as number) : c.padStart(widths[i] as number)))
      .join("  ");
  return [line(head), widths.map((w) => "-".repeat(w)).join("  "), ...rows.map(line)];
}

const cells = (p: Performance) => [
  pct(p.cagr),
  pct(p.volatility),
  num(p.sharpe),
  pct(p.maxDrawdown),
  pct(p.turnover),
  pct(p.costs),
];

const VERDICTS: Readonly<Record<Verdict, string>> = {
  helps: "helps: keep",
  switch_off: "doesn't help: switch off",
  too_short: `under ${MIN_BACKTEST_MONTHS} ranked months: no verdict`,
  no_comparison: "no Sharpe to compare: no verdict",
  untestable: "can't be replayed: no verdict",
};

const factorRow = (f: FactorResult) => [
  f.factor,
  f.enabled ? "on" : "off",
  String(f.ic?.months ?? 0),
  signed(f.ic?.mean ?? null, 3),
  signed(f.ic?.t ?? null, 1),
  signed(f.contribution),
  VERDICTS[f.verdict],
];

/** What to change in `DISABLED_FACTORS`; empty when the verdicts match what is in use. */
function changes(factors: readonly FactorResult[]): string[] {
  const off = factors.filter((f) => f.enabled && f.verdict === "switch_off").map((f) => f.factor);
  const on = factors.filter((f) => !f.enabled && f.verdict === "helps").map((f) => f.factor);
  return [
    ...(off.length > 0
      ? [`Add to DISABLED_FACTORS in src/lib/investments/analysis/factors.ts: ${off.join(", ")}`]
      : []),
    ...(on.length > 0 ? [`Remove from DISABLED_FACTORS: ${on.join(", ")}`] : []),
  ];
}

export function backtestReport(r: BacktestResult): string {
  return [
    `Monthly replay from ${r.fromDay} to ${r.toDay}: ${r.months} plans per tier, each made only with data up to its day.`,
    `Instruments with a price: ${r.instruments.first} at the start, ${r.instruments.last} at the end.`,
    ...(r.months < MIN_BACKTEST_MONTHS
      ? [
          `WARNING: ${r.months} months is too little to conclude anything; ${MIN_BACKTEST_MONTHS} is the least this test accepts.`,
        ]
      : []),
    "",
    ...table(
      ["Net of fees", "CAGR", "Volatility", "Sharpe", "Max fall", "Turnover/y", "Fees/y"],
      r.tiers.flatMap((t) => [
        [`${t.tier} rules-based`, ...cells(t.baseline)],
        [`${t.tier} optimized`, ...cells(t.quant)],
      ]),
    ),
    "",
    ...r.tiers.map(
      (t) =>
        `${t.tier}: optimized minus rules-based ${signed((t.quant.cagr - t.baseline.cagr) * 100, 1)} points a year (t = ${signed(t.t, 1)})`,
    ),
    "",
    ...table(
      ["Factor", "Now", "Months ranked", "Rank corr.", "t", "Sharpe added", "Verdict"],
      r.factors.map(factorRow),
    ),
    ...changes(r.factors),
    "",
    "Read this with:",
    ...CAVEATS.map((c) => `- ${c}`),
  ].join("\n");
}
