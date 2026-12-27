import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { account, currentSession, listClubs, type Club, type Session } from "./lib/appwrite";
import { AppwriteAuth } from "./features/appwrite-auth";
import { Onboarding } from "./features/onboarding";
import { QuickEntryForm, SplitCostForm } from "./features/quick-entry";
import {
  AppShellNav,
  DesktopAddButton,
  HeaderActions,
  type Page,
} from "./features/shell";
import { WorkspaceView } from "./features/workspace";
import { useLedger, type Edit } from "./features/use-ledger";
import { useLanguage } from "./features/language";
import { t } from "./lib/i18n";
import { money } from "./lib/accounting";
import { labels } from "./lib/labels";
import { categoryNames } from "./lib/ledger-defaults";
import { Modal } from "./components/ui/dialog";
import { MemberExport } from "./components/member-export";
import { AddSheet } from "./components/add-sheet";
import { MemberDetail } from "./components/member-detail";
import { TxDetail } from "./components/tx-detail";
import {
  TransactionForm,
  MemberForm,
  DuesForm,
  CategoryForm,
  VoidForm,
} from "./features/ledger-forms";
import type { Member, Transaction } from "./lib/types";
import { X, Activity } from "lucide-react";

const pageTitles: Record<Page, string> = {
  Home: "Home",
  Members: "Members",
  Transactions: "Transactions",
  Reports: "Reports",
  Settings: "Settings",
  Tables: "Table view",
};

function App() {
  useLanguage();
  const client = useQueryClient();
  const session = useQuery({ queryKey: ["appwrite-session"], queryFn: currentSession, retry: false });
  const user = session.data?.user;
  const clubs = useQuery({
    queryKey: ["clubs", user?.id],
    queryFn: () => listClubs(user!.id),
    enabled: !!user,
  });
  const [selected, setSelected] = useState("");
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState("");
  const clubPreference = user ? `sports-ledger-active-club:${user.id}` : "";
  let remembered = "";
  try {
    if (clubPreference) remembered = localStorage.getItem(clubPreference) || "";
  } catch {
    // The switcher still works when storage is unavailable.
  }
  const club = clubs.data?.find((entry) => entry.id === (selected || remembered)) || clubs.data?.[0];

  function selectClub(id: string) {
    setSelected(id);
    try {
      if (clubPreference) localStorage.setItem(clubPreference, id);
    } catch {
      // This session can still use the selected club.
    }
  }

  async function logout() {
    try {
      await account.deleteSession({ sessionId: "current" });
      setSelected("");
      setAdding(false);
      client.clear();
      client.setQueryData(["appwrite-session"], null);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not sign out.");
    }
  }

  if (session.isError || (user && clubs.isError)) return (
    <div className="auth-page"><section className="auth-card">
      <p role="alert">{t("Could not open your ledger. Check your connection and try again.")}</p>
      <button className="button primary" onClick={() => void (session.isError ? session.refetch() : clubs.refetch())}>{t("Retry")}</button>
      {user && <button className="button secondary" onClick={() => void logout()}>{t("Sign out")}</button>}
      {error && <p role="alert">{t(error)}</p>}
    </section></div>
  );
  if (session.isPending || (user && clubs.isPending))
    return <div className="loading">{t("Opening your ledger…")}</div>;
  if (!session.data) return <AppwriteAuth onSignIn={(value) => client.setQueryData(["appwrite-session"], value)} />;
  if (!club || adding) return (
    <>
      <Onboarding
        userId={session.data.user.id}
        onCreated={(created) => {
          client.setQueryData<Club[]>(["clubs", user?.id], (entries = []) => [...entries, created]);
          selectClub(created.id);
          setAdding(false);
        }}
        onBack={club ? () => setAdding(false) : undefined}
        onLogout={logout}
      />
      {error && <p className="toast" role="alert">{t(error)}</p>}
    </>
  );

  return (
    <ClubWorkspace
      key={club.id} club={club} clubs={clubs.data || []} session={session.data}
      onSwitch={selectClub} onCreate={() => setAdding(true)} onLogout={logout}
      accountError={error}
    />
  );
}

type ClubEdit = Edit | { kind: "quick-in" } | { kind: "quick-out" } | { kind: "split" };

