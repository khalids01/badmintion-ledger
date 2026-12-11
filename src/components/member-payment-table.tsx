import { useRef, useState } from "react";
import { Plus, Pencil, Trash2 } from "lucide-react";
import { day, minor, money } from "../lib/accounting";
import { isOriginalDateUnknown, transactionLabel } from "../lib/presentation";
import {
  paymentDeleteError,
  paymentNote,
  paymentPatch,
  paymentType,
  paymentTypeLabels,
  paymentTypes,
  type PaymentDraft,
} from "../lib/payment-records";
import { t } from "../lib/i18n";
import type { Ledger, Member, Transaction } from "../lib/types";
import { Input } from "./ui/input";
import { DatePicker, validDate } from "./ui/date-picker";
import { SelectField } from "./ui/select";
import { ConfirmDialog } from "./ui/alert-dialog";

export type SaveMemberPayment = (
  values: Record<string, unknown>,
  id?: string,
) => Promise<boolean>;
export function MemberPaymentTable({
  data,
  member,
  onSave,
  busy = false,
  onTransaction,
}: {
  data: Ledger;
  member: Member;
  onSave?: SaveMemberPayment;
  busy?: boolean;
  onTransaction?: (tx: Transaction) => void;
}) {
  const [editing, setEditing] = useState<Transaction | "new" | null>(null);
  const [draft, setDraft] = useState<PaymentDraft>({
    amount: "",
    date: "",
    purpose: "",
    note: "",
  });
  const [error, setError] = useState("");
  const [deleting, setDeleting] = useState<Transaction | null>(null);
  const saving = useRef(false),
    newId = useRef("");
  const rows = data.transactions.filter(
    (tx) =>
      !tx.voided_at &&
      tx.member_id === member.id &&
      (tx.type === "contribution" || tx.type === "loan_received"),
  );
  const other = data.transactions.filter(
    (tx) =>
      !tx.voided_at &&
      (tx.member_id === member.id || tx.paid_by_member_id === member.id) &&
      !rows.some((row) => row.id === tx.id),
  );
  function edit(tx?: Transaction) {
    newId.current = crypto.randomUUID();
    setEditing(tx || "new");
    setError("");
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
        : { amount: "", date: "", purpose: "", note: "" },
    );
  }
  async function submit() {
    if (!onSave || !editing || busy || saving.current) return;
    saving.current = true;
    setError("");
    try {
      if (draft.date && !validDate(draft.date))
        throw new Error("Select a valid date");
      const record =
        editing === "new"
          ? undefined
          : data.transactions.find((tx) => tx.id === editing.id);
      if (editing !== "new" && !record)
        throw new Error("This payment cannot be edited here");
      const patch = paymentPatch(data, member.id, draft, record);
      if (
        await onSave(
          record ? patch : { ...patch, id: newId.current },
          record?.id,
        )
      ) {
        if (record) setEditing(null);
        else edit();
      } else
        setError(t("Could not save. Your changes are preserved. Try again."));
    } catch (e) {
      setError(t(e instanceof Error ? e.message : String(e)));
    } finally {
      saving.current = false;
    }
  }
  async function remove(tx: Transaction) {
    if (!onSave || busy || saving.current) return;
    setError("");
    const current = data.transactions.find((row) => row.id === tx.id);
    if (!current || current.voided_at) return;
    const problem = paymentDeleteError(data, current);
    if (problem) {
      setError(t(problem));
      return;
    }
    saving.current = true;
    try {
      if (
        !(await onSave(
          {
            voided_at: new Date().toISOString(),
            void_reason: "Deleted from member payment table",
          },
          tx.id,
        ))
      )
        setError(t("Could not save. Your changes are preserved. Try again."));
    } catch (e) {
      setError(t(e instanceof Error ? e.message : String(e)));
    } finally {
      saving.current = false;
    }
  }
  return (
    <section className="member-payments">
      <div className="member-payments-heading">
        <h3>{t("Payments")}</h3>
        {onSave && (
          <button
            className="button primary"
            disabled={busy}
            onClick={() => edit()}
          >
            <Plus size={17} />
            {t("Add payment")}
          </button>
        )}
      </div>
      {error && (
        <p role="alert" className="error-banner">
          {error}
        </p>
      )}
      {editing && onSave && (
        <form
          className="form member-payment-editor"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <h4>{t(editing === "new" ? "Add payment" : "Edit payment")}</h4>
          <label>
            {t("Amount")}
            <Input
              autoFocus
              aria-label={t("Amount")}
              inputMode="decimal"
              value={draft.amount}
              onChange={(e) => setDraft({ ...draft, amount: e.target.value })}
              required
              disabled={busy}
            />
          </label>
          <label>
            {t("Date (optional)")}
            <DatePicker
              label={t("Date (optional)")}
              value={draft.date}
              onValueChange={(date) => setDraft({ ...draft, date })}
              disabled={busy}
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
              disabled={busy}
            />
          </label>
          <label>
            {t("Note (optional)")}
            <Input
              aria-label={t("Note (optional)")}
              value={draft.note}
              maxLength={1500}
              onChange={(e) => setDraft({ ...draft, note: e.target.value })}
              disabled={busy}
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
          <div className="form-actions">
            <button
              className="button secondary"
              type="button"
              disabled={busy}
              onClick={() => setEditing(null)}
            >
              {t("Cancel")}
            </button>
            <button className="button primary" type="submit" disabled={busy}>
              {t(editing === "new" ? "Save & add another" : "Save changes")}
            </button>
          </div>
        </form>
      )}
      <div className="member-payments-scroll">
        <table className="member-payments-table">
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
                <th key={label}>{t(label)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((tx) => (
              <tr key={tx.id}>
                <td className="payment-amount">
                  {onTransaction ? (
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
                </td>
                <td>
                  {isOriginalDateUnknown(tx) ? "—" : day(tx.transaction_date)}
                </td>
                <td>
                  {paymentType(tx)
                    ? t(paymentTypeLabels[paymentType(tx)])
                    : "—"}
                </td>
                <td>
                  {onTransaction && paymentNote(tx) ? (
                    <button
                      className="text-button payment-note"
                      onClick={() => onTransaction(tx)}
                    >
                      {paymentNote(tx)}
                    </button>
                  ) : (
                    <span className="payment-note">
                      {paymentNote(tx) || "—"}
                    </span>
                  )}
                </td>
                {onSave && (
                  <td>
                    <div className="payment-row-actions">
                      <button
                        className="icon-button"
                        disabled={busy}
                        aria-label={
                          t("Edit payment") + " " + money(minor(tx.amount))
                        }
                        onClick={() => edit(tx)}
                      >
                        <Pencil size={16} />
                      </button>
                      <button
                        className="icon-button"
                        disabled={busy}
                        aria-label={
                          t("Delete payment") + " " + money(minor(tx.amount))
                        }
                        onClick={() => {
                          const problem = paymentDeleteError(data, tx);
                          if (problem) setError(t(problem));
                          else setDeleting(tx);
                        }}
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>
                  </td>
                )}
              </tr>
            ))}
            {!rows.length && (
              <tr>
                <td colSpan={onSave ? 5 : 4}>{t("No payments yet")}</td>
              </tr>
            )}
          </tbody>
          <tfoot>
            <tr>
              <th>
                {money(rows.reduce((sum, tx) => sum + minor(tx.amount), 0))}
              </th>
              <td colSpan={onSave ? 4 : 3}>{t("Total")}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      {!!other.length && (
        <details className="fee-details">
          <summary>{t("Personal purchases and repayments")}</summary>
          {other.map((tx) => (
            <button
              className="payment-row"
              key={tx.id}
              disabled={!onTransaction}
              onClick={() => onTransaction?.(tx)}
            >
              <span>
                <strong>{tx.description || t(transactionLabel(tx))}</strong>
                <small>
                  {t(transactionLabel(tx))} ·{" "}
                  {isOriginalDateUnknown(tx) ? "—" : day(tx.transaction_date)}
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
        open={!!deleting}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        title={t("Delete payment")}
        description={t(
          "Remove this payment from totals? Its history will be kept.",
        )}
        onConfirm={() => {
          if (deleting) void remove(deleting);
        }}
      />
    </section>
  );
}
