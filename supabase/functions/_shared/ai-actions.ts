import { calculate, minor, fundingPosition } from "./accounting.ts";
import type { Ledger, Transaction } from "../../../src/lib/types.ts";
export type Fields = Record<string, string | number | boolean | null>;
export type RawOperation = {
  table: "members" | "transactions";
  action: "create" | "update" | "delete";
  id?: string;
  fields: Fields;
};
export type AiOperation = {
  table: "members" | "transactions";
  action: "create" | "update" | "delete";
  id: string;
  expectedUpdatedAt: string | null;
  before: Fields | null;
  after: Fields;
};
export type AiProposal = {
  id: string;
  summary: string;
  operations: AiOperation[];
  source: RawOperation[];
  status: "review" | "draft" | "saved" | "cancelled" | "superseded";
};
const mutable = [
  "type",
  "amount",
  "transaction_date",
  "member_id",
  "paid_by_member_id",
  "category_id",
  "funding_source",
  "personal_settlement",
  "payment_method",
  "description",
  "notes",
] as const;
function text(value: unknown, max = 1500) {
  if (typeof value !== "string" || value.length > max)
    throw new Error("Invalid text field");
  return value.trim();
}
function fields(value: unknown): Fields {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Fields must be an object");
  const result: Fields = {};
  for (const [key, val] of Object.entries(value)) {
    if (val !== null && !["string", "number", "boolean"].includes(typeof val))
      throw new Error("Invalid field value");
    result[key] = val as Fields[string];
  }
  return result;
}
function pick(row: object, keys: readonly string[]): Fields {
  const source = row as Fields;
  return Object.fromEntries(keys.map((key) => [key, source[key] ?? null]));
}
export function buildProposal(
  data: Ledger,
  input: unknown,
  ownerId: string,
): AiProposal {
  const args = input as { summary?: unknown; operations?: unknown };
  if (
    !Array.isArray(args?.operations) ||
    !args.operations.length ||
    args.operations.length > 10
  )
    throw new Error("Propose 1–10 changes in one complete draft");
  const staged: Ledger = {
    ...data,
    members: [...data.members],
    transactions: [...data.transactions],
  };
  const ops: AiOperation[] = [],
    source: RawOperation[] = [],
    seen = new Set<string>();
  const requested = args.operations
    .map((item) => {
      const op = item as RawOperation;
      if (
        !["members", "transactions"].includes(op?.table) ||
        !["create", "update", "delete"].includes(op?.action)
      )
        throw new Error("Unsupported operation");
      return { ...op, fields: fields(op.fields || {}) };
    })
    .sort(
      (a, b) =>
        Number(b.table === "members" && b.action === "create") -
        Number(a.table === "members" && a.action === "create"),
    );
  for (const raw of requested) {
    const f = raw.fields,
      id = raw.action === "create" ? crypto.randomUUID() : text(raw.id, 100),
      key = raw.table + ":" + id;
    if (seen.has(key))
      throw new Error("Combine repeated edits to the same record");
    seen.add(key);
    if (raw.table === "members") {
      if (
        Object.keys(f).some((k) => !["name", "active", "regular"].includes(k))
      )
        throw new Error(
          "Only member name, active status and regular-player status can be changed",
        );
      const old = staged.members.find((m) => m.id === id);
      if (raw.action !== "create" && !old)
        throw new Error("Find the member first; never guess IDs");
      const after: Fields = old
        ? pick(old, ["name", "is_active", "notes"])
        : { name: "", is_active: true, notes: null };
      if (f.name !== undefined) {
        after.name = text(f.name, 100);
        if (!after.name) throw new Error("A member name is required");
      }
      if (!after.name) throw new Error("A member name is required");
      if (
        raw.action === "create" &&
        staged.members.some(
          (m) => m.name.toLowerCase() === String(after.name).toLowerCase(),
        )
      )
        throw new Error("That member already exists; use their existing ID");
      if (f.active !== undefined) {
        if (typeof f.active !== "boolean")
          throw new Error("Active must be true or false");
        after.is_active = f.active;
      }
      if (raw.action === "delete") after.is_active = false;
      if (f.regular !== undefined) {
        if (typeof f.regular !== "boolean")
          throw new Error("Regular must be true or false");
        const notes = String(after.notes || "")
          .replace(/(?:^|\n)\[Temporary member\](?:\n|$)/gi, "\n")
          .trim();
        after.notes = f.regular
          ? notes || null
          : [notes, "[Temporary member]"].filter(Boolean).join("\n");
      }
      ops.push({
        table: raw.table,
        action: raw.action,
        id,
        expectedUpdatedAt: old?.updated_at || null,
        before: old ? pick(old, ["name", "is_active", "notes"]) : null,
        after,
      });
      if (old)
        staged.members = staged.members.map((m) =>
          m.id === id ? ({ ...m, ...after } as typeof m) : m,
        );
      if (!old)
        staged.members.push({
          id,
          owner_id: ownerId,
          name: String(after.name),
          phone: null,
          notes: after.notes as string | null,
          is_active: Boolean(after.is_active),
          is_me: false,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        });
    } else {
      const allowed = [
        "type",
        "amount",
        "date",
        "member_id",
        "member_name",
        "category_id",
        "funding_source",
        "personal_settlement",
        "note",
        "purpose",
      ];
      if (Object.keys(f).some((k) => !allowed.includes(k)))
        throw new Error("Unsupported transaction field");
      const old = staged.transactions.find((tx) => tx.id === id);
      if (raw.action !== "create" && (!old || old.voided_at))
        throw new Error("Find an active transaction first; never guess IDs");
      if (raw.action === "delete" && old) {
        ops.push({
          table: raw.table,
          action: raw.action,
          id,
          expectedUpdatedAt: old.updated_at,
          before: pick(old, mutable),
          after: pick(old, mutable),
        });
        staged.transactions = staged.transactions.map((t) =>
          t.id === id ? { ...t, voided_at: new Date().toISOString() } : t,
        );
        source.push(raw);
        continue;
      }
      if (
        old &&
        f.type !== undefined &&
        f.type !== old.type &&
        (old.type === "expense" || f.type === "expense")
      )
        throw new Error(
          "Changing a transaction's accounting type requires a manual edit; ask for clarification",
        );
      const after: Fields = old
        ? pick(old, mutable)
        : {
            type: "contribution",
            amount: "",
            transaction_date:
              new Date().toISOString().slice(0, 10) + "T12:00:00+06:00",
            member_id: null,
            paid_by_member_id: null,
            category_id: null,
            funding_source: null,
            personal_settlement: null,
            payment_method: "cash",
            description: null,
            notes: null,
          };
      if (f.type !== undefined) after.type = text(f.type, 30);
      if (
        ![
          "contribution",
          "loan_received",
          "loan_repayment",
          "expense",
        ].includes(String(after.type))
      )
        throw new Error("Unsupported transaction type");
      if (f.amount !== undefined) {
        if (minor(String(f.amount)) <= 0)
          throw new Error(
            "Amount must be positive with at most two decimal places",
          );
        after.amount = String(f.amount);
      }
      if (!after.amount) throw new Error("Ask for the payment amount");
      let member =
        typeof f.member_id === "string"
          ? staged.members.find((m) => m.id === f.member_id)
          : undefined;
      if (f.member_name !== undefined) {
        const matches = staged.members.filter(
          (m) =>
            m.name.toLowerCase() === text(f.member_name, 100).toLowerCase(),
        );
        if (matches.length !== 1)
          throw new Error(
            "Member name is missing or ambiguous; find an exact member ID",
          );
        member = matches[0];
      }
      if (f.member_id !== undefined && !member)
        throw new Error("Unknown member ID");
      if (after.type === "expense") {
        if (!old && f.funding_source === undefined)
          throw new Error(
            "Ask whether this expense used club cash or personal money",
          );
        if (f.funding_source !== undefined)
          after.funding_source = f.funding_source;
        if (
          !["group_funds", "member_personal"].includes(
            String(after.funding_source),
          )
        )
          throw new Error("Choose an expense funding source");
        if (f.category_id !== undefined) after.category_id = f.category_id;
        if (
          !staged.expense_categories.some(
            (c) =>
              c.id === after.category_id &&
              (c.is_active || old?.category_id === c.id),
          )
        )
          throw new Error("Find an active expense category first");
        after.member_id = null;
        if (after.funding_source === "member_personal") {
          after.paid_by_member_id = member?.id || after.paid_by_member_id;
          if (!staged.members.some((m) => m.id === after.paid_by_member_id))
            throw new Error("Choose the member who paid personally");
          if (f.personal_settlement !== undefined)
            after.personal_settlement = f.personal_settlement;
          if (
            !["loan", "contribution"].includes(
              String(after.personal_settlement),
            )
          )
            throw new Error(
              "Ask whether the personal purchase counts toward fees or must be repaid",
            );
          after.payment_method = null;
        } else {
          after.paid_by_member_id = null;
          after.personal_settlement = null;
          after.payment_method = old?.payment_method || "cash";
        }
      } else {
        after.member_id = member?.id || after.member_id;
        if (!staged.members.some((m) => m.id === after.member_id))
          throw new Error("Choose the member for this payment");
      }
      if (f.note !== undefined) {
        const note = text(f.note);
        const markers = String(after.notes || "")
          .split("\n")
          .filter((line) =>
            /^\[Linked transaction:|^\[Payment purpose:|^Opening ledger import \d{4}-\d{2}-\d{2} · Original date unknown/.test(
              line,
            ),
          );
        after.description = note.slice(0, 250) || null;
        after.notes =
          [
            note.length > 250
              ? "[Payment note continuation]" + note.slice(250)
              : "",
            ...markers,
          ]
            .filter(Boolean)
            .join("\n") || null;
      }
      if (f.purpose !== undefined) {
        if (
          after.type !== "contribution" ||
          !["", "entry", "weekly", "general"].includes(String(f.purpose))
        )
          throw new Error("Payment purpose applies only to contributions");
        after.notes = String(after.notes || "").replace(
          /(?:^|\n)\[Payment purpose: (entry|weekly|general)\]/g,
          "",
        );
        if (f.purpose)
          after.notes = [after.notes, `[Payment purpose: ${f.purpose}]`]
            .filter(Boolean)
            .join("\n");
      }
      if (!old || f.date !== undefined) {
        const date =
          f.date === undefined || f.date === null ? "" : text(f.date, 10);
        if (
          date &&
          (!/^\d{4}-\d{2}-\d{2}$/.test(date) ||
            !Number.isFinite(Date.parse(date)) ||
            new Date(date + "T12:00:00Z").toISOString().slice(0, 10) !== date)
        )
          throw new Error("Use a real YYYY-MM-DD date or leave it unknown");
        const posted =
          date ||
          new Intl.DateTimeFormat("en-CA", {
            timeZone: "Asia/Dhaka",
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
          }).format(new Date());
        after.transaction_date = posted + "T12:00:00+06:00";
        let notes = String(after.notes || "").replace(
          /(?:^|\n)Opening ledger import \d{4}-\d{2}-\d{2} · Original date unknown/g,
          "",
        );
        notes = date
          ? notes.replace(
              /(?:original )?(?:payment\/purchase |payment )?date unknown/gi,
              "date recorded",
            )
          : [notes, `Opening ledger import ${posted} · Original date unknown`]
              .filter(Boolean)
              .join("\n");
        after.notes = notes || null;
      }
      const tx = {
        ...old,
        ...after,
        id,
        owner_id: ownerId,
        voided_at: raw.action === "delete" ? new Date().toISOString() : null,
      } as Transaction;
      staged.transactions = old
        ? staged.transactions.map((t) => (t.id === id ? tx : t))
        : [...staged.transactions, tx];
      ops.push({
        table: raw.table,
        action: raw.action,
        id,
        expectedUpdatedAt: old?.updated_at || null,
        before: old ? pick(old, mutable) : null,
        after,
      });
    }
    source.push(raw);
  }
  if (Object.values(calculate(staged).members).some((m) => m.loans < 0))
    throw new Error("The draft would repay more than the outstanding loan");
  const proposal: AiProposal = {
    id: crypto.randomUUID(),
    summary: text(args.summary || "Proposed ledger changes", 300),
    operations: ops,
    source,
    status: "review",
  };
  if (JSON.stringify(proposal).length > 30000)
    throw new Error("Draft too large; request fewer changes at a time");
  return proposal;
}
export function findLedgerRecords(data: Ledger, args: Record<string, unknown>) {
  const query =
      typeof args.query === "string"
        ? args.query.toLowerCase().slice(0, 100)
        : "",
    kind = args.kind;
  const limit = 10;
  const offset =
    typeof args.offset === "number" &&
    Number.isInteger(args.offset) &&
    args.offset >= 0 &&
    args.offset < 20000
      ? args.offset
      : 0;
  if (kind === "members") {
    const matches = data.members.filter(
      (m) => !query || m.name.toLowerCase().includes(query),
    );
    return {
      total: matches.length,
      nextOffset: matches.length > offset + limit ? offset + limit : null,
      records: matches.slice(offset, offset + limit).map((m) => {
        const p = fundingPosition(data, m.id);
        return {
          id: m.id,
          name: m.name,
          active: m.is_active,
          regular: !m.notes?.includes("[Temporary member]"),
          totalPaid: p.totalWithUnrecorded / 100,
          recorded: p.recordedTotal / 100,
          unrecorded: p.unrecorded / 100,
          due: p.due / 100,
          loan: p.loan / 100,
        };
      }),
    };
  }
  if (kind === "categories")
    return data.expense_categories
      .filter(
        (c) => c.is_active && (!query || c.name.toLowerCase().includes(query)),
      )
      .slice(0, 20)
      .map((c) => ({ id: c.id, name: c.name }));
  if (!["payments", "expenses"].includes(String(kind)))
    throw new Error("Choose members, categories, payments or expenses");
  const matches = data.transactions.filter(
    (tx) =>
      !tx.voided_at &&
      (kind === "expenses" ? tx.type === "expense" : tx.type !== "expense") &&
      (!args.member_id ||
        tx.member_id === args.member_id ||
        tx.paid_by_member_id === args.member_id) &&
      (!query ||
        String(tx.description || "")
          .toLowerCase()
          .includes(query) ||
        String(tx.amount) === query ||
        (!/date unknown/i.test(tx.notes || "") &&
          tx.transaction_date.startsWith(query))),
  );
  return {
    total: matches.length,
    omitted: Math.max(0, matches.length - offset - limit),
    nextOffset: matches.length > offset + limit ? offset + limit : null,
    records: matches.slice(offset, offset + limit).map((tx) => ({
      id: tx.id,
      type: tx.type,
      amount: Number(tx.amount),
      member: tx.member_id,
      payer: tx.paid_by_member_id,
      category: tx.category_id,
      date: /date unknown/i.test(tx.notes || "") ? null : tx.transaction_date,
      description: tx.description?.slice(0, 100),
      funding: tx.funding_source,
      settlement: tx.personal_settlement,
    })),
  };
}
export const readTool = {
  type: "function",
  function: {
    name: "find_ledger_records",
    description:
      "Read up to 10 matching records. Use before editing; IDs must come from ledger results. Totals may exceed returned details.",
    parameters: {
      type: "object",
      properties: {
        kind: {
          type: "string",
          enum: ["members", "payments", "expenses", "categories"],
        },
        query: { type: "string" },
        member_id: { type: "string" },
        offset: {
          type: "integer",
          minimum: 0,
          description: "Use nextOffset to fetch another page",
        },
      },
      required: ["kind"],
      additionalProperties: false,
    },
  },
};
export const editTool = {
  type: "function",
  function: {
    name: "propose_ledger_changes",
    description:
      "Prepare a COMPLETE replacement draft for human review; NEVER writes data. Use only for an explicit user edit request. At most 10 operations. Member delete means archive; transaction delete preserves void history. Resolve IDs with find_ledger_records; ask when ambiguous.",
    parameters: {
      type: "object",
      properties: {
        summary: { type: "string" },
        operations: {
          type: "array",
          minItems: 1,
          maxItems: 10,
          items: {
            type: "object",
            properties: {
              table: { type: "string", enum: ["members", "transactions"] },
              action: { type: "string", enum: ["create", "update", "delete"] },
              id: { type: "string" },
              fields: {
                type: "object",
                properties: {
                  name: { type: "string" },
                  active: { type: "boolean" },
                  regular: { type: "boolean" },
                  type: {
                    type: "string",
                    enum: [
                      "contribution",
                      "loan_received",
                      "loan_repayment",
                      "expense",
                    ],
                  },
                  amount: { type: "string" },
                  date: {
                    type: "string",
                    description:
                      "YYYY-MM-DD, empty if unknown. Do not infer a date.",
                  },
                  member_id: { type: "string" },
                  member_name: {
                    type: "string",
                    description:
                      "Exact existing name or a member created in this draft",
                  },
                  category_id: { type: "string" },
                  funding_source: {
                    type: "string",
                    enum: ["group_funds", "member_personal"],
                  },
                  personal_settlement: {
                    type: "string",
                    enum: ["loan", "contribution"],
                  },
                  note: { type: "string" },
                  purpose: {
                    type: "string",
                    enum: ["", "entry", "weekly", "general"],
                  },
                },
                additionalProperties: false,
              },
            },
            required: ["table", "action", "fields"],
            additionalProperties: false,
          },
        },
      },
      required: ["summary", "operations"],
      additionalProperties: false,
    },
  },
};
export function checkedProposal(value: unknown): AiProposal | undefined {
  try {
    const p = value as AiProposal;
    if (
      !p ||
      typeof p.id !== "string" ||
      typeof p.summary !== "string" ||
      p.summary.length > 300 ||
      !["review", "draft", "saved", "cancelled", "superseded"].includes(
        p.status,
      ) ||
      !Array.isArray(p.operations) ||
      !p.operations.length ||
      p.operations.length > 10 ||
      !Array.isArray(p.source) ||
      p.source.length > 10 ||
      JSON.stringify(p).length > 35000
    )
      return;
    const validFields = (row: Fields, table: string) => {
      fields(row);
      if (table === "members")
        return (
          typeof row.name === "string" &&
          row.name.length > 0 &&
          typeof row.is_active === "boolean" &&
          (row.notes === null || typeof row.notes === "string")
        );
      return (
        ["contribution", "expense", "loan_received", "loan_repayment"].includes(
          String(row.type),
        ) &&
        minor(String(row.amount)) > 0 &&
        Number.isFinite(Date.parse(String(row.transaction_date))) &&
        (row.description === null || typeof row.description === "string") &&
        (row.notes === null || typeof row.notes === "string")
      );
    };
    for (const op of p.operations) {
      if (
        !["members", "transactions"].includes(op.table) ||
        !["create", "update", "delete"].includes(op.action) ||
        typeof op.id !== "string" ||
        !validFields(op.after, op.table) ||
        (op.before !== null && !validFields(op.before, op.table)) ||
        (op.action !== "create" &&
          (!op.before ||
            typeof op.expectedUpdatedAt !== "string" ||
            !Number.isFinite(Date.parse(op.expectedUpdatedAt))))
      )
        return;
    }
    for (const op of p.source) {
      if (
        !["members", "transactions"].includes(op.table) ||
        !["create", "update", "delete"].includes(op.action)
      )
        return;
      fields(op.fields);
    }
    return p;
  } catch {
    return;
  }
}
