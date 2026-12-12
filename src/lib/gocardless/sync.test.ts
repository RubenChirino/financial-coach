import { describe, expect, it, vi } from "vitest";

vi.mock("@/db/client", () => ({ db: {}, client: {} }));

const { fetchGoCardlessAccount } = await import("./sync");
type GoCardlessClient = import("./client").GoCardlessClient;

const tx = (id: string, amount: string, entryReference?: string) => ({
  transactionId: id,
  entryReference,
  bookingDate: "2026-03-10",
  transactionAmount: { amount, currency: "EUR" },
});

/** A bank that answers each transaction request with the next of `answers`. */
function bank(answers: ReturnType<typeof tx>[][], last?: string) {
  let asked = 0;
  const client = {
    getAccountTransactions: async () => {
      const booked = answers[asked++];
      if (!booked) throw new Error("rate limited");
      return { transactions: { booked, pending: [] } };
    },
    getAccountBalances: async () => ({
      balances: [
        {
          balanceAmount: { amount: "80.00", currency: "EUR" },
          balanceType: "interimBooked",
          lastCommittedTransaction: last,
        },
      ],
    }),
  } as unknown as GoCardlessClient;
  const fetched = () =>
    fetchGoCardlessAccount(client, {
      providerAccountId: "acc",
      currency: "EUR",
      since: new Date("2026-03-01T00:00:00Z"),
    });
  return { fetched, asked: () => asked };
}

describe("fetchGoCardlessAccount", () => {
  const before = tx("a", "-5.00", "ref-a");
  const between = tx("b", "-20.00", "ref-b");

  it("fetches again when the balance holds a payment booked since", async () => {
    const { fetched, asked } = bank([[before], [before, between]], "ref-b");
    const { rows, balanceCents } = await fetched();
    expect(balanceCents).toBe(8_000);
    expect(rows.map((r) => r.amountCents)).toEqual([-500, -2_000]);
    expect(asked()).toBe(2);
  });

  it("keeps what it has when the bank refuses the second request", async () => {
    const { fetched } = bank([[before]], "ref-b");
    expect(await fetched()).toMatchObject({ balanceCents: 8_000, rows: [{ amountCents: -500 }] });
  });

  it("asks once when the balance's last payment is there, or can't be told", async () => {
    for (const [booked, last] of [
      [[before, between], "ref-b"],
      [[before], undefined],
      [[tx("a", "-5.00")], "ref-b"],
      [[], "ref-old"],
    ] as const) {
      const { fetched, asked } = bank([[...booked], [before, between]], last);
      await fetched();
      expect(asked()).toBe(1);
    }
  });
});
