// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemberPaymentTable } from "./member-payment-table";
import {
  paymentPatch,
  paymentNote,
  paymentDeleteError,
} from "../lib/payment-records";
import { isOriginalDateUnknown } from "../lib/presentation";
import { calculate } from "../lib/accounting";
import { demo } from "../test/ledger-fixture";
import type { Transaction } from "../lib/types";
afterEach(cleanup);
it("saves amount-only payments with an unknown date and stays open for another", async () => {
  const save = vi.fn(async () => true),
    u = userEvent.setup();
  render(
    <MemberPaymentTable data={demo} member={demo.members[0]} onSave={save} />,
  );
  await u.click(screen.getByRole("button", { name: "Add payment" }));
  await u.type(screen.getByRole("textbox", { name: "Amount" }), "200");
  await u.click(screen.getByRole("button", { name: "Save & add another" }));
  expect(save).toHaveBeenCalledOnce();
  const [patch] = save.mock.calls[0] as unknown as [Transaction];
  expect(patch.amount).toBe("200");
  expect(patch.type).toBe("contribution");
  expect(isOriginalDateUnknown(patch)).toBe(true);
  expect(
    (screen.getByRole("textbox", { name: "Amount" }) as HTMLInputElement).value,
  ).toBe("");
});
it("keeps a failed edit in place and allows retry", async () => {
  const save = vi.fn(async () => false),
    u = userEvent.setup();
  render(
    <MemberPaymentTable data={demo} member={demo.members[0]} onSave={save} />,
  );
  await u.click(
    screen.getAllByRole("button", { name: "Edit payment ৳2,000" })[0],
  );
  await u.clear(screen.getByRole("textbox", { name: "Amount" }));
  await u.type(screen.getByRole("textbox", { name: "Amount" }), "2500");
  await u.click(screen.getByRole("button", { name: "Save changes" }));
  expect(screen.getByRole("alert").textContent).toContain("preserved");
  expect(
    (screen.getByRole("textbox", { name: "Amount" }) as HTMLInputElement).value,
  ).toBe("2500");
  expect(save).toHaveBeenCalledWith(
    expect.objectContaining({ amount: "2500" }),
    "t0",
  );
});
it("confirms deletion and voids the record instead of hard deletion", async () => {
  const save = vi.fn(async () => true),
    u = userEvent.setup();
  render(
    <MemberPaymentTable data={demo} member={demo.members[1]} onSave={save} />,
  );
  await u.click(screen.getByRole("button", { name: "Delete payment ৳2,000" }));
  expect(save).not.toHaveBeenCalled();
  await u.click(screen.getByRole("button", { name: "Cancel" }));
  expect(save).not.toHaveBeenCalled();
  await u.click(screen.getByRole("button", { name: "Delete payment ৳2,000" }));
  await u.click(screen.getByRole("button", { name: "Delete" }));
  expect(save).toHaveBeenCalledWith(
    expect.objectContaining({ voided_at: expect.any(String) }),
    "t1",
  );
});
it("has no edit or delete controls for read-only members", () => {
  render(<MemberPaymentTable data={demo} member={demo.members[1]} />);
  expect(screen.queryByRole("button", { name: "Add payment" })).toBeNull();
  expect(screen.queryByText("Actions")).toBeNull();
  expect(screen.getByRole("table")).toBeTruthy();
});
it("keeps general contribution cash distinct from personal expenses and loans", () => {
  const patch = paymentPatch(demo, "m1", {
    amount: "200",
    date: "",
    purpose: "general",
    note: "Extra cork",
  });
  const data = {
    ...demo,
    transactions: [
      ...demo.transactions,
      { ...demo.transactions[0], ...patch, id: "new" } as Transaction,
    ],
  };
  expect(calculate(data).funds - calculate(demo).funds).toBe(20000);
  expect(calculate(data).expenses).toBe(calculate(demo).expenses);
  expect(patch.notes).toContain("[Payment purpose: general]");
});
it("blocks breaking linked repayments and repaid loans", () => {
  const source = {
      ...demo.transactions[0],
      id: "11111111-1111-4111-8111-111111111111",
    },
    repay = {
      ...source,
      id: "r",
      type: "loan_repayment" as const,
      amount: 500,
      notes: `[Linked transaction: ${source.id}]`,
    };
  const data = {
    ...demo,
    transactions: [
      ...demo.transactions.filter((tx) => tx.id !== "t0"),
      source,
      repay,
    ],
  };
  expect(() =>
    paymentPatch(
      data,
      "m0",
      { amount: "200", date: "", purpose: "", note: "" },
      source,
    ),
  ).toThrow(/linked repayment/);
  expect(paymentDeleteError(data, source)).toMatch(/linked repayment/);
  const loan = demo.transactions.find((tx) => tx.id === "l1")!;
  expect(() =>
    paymentPatch(
      data,
      "m0",
      { amount: "100", date: "", purpose: "loan", note: "" },
      loan,
    ),
  ).toThrow(/repayments greater/);
});

it("preserves long notes including spaces across the description boundary", () => {
  const note = "x".repeat(249) + " more cork money\nfor tomorrow";
  const patch = paymentPatch(demo, "m1", {
    amount: "100",
    date: "",
    purpose: "general",
    note,
  });
  const tx = { ...demo.transactions[0], ...patch } as Transaction;
  expect(paymentNote(tx)).toBe(note);
});
