import type { TransactionTarget } from "@/lib/accounts/targets";

/**
 * Whether an import into this account should move its balance unless the user
 * says otherwise. Not the first one into an account with a balance typed in:
 * that figure is today's, so the file's past transactions are already in it.
 * Pure, for the import form: the user's own choice there overrides it.
 */
export function movesBalanceByDefault(
  account: Pick<TransactionTarget, "balanceCents" | "hasTransactions">,
): boolean {
  return account.balanceCents === 0 || account.hasTransactions;
}
