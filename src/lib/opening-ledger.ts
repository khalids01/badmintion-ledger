import { normalizeAmount } from "./club-entries";
import { minor, today } from "./accounting";
import type { Ledger } from "./types";

export type OpeningBalances = {
  cash: string;
  owedBy: string;
  owedByAmount: string;
  owedTo: string;
  owedToAmount: string;
};

export function openingLedger(ownerId: string, values?: OpeningBalances): Ledger {
  const ledger: Ledger = { members: [], expense_categories: [], dues: [], transactions: [] };
  if (!values) return ledger;
  const now = new Date().toISOString();
  const base = { owner_id: ownerId, created_at: now, updated_at: now };
  const date = today() + "T00:00:00+06:00";
  const transaction = {
    ...base, transaction_date: date, member_id: null, paid_by_member_id: null,
    category_id: null, payment_method: null, notes: null, voided_at: null, void_reason: null,
  };
  const cash = normalizeAmount(values.cash);
  if (cash && minor(cash) > 0) ledger.transactions.push({
    ...transaction, id: crypto.randomUUID(), type: "contribution", amount: cash, opening_balance: "cash",
    funding_source: null, personal_settlement: null, description: "Starting balance",
  });
  function person(name: string, amount: string) {
    name = name.trim();
    amount = normalizeAmount(amount);
    if (!name && !amount) return null;
    if (!name || !amount || minor(amount) <= 0)
      throw new Error("Enter a name and an amount greater than zero.");
    const existing = ledger.members.find((member) => member.name === name);
    if (existing) return { id: existing.id, amount };
    const id = crypto.randomUUID();
    ledger.members.push({ ...base, id, name, phone: null, notes: null, is_me: false, covers_unresolved: false, is_active: true });
    return { id, amount };
  }
  const owedBy = person(values.owedBy, values.owedByAmount);
  if (owedBy) ledger.dues.push({
    ...base, id: crypto.randomUUID(), member_id: owedBy.id, amount: owedBy.amount,
    title: "Starting amount owed", due_date: null, voided_at: null,
  });
  const owedTo = person(values.owedTo, values.owedToAmount);
  if (owedTo) ledger.transactions.push({
    ...transaction, id: crypto.randomUUID(), type: "expense", amount: owedTo.amount, opening_balance: "payable",
    paid_by_member_id: owedTo.id, description: "Starting amount the club owes",
    funding_source: "member_personal", personal_settlement: "loan",
  });
  return ledger;
}
