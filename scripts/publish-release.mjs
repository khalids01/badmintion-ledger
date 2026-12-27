import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
const version = JSON.parse(fs.readFileSync("package.json", "utf8")).version;
const tag = `v${version}`;
if (process.env.GITHUB_REF_NAME !== tag)
  throw new Error("Release tag and app version do not match.");
const repo = process.env.GITHUB_REPOSITORY;
if (repo !== "khalids01/badmintion-ledger")
  throw new Error("Unexpected release repository.");
const root = "release-assets";
const expected = [
  "badminton-ledger-android-arm64.apk",
  "badminton-ledger-linux-amd64.deb",
  "badminton-ledger-linux-x86_64.AppImage",
];
for (const name of expected) {
  if (!fs.statSync(path.join(root, name)).size)
    throw new Error("Empty release artifact: " + name);
}
const notes = fs.readFileSync("RELEASE_NOTES.md", "utf8").trim();
const signaturePath = path.join(
  root,
  "badminton-ledger-linux-x86_64.AppImage.sig",
);
const signed =
  fs.existsSync(signaturePath) && fs.readFileSync(signaturePath, "utf8").trim();
const downloadBase = `https://github.com/${repo}/releases/download/${tag}/`;
fs.writeFileSync(
  path.join(root, "update.json"),
  JSON.stringify({
    tag_name: tag,
    body: notes,
    appimage_signed: !!signed,
    assets: expected.map((name) => ({
      name,
      browser_download_url: downloadBase + name,
    })),
  }),
);
if (signed)
  fs.writeFileSync(
    path.join(root, "latest.json"),
    JSON.stringify({
      version,
      notes,
      pub_date: new Date().toISOString(),
      platforms: {
        "linux-x86_64": {
          signature: signed,
          url: downloadBase + "badminton-ledger-linux-x86_64.AppImage",
        },
      },
    }),
  );
const names = [
  ...expected,
  "update.json",
  ...(signed
    ? ["badminton-ledger-linux-x86_64.AppImage.sig", "latest.json"]
    : []),
];
fs.writeFileSync(
  path.join(root, "SHA256SUMS.txt"),
  names
    .map(
      (name) =>
        crypto
          .createHash("sha256")
          .update(fs.readFileSync(path.join(root, name)))
          .digest("hex") +
        "  " +
        name,
    )
    .join("\n") + "\n",
);
names.push("SHA256SUMS.txt");
const headers = {
  Authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
  Accept: "application/vnd.github+json",
  "X-GitHub-Api-Version": "2022-11-28",
};
async function api(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: { ...headers, ...options.headers },
  });
  if (!response.ok)
    throw new Error(
      `GitHub release request failed (${response.status}): ${await response.text()}`,
    );
  return response.status === 204 ? null : response.json();
}
const base = `https://api.github.com/repos/${repo}`;
const releases = await api(`${base}/releases?per_page=100`);
let release = releases.find((r) => r.tag_name === tag);
if (release && !release.draft)
  throw new Error(
    "This version is already published. Bump the app version for a new release.",
  );
if (!release)
  release = await api(`${base}/releases`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      tag_name: tag,
      name: `Sports Club Ledger ${version}`,
      body: notes,
      draft: true,
      prerelease: false,
    }),
  });
for (const name of names) {
  const previous = release.assets?.find((a) => a.name === name);
  if (previous)
    await api(`${base}/releases/assets/${previous.id}`, { method: "DELETE" });
  await api(
    `https://uploads.github.com/repos/${repo}/releases/${release.id}/assets?name=${encodeURIComponent(name)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream" },
      body: fs.readFileSync(path.join(root, name)),
    },
  );
}
await api(`${base}/releases/${release.id}`, {
  method: "PATCH",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ draft: false, make_latest: "true" }),
});
console.log(`Published https://github.com/${repo}/releases/tag/${tag}`);
