// @vitest-environment jsdom
import { afterEach, beforeEach, it, expect, vi } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
const native = vi.hoisted(() => ({
  isTauri: vi.fn(() => true),
  invoke: vi.fn(),
  getVersion: vi.fn(async () => "1.10.0"),
  getBundleType: vi.fn(async () => "deb"),
  check: vi.fn(),
  relaunch: vi.fn(async () => {}),
  openUrl: vi.fn(async () => {}),
}));
vi.mock("@tauri-apps/api/core", () => ({
  isTauri: native.isTauri,
  invoke: native.invoke,
}));
vi.mock("@tauri-apps/api/app", () => ({
  getVersion: native.getVersion,
  getBundleType: native.getBundleType,
}));
vi.mock("@tauri-apps/plugin-updater", () => ({ check: native.check }));
vi.mock("@tauri-apps/plugin-process", () => ({ relaunch: native.relaunch }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: native.openUrl }));
import {
  UpdateProvider,
  UpdateControl,
  newerVersion,
  trustedDownload,
} from "./updates";
const names = [
  "badminton-ledger-android-arm64.apk",
  "badminton-ledger-linux-amd64.deb",
  "badminton-ledger-linux-x86_64.AppImage",
];
function result(platform = "linux", signed = false, version = "v1.11.1") {
  return {
    platform,
    arch: platform === "android" ? "aarch64" : "x86_64",
    release: {
      tag_name: version,
      appimage_signed: signed,
      assets: names.map((name) => ({
        name,
        browser_download_url: `https://github.com/khalids01/badmintion-ledger/releases/download/${version}/${name}`,
      })),
    },
  };
}
const mount = () =>
  render(
    <UpdateProvider>
      <UpdateControl />
    </UpdateProvider>,
  );
beforeEach(() => {
  native.isTauri.mockReturnValue(true);
  native.invoke.mockResolvedValue(result());
  native.getVersion.mockResolvedValue("1.10.0");
  native.getBundleType.mockResolvedValue("deb");
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});
it("checks through native HTTPS and selects the DEB for a Debian installation", async () => {
  const browserFetch = vi.fn();
  vi.stubGlobal("fetch", browserFetch);
  const u = userEvent.setup();
  mount();
  await u.click(screen.getByText("Check for updates"));
  await u.click(await screen.findByText("Download DEB"));
  expect(native.invoke).toHaveBeenCalledWith("check_release");
  expect(browserFetch).not.toHaveBeenCalled();
  expect(native.openUrl).toHaveBeenCalledWith(
    expect.stringContaining("badminton-ledger-linux-amd64.deb"),
  );
  expect(native.check).not.toHaveBeenCalled();
});
it("detects Android natively even with a desktop user agent", async () => {
  native.invoke.mockResolvedValue(result("android"));
  const u = userEvent.setup();
  mount();
  await u.click(screen.getByText("Check for updates"));
  await u.click(await screen.findByText("Download APK"));
  expect(native.openUrl).toHaveBeenCalledWith(
    expect.stringContaining("android-arm64.apk"),
  );
  expect(native.relaunch).not.toHaveBeenCalled();
});
it("does not report rate limits or 404 errors as up to date and provides manual downloads", async () => {
  native.invoke.mockRejectedValue(
    "GitHub is limiting update checks on this network.",
  );
  const u = userEvent.setup();
  mount();
  await u.click(screen.getByText("Check for updates"));
  expect(await screen.findByText(/GitHub is limiting/)).toBeTruthy();
  expect(screen.queryByText("You’re up to date.")).toBeNull();
  await u.click(screen.getByText("Open Downloads"));
  expect(native.openUrl).toHaveBeenCalledWith(
    "https://github.com/khalids01/badmintion-ledger/releases/latest",
  );
});
it("installs and restarts signed AppImage updates", async () => {
  native.invoke.mockResolvedValue(result("linux", true));
  native.getBundleType.mockResolvedValue("appimage");
  const install = vi.fn(async () => {});
  native.check.mockResolvedValue({
    version: "1.11.1",
    close: vi.fn(),
    downloadAndInstall: install,
  });
  const u = userEvent.setup();
  mount();
  await u.click(screen.getByText("Check for updates"));
  await u.click(await screen.findByText("Install & restart"));
  expect(install).toHaveBeenCalledOnce();
  expect(native.relaunch).toHaveBeenCalledOnce();
});
it("never restarts if update signature verification or installation fails", async () => {
  native.invoke.mockResolvedValue(result("linux", true));
  native.getBundleType.mockResolvedValue("appimage");
  native.check.mockResolvedValue({
    version: "1.11.1",
    close: vi.fn(),
    downloadAndInstall: vi.fn(async () => {
      throw new Error("Signature verification failed");
    }),
  });
  const u = userEvent.setup();
  mount();
  await u.click(screen.getByText("Check for updates"));
  await u.click(await screen.findByText("Install & restart"));
  expect(await screen.findByText("Signature verification failed")).toBeTruthy();
  expect(native.relaunch).not.toHaveBeenCalled();
});
it("does not mistake unsigned AppImage downloads for automatic installation", async () => {
  native.getBundleType.mockResolvedValue("appimage");
  const u = userEvent.setup();
  mount();
  await u.click(screen.getByText("Check for updates"));
  expect(await screen.findByText("Download AppImage")).toBeTruthy();
  expect(screen.queryByText("Install & restart")).toBeNull();
});
it("reports current only after validating the published version", async () => {
  native.invoke.mockResolvedValue(result("linux", false, "v1.10.0"));
  const u = userEvent.setup();
  mount();
  await u.click(screen.getByText("Check for updates"));
  expect(await screen.findByText("You’re up to date.")).toBeTruthy();
});
it("rejects installer URLs from another repository or version", async () => {
  const metadata = result();
  metadata.release.assets[1].browser_download_url =
    "https://github.com/khalids01/badmintion-ledger/releases/download/v0.1.0/badminton-ledger-linux-amd64.deb";
  native.invoke.mockResolvedValue(metadata);
  const u = userEvent.setup();
  mount();
  await u.click(screen.getByText("Check for updates"));
  expect(await screen.findByText(/does not match this release/)).toBeTruthy();
  expect(native.openUrl).not.toHaveBeenCalled();
});
it("retains a manual download path in a browser", async () => {
  native.isTauri.mockReturnValue(false);
  const u = userEvent.setup();
  mount();
  await u.click(screen.getByText("Check for updates"));
  expect(await screen.findByText("Open Downloads")).toBeTruthy();
  expect(native.invoke).not.toHaveBeenCalled();
});
it("compares numeric versions and rejects untrusted downloads", () => {
  expect(newerVersion("v1.11.1", "1.10.0")).toBe(true);
  expect(newerVersion("bad", "1.10.0")).toBe(false);
  expect(() => trustedDownload("https://evil.com/a.apk")).toThrow();
});
