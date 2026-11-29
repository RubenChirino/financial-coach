import type { Ownership } from "@/lib/investments/types";

/** A broker as the dialogs need it. */
export interface BrokerOption {
  id: number;
  name: string;
  fractional: boolean;
  minOrderCents: number;
  currency: string;
  archived: boolean;
}

/** An instrument a dialog acts on. */
export interface InstrumentRef {
  listingId: number;
  symbol: string;
  name: string;
  /** Quote currency: what prices are typed in. */
  currency: string;
}

/** What the buy and sell dialog opens with. */
export interface TradeTarget {
  side: "buy" | "sell";
  instrument?: InstrumentRef;
  ownership?: Ownership;
  /** Units held, for "sell all" and the sell limit. */
  heldUnitsE8?: number;
  /** The ledger row being edited. */
  editId?: number;
  /** The recommendation the trade acts on: linked in the ledger and marked accepted. */
  fromRecommendation?: { id: number };
  /** The alert the trade acts on: linked in the ledger and marked acted on. */
  fromAlert?: { id: number };
  /** Starting values for a new trade, such as a recommendation's order. */
  prefill?: { units?: number; amountCents?: number };
  initial?: {
    instantMs: number;
    units: number;
    amountCents: number;
    feesCents: number;
    brokerId: number | null;
    closeReason: string | null;
    notes: string | null;
  };
}
