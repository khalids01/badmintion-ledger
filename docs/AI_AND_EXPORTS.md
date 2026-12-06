# Ledger AI and member exports

## AI setup

The app calls the authenticated `ledger-ai` Supabase Edge Function. No Groq credential is bundled in Vite, Android or desktop builds.

1. Add `GROQ_API_KEY` in Supabase Dashboard → Edge Functions → Secrets for project `wjrlgcvyefbewkkwnvlv`. Do not put it in `.env` with a `VITE_` prefix, Git, chat or the client.
2. Deploy `supabase/functions/ledger-ai/index.ts` with its sibling/shared files. Keep JWT verification enabled. The function also verifies the caller through Auth and checks `account_access` on every request. All ledger reads use the caller's JWT and RLS; no service-role key is used.
3. Optionally set `GROQ_CHAT_MODELS` to a comma-separated list of permitted chat model IDs. Without it, the selector discovers active models from Groq and excludes speech, embedding, moderation and Compound endpoints. Model listing is not a guarantee of account permission or free-tier allowance; provider errors are shown without silently changing models.
4. Open Ask AI → Refresh models. Select a model, choose your member at the top right, and ask a question.

Groq official documentation: https://console.groq.com/docs/text-chat, https://console.groq.com/docs/models, https://console.groq.com/docs/rate-limits, https://console.groq.com/docs/your-data.

## Data and accounting

The backend loads the accessible ledger with pagination and calculates totals using the same integer accounting module as the app. Home figures sent by the client are comparisons only; the server does not trust them as ledger balances. No client-provided ledger is accepted.

The snapshot includes complete all-time accounting totals, a selected member, a bounded member summary, and up to 25 relevant transactions. Record examples are reduced to keep ledger context around 14,000 characters. Omission counts are explicit. Names and short descriptions are treated as untrusted data, not instructions. Phone/email fields and freeform notes are not sent. Notes are inspected locally only for temporary membership, unknown dates and linked repayment UUIDs. User-entered chat text is sent as written; users should avoid putting private contact data into questions.

The last few chat messages are sent, capped at 6,000 serialized characters. Each message is limited to 2,000 characters and the answer budget to 1,200 completion tokens. Chat lists, titles, drafts, per-chat model/context and messages are stored locally per signed-in account (up to 50 chats and 200 messages per chat). Chats do not sync between devices. Pending replies recover as interrupted on reload. Storage failures are shown instead of silently dropping history. Rename, confirmed deletion, copy, retry/regenerate and stop controls are available. Streaming replies pass through the authenticated endpoint; older non-streaming clients remain supported. There are no write tools or web browsing tools. Chat has no date-filter controls. A member selector is always visible at the top right and the model selector sits beside the composer. Server-computed known-date monthly aggregates let the assistant answer period questions without relying on a truncated list of transaction examples. Unknown dates and omitted months are explicit.

A member profile selected on this device is not a verified account/member association. The assistant must not claim otherwise. The designated collector covers cash shortfalls under the club’s convention. Their displayed money provided is recorded total + unrecorded funding. The unrecorded part is not yet classified as fee credit or a confirmed loan. Matching the ledger does not prove actual cash on hand.

Requests have timeouts, input limits and best-effort per-user throttling within each Edge instance (8 requests/minute, including model refreshes). Groq's organization quotas are the final usage limit. Multi-instance/global per-user quotas would require a persistent rate limiter. Deploy only with the intended free-plan/account usage controls; no automatic paid upgrades or model fallback are implemented.

## Export behavior

Use Export member payments. The initial table has only Name and Total paid. Customize supports column selection, regular/temporary/custom members and optional dates.

Total paid includes cash fee payments, cash loans, personally funded expenses and the designated collector’s unrecorded funding. Recorded total and Unrecorded can be exported separately. Club repayments do not subtract from this gross historical total. Cash given, personal spending, fee credit and remaining loan can be exported separately. With a date range, payment columns use that period while remaining dues and loans are cumulative through the end date. Unknown original dates are shown as — and omitted from period payment totals. No date is fabricated.

CSV is UTF-8 with BOM and spreadsheet-formula escaping. PNG and PDF are local raster exports so Bangla text can be included without a separate PDF font pack. PDF repeats the heading and table headers across pages and groups whole rows. The exported PDF is image-based, not searchable text. Very large or wide tables may need fewer columns or a narrower member selection.

Native builds use the system Save dialog plus filesystem plugin, with access scoped to the chosen file. Browser builds use standard downloads, with a Save file retry button. Native Android/macOS save dialogs still require device-level smoke testing; a local Rust check does not exercise them.

## Verification

`npm run build`, `npm run lint`, `npm test`, and `cargo check --manifest-path src-tauri/Cargo.toml`.

Test AI with a configured key and an authenticated approved member before releasing. Compare the deterministic check against known Home amounts, test a follow-up, switch models, and check the rate-limit/error display. Never use a service-role key in the client to work around authorization errors.

## Conversation interface

The dedicated chat workspace has a searchable history sidebar on desktop and a history screen on mobile, a pinned composer, separate labeled user/assistant messages, timestamps and per-response model names. Markdown tables and formatting are rendered without raw HTML, images or actionable model-generated links. Switching ledger context creates a new thread and preserves the old one. The last seven eligible messages are bounded to the API input limits; storing a long thread does not send its entire history. A user-initiated Stop aborts the client stream and cancels upstream consumption, though an in-flight provider request may already have consumed quota.

The system prompt is in `supabase/functions/_shared/ai-context.ts`. It specifies conversational Bangla/English answers, verdict-first balance checks, exact accounting meanings, linked repayments, freshness and omission limits, and defenses against treating ledger text as instructions. The UI keeps the deterministic balance check separate from model prose.

## Table view

The utility bar opens five sheets over the same ledger: Players, Payments, Expenses, Credit and Unrecorded. Amounts, names, dates, categories and player associations can be edited inline with Save/Cancel. Calculated cells are protected and open their underlying statement or entries. Funding-source changes use the existing full transaction editor to preserve settlement rules. Read-only users have no edit controls. Filters, sortable headers, selectable columns, totals, pagination and CSV use the visible filtered dataset. Payment date filters exclude unknown original dates; dues and loan balances are all-time. Unrecorded funding has no historical date and appears separately from period payment totals.

The Unrecorded sheet attributes the cash shortfall to the member marked `is_me` (collector). Explicitly recording it as a contribution or loan moves it from derived funding to a real transaction. This reduces the remaining shortfall and preserves the combined provided total. The new entry gets a stable UUID; unknown original dates are marked rather than fabricated.

Player pickers use the shadcn/Radix Select composition. Date fields use Input + Popover + DayPicker with ISO keyboard entry and a calendar. Chat history has a labeled mobile button, models are by the input, member choice is at the top right and deletion uses a nested Alert Dialog.
