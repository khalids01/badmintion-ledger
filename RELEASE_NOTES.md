Fix update checks failing on Android and Linux when GitHub's shared API quota is exhausted. Update checks now use native HTTPS and static release metadata, with native platform/package detection and a working manual Downloads fallback. Rate limits and missing metadata are no longer reported as an offline connection or as "up to date".

Android downloads the signed APK for normal system-confirmed installation. Debian/Ubuntu installations download the DEB for the system installer. Signed AppImage installations support signature-verified in-place update and restart. Linux release builds sign AppImages when the existing updater signing secret is configured, and publish both static and signed updater manifests.

Install this version manually once if your existing updater cannot check for updates. Ledger data and Android application identity/signing remain unchanged.

Android release builds retry temporary dependency download failures, including Maven HTTP 429 responses.
