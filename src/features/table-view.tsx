import * as Popover from "@radix-ui/react-popover";
import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Plus, Save, X } from "lucide-react";
import { t } from "../lib/i18n";
import {
  calculate,
  csvDownload,
  day,
  minor,
  money,
  today,
} from "../lib/accounting";
import {
  isOriginalDateUnknown,
  isTemporaryMember,
  memberPosition,
  transactionLabel,
  withTemporaryMark,
  withoutTemporaryMark,
} from "../lib/presentation";
import { ledgerDate } from "../lib/member-export";
import { DatePicker, validDate } from "../components/ui/date-picker";
import { SelectField } from "../components/ui/select";
import { Input } from "../components/ui/input";
import { Modal } from "../components/ui/dialog";
import type { LedgerWorkspace } from "./use-ledger";
import type { Kind, Member, Transaction } from "../lib/types";

type Sheet = "Players" | "Payments" | "Expenses" | "Credit" | "Unrecorded";
type Column = {
  key: string;
  label: string;
  numeric?: boolean;
  edit?: "text" | "amount" | "date" | "member" | "category" | "membership";
};
type Row = {
  id: string;
  values: Record<string, string>;
  numbers: Record<string, number>;
  member?: Member;
  tx?: Transaction;
};
const definitions: Record<Sheet, Column[]> = {
  Players: [
    { key: "name", label: "Name", edit: "text" },
    { key: "cash", label: "Cash given", numeric: true },
    { key: "total", label: "Total provided", numeric: true },
    { key: "due", label: "Remaining dues", numeric: true },
    { key: "unrecorded", label: "Unrecorded", numeric: true },
    { key: "personal", label: "Spent personally", numeric: true },
    { key: "fee", label: "Counted toward fees", numeric: true },
    { key: "loan", label: "Club owes member", numeric: true },
    { key: "membership", label: "Regular player", edit: "membership" },
    { key: "date", label: "Last payment date" },
  ],
  Payments: [
    { key: "date", label: "Date", edit: "date" },
    { key: "name", label: "Player", edit: "member" },
    { key: "amount", label: "Amount", numeric: true, edit: "amount" },
    { key: "type", label: "Type" },
    { key: "method", label: "Payment method" },
    { key: "item", label: "Note", edit: "text" },
  ],
  Expenses: [
    { key: "date", label: "Date", edit: "date" },
    { key: "item", label: "Item", edit: "text" },
    { key: "amount", label: "Amount", numeric: true, edit: "amount" },
    { key: "category", label: "Category", edit: "category" },
    { key: "funding", label: "Paid from" },
    { key: "name", label: "Payer" },
    { key: "settlement", label: "Settlement" },
  ],
  Credit: [
    { key: "name", label: "Member" },
    { key: "borrowed", label: "Lent", numeric: true },
    { key: "repaid", label: "Repaid", numeric: true },
    { key: "loan", label: "Still owed", numeric: true },
  ],
  Unrecorded: [
    { key: "item", label: "Calculation" },
    { key: "amount", label: "Amount", numeric: true },
  ],
};
export function TableView({
  workspace,
  readOnly,
  onOpenMember,
  onOpenTx,
  onAddPayment,
  onAddExpense,
}: {
  workspace: LedgerWorkspace;
  readOnly?: boolean;
  onOpenMember: (member: Member) => void;
  onOpenTx: (tx: Transaction) => void;
  onAddPayment: () => void;
  onAddExpense: () => void;
}) {
  const { data, totals } = workspace;
  const [sheet, setSheet] = useState<Sheet>("Players"),
    [query, setQuery] = useState("");
  const [memberId, setMemberId] = useState(""),
    [membership, setMembership] = useState("all"),
    [status, setStatus] = useState("all");
  const [from, setFrom] = useState(""),
    [to, setTo] = useState(""),
    [kind, setKind] = useState("all"),
    [category, setCategory] = useState(""),
    [funding, setFunding] = useState("all"),
    [method, setMethod] = useState("");
  const [columns, setColumns] = useState<Record<Sheet, string[]>>({
    Players: ["name", "total", "due"],
    Payments: ["date", "name", "amount", "type"],
    Expenses: ["date", "item", "amount", "funding"],
    Credit: ["name", "borrowed", "repaid", "loan"],
    Unrecorded: ["item", "amount"],
  });
  const [sort, setSort] = useState({ key: "name", direction: 1 }),
    [page, setPage] = useState(0),
    [creditMember, setCreditMember] = useState("");
  const [edit, setEdit] = useState<{
      id: string;
      column: Column;
      value: string;
    } | null>(null),
    [error, setError] = useState("");
  const [recordGap, setRecordGap] = useState<
    "contribution" | "loan_received" | null
  >(null);
  const collector = data.members.find((member) => member.is_me);
  const position = collector ? memberPosition(data, collector.id) : null;
  const gap = Math.max(0, -totals.funds);
  const detail = sheet === "Credit" && !!creditMember;
  const allColumns = detail ? definitions.Payments : definitions[sheet];
  const visibleColumns = detail
    ? allColumns.filter((c) =>
        ["date", "name", "amount", "type"].includes(c.key),
      )
    : allColumns.filter((c) => columns[sheet].includes(c.key));
  const selectedMembers = data.members.filter(
    (member) =>
      (!memberId || member.id === memberId) &&
      (membership === "all" ||
        isTemporaryMember(member) === (membership === "temporary")),
  );
  const selectedIds = new Set(selectedMembers.map((member) => member.id));
  const transactions = data.transactions.filter(
    (tx) =>
      !tx.voided_at &&
      (!(from || to) || !isOriginalDateUnknown(tx)) &&
      (!from || ledgerDate(tx.transaction_date) >= from) &&
      (!to || ledgerDate(tx.transaction_date) <= to),
  );
  const periodTotals = useMemo(
    () => calculate({ ...data, transactions, dues: [] }),
    [data, transactions],
  );
  function txRow(tx: Transaction): Row {
    const payer = data.members.find(
      (member) =>
        member.id ===
        (tx.type === "expense" ? tx.paid_by_member_id : tx.member_id),
    );
    const amount =
      minor(tx.amount) * (detail && tx.type === "loan_repayment" ? -1 : 1);
    return {
      id: tx.id,
      tx,
      numbers: { amount },
      values: {
        date: isOriginalDateUnknown(tx)
          ? t("Unknown")
          : day(tx.transaction_date),
        name: payer?.name || t("Club cash"),
        amount: money(amount),
        type: t(transactionLabel(tx)),
        method: t(tx.payment_method || "—"),
        item: tx.description || "—",
        category:
          data.expense_categories.find((c) => c.id === tx.category_id)?.name ||
          "—",
        funding: t(
          tx.funding_source === "group_funds" ? "Club cash" : "Personal money",
        ),
        settlement: t(
          tx.personal_settlement === "loan"
            ? "Loan"
            : tx.personal_settlement === "contribution"
              ? "Fee payment"
              : "—",
        ),
      },
    };
  }
  let rows: Row[] = [];
  if (sheet === "Players")
    rows = selectedMembers
      .map((member) => {
        const p = memberPosition(data, member.id),
          b = totals.members[member.id],
          period = periodTotals.members[member.id];
        const cash = transactions
          .filter(
            (tx) =>
              tx.member_id === member.id &&
              (tx.type === "contribution" || tx.type === "loan_received"),
          )
          .reduce((sum, tx) => sum + minor(tx.amount), 0);
        const periodTotal = cash + period.purchases;
        const last = transactions
          .filter(
            (tx) =>
              (tx.member_id === member.id &&
                (tx.type === "contribution" || tx.type === "loan_received")) ||
              (tx.type === "expense" &&
                tx.paid_by_member_id === member.id &&
                tx.funding_source === "member_personal"),
          )
          .sort(
            (a, b) =>
              Date.parse(b.transaction_date) - Date.parse(a.transaction_date),
          )[0];
        const numbers = {
          cash,
          personal: period.purchases,
          total: from || to ? periodTotal : p.totalWithUnrecorded,
          unrecorded: p.unrecorded,
          fee: period.credit,
          due: b.outstanding,
          loan: b.loans,
        };
        return {
          id: member.id,
          member,
          numbers,
          values: {
            name: member.name,
            membership: t(isTemporaryMember(member) ? "No" : "Yes"),
            date:
              last && !isOriginalDateUnknown(last)
                ? day(last.transaction_date)
                : "—",
            ...Object.fromEntries(
              Object.entries(numbers).map(([key, value]) => [
                key,
                money(value),
              ]),
            ),
          },
        };
      })
      .filter(
        (row) =>
          status === "all" ||
          (status === "due" && row.numbers.due > 0) ||
          (status === "loan" && row.numbers.loan > 0) ||
          (status === "settled" && row.numbers.due === 0),
      );
  if (sheet === "Payments")
    rows = transactions
      .filter(
        (tx) =>
          (tx.type === "contribution" || tx.type === "loan_received") &&
          selectedIds.has(tx.member_id || "") &&
          (kind === "all" || tx.type === kind) &&
          (!method || tx.payment_method === method),
      )
      .map(txRow);
  if (sheet === "Expenses")
    rows = transactions
      .filter(
        (tx) =>
          tx.type === "expense" &&
          (!memberId || tx.paid_by_member_id === memberId) &&
          (!category || tx.category_id === category) &&
          (funding === "all" || tx.funding_source === funding),
      )
      .map(txRow);
  if (sheet === "Credit")
    rows = detail
      ? transactions
          .filter(
            (tx) =>
              (tx.member_id === creditMember &&
                (tx.type === "loan_received" ||
                  tx.type === "loan_repayment")) ||
              (tx.type === "expense" &&
                tx.paid_by_member_id === creditMember &&
                tx.personal_settlement === "loan"),
          )
          .map(txRow)
      : selectedMembers
          .map((member) => {
            const b = totals.members[member.id],
              numbers = {
                borrowed: b.borrowed,
                repaid: b.repaid,
                loan: b.loans,
              };
            return {
              id: member.id,
              member,
              numbers,
              values: {
                name: member.name,
                ...Object.fromEntries(
                  Object.entries(numbers).map(([key, value]) => [
                    key,
                    money(value),
                  ]),
                ),
              },
            };
          })
          .filter((row) =>
            status === "settled"
              ? row.numbers.loan === 0 && row.numbers.borrowed > 0
              : status === "all"
                ? row.numbers.borrowed > 0
                : row.numbers.loan > 0,
          );
  if (sheet === "Unrecorded") {
    const cashIn = workspace.cash.cashIn;
    const parts: [string, number][] = [
      ["Cash expenses", workspace.cash.cashExpenses],
      ["Loan repayments", workspace.cash.cashOut - workspace.cash.cashExpenses],
      ["Cash from everyone else", -(cashIn - (position?.cashPaid || 0))],
      ["My recorded cash", -(position?.cashPaid || 0)],
      ["Unrecorded funding", gap],
    ];
    rows = parts.map(([item, amount], i) => ({
      id: String(i),
      numbers: { amount },
      values: { item: t(item), amount: money(amount) },
    }));
  }
  const filtered = rows
    .filter((row) =>
      Object.values(row.values)
        .join(" ")
        .toLowerCase()
        .includes(query.toLowerCase()),
    )
    .sort((a, b) => {
      const av = a.numbers[sort.key],
        bv = b.numbers[sort.key];
      return (
        sort.direction *
        (av !== undefined && bv !== undefined
          ? av - bv
          : (a.values[sort.key] || "").localeCompare(b.values[sort.key] || ""))
      );
    });
  const currentPage = Math.min(
      page,
      Math.max(0, Math.ceil(filtered.length / 50) - 1),
    ),
    display = filtered.slice(currentPage * 50, (currentPage + 1) * 50);
  function reset() {
    setQuery("");
    setMemberId("");
    setMembership("all");
    setStatus("all");
    setFrom("");
    setTo("");
    setKind("all");
    setCategory("");
    setFunding("all");
    setMethod("");
    setPage(0);
  }
  function startEdit(row: Row, column: Column) {
    if (readOnly || !column.edit) return;
    let value = row.values[column.key] || "";
    if (column.edit === "amount") value = String(row.tx!.amount);
    if (column.edit === "date")
      value = isOriginalDateUnknown(row.tx!)
        ? ""
        : ledgerDate(row.tx!.transaction_date);
    if (column.edit === "member") value = row.tx!.member_id || "";
    if (column.edit === "category") value = row.tx!.category_id || "";
    if (column.edit === "membership")
      value = isTemporaryMember(row.member!) ? "temporary" : "regular";
    setEdit({ id: row.id, column, value });
    setError("");
  }
  async function saveCell(row: Row) {
    if (!edit || readOnly) return;
    setError("");
    try {
      let patch: Record<string, unknown> = {};
      if (edit.column.edit === "amount") {
        if (minor(edit.value) <= 0)
          throw new Error("Amount must be greater than zero.");
        patch = { amount: edit.value };
      } else if (edit.column.edit === "date") {
        if (!validDate(edit.value)) throw new Error("Select a valid date.");
        patch = {
          transaction_date: edit.value + "T12:00:00+06:00",
          notes:
            row.tx!.notes?.replace(
              /(?:original )?date unknown/gi,
              "Original date recorded",
            ) || null,
        };
      } else if (edit.column.edit === "member") {
        if (!data.members.some((m) => m.id === edit.value))
          throw new Error("Select a player.");
        patch = { member_id: edit.value };
      } else if (edit.column.edit === "category")
        patch = { category_id: edit.value || null };
      else if (edit.column.edit === "membership")
        patch = {
          notes:
            edit.value === "temporary"
              ? withTemporaryMark(row.member!.notes || "")
              : withoutTemporaryMark(row.member!.notes),
        };
      else {
        const value = edit.value.trim();
        if (!value || value.length > 200)
          throw new Error("Enter 1 to 200 characters.");
        patch = row.member ? { name: value } : { description: value };
      }
      if (
        await workspace.save(
          row.member ? "members" : "transactions",
          patch,
          row.id,
        )
      )
        setEdit(null);
      else setError(t("Save failed. Your edit is preserved."));
    } catch (e) {
      setError(
        t(
          e instanceof Error
            ? e.message
            : "Save failed. Your edit is preserved.",
        ),
      );
    }
  }
  function cell(row: Row, column: Column) {
    if (edit?.id === row.id && edit.column.key === column.key)
      return (
        <div className="sheet-cell-editor">
          {column.edit === "date" ? (
            <DatePicker
              label={t("Date")}
              value={edit.value}
              onValueChange={(value) => setEdit({ ...edit, value })}
            />
          ) : column.edit === "member" ||
            column.edit === "category" ||
            column.edit === "membership" ? (
            <SelectField
              label={t(column.label)}
              value={edit.value}
              onValueChange={(value) => setEdit({ ...edit, value })}
              options={
                column.edit === "member"
                  ? data.members.map((m) => ({ value: m.id, label: m.name }))
                  : column.edit === "category"
                    ? data.expense_categories.map((c) => ({
                        value: c.id,
                        label: c.name,
                      }))
                    : [
                        { value: "regular", label: t("Regular member") },
                        { value: "temporary", label: t("Temporary player") },
                      ]
              }
            />
          ) : (
            <Input
              autoFocus
              aria-label={t(column.label)}
              value={edit.value}
              inputMode={column.edit === "amount" ? "decimal" : undefined}
              onChange={(event) =>
                setEdit({ ...edit, value: event.target.value })
              }
              onKeyDown={(event) => {
                if (event.key === "Enter") void saveCell(row);
                if (event.key === "Escape") setEdit(null);
              }}
            />
          )}
          <button
            className="icon-button"
            disabled={workspace.busy}
            aria-label={t("Save cell")}
            onClick={() => void saveCell(row)}
          >
            <Save size={16} />
          </button>
          <button
            className="icon-button"
            disabled={workspace.busy}
            aria-label={t("Cancel edit")}
            onClick={() => {
              setEdit(null);
              setError("");
            }}
          >
            <X size={16} />
          </button>
        </div>
      );
    if (column.edit && !readOnly)
      return (
        <button
          className="sheet-cell"
          aria-label={t("Edit {field}: {value}", {
            field: t(column.label),
            value: row.values[column.key],
          })}
          onClick={() => startEdit(row, column)}
        >
          {row.values[column.key]}
        </button>
      );
    if (row.member && sheet === "Credit" && column.key === "name")
      return (
        <button
          className="sheet-cell"
          onClick={() => {
            setCreditMember(row.id);
            setPage(0);
          }}
        >
          {row.values[column.key]} →
        </button>
      );
    if (row.member && column.numeric)
      return (
        <button
          className="sheet-cell computed"
          title={t("Calculated from ledger entries")}
          onClick={() => {
            if (column.key === "personal") {
              setMemberId(row.id);
              setSheet("Expenses");
            } else if (column.key === "cash") {
              setMemberId(row.id);
              setSheet("Payments");
            } else if (column.key === "loan") {
              setCreditMember(row.id);
              setSheet("Credit");
            } else if (column.key === "unrecorded") {
              setSheet("Unrecorded");
            } else onOpenMember(row.member!);
            setPage(0);
          }}
        >
          {row.values[column.key]}
        </button>
      );
    return row.values[column.key];
  }
  return (
    <div className="sheet-view">
      <div className="sheet-topbar">
        <button
          className="button secondary"
          onClick={() => workspace.go("Home")}
        >
          {t("Dashboard")}
        </button>
        <strong>{t("Table view")}</strong>
        <button
          className="button secondary"
          disabled={!filtered.length || !visibleColumns.length}
          onClick={() =>
            csvDownload(
              `badminton-${sheet.toLowerCase()}.csv`,
              filtered.map((row) =>
                Object.fromEntries(
                  visibleColumns.map((c) => [t(c.label), row.values[c.key]]),
                ),
              ),
            )
          }
        >
          {t("CSV export")}
        </button>
      </div>
      <div
        className="sheet-tabs"
        role="tablist"
        aria-label={t("Ledger sheets")}
      >
        {(Object.keys(definitions) as Sheet[]).map((name) => (
          <button
            key={name}
            role="tab"
            aria-selected={sheet === name}
            className={sheet === name ? "selected" : ""}
            onClick={() => {
              setSheet(name);
              setEdit(null);
              setError("");
              setCreditMember("");
              reset();
            }}
          >
            {t(name)}
          </button>
        ))}
      </div>
      <div className="sheet-controls">
        <Input
          aria-label={t("Search table")}
          placeholder={t("Search table")}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setPage(0);
          }}
        />
        {sheet !== "Unrecorded" && (
          <SelectField
            label={t("Player filter")}
            value={memberId}
            onValueChange={(value) => {
              setMemberId(value);
              if (detail) setCreditMember(value);
              setPage(0);
            }}
            options={[
              { value: "", label: t("All members") },
              ...data.members.map((m) => ({ value: m.id, label: m.name })),
            ]}
          />
        )}
        <Popover.Root>
          <Popover.Trigger className="button secondary">
            {t("Columns")}
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Content
              className="sheet-column-menu ui-column-menu"
              align="start"
              sideOffset={6}
              collisionPadding={12}
              aria-label={t("Columns")}
            >
              {allColumns.map((c) => (
                <label className="checkbox" key={c.key}>
                  <input
                    type="checkbox"
                    checked={
                      detail
                        ? visibleColumns.some((v) => v.key === c.key)
                        : columns[sheet].includes(c.key)
                    }
                    disabled={detail}
                    onChange={(event) =>
                      setColumns({
                        ...columns,
                        [sheet]: event.target.checked
                          ? [...columns[sheet], c.key]
                          : columns[sheet].filter((key) => key !== c.key),
                      })
                    }
                  />
                  <span>{t(c.label)}</span>
                </label>
              ))}
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
        {sheet !== "Unrecorded" && (
          <details>
            <summary>{t("Filters")}</summary>
            <div className="sheet-filter-grid">
              {sheet !== "Credit" || detail ? (
                <>
                  <DatePicker
                    label={t("From date")}
                    value={from}
                    onValueChange={(value) => {
                      setFrom(value);
                      setPage(0);
                    }}
                  />
                  <DatePicker
                    label={t("To date")}
                    value={to}
                    min={from}
                    onValueChange={(value) => {
                      setTo(value);
                      setPage(0);
                    }}
                  />
                </>
              ) : null}
              {sheet === "Players" && (
                <SelectField
                  label={t("Membership")}
                  value={membership}
                  onValueChange={setMembership}
                  options={[
                    { value: "all", label: t("Everyone") },
                    { value: "regular", label: t("Regular players") },
                    { value: "temporary", label: t("Temporary players") },
                  ]}
                />
              )}
              {(sheet === "Players" || sheet === "Credit") && !detail && (
                <SelectField
                  label={t("Balance filter")}
                  value={status}
                  onValueChange={setStatus}
                  options={[
                    { value: "all", label: t("All balances") },
                    {
                      value: "due",
                      label: t(sheet === "Credit" ? "Still owed" : "Still due"),
                    },
                    { value: "settled", label: t("Settled") },
                    ...(sheet === "Players"
                      ? [{ value: "loan", label: t("Club owes member") }]
                      : []),
                  ]}
                />
              )}
              {sheet === "Payments" && (
                <>
                  <SelectField
                    label={t("Transaction type")}
                    value={kind}
                    onValueChange={setKind}
                    options={[
                      { value: "all", label: t("All payments") },
                      { value: "contribution", label: t("Fee payment") },
                      { value: "loan_received", label: t("Loan") },
                    ]}
                  />
                  <SelectField
                    label={t("Payment method")}
                    value={method}
                    onValueChange={setMethod}
                    options={[
                      { value: "", label: t("All methods") },
                      ...Array.from(
                        new Set(
                          data.transactions
                            .map((tx) => tx.payment_method)
                            .filter(Boolean),
                        ),
                      ).map((value) => ({ value: value!, label: t(value!) })),
                    ]}
                  />
                </>
              )}
              {sheet === "Expenses" && (
                <>
                  <SelectField
                    label={t("Category filter")}
                    value={category}
                    onValueChange={setCategory}
                    options={[
                      { value: "", label: t("All categories") },
                      ...data.expense_categories.map((c) => ({
                        value: c.id,
                        label: c.name,
                      })),
                    ]}
                  />
                  <SelectField
                    label={t("Funding source")}
                    value={funding}
                    onValueChange={setFunding}
                    options={[
                      { value: "all", label: t("All funding") },
                      { value: "group_funds", label: t("Club cash") },
                      { value: "member_personal", label: t("Personal money") },
                    ]}
                  />
                </>
              )}
              <button className="button secondary" onClick={reset}>
                {t("Reset filters")}
              </button>
            </div>
          </details>
        )}
        {!readOnly && (sheet === "Payments" || sheet === "Expenses") && (
          <button
            className="button primary"
            onClick={sheet === "Payments" ? onAddPayment : onAddExpense}
          >
            <Plus size={16} />
            {t(sheet === "Payments" ? "Record payment" : "Add expense")}
          </button>
        )}
      </div>
      {detail && (
        <button className="text-button" onClick={() => setCreditMember("")}>
          ← {t("Back to credit totals")}
        </button>
      )}
      {sheet === "Players" && gap > 0 && (
        <p className="form-hint">
          {t(
            "The collector’s total includes recorded + unrecorded funding. Select the Unrecorded column to see the split.",
          )}
        </p>
      )}
      {sheet === "Players" && (from || to) && (
        <p className="form-hint">
          {t(
            "Payment columns use the selected period. Dues, loans and unrecorded funding remain all-time balances.",
          )}
        </p>
      )}
      {sheet === "Unrecorded" && (
        <div className="sheet-reconciliation">
          <h3>
            {collector?.name || t("Collector profile not set")}: {money(gap)}
          </h3>
          <p>
            {t(
              "This money is already included in the collector’s combined total. Record it below to classify it as a loan or fee payment.",
            )}
          </p>
          {position && (
            <p>
              {t("Recorded + unrecorded")}: {money(position.recordedTotal)} +{" "}
              {money(gap)} = {money(position.totalWithUnrecorded)}
            </p>
          )}
          {!readOnly && collector && gap > 0 && (
            <div className="form-actions">
              <button
                className="button secondary"
                onClick={() => setRecordGap("loan_received")}
              >
                {t("Record as my loan")}
              </button>
              <button
                className="button secondary"
                onClick={() => setRecordGap("contribution")}
              >
                {t("Record as my payment")}
              </button>
            </div>
          )}
        </div>
      )}
      {error && (
        <p className="error-banner" role="alert">
          {error}
        </p>
      )}
      {from && to && from > to && (
        <p role="alert">{t("Start date must be before end date.")}</p>
      )}
      {!visibleColumns.length ? (
        <p>{t("Select at least one column.")}</p>
      ) : (
        <div className="sheet-scroll">
          <table className="ledger-sheet">
            <thead>
              <tr>
                {visibleColumns.map((c) => (
                  <th key={c.key}>
                    <button
                      onClick={() =>
                        setSort({
                          key: c.key,
                          direction: sort.key === c.key ? -sort.direction : 1,
                        })
                      }
                    >
                      {t(c.label)}
                      {sort.key === c.key ? (
                        sort.direction === 1 ? (
                          <ArrowUp size={12} />
                        ) : (
                          <ArrowDown size={12} />
                        )
                      ) : null}
                    </button>
                  </th>
                ))}
                {sheet !== "Unrecorded" && <th>{t("Details")}</th>}
              </tr>
            </thead>
            <tbody>
              {display.map((row) => (
                <tr key={row.id}>
                  {visibleColumns.map((c) => (
                    <td key={c.key} className={c.numeric ? "numeric" : ""}>
                      {cell(row, c)}
                    </td>
                  ))}
                  {sheet !== "Unrecorded" && (
                    <td>
                      <button
                        className="text-button"
                        onClick={() =>
                          row.tx ? onOpenTx(row.tx) : onOpenMember(row.member!)
                        }
                      >
                        {t(readOnly ? "View" : "Open")}
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
            {sheet !== "Unrecorded" && (
              <tfoot>
                <tr>
                  {visibleColumns.map((c, i) => (
                    <td key={c.key} className={c.numeric ? "numeric" : ""}>
                      {c.numeric
                        ? money(
                            filtered.reduce(
                              (sum, row) => sum + (row.numbers[c.key] || 0),
                              0,
                            ),
                          )
                        : i === 0
                          ? t("TOTAL")
                          : ""}
                    </td>
                  ))}
                  <td />
                </tr>
              </tfoot>
            )}
          </table>
          {!filtered.length && (
            <p className="sheet-empty">{t("No matching records")}</p>
          )}
        </div>
      )}
      <div className="sheet-pagination">
        <span>{t("{count} rows", { count: filtered.length })}</span>
        <button
          className="button secondary"
          disabled={!currentPage}
          onClick={() => setPage(currentPage - 1)}
        >
          {t("Previous")}
        </button>
        <span>
          {currentPage + 1} / {Math.max(1, Math.ceil(filtered.length / 50))}
        </span>
        <button
          className="button secondary"
          disabled={(currentPage + 1) * 50 >= filtered.length}
          onClick={() => setPage(currentPage + 1)}
        >
          {t("Next")}
        </button>
      </div>
      {!readOnly && (
        <p className="form-hint">
          {t(
            "Click a value to edit. Calculated totals open the underlying payments. Save or cancel each edit.",
          )}
        </p>
      )}
      {recordGap && collector && (
        <Modal
          title={t(
            recordGap === "loan_received"
              ? "Record as my loan"
              : "Record as my payment",
          )}
          onClose={() => {
            if (!workspace.busy) setRecordGap(null);
          }}
        >
          <RecordFunding
            workspace={workspace}
            collector={collector}
            kind={recordGap}
            gap={gap}
            onDone={() => setRecordGap(null)}
          />
        </Modal>
      )}
    </div>
  );
}
function RecordFunding({
  workspace,
  collector,
  kind,
  gap,
  onDone,
}: {
  workspace: LedgerWorkspace;
  collector: Member;
  kind: Kind;
  gap: number;
  onDone: () => void;
}) {
  const [saved, setSaved] = useState(false);
  const [id, setId] = useState(() => crypto.randomUUID()),
    [amount, setAmount] = useState(String(gap / 100)),
    [unknown, setUnknown] = useState(true),
    [date, setDate] = useState(today()),
    [error, setError] = useState("");
  if (saved)
    return (
      <div>
        <p>
          {t(
            "Your entry was created successfully. What would you like to do next?",
          )}
        </p>
        <div className="created-actions">
          <button className="button secondary" onClick={onDone}>
            {t("Close")}
          </button>
          {gap > 0 && (
            <button
              className="button primary"
              onClick={() => {
                setSaved(false);
                setId(crypto.randomUUID());
                setAmount(String(gap / 100));
              }}
            >
              {t("Add another")}
            </button>
          )}
        </div>
      </div>
    );
  return (
    <form
      className="form"
      onSubmit={async (event) => {
        event.preventDefault();
        setError("");
        try {
          const cents = minor(amount);
          if (!cents || cents > gap)
            throw new Error(
              "Amount must be positive and no more than the unrecorded balance.",
            );
          if (!unknown && !validDate(date))
            throw new Error("Select a valid date.");
          const postedDate = unknown ? today() : date;
          const saved = await workspace.save("transactions", {
            id,
            type: kind,
            amount,
            member_id: collector.id,
            paid_by_member_id: null,
            category_id: null,
            funding_source: null,
            personal_settlement: null,
            payment_method: "cash",
            transaction_date: postedDate + "T12:00:00+06:00",
            description: "Previously unrecorded funding",
            notes: unknown
              ? `Opening ledger import ${postedDate} · Original date unknown`
              : "Previously unrecorded funding",
          });
          if (saved) setSaved(true);
        } catch (e) {
          setError(
            t(
              e instanceof Error
                ? e.message
                : "Save failed. Your edit is preserved.",
            ),
          );
        }
      }}
    >
      <p>
        {collector.name} · {t("Unrecorded funding")}: {money(gap)}
      </p>
      <label>
        {t("Amount (BDT)")}
        <Input
          value={amount}
          onChange={(event) => setAmount(event.target.value)}
          inputMode="decimal"
        />
      </label>
      <label className="checkbox">
        <input
          type="checkbox"
          checked={unknown}
          onChange={(event) => setUnknown(event.target.checked)}
        />
        {t("Original date unknown")}
      </label>
      {!unknown && (
        <DatePicker label={t("Date")} value={date} onValueChange={setDate} />
      )}
      <p className="form-hint">
        {t(
          "This moves money from unrecorded to recorded. It does not add it twice to your combined total.",
        )}
      </p>
      {error && <p role="alert">{error}</p>}
      <button className="button primary" disabled={workspace.busy}>
        {t("Save funding entry")}
      </button>
    </form>
  );
}
