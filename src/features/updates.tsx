import { useLanguage } from "./language";
import { t } from "../lib/i18n";
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { isTauri, invoke } from "@tauri-apps/api/core";
import { getVersion, getBundleType } from "@tauri-apps/api/app";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  Download,
  RefreshCw,
  CheckCircle2,
  ArrowUpCircle,
  AlertCircle,
  X,
} from "lucide-react";
import { version as bundledVersion } from "../../package.json";
export type UpdateStatus =
  | "idle"
  | "checking"
  | "current"
  | "available"
  | "installing"
  | "restart"
  | "error"
  | "browser";
export function newerVersion(candidate: string, current: string) {
  const parse = (v: string) =>
    v.replace(/^v/, "").split(/[+-]/)[0].split(".").map(Number);
  const a = parse(candidate),
    b = parse(current);
  if (
    a.length !== 3 ||
    b.length !== 3 ||
    [...a, ...b].some((v) => !Number.isInteger(v) || v < 0)
  )
    return false;
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] > b[i];
  }
  return false;
}
const downloads =
  "https://github.com/khalids01/badmintion-ledger/releases/latest";
const nativeApp = () =>
  isTauri() ||
  Boolean(
    (globalThis as unknown as { __TAURI_INTERNALS__?: unknown })
      .__TAURI_INTERNALS__,
  );
