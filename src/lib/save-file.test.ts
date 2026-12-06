import { afterEach, it, expect, vi } from "vitest";
import { saveFile, dataUrlBlob } from "./save-file";
import { save } from "@tauri-apps/plugin-dialog";
import { writeFile } from "@tauri-apps/plugin-fs";
vi.mock("@tauri-apps/api/core",()=>({isTauri:()=>true}));
vi.mock("@tauri-apps/plugin-dialog",()=>({save:vi.fn()}));
vi.mock("@tauri-apps/plugin-fs",()=>({writeFile:vi.fn()}));
afterEach(()=>vi.resetAllMocks());
it("writes export bytes to the exact system-selected Android content URI",async()=>{
  vi.mocked(save).mockResolvedValue("content://documents/export.pdf");
  expect(await saveFile(new Blob(["PDF bytes"]),"payments.pdf")).toBe("saved");
  expect(writeFile).toHaveBeenCalledWith("content://documents/export.pdf",new TextEncoder().encode("PDF bytes"));
});
it("does not write a file when the user cancels",async()=>{
  vi.mocked(save).mockResolvedValue(null);
  expect(await saveFile(new Blob(["data"]),"payments.csv")).toBe("cancelled");
  expect(writeFile).not.toHaveBeenCalled();
});
it("preserves PNG bytes and mime type",async()=>{
  const blob=dataUrlBlob("data:image/png;base64,AQID");
  expect(blob.type).toBe("image/png");expect(new Uint8Array(await blob.arrayBuffer())).toEqual(new Uint8Array([1,2,3]));
});
