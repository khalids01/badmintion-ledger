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
afterEach(() => {
  cleanup();
  localStorage.clear();
});
it("queues several changes and saves only after review", async () => {
  const save = vi.fn(async () => true),
    u = userEvent.setup();
  render(
    <MemberPaymentTable data={demo} member={demo.members[1]} onSave={save} />,
  );
  await u.click(screen.getByRole("button", { name: "Add payment" }));
  await u.type(screen.getByRole("textbox", { name: "Amount" }), "200");
  await u.click(screen.getByRole("button", { name: "Queue change" }));
  await u.click(screen.getByRole("button", { name: "Add payment" }));
  await u.type(screen.getByRole("textbox", { name: "Amount" }), "150");
  await u.click(screen.getByRole("button", { name: "Queue change" }));
  await u.click(screen.getByRole("button", { name: "Edit payment ৳2,000" }));
  await u.clear(screen.getByRole("textbox", { name: "Amount" }));
  await u.type(screen.getByRole("textbox", { name: "Amount" }), "2500");
  await u.click(screen.getByRole("button", { name: "Queue change" }));
  expect(save).not.toHaveBeenCalled();
  expect(screen.queryByRole("button", { name: "Save all changes" })).toBeNull();
  await u.click(screen.getByRole("button", { name: "Review changes" }));
  expect(screen.getAllByText("৳2,850")).toHaveLength(2);
  await u.click(screen.getByRole("button", { name: "Save all changes" }));
  expect(save).toHaveBeenCalledOnce();
  const [memberId, changes] = save.mock.calls[0] as unknown as [
    string,
    import("../lib/payment-batch").PaymentChange[],
  ];
  expect(memberId).toBe("m1");
  expect(changes.map((c) => c.action)).toEqual(["create", "create", "update"]);
  expect(isOriginalDateUnknown(changes[0].after)).toBe(true);
  expect(localStorage.getItem("ledger-payment-drafts:demo:m1")).toBeNull();
});
it("keeps failed batches for retry without duplicating drafts", async () => {
  const save = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true),
    u = userEvent.setup();
  render(
    <MemberPaymentTable data={demo} member={demo.members[1]} onSave={save} />,
  );
  await u.click(screen.getByRole("button", { name: "Add payment" }));
  await u.type(screen.getByRole("textbox", { name: "Amount" }), "100");
  await u.click(screen.getByRole("button", { name: "Queue change" }));
  await u.click(screen.getByRole("button", { name: "Review changes" }));
  await u.click(screen.getByRole("button", { name: "Save all changes" }));
  expect(screen.getByRole("alert").textContent).toContain("drafts are kept");
  await u.click(screen.getByRole("button", { name: "Save all changes" }));
  expect(save).toHaveBeenCalledTimes(2);
  expect(save.mock.calls[0]).toEqual(save.mock.calls[1]);
});
it("queues deletions with undo and keeps saved history until final save", async () => {
  const save = vi.fn(async () => true),
    u = userEvent.setup();
  render(
    <MemberPaymentTable data={demo} member={demo.members[1]} onSave={save} />,
  );
  await u.click(screen.getByRole("button", { name: "Archive payment ৳2,000" }));
  expect(save).not.toHaveBeenCalled();
  expect(screen.getByText(/Queued archive/)).toBeTruthy();
  await u.click(screen.getByRole("button", { name: "Undo change" }));
  expect(
    screen.getByRole("button", { name: "Archive payment ৳2,000" }),
  ).toBeTruthy();
  await u.click(screen.getByRole("button", { name: "Archive payment ৳2,000" }));
  await u.click(screen.getByRole("button", { name: "Review changes" }));
  await u.click(screen.getByRole("button", { name: "Save all changes" }));
  expect(save).toHaveBeenCalledWith("m1", [
    expect.objectContaining({
      action: "delete",
      before: expect.objectContaining({ id: "t1" }),
      after: expect.objectContaining({ voided_at: expect.any(String) }),
    }),
  ]);
});
it("recovers queued drafts after closing the member view and can discard them", async () => {
  const save = vi.fn(async () => true),
    u = userEvent.setup();
  const view = render(
    <MemberPaymentTable data={demo} member={demo.members[1]} onSave={save} />,
  );
  await u.click(screen.getByRole("button", { name: "Add payment" }));
  await u.type(screen.getByRole("textbox", { name: "Amount" }), "120");
  await u.click(screen.getByRole("button", { name: "Queue change" }));
  view.unmount();
  render(
    <MemberPaymentTable data={demo} member={demo.members[1]} onSave={save} />,
  );
  expect(screen.getByText("1 unsaved changes")).toBeTruthy();
  await u.click(screen.getByRole("button", { name: "Discard drafts" }));
  await u.click(
    screen.getAllByRole("button", { name: "Discard drafts" }).at(-1)!,
  );
  expect(screen.queryByText("1 unsaved changes")).toBeNull();
  expect(save).not.toHaveBeenCalled();
});
it("shows imported long notes as a short expandable summary without button styling", async () => {
  const tx = {
    ...demo.transactions[1],
    description: "Opening cash contribution",
    notes:
      "Opening ledger import 2026-11-15. Original payment date unknown; " +
      "long note ".repeat(50),
  };
  const data = { ...demo, transactions: [tx] };
  const u = userEvent.setup();
  const { container } = render(
    <MemberPaymentTable data={data} member={demo.members[1]} />,
  );
  const details = container.querySelector(".payment-note-details")!;
  expect(details.hasAttribute("open")).toBe(false);
  expect(details.querySelector("button")).toBeNull();
  await u.click(screen.getByText("Show full note"));
  expect(details.hasAttribute("open")).toBe(true);
  expect(details.querySelector(".payment-note-text")?.textContent).toContain(
    "Original payment date unknown",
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
it("blocks breaking linked cash returns and creating loans", () => {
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
  ).toThrow(/Loan accounting is disabled/);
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
