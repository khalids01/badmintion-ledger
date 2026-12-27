import { useState } from "react";
import { createClub, type Club } from "../lib/appwrite";
import { openingLedger, type OpeningBalances } from "../lib/opening-ledger";
import { t } from "../lib/i18n";
import { LanguageControl } from "./language";
import { ThemeControl } from "./theme";

export function Onboarding({ userId, onCreated, onBack, onLogout }: {
  userId: string;
  onCreated: (club: Club) => void;
  onBack?: () => void;
  onLogout: () => Promise<void>;
}) {
  const [step, setStep] = useState<"name" | "choice" | "balances">("name");
  const [name, setName] = useState("");
  const [values, setValues] = useState<OpeningBalances>({
    cash: "", owedBy: "", owedByAmount: "", owedTo: "", owedToAmount: "",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const setValue = (field: keyof OpeningBalances, value: string) =>
    setValues((previous) => ({ ...previous, [field]: value }));

  async function finish(balances?: OpeningBalances) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      onCreated(await createClub(userId, name.trim(), openingLedger(userId, balances)));
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not create your club.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-page">
      <section className="auth-card sports-setup">
        <p className="sports-wordmark">{t("Sports Club Ledger")}</p>
        {step === "name" ? (
          <form className="form" onSubmit={(event) => { event.preventDefault(); if (name.trim()) setStep("choice"); }}>
            <h1>{t("What’s your club called?")}</h1>
            <label>{t("Club name")}<input autoFocus value={name} onChange={(event) => setName(event.target.value)} maxLength={100} required /></label>
            <button className="button primary" disabled={!name.trim()}>{t("Continue")}</button>
            <button type="button" className="button secondary" onClick={onBack ?? (() => void onLogout().catch((problem: Error) => setError(problem.message)))}>
              {t(onBack ? "Back" : "Sign out")}
            </button>
          </form>
        ) : (
          <>
            <button className="text-button setup-back" disabled={busy} onClick={() => { setError(""); setStep(step === "balances" ? "choice" : "name"); }}>{t("Back")}</button>
            {step === "choice" ? (
              <div className="form">
                <h1>{t("Is your club new?")}</h1>
                <button className="setup-option" disabled={busy} onClick={() => void finish()}>
                  <strong>{t("We’re just starting")}</strong><span>{t("Start with an empty ledger.")}</span>
                </button>
                <button className="setup-option existing" disabled={busy} onClick={() => { setError(""); setStep("balances"); }}>
                  <strong>{t("We already have records")}</strong><span>{t("Pick up from paper, notes or a spreadsheet.")}</span>
                </button>
              </div>
            ) : (
              <form className="form" onSubmit={(event) => { event.preventDefault(); void finish(values); }}>
                <h1>{t("Start with today’s balances")}</h1>
                <p>{t("Enter what you know. You can add the rest later.")}</p>
                <label>{t("Money the club has")}<input inputMode="decimal" value={values.cash} onChange={(event) => setValue("cash", event.target.value)} /></label>
                <fieldset>
                  <legend>{t("Who owes the club?")}</legend>
                  <label>{t("Name")}<input value={values.owedBy} onChange={(event) => setValue("owedBy", event.target.value)} maxLength={100} /></label>
                  <label>{t("Amount (BDT)")}<input inputMode="decimal" value={values.owedByAmount} onChange={(event) => setValue("owedByAmount", event.target.value)} /></label>
                </fieldset>
                <fieldset>
                  <legend>{t("Who does the club owe?")}</legend>
                  <label>{t("Name")}<input value={values.owedTo} onChange={(event) => setValue("owedTo", event.target.value)} maxLength={100} /></label>
                  <label>{t("Amount (BDT)")}<input inputMode="decimal" value={values.owedToAmount} onChange={(event) => setValue("owedToAmount", event.target.value)} /></label>
                </fieldset>
                <button className="button primary" disabled={busy}>{t("Open my ledger")}</button>
                <button type="button" className="button secondary" disabled={busy} onClick={() => void finish()}>{t("Skip for now")}</button>
              </form>
            )}
          </>
        )}
        {error && <p className="error-banner" role="alert">{t(error)}</p>}
        <div className="setup-preferences"><LanguageControl /><ThemeControl /></div>
      </section>
    </div>
  );
}
