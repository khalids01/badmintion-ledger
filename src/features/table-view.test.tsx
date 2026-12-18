// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import {
  cleanup,
  render,
  screen,
  within,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { TableView } from "./table-view";
import { demo } from "../test/ledger-fixture";
import { calculate } from "../lib/accounting";
import { cashMovement, memberPosition } from "../lib/presentation";
import type { Ledger } from "../lib/types";
import type { LedgerWorkspace } from "./use-ledger";
afterEach(cleanup);
function mount(initial = demo, readOnly = false) {
  const save = vi.fn(),
    open = vi.fn();
  let current = structuredClone(initial);
  function Harness() {
    const [data, setData] = useState(current);
    current = data;
    save.mockImplementation(
      async (
        table: keyof Ledger,
        values: Record<string, unknown>,
        id?: string,
      ) => {
        setData(
          (previous) =>
            ({
              ...previous,
              [table]: id
                ? previous[table].map((row) =>
                    row.id === id ? { ...row, ...values } : row,
                  )
                : [
                    ...previous[table],
                    {
                      ...values,
                      created_at: new Date().toISOString(),
                      voided_at: null,
                    },
                  ],
            }) as Ledger,
        );
        return true;
      },
    );
    const workspace = {
      data,
      totals: calculate(data),
      cash: cashMovement(data.transactions),
      save,
      busy: false,
      go: vi.fn(),
    } as unknown as LedgerWorkspace;
    return (
      <TableView
        workspace={workspace}
        readOnly={readOnly}
        onOpenMember={open}
        onOpenTx={open}
        onAddPayment={vi.fn()}
        onAddExpense={vi.fn()}
      />
    );
  }
  render(<Harness />);
  return { save, open, data: () => current };
}
it("edits the existing member row and can cancel without saving", async () => {
  const { save } = mount(),
    u = userEvent.setup();
  expect(screen.getAllByRole("tab")).toHaveLength(5);
  await u.click(
    screen.getByRole("button", { name: "Edit Name: Shawon Ahmed" }),
  );
  await u.clear(screen.getByRole("textbox", { name: "Name" }));
  await u.type(screen.getByRole("textbox", { name: "Name" }), "Shawon Updated");
  await u.click(screen.getByLabelText("Save cell"));
  expect(save).toHaveBeenCalledWith(
    "members",
    { name: "Shawon Updated" },
    "m0",
  );
  await u.click(
    await screen.findByRole("button", { name: "Edit Name: Shawon Updated" }),
  );
  await u.clear(screen.getByRole("textbox", { name: "Name" }));
  await u.type(screen.getByRole("textbox", { name: "Name" }), "Discard this");
  await u.click(screen.getByLabelText("Cancel edit"));
  expect(save).toHaveBeenCalledTimes(1);
  expect(
    screen.getByRole("button", { name: "Edit Name: Shawon Updated" }),
  ).toBeTruthy();
});
it("updates one payment amount and preserves a failed inline edit", async () => {
  const { save, data } = mount(),
    u = userEvent.setup();
  await u.click(screen.getByRole("tab", { name: "Payments" }));
  const edit = screen.getAllByRole("button", { name: /Edit Amount:/ })[0];
  await u.click(edit);
  await u.clear(screen.getByRole("textbox", { name: "Amount" }));
  await u.type(screen.getByRole("textbox", { name: "Amount" }), "125");
  save.mockResolvedValueOnce(false);
  await u.click(screen.getByLabelText("Save cell"));
  expect(screen.getByRole("alert")).toHaveTextContent("Your edit is preserved");
  expect(screen.getByRole("textbox", { name: "Amount" })).toHaveValue("125");
  await u.click(screen.getByLabelText("Save cell"));
  await waitFor(() => expect(screen.queryByLabelText("Save cell")).toBeNull());
  const call = save.mock.calls.at(-1)!;
  expect(call[0]).toBe("transactions");
  expect(call[1]).toEqual({ amount: "125" });
  expect(data().transactions.find((tx) => tx.id === call[2])?.amount).toBe(
    "125",
  );
});
it("keeps calculated totals protected and opens their member statement", async () => {
  const { open, save } = mount(),
    u = userEvent.setup();
  const row = screen
    .getByRole("button", { name: "Edit Name: Shawon Ahmed" })
    .closest("tr")!;
  await u.click(within(row).getByRole("button", { name: "৳4,600" }));
  expect(open).toHaveBeenCalledWith(demo.members[0]);
  expect(save).not.toHaveBeenCalled();
});
it("has a read-only table for approved viewers", async () => {
  const { save } = mount(demo, true),
    u = userEvent.setup();
  expect(screen.queryByRole("button", { name: /^Edit / })).toBeNull();
  await u.click(screen.getByRole("tab", { name: "Expenses" }));
  expect(screen.queryByRole("button", { name: "Add expense" })).toBeNull();
  expect(save).not.toHaveBeenCalled();
});
it("records an actual payment from unresolved funding without increasing combined money twice", async () => {
  const contribution = demo.transactions.find(
      (tx) => tx.type === "contribution",
    )!,
    expense = demo.transactions.find(
      (tx) => tx.type === "expense" && tx.funding_source === "group_funds",
    )!;
  const ledger = {
    ...demo,
    transactions: [
      { ...contribution, amount: 1000, member_id: "m0" },
      { ...contribution, id: "other", amount: 3000, member_id: "m1" },
      { ...expense, amount: 5000 },
    ],
  };
  const { data, save } = mount(ledger),
    u = userEvent.setup();
  expect(memberPosition(data(), "m0").totalWithUnrecorded).toBe(200000);
  await u.click(screen.getByRole("tab", { name: "Unrecorded" }));
  await u.click(screen.getByRole("button", { name: "Record as my payment" }));
  await u.click(screen.getByRole("button", { name: "Save funding entry" }));
  await screen.findByText(
    "Your entry was created successfully. What would you like to do next?",
  );
  await u.click(screen.getByLabelText("Close"));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  const after = memberPosition(data(), "m0");
  expect(after.totalWithUnrecorded).toBe(200000);
  expect(after.recordedTotal).toBe(200000);
  expect(after.unrecorded).toBe(0);
  expect(after.loan).toBe(0);
  expect(save).toHaveBeenCalledWith(
    "transactions",
    expect.objectContaining({
      type: "contribution",
      amount: "1000",
      member_id: "m0",
      notes: expect.stringContaining("Original date unknown"),
    }),
  );
});
it("allows a real date to replace an unknown original date", async () => {
  const payment = {
    ...demo.transactions[0],
    transaction_date: "2026-11-16T12:00:00+06:00",
    notes: "Opening ledger import 2026-11-16 · Original date unknown",
  };
  const { save } = mount({ ...demo, transactions: [payment] }),
    u = userEvent.setup();
  await u.click(screen.getByRole("tab", { name: "Payments" }));
  await u.click(screen.getByRole("button", { name: "Edit Date: Unknown" }));
  await u.type(screen.getByRole("textbox", { name: "Date" }), "2026-11-16");
  await u.click(screen.getByLabelText("Save cell"));
  expect(save).toHaveBeenCalledWith(
    "transactions",
    {
      transaction_date: "2026-11-16T12:00:00+06:00",
      notes: "Opening ledger import 2026-11-16 · Original date recorded",
    },
    payment.id,
  );
});
it("opens an accessible Columns popover, toggles multiple columns and closes with Escape", async () => {
  mount();
  const u = userEvent.setup();
  await u.click(screen.getByRole("button", { name: "Columns" }));
  expect(screen.getByRole("checkbox", { name: "Name" })).toBeTruthy();
  await u.click(screen.getByRole("checkbox", { name: "Cash given" }));
  expect(screen.getByRole("columnheader", { name: /Cash given/ })).toBeTruthy();
  await u.click(screen.getByRole("checkbox", { name: "Total provided" }));
  expect(
    screen.queryByRole("columnheader", { name: /Total provided/ }),
  ).toBeNull();
  await u.keyboard("{Escape}");
  expect(screen.queryByRole("checkbox", { name: "Name" })).toBeNull();
});
