# Badminton Ledger

Track your badminton group’s contributions, expenses, dues, and loans in Bangladeshi Taka.

## Downloads

| Platform | Download |
| --- | --- |
| Linux · Debian/Ubuntu x86_64 | [DEB](https://github.com/khalids01/badmintion-ledger/releases/latest/download/badminton-ledger-linux-amd64.deb) |
| Linux · x86_64 | [AppImage](https://github.com/khalids01/badmintion-ledger/releases/latest/download/badminton-ledger-linux-x86_64.AppImage) |
| Android · ARM64 | [APK](https://github.com/khalids01/badmintion-ledger/releases/latest/download/badminton-ledger-android-arm64.apk) |

[All releases](https://github.com/khalids01/badmintion-ledger/releases) · [Build history](https://github.com/khalids01/badmintion-ledger/actions)

Automated releases target Android ARM64 phones and Linux x86_64 desktops. Linux uses the same login, shared ledger, AI chat, exports, and member payment tables. Install the DEB with `sudo apt install ./badminton-ledger-linux-amd64.deb`, or make the AppImage executable and open it. Linux updates download a new AppImage for you to open; they do not replace an installed DEB automatically. AppImages need a recent distribution with WebKitGTK 4.1; FUSE may be needed, or run with `--appimage-extract-and-run`.

Open any member to see a payment table. Administrators can add repeated payments, edit rows, and delete with confirmation. Only the amount is required. Types include entry fee, weekly fee, general contribution (extra cash for cork), and loan. Changes stay in recoverable drafts until you choose **Review changes → Save all changes**. The whole batch saves atomically, with checks for edits from another device. Archiving excludes the entry from totals while keeping it recoverable from **Archived** in Transactions or a member’s payment view. On narrow screens, payments use cards and long notes expand on demand. Personal purchases and repayments remain separate.

## What the app does

Four tabs, mobile-first, with Settings in the header:

- **Home** — a large cash-in-hand hero (actual available cash), compact cards for outstanding member dues and total club spending, plus a visible club-debt indicator when loans are outstanding. Two quick actions: **Collect money** and **Add expense**. Lists the members who still owe and recent transactions.
- **Members** — searchable compact list with avatars, dues status and amount. Opens a dedicated member detail with total fees charged, total payments, remaining dues, and full history (cash, personal purchases, loans). Includes a **Record payment** button preselected to that member. Switch to the **Dues** tab for balances, fee assignments and member-balance CSV export.
- **Transactions** — chronological, grouped by date, compact rows distinguishing incoming money, expenses and loans. Search plus a type filter; member, category and date filters hide under **Filters** until needed. Tap a row for its detail; edit or archive with confirmation.
- **Reports** — monthly income vs expenses, weekly cash in/out, expenses by category, fee payments by member, cash balance history, and club debts. Date-range selection and CSV exports.

One global **Add** button opens a sheet with four options:

1. **Collect money** — member payment; select member, amount, note (optional), save.
2. **Add expense** — club expense; amount, category, details.
3. **Borrow or repay** — club borrows from a member, or repays one.
4. **Assign dues** — entry or weekly fees to selected members in bulk.

Focused forms hide advanced fields under **Advanced details**. Approved read-only members get the same layout with no edit or admin actions.

The cash view shows actual available cash, not total contributions or dues. A non-cash contribution never increases available cash. Loan repayments from a fee payment save together — the payer gets full fee credit and both entries stay linked.

## Your club's ledger

In **Settings → Club administration**, enable or disable signup, approve accounts into the club, edit names, remove membership, or ban and unban users. New accounts have no ledger access until approved. Approved members can view the shared ledger; only the administrator can edit it. Signups start disabled.

Choose **English** or **বাংলা** from the language selector; your preference is saved. Link your own member profile in **Settings → My member profile**.

When recording a fee payment, enable **Use this payment to repay a loan**, choose the lender, and enter the repayment amount. The payer receives full fee credit; both cash movements save together. Open either transaction to view its linked entry.

The app checks for updates on startup. Check manually in **Settings → Application updates**. Appearance settings offer **Light**, **Dark**, and **System** modes.

## Development

```sh
npm ci
cp .env.example .env  # Add your Supabase URL and publishable key.
npm run dev
```

Open http://localhost:3000. Run `npm test`, `npm run lint`, and `npm run build` to check changes.

[Publishing updates](docs/releases.md) · Database migrations: `supabase/migrations/`

Temporary players can contribute any amount and are not selected by default for fee assignments. Existing payments have an **Apply to loan repayment** action; this adds only the repayment. **Screenshot** saves the current page or open details as a PNG, while **CSV export** downloads ledger data.


AI chat shows the provider-reported input and output token counts for each reply. Input includes system instructions, ledger context, history and tool calls. Missing provider usage is shown as “—”, never estimated. Context uses complete computed balances, a compact set of details, short recent history, and bounded on-demand record lookup.

Administrators can ask AI to prepare changes to payments, expenses, and member names/status/membership type. The AI only prepares drafts: **Save all changes** is a separate human action after inspecting before/after values. **Ask for corrections** sends the complete pending draft back for revision. **Save draft for later** keeps it with that account’s chat history on the current device; **Cancel draft** prevents applying it. Partial/interrupted responses cannot produce actionable cards. Approved read-only accounts can ask questions but cannot generate or apply edit drafts.

Reviewed AI changes save atomically through `apply_ai_changes`, under existing administrator authorization and RLS. Record version checks reject conflicting edits; stable IDs make retries safe; deferred loan validation and linked repayment checks protect balances. Auth, signup, account permissions, category management and fee assignment are outside AI editing tools. `supabase/tests/ai_reviewed_changes.sql` verifies the save path using rolled-back disposable fixtures.


After creating a member, payment, expense, category, fee assignment or funding entry, the form offers **Close** or **Add another** (when further funding remains). Desktop information dialogs use a wider layout. Table column selection uses an accessible checkbox popover with keyboard and outside-click dismissal.

Archived payments, expenses, loans and repayments remain in the database and are excluded from calculations, reports, active CSV exports and AI context. Approved members can browse/search archived entries; only administrators can archive or restore them. Restoring preserves the amount, payment date and original details. Loan balances and linked repayments must remain valid, so dependent records may need restoring in order. Archive/restore events retain reasons and timestamps in an append-only history table. Archived entries also stay excluded in older app versions. The collector’s unrecorded-funding convention is recalculated from the remaining active entries.


Update checks use native HTTPS to fetch the static `update.json` release asset, avoiding WebView CORS and GitHub's shared unauthenticated API quota. Native platform and package detection select the ARM64 Android APK, the Linux DEB, or the AppImage. Signed AppImage installations can update in place and restart; Debian packages require installation through the system installer, and Android requires its normal installation confirmation. Every update-error screen offers **Open Downloads**. Versions before 1.11.1 require one manual installation to repair their updater.
