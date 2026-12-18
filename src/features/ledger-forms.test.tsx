// @vitest-environment jsdom
import { afterEach, describe, it, expect, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { TransactionForm, DuesForm } from "./ledger-forms";
import { demo } from "../test/ledger-fixture";
import { withLink, withTemporaryMark } from "../lib/presentation";
import { calculate, today } from "../lib/accounting";
afterEach(cleanup);
describe("optional expense dates", () => {
  it("uses today when the expense date is cleared", async () => {
    const save = vi.fn(),
      u = userEvent.setup();
    render(
      <TransactionForm
        data={demo}
        type="expense"
        busy={false}
        onSave={save}
        onVoid={() => {}}
      />,
    );
    await u.type(screen.getByLabelText("Amount (BDT)"), "300");
    await u.clear(screen.getByLabelText("Date (optional)"));
    await u.click(screen.getByText("Save transaction"));
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({
        transaction_date: today() + "T12:00:00+06:00",
      }),
    );
  });
  it("preserves a selected historical expense date", async () => {
    const save = vi.fn(),
      u = userEvent.setup();
    render(
      <TransactionForm
        data={demo}
        type="expense"
        busy={false}
        onSave={save}
        onVoid={() => {}}
      />,
    );
    await u.type(screen.getByLabelText("Amount (BDT)"), "300");
    const date = screen.getByLabelText("Date (optional)");
    await u.clear(date);
    await u.type(date, "2026-10-01");
    await u.click(screen.getByText("Save transaction"));
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({
        transaction_date: "2026-10-01T12:00:00+06:00",
      }),
    );
  });
  it("still requires dates for contributions", async () => {
    const save = vi.fn(),
      u = userEvent.setup();
    render(
      <TransactionForm
        data={demo}
        type="contribution"
        busy={false}
        onSave={save}
        onVoid={() => {}}
      />,
    );
    await u.type(screen.getByLabelText("Amount (BDT)"), "300");
    await u.selectOptions(screen.getByLabelText("Member"), "m0");
    await u.clear(screen.getByLabelText("Date"));
    await u.click(screen.getByText("Save transaction"));
    expect(await screen.findByText("Select a date")).toBeTruthy();
    expect(save).not.toHaveBeenCalled();
  });
});

it("previews extra fee credit without offering a loan", async () => {
  const u = userEvent.setup();
  render(
    <TransactionForm
      data={demo}
      type="contribution"
      busy={false}
      onSave={() => {}}
      onVoid={() => {}}
    />,
  );
  await u.selectOptions(screen.getByLabelText("Member"), "m0");
  await u.type(screen.getByLabelText("Amount (BDT)"), "200");
  expect(screen.getByRole("status").textContent).toContain("extra fee credit");
  expect(screen.getByRole("status").textContent).not.toContain("loan");
});
it("previews member-provided items without increasing club cash", async () => {
  const u = userEvent.setup();
  render(
    <TransactionForm
      data={demo}
      type="expense"
      initialPersonal
      busy={false}
      onSave={() => {}}
      onVoid={() => {}}
    />,
  );
  await u.type(screen.getByLabelText("Amount (BDT)"), "100");
  await u.selectOptions(screen.getByLabelText("Member who paid"), "m2");
  expect(screen.getByRole("status").textContent).toContain(
    "No club cash moves",
  );
  expect(screen.getByRole("status").textContent).toContain(
    "clears unpaid fees for Fahim Rahman",
  );
});

it("previews a new weekly period before assigning fees", async () => {
  const u = userEvent.setup();
  const save = vi.fn();
  render(
    <DuesForm
      members={demo.members}
      dues={demo.dues.map((d) => ({ ...d, title: "Weekly fee — Week 1" }))}
      busy={false}
      onSave={save}
    />,
  );
  await u.click(screen.getByLabelText("Select all players"));
  await u.type(screen.getByLabelText("Default amount (BDT)"), "100");
  expect((screen.getByLabelText("Title") as HTMLInputElement).value).toBe(
    "Weekly fee — Week 2",
  );
  expect(screen.getByText("Review new charges")).toBeTruthy();
  expect(save).not.toHaveBeenCalled();
  await u.click(
    screen.getByRole("button", { name: "Assign dues to 6 members" }),
  );
  expect(save).toHaveBeenCalledWith(
    expect.arrayContaining([
      expect.objectContaining({ title: "Weekly fee — Week 2", amount: "100" }),
    ]),
  );
});

describe("cash returns without borrowing", () => {
  it("records an actual cash return without a loan", async () => {
    const u = userEvent.setup(), save = vi.fn();
    const data = { ...demo, transactions: demo.transactions.filter(tx => tx.type !== "loan_received") };
    render(<TransactionForm data={data} type="loan_repayment" initialMemberId="m0" busy={false} onSave={save} onVoid={() => {}} />);
    await u.type(screen.getByLabelText("Amount (BDT)"), "500");
    await u.click(screen.getByText("Save transaction"));
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ type: "loan_repayment", amount: "500", member_id: "m0" }));
    expect(screen.queryByRole("option", { name: "Historical loan entry" })).toBeNull();
    expect(calculate(data).members.m0.loans).toBe(0);
  });

  it("prevents reducing a linked payment below its actual cash return", async () => {
    const u = userEvent.setup(), save = vi.fn();
    const record = { ...demo.transactions[0], id: "11111111-1111-4111-8111-111111111111" };
    const refund = { ...record, id: "return", type: "loan_repayment" as const, amount: 500, notes: withLink("", record.id) };
    const data = { ...demo, transactions: [record, refund] };
    render(<TransactionForm data={data} type="contribution" record={record} busy={false} onSave={save} onVoid={() => {}} />);
    await u.clear(screen.getByLabelText("Amount (BDT)"));
    await u.type(screen.getByLabelText("Amount (BDT)"), "100");
    await u.click(screen.getByText("Save changes"));
    expect(await screen.findByText("Correct linked cash returns before changing this payment.")).toBeTruthy();
    expect(save).not.toHaveBeenCalled();
  });
});

it("assigns fees only to explicitly selected players", async () => {
  const u = userEvent.setup(), save = vi.fn();
  const members = demo.members.map((m, i) => i === 0 ? { ...m, notes: withTemporaryMark("Guest") } : m);
  render(<DuesForm members={members} busy={false} onSave={save} />);
  await u.click(screen.getByRole("checkbox", { name: new RegExp(members[0].name) }));
  await u.type(screen.getByLabelText("Default amount (BDT)"), "500");
  await u.click(screen.getByText("Assign dues to 1 members"));
  expect(save.mock.calls[0][0]).toEqual([expect.objectContaining({ member_id: members[0].id, amount: "500" })]);
});

it("corrects an existing fee for the original player", async () => {
  const u = userEvent.setup(), save = vi.fn();
  const record = demo.dues[0];
  render(<DuesForm members={demo.members} dues={demo.dues} record={record} busy={false} onSave={save} />);
  await u.clear(screen.getByLabelText("Default amount (BDT)"));
  await u.type(screen.getByLabelText("Default amount (BDT)"), "800");
  await u.click(screen.getByRole("button", { name: "Save fee correction" }));
  expect(save).toHaveBeenCalledWith([expect.objectContaining({
    member_id: record.member_id,
    amount: "800",
    title: record.title,
  })]);
});
