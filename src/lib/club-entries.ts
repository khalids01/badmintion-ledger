import { minor, today } from "./accounting";
import type { Due, Ledger, Transaction } from "./types";

export type QuickEntry = {
  direction: "in" | "out";
  amount: string;
  details: string;
  memberId: string;
  name: string;
  funding: "club" | "personal" | "reimbursement";
};

export function normalizeAmount(value: string) {
  return value.trim().replace(/[০-৯]/g, (digit) => String(digit.charCodeAt(0) - 0x09e6));
}

function base(ownerId: string) {
  const stamp = new Date().toISOString();
  return { id: crypto.randomUUID(), owner_id: ownerId, created_at: stamp, updated_at: stamp };
}

export function findOrAddMember(ledger: Ledger, ownerId: string, name: string) {
  name = name.trim();
  const existing = ledger.members.find((member) => member.name === name && member.is_active);
  if (existing) return existing.id;
  const member = {
    ...base(ownerId), name, is_active: true, is_me: false, covers_unresolved: false,
    phone: null, notes: null,
  };
  ledger.members.push(member);
  return member.id;
}

export function makeTransaction(ownerId: string, entry: QuickEntry, memberId: string | null): Transaction {
  const amount = normalizeAmount(entry.amount);
  if (minor(amount) <= 0) throw new Error("Enter a valid amount greater than zero");
  const incoming = entry.direction === "in";
  const personal = !incoming && entry.funding === "personal";
  const reimbursement = !incoming && entry.funding === "reimbursement";
  if ((incoming || personal || reimbursement) && !memberId) throw new Error("Choose a member");
  return {
    ...base(ownerId),
    amount,
    type: incoming ? "contribution" : reimbursement ? "loan_repayment" : "expense",
    transaction_date: today() + "T12:00:00+06:00",
    description: entry.details.trim() || null,
    member_id: incoming || reimbursement ? memberId : null,
    paid_by_member_id: personal ? memberId : null,
    funding_source: incoming || reimbursement ? null : personal ? "member_personal" : "group_funds",
    personal_settlement: personal ? "loan" : null,
    payment_method: null, category_id: null, notes: null, voided_at: null, void_reason: null,
  };
}

export function splitCharge(ownerId: string, title: string, amount: string, memberIds: string[]): Due[] {
  if (!title.trim()) throw new Error("Enter a title.");
  return costShares(amount, memberIds).map(({ memberId: member_id, cents }) => ({
    ...base(ownerId), member_id, title: title.trim(),
    amount: (cents / 100).toFixed(2),
    due_date: null, voided_at: null,
  }));
}

export function costShares(amount: string, memberIds: string[]) {
  const total = minor(normalizeAmount(amount));
  const people = [...new Set(memberIds)];
  if (!people.length) throw new Error("Select at least one member.");
  if (total < people.length) throw new Error("Enter enough to split among the selected members.");
  const share = Math.floor(total / people.length);
  const remainder = total % people.length;
  return people.map((memberId, index) => ({
    memberId,
    cents: share + Number(index < remainder),
  }));
}
