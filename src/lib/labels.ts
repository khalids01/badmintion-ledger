import type { Kind } from "./types";
export const labels: Record<Kind, string> = {
  contribution: "Fee payment",
  expense: "Purchase / expense",
  loan_received: "Historical loan entry",
  loan_repayment: "Money returned to member",
};
