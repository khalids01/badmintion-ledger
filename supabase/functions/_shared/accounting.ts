import type { Ledger } from "../../../src/lib/types.ts";
export function minor(value: number | string): number {
  const text = String(value);
  if (!/^\d+(\.\d{1,2})?$/.test(text))
    throw new Error("Enter a positive amount with up to two decimal places.");
  const [whole, fraction = ""] = text.split(".");
  const result = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  if (!Number.isSafeInteger(result) || result > 999999999999)
    throw new Error("Amount is too large.");
  return result;
}
export function calculate(data: Ledger) {
  const members = Object.fromEntries(
    data.members.map((m) => [
      m.id,
      {
        credit: 0,
        cash: 0,
        purchases: 0,
        assigned: 0,
        outstanding: 0,
        excess: 0,
        loans: 0,
        borrowed: 0,
        repaid: 0,
      },
    ]),
  );
  let collected = 0,
    expenses = 0,
    funds = 0,
    loans = 0;
  for (const d of data.dues) {
    if (!d.voided_at && members[d.member_id])
      members[d.member_id].assigned += minor(d.amount);
  }
  for (const t of data.transactions) {
    if (t.voided_at) continue;
    const a = minor(t.amount),
      m = members[t.member_id || ""],
      payer = members[t.paid_by_member_id || ""];
    if (t.type === "contribution") {
      collected += a;
      funds += a;
      if (m) {
        m.credit += a;
        m.cash += a;
      }
    }
    if (t.type === "expense") {
      expenses += a;
      if (t.funding_source === "group_funds") funds -= a;
      else if (payer) {
        payer.purchases += a;
        if (t.personal_settlement === "contribution") payer.credit += a;
        else {
          payer.loans += a;
          payer.borrowed += a;
          loans += a;
        }
      }
    }
    if (t.type === "loan_received") {
      funds += a;
      loans += a;
      if (m) {
        m.loans += a;
        m.borrowed += a;
      }
    }
    if (t.type === "loan_repayment") {
      funds -= a;
      loans -= a;
      if (m) {
        m.loans -= a;
        m.repaid += a;
      }
    }
  }
  for (const m of Object.values(members)) {
    m.outstanding = Math.max(0, m.assigned - m.credit);
    m.excess = Math.max(0, m.credit - m.assigned);
  }
  return {
    members,
    collected,
    expenses,
    funds,
    loans,
    outstanding: Object.values(members).reduce((n, m) => n + m.outstanding, 0),
  };
}

// The designated collector covers missing club cash, per the club's bookkeeping convention.
// Including the shortfall in their money provided does not create fee credit or a loan record.
export function unresolvedMember(data: Ledger) {
  return data.members.find((m) => m.covers_unresolved ?? m.is_me);
}

export function fundingPosition(
  data: Ledger,
  memberId: string,
  collector?: boolean,
) {
  const totals = calculate(data),
    b = totals.members[memberId];
  const isCollector =
    collector ?? (unresolvedMember(data)?.id === memberId);
  let cashIn = 0,
    cashExpenses = 0,
    repayments = 0,
    cashPaid = 0;
  for (const tx of data.transactions) {
    if (tx.voided_at) continue;
    const amount = minor(tx.amount);
    if (tx.type === "contribution" || tx.type === "loan_received") {
      cashIn += amount;
      if (tx.member_id === memberId) cashPaid += amount;
    }
    if (tx.type === "expense" && tx.funding_source === "group_funds")
      cashExpenses += amount;
    if (tx.type === "loan_repayment") repayments += amount;
  }
  const recordedTotal = cashPaid + b.purchases;
  const unrecorded = isCollector ? Math.max(0, cashExpenses - cashIn) : 0;
  return {
    cashPaid,
    personalSpent: b.purchases,
    totalPaid: recordedTotal,
    recordedTotal,
    totalWithUnrecorded: recordedTotal + unrecorded,
    feePaid: b.credit,
    due: b.outstanding,
    loan: b.loans,
    repaid: b.repaid,
    netPaid: recordedTotal - b.repaid,
    netWithUnrecorded: recordedTotal + unrecorded - b.repaid,
    cashExpenses,
    otherCash: cashIn - cashPaid,
    cashRemaining: Math.max(0, totals.funds),
    repaidOthers: repayments - b.repaid,
    collectorMoneyUsed: isCollector
      ? cashExpenses -
        (cashIn - cashPaid) +
        Math.max(0, totals.funds) +
        (repayments - b.repaid) +
        b.purchases
      : recordedTotal - b.repaid,
    unrecorded,
    isCollector,
  };
}
