import { useState } from "react";
import { RotateCcw } from "lucide-react";
import { money, minor } from "../lib/accounting";
import { transactionDateLabel, transactionLabel } from "../lib/presentation";
import type { Ledger, Transaction } from "../lib/types";
import { t } from "../lib/i18n";
import { Input } from "./ui/input";
import { ConfirmDialog } from "./ui/alert-dialog";
export function TransactionArchive({
  data,
  memberId,
  onRestore,
  onOpen,
  busy = false,
}: {
  data: Ledger;
  memberId?: string;
  onRestore?: (tx: Transaction) => Promise<boolean>;
  onOpen?: (tx: Transaction) => void;
  busy?: boolean;
}) {
  const [search, setSearch] = useState(""),
    [selected, setSelected] = useState<Transaction | null>(null),
    [error, setError] = useState(""),
    [restoring, setRestoring] = useState(false);
  const rows = data.transactions
    .filter(
      (tx) =>
        tx.voided_at &&
        (!memberId ||
          tx.member_id === memberId ||
          tx.paid_by_member_id === memberId),
    )
    .filter((tx) =>
      [
        tx.description,
        tx.notes,
        tx.amount,
        data.members.find(
          (m) => m.id === (tx.member_id || tx.paid_by_member_id),
        )?.name,
      ]
        .join(" ")
        .toLowerCase()
        .includes(search.toLowerCase()),
    );
  async function restore(tx: Transaction) {
    if (!onRestore || busy || restoring) return;
    setRestoring(true);
    setError("");
    try {
      if (!(await onRestore(tx)))
        setError(
          t(
            "Could not restore this entry. Check linked payments, then try again.",
          ),
        );
    } catch {
      setError(
        t(
          "Could not restore this entry. Check linked payments, then try again.",
        ),
      );
    } finally {
      setRestoring(false);
    }
  }
  return (
    <section aria-label={t("Archived transactions")}>
      <p className="form-hint">
        {t(
          "Archived entries are kept here and excluded from all ledger totals. Restore an entry to include it again.",
        )}
      </p>
      <Input
        aria-label={t("Search archive")}
        placeholder={t("Search archive")}
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      {error && (
        <p className="error-banner" role="alert">
          {error}
        </p>
      )}
      {rows.map((tx) => (
        <div className="archive-item" key={tx.id}>
          <div className="archive-item-head">
            <button
              className="text-button"
              disabled={!onOpen}
              onClick={() => onOpen?.(tx)}
            >
              {tx.description || transactionLabel(tx)}
            </button>
            <strong>{money(minor(tx.amount))}</strong>
            {onRestore && tx.type !== "loan_received" && tx.personal_settlement !== "loan" && (
              <button
                className="button secondary"
                disabled={busy || restoring}
                onClick={() => setSelected(tx)}
              >
                <RotateCcw size={15} />
                {t("Restore")}
              </button>
            )}
          </div>
          <p>
            {data.members.find(
              (m) => m.id === (tx.member_id || tx.paid_by_member_id),
            )?.name || t("Club cash")}{" "}
            · {transactionDateLabel(tx)}
          </p>
          <small>
            {/^Deleted after|^Voided after/.test(tx.void_reason || "")
              ? t("Archived from a reviewed draft")
              : tx.void_reason}
          </small>
        </div>
      ))}
      {!rows.length && (
        <p className="form-hint">{t("No archived entries found.")}</p>
      )}
      <ConfirmDialog
        open={!!selected}
        onOpenChange={(open) => {
          if (!open) setSelected(null);
        }}
        title={t("Restore entry")}
        description={t(
          "Restore this entry and recalculate balances? Linked-payment checks still apply.",
        )}
        confirmLabel={t("Restore")}
        onConfirm={() => {
          if (selected) void restore(selected);
        }}
      />
    </section>
  );
}
