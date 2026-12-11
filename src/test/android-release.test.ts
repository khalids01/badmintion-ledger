import { afterEach, expect, it } from "vitest";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  existsSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
const temporary: string[] = [];
afterEach(() => {
  for (const path of temporary.splice(0))
    rmSync(path, { recursive: true, force: true });
});
function publish({
  empty = false,
  mode = "success",
  missingLinux = false,
  signed = false,
} = {}) {
  const root = mkdtempSync(join(tmpdir(), "android-release-"));
  temporary.push(root);
  mkdirSync(join(root, "release-assets"));
  writeFileSync(
    join(root, "package.json"),
    JSON.stringify({ version: "1.9.1" }),
  );
  writeFileSync(join(root, "RELEASE_NOTES.md"), "Android-only release.");
  writeFileSync(
    join(root, "release-assets/badminton-ledger-android-arm64.apk"),
    empty ? "" : "signed-apk-fixture",
  );
  if (!missingLinux) {
    writeFileSync(
      join(root, "release-assets/badminton-ledger-linux-amd64.deb"),
      "deb-fixture",
    );
    writeFileSync(
      join(root, "release-assets/badminton-ledger-linux-x86_64.AppImage"),
      "appimage-fixture",
    );
  }
  if (signed)
    writeFileSync(
      join(root, "release-assets/badminton-ledger-linux-x86_64.AppImage.sig"),
      "signature-fixture",
    );
  const calls = join(root, "calls.jsonl"),
    mock = join(root, "mock-github.mjs");
  writeFileSync(
    mock,
    `
    import fs from 'node:fs';
    globalThis.fetch=async(url,options={})=>{
      fs.appendFileSync(process.env.TEST_CALLS,JSON.stringify({url,method:options.method||'GET',body:typeof options.body==='string'?JSON.parse(options.body):null})+'\\n');
      if(url.includes('uploads.github.com')&&process.env.TEST_MODE==='upload-failure')return new Response('Upload failed',{status:502});
      if(url.includes('/releases?'))return Response.json(process.env.TEST_MODE==='published'?[{id:1,tag_name:'v1.9.1',draft:false}]:[]);
      if(options.method==='POST'&&url.endsWith('/releases'))return Response.json({id:1,assets:[],draft:true});
      return Response.json({});
    };
  `,
  );
  const result = spawnSync(
    process.execPath,
    ["--import", mock, resolve("scripts/publish-release.mjs")],
    {
      cwd: root,
      encoding: "utf8",
      env: {
        ...process.env,
        GITHUB_REF_NAME: "v1.9.1",
        GITHUB_REPOSITORY: "khalids01/badmintion-ledger",
        GITHUB_TOKEN: "test-only-token",
        TEST_CALLS: calls,
        TEST_MODE: mode,
      },
    },
  );
  const requests = existsSync(calls)
    ? readFileSync(calls, "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line))
    : [];
  return { root, result, requests };
}
it("publishes Android and both Linux installers without Mac artifacts or an updater manifest", () => {
  const { root, result, requests } = publish();
  expect(result.status, result.stderr).toBe(0);
  const uploads = requests.filter((request) =>
    request.url.includes("uploads.github.com"),
  );
  expect(
    uploads.map((request) => new URL(request.url).searchParams.get("name")),
  ).toEqual([
    "badminton-ledger-android-arm64.apk",
    "badminton-ledger-linux-amd64.deb",
    "badminton-ledger-linux-x86_64.AppImage",
    "update.json",
    "SHA256SUMS.txt",
  ]);
  expect(
    readFileSync(join(root, "release-assets/SHA256SUMS.txt"), "utf8"),
  ).toBe(
    [
      ["badminton-ledger-android-arm64.apk", "signed-apk-fixture"],
      ["badminton-ledger-linux-amd64.deb", "deb-fixture"],
      ["badminton-ledger-linux-x86_64.AppImage", "appimage-fixture"],
      [
        "update.json",
        readFileSync(join(root, "release-assets/update.json"), "utf8"),
      ],
    ]
      .map(
        ([name, contents]) =>
          createHash("sha256").update(contents).digest("hex") +
          "  " +
          name +
          "\n",
      )
      .join(""),
  );
  expect(existsSync(join(root, "release-assets/latest.json"))).toBe(false);
  expect(requests.at(-1).body).toEqual({ draft: false, make_latest: "true" });
});
it("rejects an empty APK before creating a GitHub release", () => {
  const { result, requests } = publish({ empty: true });
  expect(result.status).not.toBe(0);
  expect(result.stderr).toContain("Empty release artifact");
  expect(requests).toHaveLength(0);
});
it("leaves the release unpublished if an upload fails", () => {
  const { result, requests } = publish({ mode: "upload-failure" });
  expect(result.status).not.toBe(0);
  expect(
    requests.some(
      (request) => request.method === "PATCH" && request.body?.draft === false,
    ),
  ).toBe(false);
});
it("refuses to replace an already published immutable version", () => {
  const { result, requests } = publish({ mode: "published" });
  expect(result.status).not.toBe(0);
  expect(result.stderr).toContain("already published");
  expect(requests).toHaveLength(1);
});

it("does not publish a partial release when Linux installers are missing", () => {
  const { result, requests } = publish({ missingLinux: true });
  expect(result.status).not.toBe(0);
  expect(requests).toHaveLength(0);
});

it("publishes static update metadata and a signed Linux updater manifest when a signature is available", () => {
  const { root, result } = publish({ signed: true });
  expect(result.status, result.stderr).toBe(0);
  const manifest = JSON.parse(
    readFileSync(join(root, "release-assets/update.json"), "utf8"),
  );
  expect(manifest.appimage_signed).toBe(true);
  const updater = JSON.parse(
    readFileSync(join(root, "release-assets/latest.json"), "utf8"),
  );
  expect(updater.platforms["linux-x86_64"].signature).toBe("signature-fixture");
  expect(updater.platforms["linux-x86_64"].url).toContain(
    "/v1.9.1/badminton-ledger-linux-x86_64.AppImage",
  );
});
