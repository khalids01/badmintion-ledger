import { calculate, day, minor, money } from "./accounting";
import {
  isTemporaryMember,
  isOriginalDateUnknown,
  memberPosition,
} from "./presentation";
import type { Ledger } from "./types";
import { t } from "./i18n";

export const exportColumns = {
  name: "Name",
  total: "Total paid",
  cash: "Cash given",
  personal: "Spent personally",
  fee: "Counted toward fees",
  date: "Last payment date",
  regular: "Regular player",
  due: "Remaining dues",
  loan: "Money returned by club",
  recorded: "Recorded total",
  unrecorded: "Unrecorded",
} as const;
export type ExportColumn = keyof typeof exportColumns;
export type ExportOptions = {
  columns: ExportColumn[];
  members: string[];
  from: string;
  to: string;
};
export const ledgerDate = (value: string) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Dhaka",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(value));
export function memberExportRows(data: Ledger, options: ExportOptions) {
  if (options.from && options.to && options.from > options.to)
    throw new Error("Start date must be before end date.");
  const inPeriod = data.transactions.filter(
    (tx) =>
      !tx.voided_at &&
      (!(options.from || options.to) || !isOriginalDateUnknown(tx)) &&
      (!options.from || ledgerDate(tx.transaction_date) >= options.from) &&
      (!options.to || ledgerDate(tx.transaction_date) <= options.to),
  );
  // Payments use the selected period; returns and dues are cumulative through end date.
  const untilEnd = data.transactions.filter(
    (tx) => !options.to || ledgerDate(tx.transaction_date) <= options.to,
  );
  const balances = calculate({
    ...data,
    transactions: untilEnd,
    dues: data.dues.filter(
      (d) => !options.to || ledgerDate(d.created_at) <= options.to,
    ),
  });
  const period = calculate({ ...data, transactions: inPeriod, dues: [] });
  return data.members
    .filter((m) => options.members.includes(m.id))
    .map((member) => {
      const p = period.members[member.id],
        b = balances.members[member.id];
      const position = memberPosition(data, member.id);
      const payments = inPeriod.filter(
        (tx) =>
          (tx.member_id === member.id &&
            (tx.type === "contribution" || tx.type === "loan_received")) ||
          (tx.paid_by_member_id === member.id &&
            tx.type === "expense" &&
            tx.funding_source === "member_personal"),
      );
      const cash = payments
        .filter((tx) => tx.type !== "expense")
        .reduce((n, tx) => n + minor(tx.amount), 0);
      const last = payments.sort(
        (a, b) =>
          Date.parse(b.transaction_date) - Date.parse(a.transaction_date),
      )[0];
      const values: Record<ExportColumn, string> = {
        name: member.name,
        total: money(
          options.from || options.to
            ? cash + p.purchases
            : position.totalWithUnrecorded,
        ),
        recorded: money(cash + p.purchases),
        unrecorded: money(position.unrecorded),
        cash: money(cash),
        personal: money(p.purchases),
        fee: money(p.credit),
        date:
          last && !isOriginalDateUnknown(last)
            ? day(last.transaction_date)
            : "—",
        regular: t(isTemporaryMember(member) ? "No" : "Yes"),
        due: money(b.outstanding),
        loan: money(b.repaid),
      };
      return Object.fromEntries(
        options.columns.map((key) => [t(exportColumns[key]), values[key]]),
      );
    });
}
