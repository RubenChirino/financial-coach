import type { Vehicle } from "./types";

/**
 * Groups the portfolio's holdings for the Portfolio tab's switch: by broker,
 * by asset type, or by whether the robo-advisor suggested the buy. Client-safe
 * and pure: it only regroups the lots `getPortfolio` already valued.
 *
 * A holding spread over two brokers (or bought partly on a recommendation)
 * appears in each group with only its lots there.
 */

export const GROUPINGS = ["broker", "asset", "robo"] as const;
export type Grouping = (typeof GROUPINGS)[number];

export const ASSET_GROUPS = ["funds", "stocks", "commodities", "cash", "other"] as const;
export type AssetGroup = (typeof ASSET_GROUPS)[number];

export function assetGroupOf(vehicle: Vehicle): AssetGroup {
  switch (vehicle) {
    case "etf":
    case "index_fund":
      return "funds";
    case "stock":
      return "stocks";
    case "etc":
    case "commodity":
      return "commodities";
    case "money_market_fund":
    case "fx_cash":
      return "cash";
    default:
      return "other";
  }
}

export interface GroupableLot {
  brokerId: number | null;
  brokerName: string | null;
  unitsE8: number;
  costCents: number;
  valueCents: number | null;
  fromRecommendation: boolean;
}

export interface GroupableHolding {
  key: string;
  vehicle: Vehicle;
  lots: readonly GroupableLot[];
}

export interface GroupedHolding<H> {
  holding: H;
  /** The holding's units, cost and value inside this group only. */
  unitsE8: number;
  costCents: number;
  valueCents: number | null;
}

export interface HoldingGroup<H> {
  /** `broker:<id>`, `broker:none`, an asset group, `robo` or `self`. */
  key: string;
  kind: Grouping;
  /** The broker's name; null for groups the UI labels itself. */
  name: string | null;
  costCents: number;
  /** Null when a lot in the group has no price. */
  valueCents: number | null;
  /** Share of the portfolio's priced value, 0–1; null when the group has no value. */
  share: number | null;
  items: GroupedHolding<H>[];
}

function groupKeyOf(kind: Grouping, holding: GroupableHolding, lot: GroupableLot): string {
  if (kind === "broker") return lot.brokerId === null ? "broker:none" : `broker:${lot.brokerId}`;
  if (kind === "asset") return assetGroupOf(holding.vehicle);
  return lot.fromRecommendation ? "robo" : "self";
}

const sum = (a: number | null, b: number | null) => (a === null || b === null ? null : a + b);

/**
 * Groups sorted by value (cost when unpriced), largest first, except that
 * "no broker" comes last. Items keep the order the holdings came in.
 */
export function groupHoldings<H extends GroupableHolding>(
  holdings: readonly H[],
  kind: Grouping,
): HoldingGroup<H>[] {
  const groups = new Map<string, HoldingGroup<H>>();
  // Every priced lot counts toward the shares, even in a group that has an
  // unpriced lot (that group's own value and share stay null).
  let pricedTotal = 0;
  for (const holding of holdings) {
    const parts = new Map<string, GroupedHolding<H> & { name: string | null }>();
    for (const lot of holding.lots) {
      const key = groupKeyOf(kind, holding, lot);
      const part = parts.get(key) ?? {
        holding,
        unitsE8: 0,
        costCents: 0,
        valueCents: 0,
        name: kind === "broker" ? lot.brokerName : null,
      };
      part.unitsE8 += lot.unitsE8;
      part.costCents += lot.costCents;
      part.valueCents = sum(part.valueCents, lot.valueCents);
      pricedTotal += lot.valueCents ?? 0;
      parts.set(key, part);
    }
    for (const [key, { name, ...item }] of parts) {
      const group = groups.get(key) ?? {
        key,
        kind,
        name,
        costCents: 0,
        valueCents: 0,
        share: null,
        items: [],
      };
      group.costCents += item.costCents;
      group.valueCents = sum(group.valueCents, item.valueCents);
      group.items.push(item);
      groups.set(key, group);
    }
  }

  const list = [...groups.values()];
  for (const g of list)
    g.share = g.valueCents !== null && pricedTotal > 0 ? g.valueCents / pricedTotal : null;
  const size = (g: HoldingGroup<H>) => g.valueCents ?? g.costCents;
  return list.sort(
    (a, b) =>
      Number(a.key === "broker:none") - Number(b.key === "broker:none") || size(b) - size(a),
  );
}
