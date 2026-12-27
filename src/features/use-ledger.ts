import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { changeLedger, readLedger, type Session } from "../lib/appwrite";
import { findOrAddMember, makeTransaction, splitCharge, type QuickEntry } from "../lib/club-entries";
import {
  calculate,
  money,
  minor,
  today,
  day,
  csvDownload,
} from "../lib/accounting";
import { cashMovement, linkedEntry, linkedRepayments, memberCashPaid } from "../lib/presentation";
import { getLanguage } from "../lib/i18n";
import { empty } from "../lib/ledger-defaults";
import type { Ledger, Member, Kind, Transaction, Category, Due } from "../lib/types";
import {
  previewPayments,
  validatePaymentBatch,
  type PaymentChange,
} from "../lib/payment-batch";


export type Page =
  "Home" | "Members" | "Transactions" | "Reports" | "Settings" | "Tables";
export type MemberTab = "members" | "dues";

export type CreateEdit =
  | { kind: "transaction"; type: Kind; personal?: boolean; memberId?: string }
  | { kind: "member" }
  | { kind: "category" }
  | { kind: "dues" };
export type Edit =
  | { kind: "created"; again: CreateEdit }
  | { kind: "add" }
  | {
      kind: "transaction";
      type: Kind;
      record?: Transaction;
      personal?: boolean;
      memberId?: string;
    }
  | { kind: "member"; record?: Member }
  | { kind: "dues"; record?: Due }
  | { kind: "category"; record?: Category }
  | { kind: "details"; member: Member }
  | { kind: "cash" }
  | { kind: "void"; record: Transaction }
  | { kind: "view-tx"; record: Transaction }
  | null;

function sortLedger(data: Ledger): Ledger {
  return {
    ...data,
    members: [...data.members].sort((a, b) => a.name.localeCompare(b.name)),
    expense_categories: [...data.expense_categories].sort((a, b) => a.sort_order - b.sort_order),
    transactions: [...data.transactions].sort((a, b) =>
      Date.parse(b.transaction_date) - Date.parse(a.transaction_date) ||
      Date.parse(b.created_at) - Date.parse(a.created_at)),
  };
}

