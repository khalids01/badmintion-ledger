import { useState } from "react";
import { t } from "../lib/i18n";
import type { Member } from "../lib/types";
import { costShares, type QuickEntry } from "../lib/club-entries";
import { money } from "../lib/accounting";

export function QuickEntryForm({ direction, members, busy, onSave }: {
  direction: QuickEntry["direction"];
  members: Member[];
  busy: boolean;
  onSave: (entry: QuickEntry) => void;
}) {
  const [funding, setFunding] = useState<QuickEntry["funding"]>("club");
  const [memberId, setMemberId] = useState("");
  const showName = direction === "in" || funding !== "club";
  return (
    <form className="form" onSubmit={(event) => {
      event.preventDefault();
      const fields = new FormData(event.currentTarget);
      onSave({
        direction, funding, memberId: showName && memberId !== "new" ? memberId : "",
        name: showName ? String(fields.get("person") || "") : "",
        amount: String(fields.get("amount")), details: String(fields.get("details")),
      });
    }}>
      <label>{t("Amount (BDT)")}<input name="amount" inputMode="decimal" autoFocus required /></label>
      {direction === "out" && (
        <label>{t("How was it paid?")}
          <select value={funding} onChange={(event) => {
            setFunding(event.target.value as QuickEntry["funding"]);
            setMemberId("");
          }}>
            <option value="club">{t("Paid with club money")}</option>
            <option value="personal">{t("Someone paid personally")}</option>
            <option value="reimbursement">{t("Paid someone back")}</option>
          </select>
        </label>
      )}
      {showName && members.length > 0 && (
        <label>{t(funding === "reimbursement" ? "Who got the money?" : "Who paid?")}
          <select value={memberId} onChange={(event) => setMemberId(event.target.value)} required>
            <option value="">{t("Choose a member")}</option>
            {members.map((member) => <option key={member.id} value={member.id}>{member.name}</option>)}
            {funding !== "reimbursement" && <option value="new">{t("Add someone new")}</option>}
          </select>
        </label>
      )}
      {showName && funding !== "reimbursement" && (memberId === "new" || !members.length) && (
        <label>{t("Name")}<input name="person" maxLength={100} required /></label>
      )}
      <label>{t("What was this for?")}<input name="details" maxLength={250} /></label>
      <button className="button primary" disabled={busy || (funding === "reimbursement" && !members.length)}>{t("Save")}</button>
    </form>
  );
}

export function SplitCostForm({ members, busy, onSave, onAddMember }: {
  members: Member[];
  busy: boolean;
  onSave: (title: string, amount: string, ids: string[]) => void;
  onAddMember: () => void;
}) {
  const [ids, setIds] = useState<string[]>([]);
  const [amount, setAmount] = useState("");
  let shares: ReturnType<typeof costShares> = [];
  let problem = "";
  if (amount.trim() && ids.length) {
    try {
      shares = costShares(amount, ids);
    } catch (error) {
      if (error instanceof Error) problem = error.message;
    }
  }
  if (!members.length) return (
    <div className="form">
      <p>{t("Add at least one member to split a cost.")}</p>
      <button className="button primary" onClick={onAddMember}>{t("Add member")}</button>
    </div>
  );
  return (
    <form className="form" onSubmit={(event) => {
      event.preventDefault();
      const fields = new FormData(event.currentTarget);
      onSave(String(fields.get("title")), String(fields.get("amount")), ids);
    }}>
      <p>{t("Split the amount evenly. This adds what each person owes.")}</p>
      <label>{t("What was this for?")}<input name="title" maxLength={200} required /></label>
      <label>{t("Amount (BDT)")}<input name="amount" inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} required /></label>
      <fieldset>
        <legend>{t("Who should pay?")}</legend>
        {members.map((member) => (
          <label className="setup-check" key={member.id}>
            <input type="checkbox" checked={ids.includes(member.id)} onChange={(event) => {
              setIds(event.target.checked ? [...ids, member.id] : ids.filter((id) => id !== member.id));
            }} />
            {member.name}
          </label>
        ))}
      </fieldset>
      {problem && <p role="alert">{t(problem)}</p>}
      {shares.length > 0 && (
        <section className="live-preview" aria-label={t("What each person will owe")}>
          <strong>{t("What each person will owe")}</strong>
          <ul>
            {shares.map(({ memberId, cents }) => (
              <li key={memberId}>{members.find((member) => member.id === memberId)?.name} · {money(cents)}</li>
            ))}
          </ul>
        </section>
      )}
      <button className="button primary" disabled={busy || !shares.length}>{t("Save split")}</button>
    </form>
  );
}
