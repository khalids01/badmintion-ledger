import { t } from "../lib/i18n";
import { money, minor } from "../lib/accounting";
import { transactionLabel } from "../lib/presentation";
import type { LedgerWorkspace } from "./use-ledger";
import type { Member, Transaction } from "../lib/types";

export function HomePage({ workspace, readOnly, onOpenCash, onOpenMember, onRecordPayment, onOpenAddExpense, onOpenTx, onSplitCost }: {
  workspace: LedgerWorkspace;
  readOnly?: boolean;
  onOpenCash: () => void;
  onOpenMember: (member: Member) => void;
  onRecordPayment: () => void;
  onOpenAddExpense: () => void;
  onOpenTx: (tx: Transaction) => void;
  onSplitCost: () => void;
}) {
  const { data, totals, recent } = workspace;
  const outstanding = data.members.filter((member) => {
    const balance = totals.members[member.id];
    return balance.outstanding > 0 || balance.loans > 0;
  });
  return (
    <div className="sports-home">
      <button className="sports-balance" onClick={onOpenCash}>
        <span>{t("Money the club has")}</span>
        <strong>{money(totals.funds)}</strong>
      </button>
      {!readOnly && (
        <div className="notebook-actions">
          <button className="button primary" onClick={onRecordPayment}>{t("Money in")}</button>
          <button className="button secondary" onClick={onOpenAddExpense}>{t("Money out")}</button>
        </div>
      )}
      {outstanding.length > 0 && (
        <section className="panel sports-outstanding" aria-label={t("Outstanding balances")}>
          {outstanding.map((member) => {
            const balance = totals.members[member.id];
            return <div key={member.id}>
              {balance.outstanding > 0 && (
                <button className="notebook-line" onClick={() => onOpenMember(member)}>
                  <span>{t("{name} owes the club", { name: member.name })}</span>
                  <strong>{money(balance.outstanding)}</strong>
                </button>
              )}
              {balance.loans > 0 && (
                <button className="notebook-line" onClick={() => onOpenMember(member)}>
                  <span>{t("Club owes {name}", { name: member.name })}</span>
                  <strong>{money(balance.loans)}</strong>
                </button>
              )}
            </div>;
          })}
        </section>
      )}
      <section className="sports-activity">
        <h2>{t("Recent activity")}</h2>
        {recent.length ? (
          <div className="panel notebook-section">
            {recent.map((tx) => {
              const name = data.members.find((member) => member.id === (tx.member_id || tx.paid_by_member_id))?.name;
              const description = tx.description || transactionLabel(tx);
              const label = name ? `${name} · ${description}` : t(description);
              return (
                <button className="notebook-line" key={tx.id} onClick={() => onOpenTx(tx)}>
                  <span>{label}</span><strong>{money(minor(tx.amount))}</strong>
                </button>
              );
            })}
          </div>
        ) : <p>{t("No money recorded yet.")}</p>}
      </section>
      {!readOnly && <button className="button secondary" onClick={onSplitCost}>{t("Split a cost")}</button>}
    </div>
  );
}
