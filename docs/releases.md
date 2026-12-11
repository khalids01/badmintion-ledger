# Publishing Android and Linux updates

GitHub Actions builds and publishes Android ARM64 APKs and Linux x86_64 DEB/AppImage installers. The Android updater reads the latest GitHub release and downloads its APK for system-confirmed installation. Linux checks the same latest release for its AppImage and opens the download for manual installation. macOS builds and desktop updater manifests are not part of this pipeline.

## Signing setup

Keep the existing private Android signing key backed up securely. The repository Actions secret `ANDROID_SIGNING_KEY_BASE64` must contain the key stored locally in ignored `.tauri/android-signing-key-base64.txt`.

With GitHub CLI installed and authenticated, `./scripts/setup-update-secrets.sh` sets this secret without printing its contents. Never commit private signing keys or rotate the signing key for an existing installation. The public certificate remains `src-tauri/android-signing.crt`.

A Tauri updater signing key is not required by the Android workflow.

## Release

1. Update the matching versions in `package.json`, `src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json` and both lockfiles.
2. Write `RELEASE_NOTES.md` and commit the changes.
3. Push the matching tag, for example `git tag v1.9.1` then `git push origin v1.9.1`.

**Publish update release** checks the version and Android signing configuration, runs the Android and Linux checks/builds, and publishes only after the signed APK and Linux installers are verified. The release includes `badminton-ledger-android-arm64.apk`, `badminton-ledger-linux-amd64.deb`, `badminton-ledger-linux-x86_64.AppImage` and `SHA256SUMS.txt`. It does not wait for macOS jobs, require Mac artifacts or generate `latest.json`.

Version tags are immutable; bump the version for another release. Branch and pull-request builds remain available as Actions artifacts. Pull-request builds never receive signing secrets.

Android builds use the release profile with size optimization and symbols stripped. The Android-specific identifier retains its historical `.debug` suffix for compatibility; release APKs are not debuggable. CI verifies the package ID, persistent signing certificate, ARM64 native libraries and APK size before publishing.

Android projects are generated in CI. After local `tauri android init`, run `node scripts/configure-android.mjs` to install the native safe-area activity and launcher resources before building.

Linux builds run on Ubuntu 22.04 and use `tauri build --bundles deb,appimage --ci`. No new signing secret is needed for Linux. Branch and pull-request builds provide both installers as Actions artifacts. Linux and Android share the existing Supabase project and permissions.


Each release includes `update.json` for native update checks without GitHub REST API rate limits. If `TAURI_SIGNING_PRIVATE_KEY` is configured, Linux CI signs the AppImage and publishes its `.sig` plus Tauri `latest.json` for signature-verified in-place AppImage updates. Existing signing keys must be preserved; optionally configure `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` if the key is password protected. DEB installations download the DEB for system installation; Android downloads the signed APK for user-confirmed installation. No GitHub API token is shipped in clients.
