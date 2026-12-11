import { expect, it } from "vitest";
import { demo } from "../test/ledger-fixture";
import {
  paymentBatchPayload,
  previewPayments,
  queuePayment,
  queuePaymentDelete,
  validatePaymentBatch,
} from "./payment-batch";
it("coalesces repeated edits into one draft with the original version", () => {
  const member = demo.members[1],
    source = demo.transactions.find((tx) => tx.id === "t1")!;
  let changes = queuePayment(
    demo,
    member,
    [],
    { amount: "2100", date: "", purpose: "general", note: "Cork" },
    source.id,
  );
  changes = queuePayment(
    demo,
    member,
    changes,
    { amount: "2200", date: "", purpose: "general", note: "More cork" },
    source.id,
  );
  expect(changes).toHaveLength(1);
  expect(changes[0].before).toEqual(source);
  expect(changes[0].after.amount).toBe("2200");
  expect(changes[0].action).toBe("update");
  expect(demo.transactions.find((tx) => tx.id === source.id)?.amount).toBe(
    2000,
  );
});
it("removes an unsaved payment without queuing a database deletion", () => {
  const changes = queuePayment(
    demo,
    demo.members[1],
    [],
    { amount: "200", date: "", purpose: "", note: "" },
    "draft-id",
  );
  const edited = queuePayment(
    demo,
    demo.members[1],
    changes,
    { amount: "300", date: "", purpose: "", note: "" },
    "draft-id",
  );
  expect(edited[0].action).toBe("create");
  expect(edited[0].before).toBeNull();
  expect(queuePaymentDelete(demo, edited, edited[0].after)).toEqual([]);
});
it("rejects stale edits without overwriting fresh records", () => {
  const changes = queuePayment(
    demo,
    demo.members[1],
    [],
    { amount: "2100", date: "", purpose: "", note: "" },
    "t1",
  );
  const latest = {
    ...demo,
    transactions: demo.transactions.map((tx) =>
      tx.id === "t1"
        ? { ...tx, amount: 2300, updated_at: "2026-12-12T00:00:00Z" }
        : tx,
    ),
  };
  expect(() => validatePaymentBatch(latest, "m1", changes)).toThrow(
    /another device/,
  );
});
it("allows idempotent retry after a successful response was lost", () => {
  const changes = queuePayment(
    demo,
    demo.members[1],
    [],
    { amount: "2100", date: "", purpose: "", note: "" },
    "t1",
  );
  const latest = previewPayments(demo, changes);
  latest.transactions = latest.transactions.map((tx) =>
    tx.id === "t1" ? { ...tx, updated_at: "2026-12-12T00:00:00Z" } : tx,
  );
  expect(() => validatePaymentBatch(latest, "m1", changes)).not.toThrow();
  const payload = paymentBatchPayload(changes);
  expect(payload[0].expected_updated_at).toBe(changes[0].before?.updated_at);
  expect(payload[0].values).not.toHaveProperty("owner_id");
});
