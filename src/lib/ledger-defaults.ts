import type { Ledger } from "./types";
export const categoryNames = [
  "Venue rental",
  "Equipment",
  "Supplies",
  "Event fees",
  "Other",
];
export const empty: Ledger = {
  members: [],
  expense_categories: [],
  dues: [],
  transactions: [],
};