export function trustedDownload(url: string) {
  const u = new URL(url);
  if (
    u.protocol !== "https:" ||
    u.origin !== "https://github.com" ||
    !!u.username ||
    !!u.password ||
    !u.pathname.startsWith("/khalids01/badmintion-ledger/releases/download/")
  )
    throw new Error("The update download address is not trusted.");
  return u.href;
}
interface Updates {
  status: UpdateStatus;
  currentVersion: string;
  version: string;
  notes: string;
  progress: number | null;
  error: string;
  checkUpdates: () => Promise<void>;
  install: () => Promise<void>;
  dismiss: () => void;
  dismissed: boolean;
  mobile: boolean;
  linux: boolean;
  installer: string;
  openDownloads: () => Promise<void>;
}
const UpdatesContext = createContext<Updates | null>(null);
export function UpdateProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<UpdateStatus>("idle"),
    [currentVersion, setCurrentVersion] = useState(bundledVersion),
    [version, setVersion] = useState(""),
    [notes, setNotes] = useState(""),
    [progress, setProgress] = useState<number | null>(null),
    [error, setError] = useState(""),
    [dismissed, setDismissed] = useState(false);
  const update = useRef<Update | null>(null),
    download = useRef(""),
    working = useRef(false),
    mounted = useRef(true),
    hasChecked = useRef(false);
  const [platform, setPlatform] = useState("");
  const [installer, setInstaller] = useState("");
  const mobile = platform === "android",
    linux = platform === "linux";
  async function openDownloads() {
    try {
      if (nativeApp()) await openUrl(downloads);
      else window.open(downloads, "_blank", "noopener,noreferrer");
    } catch (e) {
      setError(String(e));
    }
  }
  async function checkUpdates() {
    if (working.current || status === "restart") return;
    hasChecked.current = true;
    if (!nativeApp()) {
      setStatus("browser");
      return;
    }
    working.current = true;
    setStatus("checking");
    setError("");
    try {
      const current = await getVersion();
      setCurrentVersion(current);
      await update.current?.close();
      update.current = null;
      download.current = "";
      setInstaller("");
      const info = await invoke<{
        platform: string;
        arch: string;
        release: {
          tag_name: string;
          body?: string;
          draft?: boolean;
          prerelease?: boolean;
          appimage_signed?: boolean;
          assets: { name: string; browser_download_url: string }[];
        };
      }>("check_release");
      setPlatform(info.platform);
      const release = info.release;
      if (
        !/^v?\d+\.\d+\.\d+$/.test(release.tag_name) ||
        !Array.isArray(release.assets) ||
        release.draft ||
        release.prerelease
      )
        throw new Error(
          "The update metadata is invalid. Open Downloads to update manually.",
        );
      if (!newerVersion(release.tag_name, current)) {
        setStatus("current");
        return;
      }
      if (!["android", "linux"].includes(info.platform))
        throw new Error(
          "Updates are available for Android and Linux. Open Downloads for available installers.",
        );
      if (
        (info.platform === "linux" && info.arch !== "x86_64") ||
        (info.platform === "android" && info.arch !== "aarch64")
      )
        throw new Error(
          "No update installer is available for this device architecture.",
        );
      const bundle =
        info.platform === "linux"
          ? await getBundleType().catch(() => "unknown")
          : "apk";
      const name =
        info.platform === "android"
          ? "badminton-ledger-android-arm64.apk"
          : bundle === "deb"
            ? "badminton-ledger-linux-amd64.deb"
            : "badminton-ledger-linux-x86_64.AppImage";
      const asset = release.assets.find((a) => a.name === name);
      if (!asset)
        throw new Error(
          "The update installer is not ready yet. Open Downloads or try again later.",
        );
      const url = trustedDownload(asset.browser_download_url);
      if (
        new URL(url).pathname !==
        `/khalids01/badmintion-ledger/releases/download/${release.tag_name}/${name}`
      )
        throw new Error(
          "The update download address does not match this release.",
        );
      download.current = url;
      setVersion(release.tag_name.replace(/^v/, ""));
      setNotes(release.body || "");
      if (bundle === "appimage" && release.appimage_signed) {
        const candidate = await check({ timeout: 15000 });
        if (
          !candidate ||
          candidate.version !== release.tag_name.replace(/^v/, "")
        )
          throw new Error(
            "The signed update is not ready yet. Open Downloads or try again later.",
          );
        update.current = candidate;
        setInstaller("signed");
      } else
        setInstaller(
          info.platform === "android"
            ? "apk"
            : bundle === "deb"
              ? "deb"
              : "appimage",
        );
      setDismissed(false);
      setStatus("available");
    } catch (e) {
      if (mounted.current) {
        const detail = e instanceof Error ? e.message : String(e);
        setError(detail);
        setStatus("error");
      }
    } finally {
      working.current = false;
    }
  }
  async function install() {
    if (working.current) return;
    if (status === "restart") {
      try {
        await relaunch();
      } catch (e) {
        setError(
          "The update is installed. Please close and reopen the app. " +
            String(e),
        );
      }
      return;
    }
    if (status !== "available") return;
    working.current = true;
    setError("");
    try {
      if (installer !== "signed") {
        await openUrl(trustedDownload(download.current));
        return;
      }
      if (!update.current) throw new Error("Check for updates again.");
      setStatus("installing");
      setProgress(null);
      let received = 0,
        total = 0;
      await update.current.downloadAndInstall(
        (event) => {
          if (event.event === "Started") total = event.data.contentLength || 0;
          if (event.event === "Progress") {
            received += event.data.chunkLength;
            setProgress(
              total
                ? Math.min(100, Math.round((received / total) * 100))
                : null,
            );
          }
        },
        { timeout: 600000 },
      );
      setStatus("restart");
      try {
        await relaunch();
      } catch {
        setError(
          "Installed successfully. Close and reopen the app to finish updating.",
        );
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setStatus("error");
    } finally {
      working.current = false;
    }
  }
  useEffect(() => {
    mounted.current = true;
    const timer = setTimeout(() => {
      if (!hasChecked.current) void checkUpdates();
    }, 1500);
    return () => {
      mounted.current = false;
      clearTimeout(timer);
    };
  }, []);
  return (
    <UpdatesContext.Provider
      value={{
        status,
        currentVersion,
        version,
        notes,
        progress,
        error,
        checkUpdates,
        install,
        dismiss: () => setDismissed(true),
        dismissed,
        mobile,
        linux,
        installer,
        openDownloads,
      }}
    >
      {children}
      <UpdateBanner />
    </UpdatesContext.Provider>
  );
}
export function UpdateControl() {
  useLanguage();
  const state = useContext(UpdatesContext);
  if (!state) return null;
  const busy = state.status === "checking" || state.status === "installing";
  return (
    <section className="update-control" aria-label={t("Application updates")}>
      <div className="update-heading">
        <div>
          <strong>{t("Application updates")}</strong>
          <small>
            {t("Version")} {state.currentVersion}
          </small>
        </div>
        <ArrowUpCircle size={20} />
      </div>
      <p role="status">
        {state.status === "checking"
          ? t("Checking for updates…")
          : state.status === "current"
            ? t("You’re up to date.")
            : state.status === "available"
              ? t("Version {version} is available.", { version: state.version })
              : state.status === "installing"
                ? t("Downloading update") +
                  (state.progress !== null ? " · " + state.progress + "%" : "…")
                : state.status === "restart"
                  ? t("Update installed. Restart to finish.")
                  : state.status === "browser"
                    ? t(
                        "Updates are installed through the desktop or Android app.",
                      )
                    : state.status === "error"
                      ? t("Could not complete the update.")
                      : t("Checks automatically when you open the app.")}
      </p>
      {state.notes &&
        ["available", "installing", "restart"].includes(state.status) && (
          <details className="release-notes">
            <summary>{t("What’s new")}</summary>
            <p>{state.notes}</p>
          </details>
        )}
      {state.error && <p className="update-error">{state.error}</p>}
      {state.status === "installing" && (
        <progress max={100} value={state.progress ?? undefined} />
      )}
      <div className="update-actions">
        {(state.status === "available" || state.status === "restart") && (
          <button
            type="button"
            className="button primary"
            onClick={() => void state.install()}
          >
            <Download size={15} />
            {state.status === "restart"
              ? t("Restart now")
              : state.installer === "signed"
                ? t("Install & restart")
                : state.mobile
                  ? t("Download APK")
                  : state.installer === "deb"
                    ? t("Download DEB")
                    : t("Download AppImage")}
          </button>
        )}
        <button
          type="button"
          className="button secondary"
          disabled={busy || state.status === "restart"}
          onClick={() => void state.checkUpdates()}
        >
          <RefreshCw size={15} className={busy ? "spin" : ""} />
          {busy ? t("Please wait…") : t("Check for updates")}
        </button>
      </div>
      {["error", "browser"].includes(state.status) && (
        <button
          className="button secondary"
          onClick={() => void state.openDownloads()}
        >
          <Download size={15} />
          {t("Open Downloads")}
        </button>
      )}
      {state.linux &&
        state.installer !== "signed" &&
        state.status === "available" && (
          <small>
            {t(
              state.installer === "deb"
                ? "Install the downloaded DEB using your system installer, then reopen the app. Your ledger stays synced."
                : "Download the AppImage, make it executable, and open it to use the new version. Your ledger stays synced.",
            )}
          </small>
        )}
      {state.mobile && state.status === "available" && (
        <small>
          {t(
            "Download the APK, open it, and confirm installation in Android. Then reopen the app.",
          )}
        </small>
      )}
    </section>
  );
}
function UpdateBanner() {
  useLanguage();
  const state = useContext(UpdatesContext);
  if (
    !state ||
    state.dismissed ||
    !["available", "installing", "restart"].includes(state.status)
  )
    return null;
  return (
    <aside className="update-banner" role="status">
      <span className="update-banner-icon">
        {state.status === "restart" ? (
          <CheckCircle2 size={23} />
        ) : (
          <ArrowUpCircle size={23} />
        )}
      </span>
      <div>
        <strong>
          {state.status === "restart"
            ? t("Your update is ready")
            : state.status === "installing"
              ? t("Updating your ledger…")
              : t("A new version is available")}
        </strong>
        <p>
          {state.status === "installing"
            ? state.progress !== null
              ? t("{count}% downloaded", { count: state.progress })
              : t("Downloading securely…")
            : "Sports Club Ledger " + state.version}
        </p>
      </div>
      <button
        type="button"
        className="button primary"
        disabled={state.status === "installing"}
        onClick={() => void state.install()}
      >
        {state.status === "restart"
          ? t("Restart")
          : state.installer === "signed"
            ? t("Update")
            : t("Download")}
        <Download size={15} />
      </button>
      {state.status === "available" && (
        <button
          type="button"
          className="icon-button"
          aria-label={t("Remind me later")}
          onClick={state.dismiss}
        >
          <X size={17} />
        </button>
      )}
      {state.error && (
        <span className="update-error">
          <AlertCircle size={15} />
          {state.error}
        </span>
      )}
    </aside>
  );
}
