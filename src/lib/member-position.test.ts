import { describe, expect, it } from "vitest";
import { memberPosition } from "./presentation";
import { demo } from "../test/ledger-fixture";

describe("member position", () => {
  it("separates fees, gross payments, refunds and outstanding loan", () => {
    const position = memberPosition(demo, demo.members[0].id);
    expect(position.totalPaid).toBe(460000);
    expect(position.cashPaid).toBe(400000);
    expect(position.personalSpent).toBe(60000);
    expect(position.feePaid).toBe(260000);
    expect(position.loan).toBe(200000);
    expect(position.netPaid).toBe(position.totalPaid - position.repaid);
  });
  it("flags missing collector funding without inventing a personal loan", () => {
    const expense = demo.transactions.find(tx => tx.type === "expense" && tx.funding_source === "group_funds")!;
    const data = { ...demo, dues: [], transactions: [{ ...expense, amount: 5000 }] };
    const collector = memberPosition(data, demo.members[0].id, true);
    expect(collector.unrecorded).toBe(500000);
    expect(collector.collectorMoneyUsed).toBe(500000);
    expect(collector.loan).toBe(0);
    expect(collector.totalPaid).toBe(0);
    expect(memberPosition(data, demo.members[1].id).unrecorded).toBe(0);
  });
  it("ignores cancelled funding and does not subtract repayments twice", () => {
    const contribution = demo.transactions.find(tx => tx.type === "contribution")!;
    const id = contribution.member_id!;
    const data = { ...demo, dues: [], transactions: [
      { ...contribution, amount: 500 },
      { ...contribution, id: "loan", type: "loan_received" as const, amount: 1500 },
      { ...contribution, id: "repay", type: "loan_repayment" as const, amount: 500 },
      { ...contribution, id: "cancelled", amount: 999, voided_at: contribution.created_at },
    ] };
    const p = memberPosition(data, id, true);
    expect(p.totalPaid).toBe(200000);
    expect(p.feePaid).toBe(50000);
    expect(p.loan).toBe(100000);
    expect(p.netPaid).toBe(150000);
    expect(p.unrecorded).toBe(0);
    expect(p.collectorMoneyUsed).toBe(p.netPaid);
  });
});

it("includes only the designated collector's unrecorded funding in their displayed total",()=>{
  const contribution=demo.transactions.find(tx=>tx.type==="contribution")!,expense=demo.transactions.find(tx=>tx.type==="expense"&&tx.funding_source==="group_funds")!;
  const data={...demo,transactions:[{...contribution,amount:1000,member_id:"m0"},{...contribution,id:"other",amount:3000,member_id:"m1"},{...expense,amount:5000}]};
  const collector=memberPosition(data,"m0"),other=memberPosition(data,"m1");
  expect(collector.recordedTotal).toBe(100000);expect(collector.unrecorded).toBe(100000);expect(collector.totalWithUnrecorded).toBe(200000);
  expect(other.totalWithUnrecorded).toBe(300000);expect(other.unrecorded).toBe(0);expect(collector.loan).toBe(0);
});

it("attributes the spending gap to the configured player and excludes already funded purchases and repayments", () => {
  const payment = demo.transactions.find(tx => tx.type === "contribution")!;
  const expense = demo.transactions.find(tx => tx.type === "expense" && tx.funding_source === "group_funds")!;
  const data = { ...demo, members: demo.members.map(m => ({ ...m, covers_unresolved: m.id === "m1" })), transactions: [
    { ...payment, member_id: "m1", amount: 1000 },
    { ...payment, id: "other", member_id: "m0", amount: 3000 },
    { ...expense, amount: 5000 },
    { ...expense, id: "personal", amount: 200, funding_source: "member_personal" as const, paid_by_member_id: "m0", personal_settlement: "loan" as const },
    { ...payment, id: "repayment", type: "loan_repayment" as const, amount: 100 },
  ] };
  expect(memberPosition(data, "m0").unrecorded).toBe(0);
  expect(memberPosition(data, "m1").totalWithUnrecorded).toBe(200000);
});

it("reconciles the corrected opening ledger without counting an inferred loan or a return twice", () => {
  const payment = demo.transactions.find(tx => tx.type === "contribution")!;
  const expense = demo.transactions.find(tx => tx.type === "expense" && tx.funding_source === "group_funds")!;
  const data = { ...demo, transactions: [
    { ...payment, member_id: "m0", amount: 1000 },
    { ...payment, id: "other", member_id: "m1", amount: 2000 },
    { ...expense, amount: 2500 },
    { ...expense, id: "personal", amount: 100, funding_source: "member_personal" as const, paid_by_member_id: "m1", personal_settlement: "contribution" as const },
    { ...payment, id: "inferred", type: "loan_received" as const, amount: 800, voided_at: payment.created_at },
    { ...payment, id: "return", type: "loan_repayment" as const, amount: 300 },
  ] };
  const p = memberPosition(data, "m0");
  expect(p.recordedTotal).toBe(100000);
  expect(p.unrecorded).toBe(0);
  expect(p.totalWithUnrecorded).toBe(100000);
  expect(p.loan).toBe(0);
  expect(p.repaid).toBe(30000);
  expect(p.collectorMoneyUsed).toBe(70000);
  expect(p.cashRemaining).toBe(20000);
});
