import { useState } from "react";
import type {
  AiProposal,
  Fields,
} from "../../supabase/functions/_shared/ai-actions";
import type { Ledger, Transaction } from "../lib/types";
import { day, minor, money } from "../lib/accounting";
import {
  paymentNote,
  paymentType,
  paymentTypeLabels,
} from "../lib/payment-records";
import { t } from "../lib/i18n";
function details(fields: Fields, data: Ledger, table: string) {
  if (table === "members")
    return {
      Name: String(fields.name || ""),
      "Active member": t(fields.is_active ? "Yes" : "No"),
      "Regular player": t(
        String(fields.notes || "").includes("[Temporary member]")
          ? "No"
          : "Yes",
      ),
    };
  const tx = fields as unknown as Transaction;
  const member = data.members.find(
    (m) => m.id === (fields.member_id || fields.paid_by_member_id),
  );
  return {
    Amount: money(minor(String(fields.amount))),
    Date: /date unknown/i.test(String(fields.notes || ""))
      ? t("Unknown")
      : day(String(fields.transaction_date)),
    Type:
      fields.type === "expense"
        ? t("Expense")
        : fields.type === "loan_repayment"
          ? t("Club repaid member")
          : t(paymentTypeLabels[paymentType(tx)]),
    Member: member?.name || "—",
    Category:
      data.expense_categories.find((c) => c.id === fields.category_id)?.name ||
      "—",
    "Paid from":
      fields.type === "expense"
        ? t(
            fields.funding_source === "member_personal"
              ? "Personal money"
              : "Club cash",
          )
        : "—",
    Settlement: fields.personal_settlement
      ? t(
          fields.personal_settlement === "loan"
            ? "Club will repay"
            : "Counts toward fees",
        )
      : "—",
    Note: paymentNote(tx) || "—",
  };
}
export function AiProposalCard({
  proposal,
  data,
  canEdit,
  busy,
  onSave,
  onStatus,
  onRevise,
}: {
  proposal: AiProposal;
  data: Ledger;
  canEdit: boolean;
  busy: boolean;
  onSave: (proposal: AiProposal) => Promise<boolean>;
  onStatus: (status: AiProposal["status"]) => void;
  onRevise: () => void;
}) {
  const [saving, setSaving] = useState(false),
    [error, setError] = useState("");
  const reviewData = {
    ...data,
    members: [
      ...data.members,
      ...proposal.operations
        .filter((op) => op.table === "members" && op.action === "create")
        .map((op) => ({
          id: op.id,
          owner_id: "",
          name: String(op.after.name),
          is_active: Boolean(op.after.is_active),
          notes: op.after.notes as string | null,
          is_me: false,
          phone: null,
          created_at: "",
          updated_at: "",
        })),
    ],
  };
  const locked = ["saved", "cancelled", "superseded"].includes(proposal.status),
    disabled = busy || saving || !canEdit;
  async function save() {
    if (disabled || locked || proposal.status !== "review") return;
    setSaving(true);
    setError("");
    try {
      if (await onSave(proposal)) onStatus("saved");
      else
        setError(
          t(
            "Could not save the draft. No partial changes were applied. Review and retry.",
          ),
        );
    } catch {
      setError(
        t(
          "Could not save the draft. No partial changes were applied. Review and retry.",
        ),
      );
    } finally {
      setSaving(false);
    }
  }
  return (
    <section className="ai-proposal" aria-label={t("AI change draft")}>
      <div className="ai-proposal-heading">
        <strong>
          {t(
            proposal.status === "saved"
              ? "Changes saved"
              : proposal.status === "cancelled"
                ? "Draft cancelled"
                : proposal.status === "superseded"
                  ? "Replaced by a newer draft"
                  : proposal.status === "draft"
                    ? "Saved draft"
                    : "Review AI changes",
          )}
        </strong>
        <span>
          {proposal.operations.length} {t("changes")}
        </span>
      </div>
      <p>{proposal.summary}</p>
      {!locked && (
        <small>
          {t(
            "Nothing changes in the ledger until you review and save. Drafts stay on this device.",
          )}
        </small>
      )}
      {proposal.status === "review" && (
        <div className="ai-proposal-operations">
          {proposal.operations.map((op) => {
            const before = op.before
                ? details(op.before, reviewData, op.table)
                : {},
              after = details(op.after, reviewData, op.table);
            const keys = Object.keys(after).filter(
              (key) =>
                op.action !== "update" ||
                before[key as keyof typeof before] !==
                  after[key as keyof typeof after],
            );
            return (
              <div className="ai-proposal-operation" key={op.table + op.id}>
                <h4>
                  {t(
                    op.action === "create"
                      ? "Add"
                      : op.action === "delete"
                        ? op.table === "members"
                          ? "Archive member"
                          : "Archive transaction"
                        : "Edit",
                  )}{" "}
                  · {t(op.table === "members" ? "Member" : "Transaction")}
                </h4>
                {op.action === "delete" && (
                  <p>
                    {t(
                      op.table === "members"
                        ? "Member will be archived; payment history stays."
                        : "Transaction will move to Archived and stop affecting totals until restored.",
                    )}
                  </p>
                )}
                <dl>
                  {keys.map((key) => (
                    <div key={key}>
                      <dt>{t(key)}</dt>
                      <dd>
                        {op.before && (
                          <span className="ai-value-before">
                            {before[key as keyof typeof before] || "—"} →{" "}
                          </span>
                        )}
                        <span>
                          {op.action === "delete"
                            ? t("Archived")
                            : after[key as keyof typeof after]}
                        </span>
                      </dd>
                    </div>
                  ))}
                </dl>
              </div>
            );
          })}
        </div>
      )}
      {error && (
        <p className="error-banner" role="alert">
          {error}
        </p>
      )}
      {!locked && (
        <div className="ai-proposal-actions">
          {proposal.status === "review" ? (
            <>
              <button
                className="button primary"
                disabled={disabled}
                onClick={() => void save()}
              >
                {t(saving ? "Saving…" : "Save all changes")}
              </button>
              <button
                className="button secondary"
                disabled={disabled}
                onClick={onRevise}
              >
                {t("Ask for corrections")}
              </button>
              <button
                className="button secondary"
                disabled={disabled}
                onClick={() => onStatus("draft")}
              >
                {t("Save draft for later")}
              </button>
            </>
          ) : (
            <button
              className="button primary"
              disabled={disabled}
              onClick={() => onStatus("review")}
            >
              {t("Review draft")}
            </button>
          )}
          <button
            className="text-button"
            disabled={disabled}
            onClick={() => onStatus("cancelled")}
          >
            {t("Cancel draft")}
          </button>
        </div>
      )}
    </section>
  );
}
