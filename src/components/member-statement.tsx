import { MemberPaymentTable } from "./member-payment-table";
import type { SavePaymentBatch } from "../lib/payment-batch";
import { calculate, money, minor } from "../lib/accounting";
import { memberCashPaid, memberPosition } from "../lib/presentation";
import { t } from "../features/language";
import type { Ledger, Member, Transaction } from "../lib/types";
export function MemberStatement({
  data,
  member,
  onTransaction,
  onSavePayment,
  onRestorePayment,
  busy,
}: {
  data: Ledger;
  member: Member;
  onTransaction?: (transaction: Transaction) => void;
  onSavePayment?: SavePaymentBatch;
  onRestorePayment?: (tx: Transaction) => Promise<boolean>;
  busy?: boolean;
}) {
  const balance = calculate(data).members[member.id];
  const cash = memberCashPaid(data, member.id);
  const position = memberPosition(data, member.id);
  const fees = data.dues.filter(
    (d) => d.member_id === member.id && !d.voided_at,
  );
  return (
    <div className="member-statement">
      <div className="statement-total">
        <span>{t("Total paid")}</span>
        <strong>{money(position.totalWithUnrecorded)}</strong>
        <small>{t("Manually recorded + unresolved spending")}</small>
        <div className="payment-equation" aria-label={t("Contribution breakdown")}>
          {money(position.recordedTotal)} + {money(position.unrecorded)} = {money(position.totalWithUnrecorded)}
        </div>
      </div>
      <div className="statement-split">
        <div>
          <span>{t("Cash given")}</span>
          <strong>{money(cash)}</strong>
        </div>
        <div>
          <span>{t("Spent personally")}</span>
          <strong>{money(balance.purchases)}</strong>
        </div>
      </div>
      <dl className="statement-lines">
        <div>
          <dt>{t("Still due from member")}</dt>
          <dd>{money(balance.outstanding)}</dd>
        </div>
        {balance.repaid > 0 && (
          <>
            <div>
              <dt>{t("Money returned by club")}</dt>
              <dd>{money(balance.repaid)}</dd>
            </div>
            <div>
              <dt>{t("Net contribution")}</dt>
              <dd>{money(position.netWithUnrecorded)}</dd>
            </div>
          </>
        )}
      </dl>
      <details className="fee-details">
        <summary>{t("Fee breakdown")}</summary>
        <dl className="statement-lines">
          <div>
            <dt>{t("Expected payment")}</dt>
            <dd>{money(balance.assigned)}</dd>
          </div>
          <div>
            <dt>{t("Counted toward fees")}</dt>
            <dd>{money(balance.credit)}</dd>
          </div>
          {balance.excess > 0 && (
            <div>
              <dt>{t("Extra fee credit")}</dt>
              <dd>{money(balance.excess)}</dd>
            </div>
          )}
        </dl>
        <div className="fee-breakdown">
          {fees.map((d) => (
            <div key={d.id}>
              <span>{d.title}</span>
              <strong>{money(minor(d.amount))}</strong>
            </div>
          ))}
        </div>
      </details>
      <MemberPaymentTable
        key={member.id}
        data={data}
        member={member}
        onTransaction={onTransaction}
        onSave={onSavePayment}
        onRestore={onRestorePayment}
        busy={busy}
      />
    </div>
  );
}
