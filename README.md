# Sports Club Ledger

A ledger for sports clubs that currently track money on paper or in a notes app. Create a club, pick whether it’s new or already keeping records, and start with today’s balances. Use **Money in**, **Money out**, and **Split a cost** after a game.

## Downloads

| Platform | Download |
| --- | --- |
| Linux · Debian/Ubuntu x86_64 | [DEB](https://github.com/khalids01/badmintion-ledger/releases/latest/download/badminton-ledger-linux-amd64.deb) |
| Linux · x86_64 | [AppImage](https://github.com/khalids01/badmintion-ledger/releases/latest/download/badminton-ledger-linux-x86_64.AppImage) |
| Android · ARM64 | [APK](https://github.com/khalids01/badmintion-ledger/releases/latest/download/badminton-ledger-android-arm64.apk) |

[All releases](https://github.com/khalids01/badmintion-ledger/releases) · [Build history](https://github.com/khalids01/badmintion-ledger/actions)

The repository builds Android ARM64 and Linux x86_64 packages. Published downloads follow the release version.

## Using the ledger

- Start with an empty ledger or enter cash, a member’s outstanding balance, and money owed to someone. These are opening figures. Add other people and records from the usual ledger screens.
- Record member payments, club expenses, personal spending the club needs to repay, and repayments. Split costs among selected members or assign a named charge.
- Inspect member histories, archive or restore transactions, and export reports and payment records.
- Use the club switcher to create or open another club. An account’s clubs are private to that account. The app includes English and Bangla plus light, dark, and system themes.

## Development

```sh
npm ci
npm run dev
```

Vite serves the app at http://localhost:3000. Run `npm test`, `npm run lint`, and `npm run build` to check changes.

Appwrite Auth and TablesDB back the Tauri and web clients. The default project and database IDs are public client configuration. Use `.env.example` for another project and `appwrite.config.json` to recreate the schema. For a separate project, register the client WebView hostname and update the Tauri content security policy if the endpoint changes. The bundled client uses account sessions and private row permissions.

The Appwrite version starts with a fresh ledger. The `supabase/` directory contains historical schema and function sources. No Supabase data is migrated as part of setup.

[Publishing updates](docs/releases.md)