function ClubWorkspace({ club, clubs, session, onSwitch, onCreate, onLogout, accountError }: {
  club: Club;
  clubs: Club[];
  session: Session;
  onSwitch: (id: string) => void;
  onCreate: () => void;
  onLogout: () => Promise<void>;
  accountError: string;
}) {
  const [utility, setUtility] = useState(false);
  const [edit, setEdit] = useState<ClubEdit>(null);
  const workspace = useLedger(session, club.id, true);
  const { data, totals, cash, online, toast, setToast } = workspace;
  const readOnly = !workspace.canEdit;

  async function save(
    table: "members" | "transactions" | "dues" | "expense_categories",
    values: Record<string, unknown> | Record<string, unknown>[],
    id?: string,
    expectedUpdatedAt?: string,
  ): Promise<boolean> {
    const done = await workspace.save(table, values, id, expectedUpdatedAt);
    if (done) {
      if (
        !id &&
        edit &&
        ["member", "category", "transaction"].includes(edit.kind)
      ) {
        const again =
          edit.kind === "transaction"
            ? {
                kind: "transaction" as const,
                type: edit.type,
                personal: edit.personal,
                memberId: edit.memberId,
              }
            : edit.kind === "member"
              ? { kind: "member" as const }
              : { kind: "category" as const };
        setEdit({ kind: "created", again });
      } else setEdit(null);
    }
    return done;
  }

  async function assign(rows: Record<string, unknown>[]) {
    const done = await workspace.assign(rows);
    if (done) setEdit({ kind: "created", again: { kind: "dues" } });
  }

  async function seedCategories() {
    await workspace.save("expense_categories", categoryNames.map((name, i) => ({
      name, sort_order: i, is_active: true,
    })));
  }

  const openAdd = () => setEdit({ kind: "add" });
  const openRecordPayment = (member?: Member) =>
    setEdit({
      kind: "transaction",
      type: "contribution",
      memberId: member?.id,
    });
  const openTx = (tx: Transaction) =>
    readOnly || tx.voided_at
      ? setEdit({ kind: "view-tx", record: tx })
      : setEdit({ kind: "transaction", type: tx.type, record: tx });
  const openMember = (member: Member) => setEdit({ kind: "details", member });
  const exportTransactions = () => workspace.exportCsv(workspace.filtered);

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand-mark sports-brand">
          <label>
            <span className="sr-only">{t("Switch club")}</span>
            <select value={club.id} onChange={(event) => {
              if (event.target.value === "__new") onCreate();
              else onSwitch(event.target.value);
            }}>
              {clubs.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
              <option value="__new">{t("Create another club")}</option>
            </select>
          </label>
        </div>
        <AppShellNav
          page={workspace.page}
          duesCount={workspace.pending.length}
          onNavigate={(page) => workspace.go(page)}
          onAdd={openAdd}
          canAdd={!readOnly}
        />
        {!readOnly && <DesktopAddButton onClick={openAdd} />}
        <span className="sync">
          <span className={"status-dot" + (!online ? " offline" : "")} />
          {online ? t("Connected") : t("Offline")}
        </span>
        <HeaderActions
          page={workspace.page}
          onNavigate={(page) => workspace.go(page)}
          canGoSettings
          reloadDisabled={!online || workspace.busy}
          reloading={workspace.query.isFetching}
          onReload={() => {
            void workspace.query.refetch().then((result) => {
              if (result.isSuccess) setToast("Ledger reloaded");
            });
          }}
        />
      </header>
      <ScrollMarker />

      <main>
        {accountError && <p role="alert" className="error-banner">{t(accountError)}</p>}
        {workspace.page !== "Home" && <div className="utility-actions">
          <button
            className="button secondary"
            onClick={() =>
              workspace.go(workspace.page === "Tables" ? "Home" : "Tables")
            }
          >
            {t(workspace.page === "Tables" ? "Dashboard" : "Table view")}
          </button>
          <button
            className="button secondary"
            onClick={() => setUtility(true)}
            disabled={workspace.query.isLoading || workspace.query.isError}
          >
            {t("Export member payments")}
          </button>
        </div>}
        {!online && (
          <div className="error-banner">
            {t("You’re offline. Reconnect to save changes.")}
          </div>
        )}
        {workspace.query.isError && (
          <div className="error-banner">
            {t("Could not load your ledger:")} {workspace.query.error.message}
            <button onClick={() => workspace.query.refetch()}>
              {t("Retry")}
            </button>
          </div>
        )}

        {workspace.page !== "Home" && <div className="page-heading">
          <h1>{t(pageTitles[workspace.page])}</h1>
        </div>}

        {workspace.query.isLoading ? (
          <div
            className="panel skeleton-stack"
            aria-label={t("Loading your ledger…")}
          >
            {[0, 1, 2, 3].map((i) => (
              <div className="skeleton skeleton-row" key={i} />
            ))}
          </div>
        ) : (
          <WorkspaceView
            workspace={workspace}
            session={session}
            readOnly={readOnly}
            onOpenCash={() => setEdit({ kind: "cash" })}
            onQuickIn={() => setEdit({ kind: "quick-in" })}
            onQuickOut={() => setEdit({ kind: "quick-out" })}
            onSplitCost={() => setEdit({ kind: "split" })}
            onOpenMember={openMember}
            onRecordPayment={() => openRecordPayment()}
            onOpenAddExpense={() =>
              setEdit({ kind: "transaction", type: "expense" })
            }
            onOpenAssignDues={() => setEdit({ kind: "dues" })}
            onEditDue={(record) => setEdit({ kind: "dues", record })}
            onOpenAddMember={() => setEdit({ kind: "member" })}
            onOpenTx={openTx}
            onLogout={() => void onLogout()}
            onSelectMyMember={(id) => void workspace.selectMyMember(id)}
            onExportTransactions={exportTransactions}
            onExportMembers={() => workspace.exportMemberCsv()}
            onOpenCategory={(record) => setEdit({ kind: "category", record })}
            onSeedCategories={() => void seedCategories()}
          />
        )}
      </main>

      {utility && (
        <MemberExport data={data} onClose={() => setUtility(false)} />
      )}

      {toast && (
        <div className="toast" role="status">
          <Activity size={17} />
          {t(toast)}
          <button
            aria-label={t("Dismiss notification")}
            onClick={() => setToast("")}
          >
            <X size={16} />
          </button>
        </div>
      )}

      {edit && (
        <Modal
          title={modalTitle(edit)}
          onClose={() => !workspace.busy && setEdit(null)}
        >
          {edit.kind === "quick-in" || edit.kind === "quick-out" ? (
            <QuickEntryForm direction={edit.kind === "quick-in" ? "in" : "out"}
              members={workspace.activeMembers} busy={workspace.busy}
              onSave={async (entry) => { if (await workspace.saveQuickEntry(entry)) setEdit(null); }} />
          ) : edit.kind === "split" ? (
            <SplitCostForm members={workspace.activeMembers} busy={workspace.busy}
              onAddMember={() => setEdit({ kind: "member" })}
              onSave={async (title, amount, ids) => { if (await workspace.saveSplit(title, amount, ids)) setEdit(null); }} />
          ) : edit.kind === "created" ? (
            <div>
              <p>
                {t(
                  "Your entry was created successfully. What would you like to do next?",
                )}
              </p>
              <div className="created-actions">
                <button
                  className="button secondary"
                  onClick={() => setEdit(null)}
                >
                  {t("Close")}
                </button>
                <button
                  className="button primary"
                  onClick={() => setEdit(edit.again)}
                >
                  {t("Add another")}
                </button>
              </div>
            </div>
          ) : edit.kind === "add" ? (
            <AddSheet
              onPick={(choice) => {
                if (choice === "dues") setEdit({ kind: "dues" });
                else
                  setEdit({
                    kind: "transaction",
                    type: choice.type,
                    personal: choice.personal,
                  });
              }}
            />
          ) : edit.kind === "view-tx" ? (
            <TxDetail ledger={data} tx={edit.record} />
          ) : edit.kind === "cash" ? (
            <div className="member-statement">
              <dl className="statement-lines">
                <div>
                  <dt>
                    {t("Cash received from members")}{" "}
                    <small>{t("Recorded cash payments")}</small>
                  </dt>
                  <dd>{money(cash.cashIn)}</dd>
                </div>
                <div>
                  <dt>{t("Cash spent / returned")}</dt>
                  <dd>−{money(cash.cashOut)}</dd>
                </div>
                <div className="statement-emphasis">
                  <dt>{t("Cash in hand now")}</dt>
                  <dd>{money(totals.funds)}</dd>
                </div>
              </dl>
              <button
                className="button secondary"
                onClick={() => {
                  setEdit(null);
                  workspace.go("Transactions");
                }}
              >
                {t("See all money movements")}
              </button>
            </div>
          ) : edit.kind === "transaction" ? (
            <TransactionForm
              key={edit.record?.id || edit.type + (edit.memberId || "")}
              data={data}
              type={edit.type}
              record={edit.record}
              initialPersonal={edit.personal}
              initialMemberId={edit.memberId}
              busy={workspace.busy}
              onSave={(v) => {
                return save("transactions", v, edit.record?.id, edit.record?.updated_at);
              }}
              onLinked={(record) =>
                setEdit({ kind: "transaction", type: record.type, record })
              }
              onVoid={() =>
                edit.record && setEdit({ kind: "void", record: edit.record })
              }
            />
          ) : edit.kind === "member" ? (
            <MemberForm
              record={edit.record}
              busy={workspace.busy}
              onSave={(v) => save("members", v, edit.record?.id)}
            />
          ) : edit.kind === "dues" ? (
            <DuesForm
              members={edit.record ? data.members : workspace.activeMembers}
              record={edit.record}
              busy={workspace.busy}
              onSave={async (rows) => {
                if (edit.record) {
                  if (await workspace.updateDue(edit.record, rows[0])) setEdit(null);
                } else await assign(rows);
              }}
            />
          ) : edit.kind === "category" ? (
            <CategoryForm
              record={edit.record}
              busy={workspace.busy}
              onSave={(v) => save("expense_categories", v, edit.record?.id)}
            />
          ) : edit.kind === "void" ? (
            <VoidForm
              busy={workspace.busy}
              onSave={async (reason) => {
                if (
                  await workspace.archiveTransaction(edit.record, false, reason)
                )
                  setEdit(null);
              }}
            />
          ) : (
            <MemberDetail
              data={data}
              member={data.members.find((member) => member.id === edit.member.id) || edit.member}
              busy={workspace.busy}
              onSavePayment={readOnly ? undefined : workspace.savePaymentBatch}
              onRestorePayment={
                readOnly
                  ? undefined
                  : (tx) => workspace.archiveTransaction(tx, true)
              }
              onRecordPayment={
                readOnly ? undefined : (m) => openRecordPayment(m)
              }
              onEditMember={
                readOnly
                  ? undefined
                  : (m) => setEdit({ kind: "member", record: m })
              }
              onTransaction={(record) =>
                readOnly
                  ? setEdit({ kind: "view-tx", record })
                  : setEdit({ kind: "transaction", type: record.type, record })
              }
            />
          )}
        </Modal>
      )}
    </div>
  );
}

function modalTitle(edit: NonNullable<ClubEdit>): string {
  switch (edit.kind) {
    case "quick-in": return t("Money in");
    case "quick-out": return t("Money out");
    case "split": return t("Split a cost");
    case "add":
      return t("Add");
    case "cash":
      return t("Where is the club’s cash?");
    case "view-tx":
      return t("Transaction details");
    case "transaction":
      return edit.record ? t("Transaction details") : t(labels[edit.type]);
    case "member":
      return edit.record ? t("Edit member") : t("Add a member");
    case "dues":
      return t(edit.record ? "Edit fee" : "Assign dues");
    case "category":
      return t("Expense category");
    case "void":
      return t("Archive transaction");
    case "created":
      return t("Entry created");
    case "details":
      return edit.member.name;
  }
}

function ScrollMarker() {
  useEffect(() => {
    const shell = document.querySelector(".app-shell");
    if (!shell) return;
    const on = () => shell.classList.toggle("scrolled", window.scrollY > 8);
    on();
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, []);
  return null;
}

export default App;
