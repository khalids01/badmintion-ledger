import { calculate, minor } from "./accounting";
import {
  paymentDeleteError,
  paymentPatch,
  type PaymentDraft,
} from "./payment-records";
import type { Ledger, Member, Transaction } from "./types";

export interface PaymentChange {
  id: string;
  action: "create" | "update" | "delete";
  before: Transaction | null;
  after: Transaction;
}
export type SavePaymentBatch = (
  memberId: string,
  changes: PaymentChange[],
) => Promise<boolean>;
export function previewPayments(
  data: Ledger,
  changes: PaymentChange[],
): Ledger {
  const replacements = new Map(
    changes.map((change) => [change.id, change.after]),
  );
  return {
    ...data,
    transactions: [
      ...data.transactions.map((tx) => replacements.get(tx.id) || tx),
      ...changes
        .filter(
          (change) =>
            change.action === "create" &&
            !data.transactions.some((tx) => tx.id === change.id),
        )
        .map((change) => change.after),
    ],
  };
}
export function queuePayment(
  data: Ledger,
  member: Member,
  changes: PaymentChange[],
  draft: PaymentDraft,
  id: string,
) {
  const prior = changes.find((change) => change.id === id);
  const current = previewPayments(data, changes).transactions.find(
    (tx) => tx.id === id,
  );
  const patch = paymentPatch(
    previewPayments(data, changes),
    member.id,
    draft,
    current,
  );
  const after = {
    ...(current || {
      id,
      owner_id: member.owner_id,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      voided_at: null,
      void_reason: null,
    }),
    ...patch,
  } as Transaction;
  const change: PaymentChange = {
    id,
    action: prior?.action === "create" || !current ? "create" : "update",
    before:
      prior?.before || data.transactions.find((tx) => tx.id === id) || null,
    after,
  };
  if (changes.length >= 100 && !prior)
    throw new Error("Review and save your current changes before adding more");
  return [...changes.filter((change) => change.id !== id), change];
}
export function queuePaymentDelete(
  data: Ledger,
  changes: PaymentChange[],
  tx: Transaction,
) {
  const prior = changes.find((change) => change.id === tx.id);
  if (prior?.action === "create")
    return changes.filter((change) => change.id !== tx.id);
  const problem = paymentDeleteError(previewPayments(data, changes), tx);
  if (problem) throw new Error(problem);
  if (changes.length >= 100 && !prior)
    throw new Error("Review and save your current changes before adding more");
  return [
    ...changes.filter((change) => change.id !== tx.id),
    {
      id: tx.id,
      action: "delete" as const,
      before: prior?.before || tx,
      after: {
        ...tx,
        voided_at: new Date().toISOString(),
        void_reason: "Deleted after payment batch review",
      },
    },
  ];
}
export function validatePaymentBatch(
  data: Ledger,
  memberId: string,
  changes: PaymentChange[],
) {
  if (!changes.length || changes.length > 100)
    throw new Error("Review and save your current changes before adding more");
  for (const change of changes) {
    const current = data.transactions.find((tx) => tx.id === change.id);
    const matches =
      current &&
      current.type === change.after.type &&
      minor(current.amount) === minor(change.after.amount) &&
      Date.parse(current.transaction_date) ===
        Date.parse(change.after.transaction_date) &&
      current.description === change.after.description &&
      current.notes === change.after.notes &&
      (change.action === "delete"
        ? current.voided_at && current.void_reason === change.after.void_reason
        : !current.voided_at);
    if (
      change.before &&
      !matches &&
      (!current ||
        current.updated_at !== change.before.updated_at ||
        current.voided_at)
    )
      throw new Error(
        "A payment changed on another device. Reload and review your drafts before saving.",
      );
    if (change.after.member_id !== memberId) throw new Error("Choose a member");
  }
  const final = previewPayments(data, changes);
  if (calculate(final).members[memberId].loans < 0)
    throw new Error(
      "This change would leave repayments greater than the member's loans",
    );
  for (const change of changes.filter((c) => c.action !== "create")) {
    // Validate the final batch, with this row restored, against current linked repayments.
    const without = {
      ...final,
      transactions: final.transactions.map((tx) =>
        tx.id === change.id ? change.before! : tx,
      ),
    };
    if (change.action === "delete") {
      const problem = paymentDeleteError(without, change.before!);
      if (problem) throw new Error(problem);
    } else if (minor(change.after.amount) <= 0)
      throw new Error("Enter a valid amount greater than zero");
  }
}
export function paymentBatchPayload(changes: PaymentChange[]) {
  return changes.map((change) => ({
    id: change.id,
    action: change.action,
    expected_updated_at: change.before?.updated_at || null,
    values: {
      type: change.after.type,
      amount: String(change.after.amount),
      transaction_date: change.after.transaction_date,
      description: change.after.description,
      notes: change.after.notes,
    },
  }));
}
export function readPaymentDrafts(key: string): PaymentChange[] {
  try {
    const saved = JSON.parse(localStorage.getItem(key) || "[]");
    if (!Array.isArray(saved) || saved.length > 100) return [];
    return saved.filter((c): c is PaymentChange => {
      try {
        return (
          c &&
          typeof c.id === "string" &&
          ["create", "update", "delete"].includes(c.action) &&
          c.after &&
          ["contribution", "loan_received"].includes(c.after.type) &&
          minor(c.after.amount) > 0 &&
          Number.isFinite(Date.parse(c.after.transaction_date)) &&
          c.after.id === c.id &&
          (c.after.description === null ||
            typeof c.after.description === "string") &&
          (c.after.notes === null || typeof c.after.notes === "string") &&
          (c.before === null ||
            (c.before?.id === c.id &&
              typeof c.before.updated_at === "string" &&
              minor(c.before.amount) > 0 &&
              Number.isFinite(Date.parse(c.before.transaction_date))))
        );
      } catch {
        return false;
      }
    });
  } catch {
    return [];
  }
}
