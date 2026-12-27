import { Account, AppwriteException, Client, ID, Permission, Query, Role, TablesDB, type Models } from "appwrite";
import type { Ledger } from "./types";

const endpoint = import.meta.env.VITE_APPWRITE_ENDPOINT || "https://sgp.cloud.appwrite.io/v1";
const project = import.meta.env.VITE_APPWRITE_PROJECT_ID || "6b2f8ca10016a8e6d687";
const databaseId = import.meta.env.VITE_APPWRITE_DATABASE_ID || "sports_ledger";
const tableId = "clubs";
const client = new Client().setEndpoint(endpoint).setProject(project);
export const account = new Account(client);
const tables = new TablesDB(client);
const target = { databaseId, tableId };

export type Session = { user: { id: string; email: string } };
export type Club = { id: string; name: string };
type ClubRow = Models.Row & { name: string; ledger: string };
type StoredLedger = { version: string; data: Ledger };

export async function currentSession(): Promise<Session | null> {
  try {
    const user = await account.get();
    return { user: { id: user.$id, email: user.email } };
  } catch (error) {
    if (error instanceof AppwriteException && error.code === 401) return null;
    throw error;
  }
}

const privateRead = (userId: string) => Permission.read(Role.user(userId));
const privateUpdate = (userId: string) => Permission.update(Role.user(userId));
const ownsClub = (row: ClubRow, userId: string) =>
  row.$permissions.length === 2 &&
  row.$permissions.includes(privateRead(userId)) &&
  row.$permissions.includes(privateUpdate(userId));

export async function listClubs(userId: string): Promise<Club[]> {
  const clubs: Club[] = [];
  let after: string | undefined;
  for (;;) {
    const { rows } = await tables.listRows<ClubRow>({
      ...target,
      queries: [Query.select(["$id", "$permissions", "name"]), Query.limit(100), ...(after ? [Query.cursorAfter(after)] : [])],
      total: false,
    });
    clubs.push(...rows.filter((row) => ownsClub(row, userId))
      .map((row) => ({ id: row.$id, name: row.name })));
    if (rows.length < 100) return clubs;
    after = rows[rows.length - 1].$id;
  }
}

export async function createClub(userId: string, name: string, data: Ledger) {
  const row = await tables.createRow<ClubRow>({
    ...target,
    rowId: ID.unique(),
    data: { name, ledger: JSON.stringify({ version: ID.unique(), data } satisfies StoredLedger) },
    permissions: [privateRead(userId), privateUpdate(userId)],
  });
  return { id: row.$id, name: row.name };
}

async function getClubRow(rowId: string, userId: string) {
  const row = await tables.getRow<ClubRow>({ ...target, rowId });
  if (!ownsClub(row, userId))
    throw new Error("You don’t have access to this club.");
  return row;
}

export async function readLedger(clubId: string, userId: string): Promise<Ledger> {
  const row = await getClubRow(clubId, userId);
  return (JSON.parse(row.ledger) as StoredLedger).data;
}

export async function changeLedger(
  clubId: string,
  userId: string,
  apply: (data: Ledger) => void,
): Promise<Ledger> {
  const row = await getClubRow(clubId, userId);
  const { version, data } = JSON.parse(row.ledger) as StoredLedger;
  apply(data);
  const nextVersion = ID.unique();
  const transaction = await tables.createTransaction();
  try {
    await tables.updateRow({
      ...target,
      rowId: clubId,
      data: { ledger: JSON.stringify({ version: nextVersion, data } satisfies StoredLedger) },
      transactionId: transaction.$id,
    });
    // Check the committed version after staging. Appwrite detects any further
    // conflicting write between staging and commit.
    const current = await getClubRow(clubId, userId);
    if ((JSON.parse(current.ledger) as StoredLedger).version !== version)
      throw new Error("This ledger changed on another device. Refresh and try again.");
    await tables.updateTransaction({ transactionId: transaction.$id, commit: true });
    return data;
  } catch (error) {
    await tables.updateTransaction({ transactionId: transaction.$id, rollback: true }).catch(() => undefined);
    // A connection can drop after the commit reaches Appwrite.
    const latest = await getClubRow(clubId, userId).catch(() => null);
    if (latest && (JSON.parse(latest.ledger) as StoredLedger).version === nextVersion) return data;
    if (error instanceof AppwriteException && error.code === 409)
      throw new Error("This ledger changed on another device. Refresh and try again.");
    throw error;
  }
}