export function useLedger(
  session: Session | null,
  clubId: string | undefined,
  isAdmin = false,
) {
  const client = useQueryClient();
  const [online, setOnline] = useState(navigator.onLine);
  const [toast, setToast] = useState("");
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);

  const [page, setPage] = useState<Page>("Home");
  const [memberTab, setMemberTab] = useState<MemberTab>("members");
  const [memberView, setMemberView] = useState<"active" | "archived">("active");
  const [search, setSearch] = useState("");
  const [memberSearch, setMemberSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState("all");
  const [memberFilter, setMemberFilter] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [advanced, setAdvanced] = useState(false);
  const [chartWeeks, setChartWeeks] = useState(2);

  useEffect(() => {
    const on = () => setOnline(navigator.onLine);
    window.addEventListener("online", on);
    window.addEventListener("offline", on);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", on);
    };
  }, []);
  useEffect(() => {
    if (toast) {
      const id = setTimeout(() => setToast(""), 5000);
      return () => clearTimeout(id);
    }
  }, [toast]);

  const queryKey = ["ledger", session?.user.id, clubId];
  const query = useQuery({
    queryKey,
    enabled: !!session && !!clubId,
    queryFn: () => readLedger(clubId!, session!.user.id),
    select: sortLedger,
  });

  const data = query.data || empty;
  const totals = useMemo(() => calculate(data), [data]);
  const cash = useMemo(() => cashMovement(data.transactions), [data]);
  const [personalProfile, setPersonalProfile] = useState<{
    account: string;
    member: string;
  } | null>(null);
  const profileKey = `sports-ledger-personal-member:${session?.user.id || ""}:${clubId || ""}`;
  let savedMember = "";
  try {
    savedMember = localStorage.getItem(profileKey) || "";
  } catch {
    /* Optional storage. */
  }
  const personalId =
    personalProfile && personalProfile.account === session?.user.id
      ? personalProfile.member
      : savedMember;
  const my =
    data.members.find((m) => m.id === personalId) ||
    (isAdmin ? data.members.find((m) => m.is_me) : undefined);
  function setPersonalMember(member: string) {
    if (!session) return;
    setPersonalProfile({ account: session.user.id, member });
    try {
      localStorage.setItem(profileKey, member);
    } catch {
      /* Optional storage. */
    }
  }
  const activeMembers = data.members.filter((m) => m.is_active);
  const pending = useMemo(
    () =>
      data.members
        .filter((m) => totals.members[m.id].outstanding > 0)
        .sort(
          (a, b) =>
            totals.members[b.id].outstanding - totals.members[a.id].outstanding,
        ),
    [data.members, totals.members],
  );

  const filtered = useMemo(
    () =>
      data.transactions.filter(
        (t) =>
          !t.voided_at &&
          (typeFilter === "all" || t.type === typeFilter) &&
          (!memberFilter ||
            t.member_id === memberFilter ||
            t.paid_by_member_id === memberFilter) &&
          (!categoryFilter || t.category_id === categoryFilter) &&
          (!from || t.transaction_date.slice(0, 10) >= from) &&
          (!to || t.transaction_date.slice(0, 10) <= to) &&
          (t.description || "").toLowerCase().includes(search.toLowerCase()),
      ),
    [
      data.transactions,
      typeFilter,
      memberFilter,
      categoryFilter,
      from,
      to,
      search,
    ],
  );

  const recent = useMemo(
    () =>
      data.transactions
        .filter((tx) => !tx.voided_at)
        .sort(
          (a, b) =>
            Date.parse(b.transaction_date) - Date.parse(a.transaction_date) ||
            Date.parse(b.created_at) - Date.parse(a.created_at),
        )
        .slice(0, 5),
    [data.transactions],
  );

  const monthly = useMemo(() => {
    const monthlyStart = new Date(
      (from || (to || today()).slice(0, 7) + "-01") + "T12:00:00+06:00",
    );
    monthlyStart.setDate(1);
    if (!from) monthlyStart.setMonth(monthlyStart.getMonth() - 5);
    const monthlyEnd = new Date((to || today()) + "T12:00:00+06:00");
    const monthCount = Math.max(
      1,
      (monthlyEnd.getFullYear() - monthlyStart.getFullYear()) * 12 +
        monthlyEnd.getMonth() -
        monthlyStart.getMonth() +
        1,
    );
    return Array.from({ length: Math.min(monthCount, 120) }, (_, i) => {
      const d = new Date(monthlyStart);
      d.setMonth(d.getMonth() + i);
      const key =
        d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0");
      const rows = filtered.filter(
        (t) => t.transaction_date.slice(0, 7) === key,
      );
      const result = calculate({ ...data, transactions: rows, dues: [] });
      return {
        label: d.toLocaleString(getLanguage() === "bn" ? "bn-BD" : "en", {
          month: "short",
          year: monthCount > 12 ? "2-digit" : undefined,
        }),
        Contributions: result.collected / 100,
        Expenses: result.expenses / 100,
      };
    });
  }, [filtered, from, to, data]);

  const notify = (e: unknown) =>
    setToast(
      e instanceof Error
        ? e.message
        : String((e as { message?: string })?.message || e),
    );

  async function mutate(apply: (ledger: Ledger, userId: string) => void, message = "Saved successfully") {
    if (saving.current || !isAdmin || !session || !clubId) return false;
    saving.current = true;
    setBusy(true);
    try {
      if (!online) throw new Error("You are offline. Reconnect and try again.");
      const next = await changeLedger(clubId, session.user.id, (ledger) => apply(ledger, session.user.id));
      client.setQueryData(queryKey, next);
      setToast(message);
      return true;
    } catch (error) {
      notify(error);
      void client.invalidateQueries({ queryKey });
      return false;
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  function save(
    table: keyof Ledger,
    values: Record<string, unknown> | Record<string, unknown>[],
    id?: string,
    expectedUpdatedAt?: string,
  ) {
    return mutate((ledger, userId) => {
      const stamp = new Date().toISOString();
      const records = ledger[table] as Array<Member | Category | Due | Transaction>;
      if (id) {
        const current = records.find((entry) => entry.id === id);
        if (!current || (expectedUpdatedAt &&
          (!("updated_at" in current) || current.updated_at !== expectedUpdatedAt || ("voided_at" in current && current.voided_at))))
          throw new Error("This entry changed on another device. Refresh and try again.");
        if (table === "transactions") {
          const tx = current as Transaction;
          const next = { ...tx, ...values };
          const linkedTotal = linkedRepayments(ledger, tx).reduce((sum, row) => sum + minor(row.amount), 0);
          if (linkedTotal && (next.type !== "contribution" || minor(next.amount) < linkedTotal))
            throw new Error("Correct linked cash returns before changing this payment.");
          const link = linkedEntry(ledger, tx);
          if (next.type === "loan_repayment" && link && (link.voided_at || minor(next.amount) > minor(link.amount)))
            throw new Error("Cash return cannot exceed its linked payment.");
        }
        Object.assign(current, values, { updated_at: stamp });
        return;
      }
      for (const row of Array.isArray(values) ? values : [values]) {
        const fields = {
          ...(table === "members" ? { covers_unresolved: false, is_me: false } : {}),
          ...(table === "transactions" ? { voided_at: null, void_reason: null } : {}),
          ...(table === "dues" ? { voided_at: null } : {}),
          ...row, id: row.id || crypto.randomUUID(), owner_id: userId, created_at: stamp, updated_at: stamp,
        };
        records.push(fields as Member | Category | Due | Transaction);
      }
    });
  }

  function archiveTransaction(tx: Transaction, restore = false, reason = "") {
    return mutate((ledger) => {
      const current = ledger.transactions.find((row) => row.id === tx.id);
      if (!current || current.updated_at !== tx.updated_at || Boolean(current.voided_at) !== restore)
        throw new Error("This entry changed on another device. Refresh and try again.");
      if (!restore && linkedRepayments(ledger, current).length)
        throw new Error("Archive the linked cash returns first.");
      const linked = linkedEntry(ledger, current);
      if (restore && current.type === "loan_repayment" && linked?.voided_at)
        throw new Error("Restore the linked payment first.");
      const now = new Date().toISOString();
      current.voided_at = restore ? null : now;
      current.void_reason = restore ? null : reason.trim() || "Archived";
      current.updated_at = now;
    }, restore ? "Transaction restored" : "Transaction archived");
  }

  function savePaymentBatch(memberId: string, changes: PaymentChange[]) {
    return mutate((ledger) => {
      validatePaymentBatch(ledger, memberId, changes);
      const preview = previewPayments(ledger, changes);
      const ids = new Set(changes.map((change) => change.id));
      const now = new Date().toISOString();
      ledger.transactions = preview.transactions.map((tx) => ids.has(tx.id) ? { ...tx, updated_at: now } : tx);
    });
  }

  function selectMyMember(id: string) {
    return mutate((ledger) => {
      for (const member of ledger.members) member.is_me = member.id === id;
    });
  }

  function updateDue(record: Due, values: Record<string, unknown>) {
    return save("dues", values, record.id, record.updated_at);
  }

  function assign(rows: Record<string, unknown>[]) {
    return save("dues", rows);
  }

  function saveQuickEntry(entry: QuickEntry) {
    return mutate((ledger, userId) => {
      const memberId = entry.memberId || (entry.name.trim() ? findOrAddMember(ledger, userId, entry.name) : null);
      if (memberId && !ledger.members.some((member) => member.id === memberId))
        throw new Error("Choose a member");
      const transaction = makeTransaction(userId, entry, memberId);
      if (transaction.type === "loan_repayment") {
        const totals = calculate(ledger);
        const amount = minor(transaction.amount);
        const balance = memberId ? totals.members[memberId] : null;
        if (!balance || amount > balance.loans)
          throw new Error("Reimbursement exceeds the amount the club owes.");
        if (amount > totals.funds)
          throw new Error("The club doesn’t have enough money for this repayment.");
      }
      ledger.transactions.push(transaction);
    });
  }

  function saveSplit(title: string, amount: string, memberIds: string[]) {
    return mutate((ledger, userId) => {
      if (memberIds.some((id) => !ledger.members.some((member) => member.id === id && member.is_active)))
        throw new Error("Choose active members.");
      ledger.dues.push(...splitCharge(userId, title, amount, memberIds));
    }, "Cost split saved");
  }

  function go(next: Page, options?: { memberTab?: MemberTab }) {
    setPage(next);
    if (options?.memberTab) setMemberTab(options.memberTab);
    setSearch("");
    setMemberSearch("");
    setTypeFilter("all");
    setFrom("");
    setTo("");
    setCategoryFilter("");
    setMemberFilter("");
    setAdvanced(false);
  }

  function exportCsv(rows: Transaction[], name = "sports-club-transactions.csv") {
    try {
      csvDownload(
        name,
        rows.map((t) => ({
          ...t,
          member: data.members.find(
            (m) => m.id === (t.member_id || t.paid_by_member_id),
          )?.name,
          category: data.expense_categories.find((c) => c.id === t.category_id)
            ?.name,
        })),
      );
    } catch (e) {
      notify(e);
    }
  }

  function exportMemberCsv() {
    try {
      csvDownload(
        "sports-club-members.csv",
        data.members.map((m) => ({
          member: m.name,
          ...Object.fromEntries(
            Object.entries(totals.members[m.id]).map(([k, v]) => [
              k,
              ((v as number) / 100).toFixed(2),
            ]),
          ),
        })),
      );
    } catch (e) {
      notify(e);
    }
  }

  return {
    query,
    data,
    totals,
    cash,
    my,
    setPersonalMember,
    activeMembers,
    pending,
    filtered,
    recent,
    monthly,
    online,
    toast,
    setToast,
    busy,
    page,
    memberTab,
    setMemberTab,
    memberView,
    setMemberView,
    memberSearch,
    setMemberSearch,
    search,
    setSearch,
    typeFilter,
    setTypeFilter,
    memberFilter,
    setMemberFilter,
    categoryFilter,
    setCategoryFilter,
    from,
    setFrom,
    to,
    setTo,
    advanced,
    setAdvanced,
    chartWeeks,
    setChartWeeks,
    save,
    savePaymentBatch,
    archiveTransaction,
    canEdit: isAdmin,
    assign,
    updateDue,
    selectMyMember,
    saveQuickEntry,
    saveSplit,
    go,
    exportCsv,
    exportMemberCsv,
    notify,
    money,
    minor,
    day,
    memberCashPaid,
  };
}
export type LedgerWorkspace = ReturnType<typeof useLedger>;
