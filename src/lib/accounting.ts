import { getLanguage } from "./i18n";
export { minor, calculate } from "../../supabase/functions/_shared/accounting";
export const money = (cents: number) =>
  (cents < 0 ? "−" : "") + "৳" +
  (Math.abs(cents) / 100).toLocaleString(getLanguage() === "bn" ? "bn-BD" : "en-BD", {
    minimumFractionDigits: cents % 100 ? 2 : 0,
    maximumFractionDigits: 2,
  });
export const today = () =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Dhaka",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
export const day = (v: string) =>
  new Intl.DateTimeFormat(getLanguage() === "bn" ? "bn-BD" : "en-GB", {
    timeZone: "Asia/Dhaka",
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(new Date(v));
export function csvContent(rows: Record<string, unknown>[]) {
  if (!rows.length) throw new Error("There is no data to export.");
  const keys = Object.keys(rows[0]);
  const cell = (v: unknown) =>
    '"' +
    String(v ?? "")
      .replace(/^[=+@\-]/, "'$&")
      .replaceAll('"', '""') +
    '"';
  const csv = [
    keys.map(cell).join(","),
    ...rows.map((r) => keys.map((k) => cell(r[k])).join(",")),
  ].join("\r\n");
  return "\uFEFF" + csv;
}
export function csvDownload(name: string, rows: Record<string, unknown>[]) {
  const url = URL.createObjectURL(
    new Blob([csvContent(rows)], { type: "text/csv;charset=utf-8;" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}
