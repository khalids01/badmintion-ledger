import { TransactionArchive } from "./transaction-archive";
import { useEffect, useRef, useState } from "react";
import { Plus, Pencil, Trash2, Undo2 } from "lucide-react";
import { day, minor, money } from "../lib/accounting";
import { isOriginalDateUnknown, transactionLabel } from "../lib/presentation";
import {
  paymentNote,
  paymentType,
  paymentTypeLabels,
  paymentTypes,
  type PaymentDraft,
} from "../lib/payment-records";
import {
  previewPayments,
  queuePayment,
  queuePaymentDelete,
  readPaymentDrafts,
  validatePaymentBatch,
  type PaymentChange,
  type SavePaymentBatch,
} from "../lib/payment-batch";
import { t } from "../lib/i18n";
import type { Ledger, Member, Transaction } from "../lib/types";
import { Input } from "./ui/input";
import { DatePicker, validDate } from "./ui/date-picker";
import { SelectField } from "./ui/select";
import { ConfirmDialog } from "./ui/alert-dialog";

function PaymentNote({ tx }: { tx: Transaction }) {
  const note = paymentNote(tx);
  const [open, setOpen] = useState(false);
  if (!note) return <span className="payment-note-empty">—</span>;
  if (note.length <= 100 && note.split("\n").length <= 2)
    return <p className="payment-note-text">{note}</p>;
  return (
    <details
      className="payment-note-details"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>
        <span className="payment-note-preview">
          {note.split("\n")[0].slice(0, 100)}
          {note.split("\n")[0].length > 100 ? "…" : ""}
        </span>
        <span className="payment-note-toggle">
          {t(open ? "Hide full note" : "Show full note")}
        </span>
      </summary>
      <p className="payment-note-text">{note}</p>
    </details>
  );
}
const blank: PaymentDraft = { amount: "", date: "", purpose: "", note: "" };
const actionLabels = {
  create: "New payment",
  update: "Edited payment",
  delete: "Archived payment",
};
function dateLabel(tx: Transaction) {
  return isOriginalDateUnknown(tx) ? "—" : day(tx.transaction_date);
}
export function MemberPaymentTable({
  data,
  member,
  onSave,
  onRestore,
  busy = false,
  onTransaction,
}: {
  data: Ledger;
  member: Member;
  onSave?: SavePaymentBatch;
  onRestore?: (tx: Transaction) => Promise<boolean>;
  busy?: boolean;
  onTransaction?: (tx: Transaction) => void;
}) {
  const [showArchive, setShowArchive] = useState(false);
  const storageKey = `ledger-payment-drafts:${member.owner_id}:${member.id}`;
  const [changes, setChanges] = useState<PaymentChange[]>(() =>
    onSave
      ? readPaymentDrafts(storageKey).filter(
          (c) =>
            c.after.member_id === member.id &&
            c.after.owner_id === member.owner_id,
        )
      : [],
  );
  const [editing, setEditing] = useState<string | null>(null),
    [draft, setDraft] = useState<PaymentDraft>(blank);
  const [error, setError] = useState(""),
    [storageError, setStorageError] = useState(false),
    [review, setReview] = useState(false),
    [discard, setDiscard] = useState(false),
    [saving, setSaving] = useState(false);
  const saveLock = useRef(false),
    amountInput = useRef<HTMLInputElement>(null);
  const disabled = busy || saving;
  const preview = previewPayments(data, changes);
  const rows = preview.transactions.filter(
    (tx) =>
      !tx.voided_at &&
      tx.member_id === member.id &&
      (tx.type === "contribution" || tx.type === "loan_received"),
  );
  const originalRows = data.transactions.filter(
    (tx) =>
      !tx.voided_at &&
      tx.member_id === member.id &&
      (tx.type === "contribution" || tx.type === "loan_received"),
  );
  const other = data.transactions.filter(
    (tx) =>
      !tx.voided_at &&
      (tx.member_id === member.id || tx.paid_by_member_id === member.id) &&
      !originalRows.some((row) => row.id === tx.id),
  );
  useEffect(() => {
    if (!onSave) return;
    try {
      if (changes.length)
        localStorage.setItem(storageKey, JSON.stringify(changes));
      else localStorage.removeItem(storageKey);
      setStorageError(false);
    } catch {
      setStorageError(true);
    }
  }, [changes, storageKey, onSave]);
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (editing || (storageError && changes.length)) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [editing, storageError, changes.length]);
  function edit(tx?: Transaction) {
    setEditing(tx?.id || crypto.randomUUID());
    setError("");
    setReview(false);
    setDraft(
      tx
        ? {
            amount: String(tx.amount),
            date: isOriginalDateUnknown(tx)
              ? ""
              : new Intl.DateTimeFormat("en-CA", {
                  timeZone: "Asia/Dhaka",
                  year: "numeric",
                  month: "2-digit",
                  day: "2-digit",
                }).format(new Date(tx.transaction_date)),
            purpose: paymentType(tx),
            note: paymentNote(tx),
          }
        : blank,
    );
    requestAnimationFrame(() => amountInput.current?.focus());
  }
  function queue() {
    if (!editing || disabled) return;
    setError("");
    try {
      if (draft.date && !validDate(draft.date))
        throw new Error("Select a valid date");
      const next = queuePayment(data, member, changes, draft, editing);
      setChanges(next);
      setEditing(null);
      setDraft(blank);
    } catch (e) {
      setError(t(e instanceof Error ? e.message : String(e)));
    }
  }
  function remove(tx: Transaction) {
    setError("");
    try {
      setChanges(queuePaymentDelete(data, changes, tx));
      if (editing === tx.id) setEditing(null);
    } catch (e) {
      setError(t(e instanceof Error ? e.message : String(e)));
    }
  }
  async function saveAll() {
    if (!onSave || disabled || saveLock.current || !review) return;
    saveLock.current = true;
    setSaving(true);
    setError("");
    try {
      validatePaymentBatch(data, member.id, changes);
      if (await onSave(member.id, changes)) {
        setChanges([]);
        setReview(false);
      } else
        setError(
          t(
            "Nothing was partially saved. Your drafts are kept; review and try again.",
          ),
        );
    } catch (e) {
      setError(t(e instanceof Error ? e.message : String(e)));
    } finally {
      saveLock.current = false;
      setSaving(false);
    }
  }
  const currentTotal = originalRows.reduce(
      (sum, tx) => sum + minor(tx.amount),
      0,
    ),
    draftTotal = rows.reduce((sum, tx) => sum + minor(tx.amount), 0);
  const archiveCount = data.transactions.filter(
    (tx) =>
      tx.voided_at &&
      (tx.member_id === member.id || tx.paid_by_member_id === member.id),
  ).length;
  const archiveTabs = (
    <div className="section-tabs">
      <button
        className={!showArchive ? "active" : ""}
        onClick={() => setShowArchive(false)}
      >
        {t("Active payments")}
      </button>
      <button
        className={showArchive ? "active" : ""}
        onClick={() => setShowArchive(true)}
      >
        {t("Archived")} ({archiveCount})
      </button>
    </div>
  );
  if (showArchive)
    return (
      <section className="member-payments">
        {archiveTabs}
        <TransactionArchive
          data={data}
          memberId={member.id}
          onRestore={onRestore}
          onOpen={onTransaction}
          busy={disabled}
        />
      </section>
    );
  return (
    <section className="member-payments">
      {archiveTabs}
      <div className="member-payments-heading">
        <h3>{t("Payments")}</h3>
        {onSave && (
          <button
            className="button primary"
            disabled={disabled || !!editing}
            onClick={() => edit()}
          >
            <Plus size={17} />
            {t("Add payment")}
          </button>
        )}
      </div>
      {storageError && changes.length > 0 && (
        <p role="status" className="info-box">
          {t(
            "Draft recovery is unavailable. Keep this window open until you save.",
          )}
        </p>
      )}
      {error && (
        <p role="alert" className="error-banner">
          {error}
        </p>
      )}
      {changes.length > 0 && onSave && (
        <div className="payment-draft-bar" role="status">
          <div>
            <strong>
              {t("{count} unsaved changes", { count: changes.length })}
            </strong>
            <small>
              {t("Only drafts. The shared ledger has not changed.")}
            </small>
          </div>
          <div className="payment-draft-actions">
            <button
              className="button secondary"
              disabled={disabled}
              onClick={() => setDiscard(true)}
            >
              {t("Discard drafts")}
            </button>
            <button
              className="button primary"
              disabled={disabled || !!editing}
              onClick={() => {
                setReview(true);
                setError("");
              }}
            >
              {t("Review changes")}
            </button>
          </div>
        </div>
      )}
      {editing && onSave && (
        <form
          className="form member-payment-editor"
          onSubmit={(e) => {
            e.preventDefault();
            queue();
          }}
        >
          <h4>
            {t(
              preview.transactions.some((tx) => tx.id === editing)
                ? "Edit payment"
                : "Add payment",
            )}
          </h4>
          <label>
            {t("Amount")}
            <Input
              ref={amountInput}
              autoFocus
              aria-label={t("Amount")}
              inputMode="decimal"
              value={draft.amount}
              onChange={(e) => setDraft({ ...draft, amount: e.target.value })}
              required
              disabled={disabled}
            />
          </label>
          <label>
            {t("Date (optional)")}
            <DatePicker
              label={t("Date (optional)")}
              value={draft.date}
              onValueChange={(date) => setDraft({ ...draft, date })}
              disabled={disabled}
            />
          </label>
          <label>
            {t("Type (optional)")}
            <SelectField
              label={t("Type (optional)")}
              value={draft.purpose}
              onValueChange={(purpose) =>
                setDraft({
                  ...draft,
                  purpose: purpose as PaymentDraft["purpose"],
                })
              }
              options={paymentTypes.map((value) => ({
                value,
                label: t(paymentTypeLabels[value]),
              }))}
              disabled={disabled}
            />
          </label>
          <label>
            {t("Note (optional)")}
            <textarea
              aria-label={t("Note (optional)")}
              rows={3}
              value={draft.note}
              maxLength={1500}
              onChange={(e) => setDraft({ ...draft, note: e.target.value })}
              disabled={disabled}
            />
          </label>
          {draft.purpose === "general" && (
            <small>
              {t(
                "Extra cash for cork or other club costs. Counts toward fees; record the purchase separately.",
              )}
            </small>
          )}
          {draft.purpose === "loan" && <small>{t("Club will repay")}</small>}
          <small>
            {t("Queue this change, then review all changes before saving.")}
          </small>
          <div className="form-actions">
            <button
              className="button secondary"
              type="button"
              disabled={disabled}
              onClick={() => setEditing(null)}
            >
              {t("Cancel")}
            </button>
            <button
              className="button primary"
              type="submit"
              disabled={disabled}
            >
              {t("Queue change")}
            </button>
          </div>
        </form>
      )}
      {review && changes.length > 0 && onSave && (
        <section className="payment-review" aria-label={t("Review changes")}>
          <h4>{t("Review changes")}</h4>
          <p>
            {t(
              "Check each change below. Save applies the whole batch together.",
            )}
          </p>
          <dl className="payment-review-totals">
            <div>
              <dt>{t("Current cash given")}</dt>
              <dd>{money(currentTotal)}</dd>
            </div>
            <div>
              <dt>{t("After saving")}</dt>
              <dd>{money(draftTotal)}</dd>
            </div>
          </dl>
          <ul className="payment-review-list">
            {changes.map((change) => (
              <li key={change.id}>
                <div className="payment-review-heading">
                  <strong>{t(actionLabels[change.action])}</strong>
                  <button
                    className="text-button"
                    disabled={disabled}
                    onClick={() => {
                      setChanges(changes.filter((c) => c.id !== change.id));
                      setReview(false);
                    }}
                  >
                    <Undo2 size={15} />
                    {t("Undo change")}
                  </button>
                </div>
                <div className="payment-review-comparison">
                  {change.before && (
                    <div>
                      <h5>{t("Before")}</h5>
                      <strong>{money(minor(change.before.amount))}</strong>
                      <p>
                        {dateLabel(change.before)} ·{" "}
                        {t(paymentTypeLabels[paymentType(change.before)])}
                      </p>
                      <PaymentNote tx={change.before} />
                    </div>
                  )}
                  <div>
                    <h5>{t("After")}</h5>
                    {change.action === "delete" ? (
                      <p>{t("Moved to Archived; excluded until restored.")}</p>
                    ) : (
                      <>
                        <strong>{money(minor(change.after.amount))}</strong>
                        <p>
                          {dateLabel(change.after)} ·{" "}
                          {t(paymentTypeLabels[paymentType(change.after)])}
                        </p>
                        <PaymentNote tx={change.after} />
                      </>
                    )}
                  </div>
                </div>
              </li>
            ))}
          </ul>
          <div className="form-actions">
            <button
              className="button secondary"
              disabled={disabled}
              onClick={() => setReview(false)}
            >
              {t("Keep editing")}
            </button>
            <button
              className="button primary"
              disabled={disabled}
              onClick={() => void saveAll()}
            >
              {t(saving ? "Saving…" : "Save all changes")}
            </button>
          </div>
        </section>
      )}
      <div className="member-payments-scroll">
        <table className="member-payments-table" role="table">
          <caption className="sr-only">
            {t("Payments by {name}", { name: member.name })}
          </caption>
          <thead>
            <tr>
              {[
                "Amount",
                "Date",
                "Type",
                "Note",
                ...(onSave ? ["Actions"] : []),
              ].map((label) => (
                <th scope="col" key={label}>
                  {t(label)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((tx) => {
              const pending = changes.find((c) => c.id === tx.id);
              return (
                <tr key={tx.id} className={pending ? "payment-pending" : ""}>
                  <td className="payment-amount">
                    {onTransaction && !pending && !editing ? (
                      <button
                        className="text-button"
                        aria-label={
                          t("Payment details") + " " + money(minor(tx.amount))
                        }
                        onClick={() => onTransaction(tx)}
                      >
                        {money(minor(tx.amount))}
                      </button>
                    ) : (
                      money(minor(tx.amount))
                    )}
                    {pending && (
                      <small className="payment-draft-tag">
                        {t(
                          pending.action === "create"
                            ? "New draft"
                            : "Edited draft",
                        )}
                      </small>
                    )}
                  </td>
                  <td className="payment-date" data-label={t("Date")}>
                    {dateLabel(tx)}
                  </td>
                  <td className="payment-type" data-label={t("Type")}>
                    {paymentType(tx)
                      ? t(paymentTypeLabels[paymentType(tx)])
                      : "—"}
                  </td>
                  <td className="payment-note-cell" data-label={t("Note")}>
                    <PaymentNote tx={tx} />
                  </td>
                  {onSave && (
                    <td className="payment-actions">
                      <div className="payment-row-actions">
                        <button
                          className="icon-button"
                          disabled={disabled || !!editing}
                          aria-label={
                            t("Edit payment") + " " + money(minor(tx.amount))
                          }
                          onClick={() => edit(tx)}
                        >
                          <Pencil size={16} />
                        </button>
                        <button
                          className="icon-button"
                          disabled={disabled}
                          aria-label={
                            t("Archive payment") + " " + money(minor(tx.amount))
                          }
                          onClick={() => remove(tx)}
                        >
                          <Trash2 size={16} />
                        </button>
                        {pending && (
                          <button
                            className="icon-button"
                            disabled={disabled}
                            aria-label={
                              t("Undo change") + " " + money(minor(tx.amount))
                            }
                            onClick={() =>
                              setChanges(changes.filter((c) => c.id !== tx.id))
                            }
                          >
                            <Undo2 size={16} />
                          </button>
                        )}
                      </div>
                    </td>
                  )}
                </tr>
              );
            })}
            {!rows.length && (
              <tr className="payment-empty">
                <td colSpan={onSave ? 5 : 4}>{t("No payments yet")}</td>
              </tr>
            )}
          </tbody>
          <tfoot>
            <tr>
              <th>{money(draftTotal)}</th>
              <td colSpan={onSave ? 4 : 3}>
                {t(changes.length ? "Draft total" : "Total")}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
      {changes.some((c) => c.action === "delete") && (
        <div className="payment-queued-deletions">
          {changes
            .filter((c) => c.action === "delete")
            .map((change) => (
              <div key={change.id}>
                <span>
                  {t("Queued archive")}: {money(minor(change.before!.amount))}
                </span>
                <button
                  className="text-button"
                  disabled={disabled}
                  onClick={() =>
                    setChanges(changes.filter((c) => c.id !== change.id))
                  }
                >
                  {t("Undo change")}
                </button>
              </div>
            ))}
        </div>
      )}
      {!!other.length && (
        <details className="fee-details">
          <summary>{t("Personal purchases and repayments")}</summary>
          {other.map((tx) => (
            <button
              className="payment-row"
              key={tx.id}
              disabled={!onTransaction || disabled}
              onClick={() => onTransaction?.(tx)}
            >
              <span>
                <strong>{tx.description || t(transactionLabel(tx))}</strong>
                <small>
                  {t(transactionLabel(tx))} · {dateLabel(tx)}
                </small>
              </span>
              <strong>
                {tx.type === "loan_repayment" ? "−" : ""}
                {money(minor(tx.amount))}
              </strong>
            </button>
          ))}
        </details>
      )}
      <ConfirmDialog
        open={discard}
        onOpenChange={setDiscard}
        title={t("Discard drafts")}
        description={t(
          "Discard all queued changes? Saved payments will stay unchanged.",
        )}
        confirmLabel={t("Discard drafts")}
        onConfirm={() => {
          setChanges([]);
          setReview(false);
          setEditing(null);
          setError("");
        }}
      />
    </section>
  );
}
