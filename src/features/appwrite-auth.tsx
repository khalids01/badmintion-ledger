import { ID } from "appwrite";
import { useState } from "react";
import { account, currentSession, type Session } from "../lib/appwrite";
import { t } from "../lib/i18n";
import { LanguageControl } from "./language";
import { ThemeControl } from "./theme";

export function AppwriteAuth({ onSignIn }: { onSignIn: (session: Session) => void }) {
  const [signUp, setSignUp] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  return (
    <div className="auth-page">
      <section className="auth-card sports-setup">
        <p className="sports-wordmark">{t("Sports Club Ledger")}</p>
        <h1>{t(signUp ? "Create your account" : "Open your ledger")}</h1>
        <form className="form" onSubmit={async (event) => {
          event.preventDefault();
          if (busy) return;
          setError("");
          setBusy(true);
          const fields = new FormData(event.currentTarget);
          const email = String(fields.get("email")).trim();
          const password = String(fields.get("password"));
          try {
            if (signUp) {
              await account.create({ userId: ID.unique(), email, password });
              setSignUp(false);
            }
            await account.createEmailPasswordSession({ email, password });
            const session = await currentSession();
            if (!session) throw new Error("Could not open your account. Please sign in again.");
            onSignIn(session);
          } catch (problem) {
            setError(problem instanceof Error ? problem.message : "Could not open your account. Please try again.");
          } finally {
            setBusy(false);
          }
        }}>
          <label>{t("Email")}<input name="email" type="email" autoComplete="email" required /></label>
          <label>{t("Password")}<input name="password" type="password" minLength={8} autoComplete={signUp ? "new-password" : "current-password"} required /></label>
          {error && <p className="error-banner" role="alert">{t(error)}</p>}
          <button className="button primary" disabled={busy}>{t(signUp ? "Create account" : "Sign in")}</button>
          <button type="button" className="button secondary" disabled={busy} onClick={() => { setSignUp(!signUp); setError(""); }}>
            {t(signUp ? "I already have an account" : "Create an account")}
          </button>
          <LanguageControl />
          <ThemeControl />
        </form>
      </section>
    </div>
  );
}
