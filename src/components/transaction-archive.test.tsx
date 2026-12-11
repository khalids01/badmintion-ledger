// @vitest-environment jsdom
import { afterEach, it, expect, vi } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { TransactionArchive } from "./transaction-archive";
import { demo } from "../test/ledger-fixture";
import { calculate } from "../lib/accounting";
import { memberPosition } from "../lib/presentation";
import { ledgerContext } from "../../supabase/functions/_shared/ai-context";
afterEach(cleanup);
const archived = {
  ...demo,
  transactions: demo.transactions.map((tx) =>
    tx.id === "t1"
      ? { ...tx, voided_at: tx.created_at, void_reason: "Archived: Duplicate" }
      : tx,
  ),
};
it("excludes archived payments from balances and AI totals and restores only after confirmation", async () => {
  expect(calculate(archived).collected).toBe(
    calculate(demo).collected - 200000,
  );
  expect(memberPosition(archived, "m1").recordedTotal).toBe(0);
  expect(
    ledgerContext(archived, {
      question: "payments",
      memberId: "m1",
    }).transactions.some((tx) => tx.id === "t1"),
  ).toBe(false);
  const restore = vi.fn(async () => true),
    u = userEvent.setup();
  render(
    <TransactionArchive data={archived} memberId="m1" onRestore={restore} />,
  );
  await u.click(screen.getByRole("button", { name: "Restore" }));
  expect(restore).not.toHaveBeenCalled();
  await u.click(screen.getByRole("button", { name: "Cancel" }));
  expect(restore).not.toHaveBeenCalled();
  await u.click(screen.getByRole("button", { name: "Restore" }));
  await u.click(screen.getByRole("button", { name: "Restore" }));
  expect(restore).toHaveBeenCalledWith(expect.objectContaining({ id: "t1" }));
});
it("lets read-only members find archived entries without exposing a Restore action", async () => {
  const u = userEvent.setup();
  render(<TransactionArchive data={archived} />);
  expect(screen.queryByRole("button", { name: "Restore" })).toBeNull();
  await u.type(
    screen.getByRole("textbox", { name: "Search archive" }),
    "does not exist",
  );
  expect(screen.getByText("No archived entries found.")).toBeTruthy();
});
