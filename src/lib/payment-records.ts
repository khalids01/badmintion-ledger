import { calculate, minor, today } from "./accounting";
import {
  isOriginalDateUnknown,
  linkedEntry,
  linkedRepayments,
} from "./presentation";
import type { Ledger, Transaction } from "./types";

export const paymentTypes = ["", "entry", "weekly", "general", "loan"] as const;
export type PaymentType = (typeof paymentTypes)[number];
export const paymentTypeLabels: Record<PaymentType, string> = {
  "": "Not specified",
  entry: "Entry fee",
  weekly: "Weekly fee",
  general: "General contribution",
  loan: "Loan",
};
const purposePattern = /(?:^|\n)\[Payment purpose: (entry|weekly|general)\]/g;
const datePattern =
  /(?:^|\n)Opening ledger import \d{4}-\d{2}-\d{2} · Original date unknown/g;
const linkPattern = /(?:^|\n)\[Linked transaction: [0-9a-f-]{36}\]/gi;
export function paymentType(tx: Transaction): PaymentType {
  if (tx.type === "loan_received") return "loan";
  return (
    (tx.notes?.match(
      /\[Payment purpose: (entry|weekly|general)\]/,
    )?.[1] as PaymentType) || ""
  );
}
export function paymentNote(tx: Transaction) {
  const rawNote = (tx.notes || "")
    .replace(purposePattern, "")
    .replace(datePattern, "")
    .replace(linkPattern, "");
  const continuation = "[Payment note continuation]";
  if (rawNote.startsWith(continuation))
    return (tx.description || "") + rawNote.slice(continuation.length);
  const note = rawNote.trim();
  return tx.description ? tx.description + (note ? "\n" + note : "") : note;
}
export interface PaymentDraft {
  amount: string;
  date: string;
  purpose: PaymentType;
  note: string;
}
export function paymentPatch(
  data: Ledger,
  memberId: string,
  draft: PaymentDraft,
  record?: Transaction,
) {
  const amount = minor(draft.amount);
  if (amount <= 0) throw new Error("Enter a valid amount greater than zero");
  if (!data.members.some((m) => m.id === memberId))
    throw new Error("Choose a member");
  if (!paymentTypes.includes(draft.purpose))
    throw new Error("Choose a payment type");
  if (draft.note.length > 1500)
    throw new Error("Keep the note under 1500 characters");
  if (
    record &&
    (record.voided_at ||
      record.member_id !== memberId ||
      !["contribution", "loan_received"].includes(record.type))
  )
    throw new Error("This payment cannot be edited here");
  const allocated = record
    ? linkedRepayments(data, record).reduce(
        (sum, tx) => sum + minor(tx.amount),
        0,
      )
    : 0;
  const activeLink = record ? linkedEntry(data, record) : undefined;
  if (
    allocated > amount ||
    ((allocated > 0 || (activeLink && !activeLink.voided_at)) &&
      draft.purpose === "loan")
  )
    throw new Error(
      "Undo the linked repayment before reducing or changing this payment",
    );
  const type = draft.purpose === "loan" ? "loan_received" : "contribution";
  if (record?.type === "loan_received") {
    const balance =
      calculate(data).members[memberId].loans -
      minor(record.amount) +
      (type === "loan_received" ? amount : 0);
    if (balance < 0)
      throw new Error(
        "This change would leave repayments greater than the member's loans",
      );
  }
  // The database requires a timestamp; an explicit marker means the posting date
  // is never presented as the actual payment date or counted in date filters.
  const postedDate =
    draft.date ||
    (record && isOriginalDateUnknown(record)
      ? record.transaction_date.slice(0, 10)
      : today());
  const markers = (record?.notes?.match(linkPattern) || []).map((s) =>
    s.trim(),
  );
  const text = draft.note.trim();
  const description = text.slice(0, 250);
  const notes = [
    text.length > 250 ? "[Payment note continuation]" + text.slice(250) : "",
    ...markers,
    draft.purpose && draft.purpose !== "loan"
      ? `[Payment purpose: ${draft.purpose}]`
      : "",
    !draft.date
      ? `Opening ledger import ${postedDate} · Original date unknown`
      : "",
  ]
    .filter(Boolean)
    .join("\n");
  return {
    type,
    amount: draft.amount,
    member_id: memberId,
    transaction_date:
      draft.date &&
      record &&
      !isOriginalDateUnknown(record) &&
      record.transaction_date.slice(0, 10) === draft.date
        ? record.transaction_date
        : `${postedDate}T12:00:00+06:00`,
    description: description || null,
    notes: notes || null,
    ...(record
      ? {}
      : {
          paid_by_member_id: null,
          category_id: null,
          funding_source: null,
          personal_settlement: null,
          payment_method: "cash",
        }),
  };
}
export function paymentDeleteError(data: Ledger, tx: Transaction) {
  const linked = linkedEntry(data, tx);
  if (linkedRepayments(data, tx).length || (linked && !linked.voided_at))
    return "Undo the linked repayment before deleting this payment";
  if (
    tx.type === "loan_received" &&
    calculate(data).members[tx.member_id!].loans < minor(tx.amount)
  )
    return "This change would leave repayments greater than the member's loans";
  return "";
}
