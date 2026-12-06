import { isTauri } from "@tauri-apps/api/core";
// Native dialogs grant access only to the user-selected file, not arbitrary paths.
export async function saveFile(blob:Blob,name:string) {
  if(isTauri()) {
    const [{save},{writeFile}]=await Promise.all([import("@tauri-apps/plugin-dialog"),import("@tauri-apps/plugin-fs")]);
    const path=await save({defaultPath:name,filters:[{name:name.split(".").at(-1)!.toUpperCase(),extensions:[name.split(".").at(-1)!]}]});
    if(!path) return "cancelled" as const;
    await writeFile(path,new Uint8Array(await blob.arrayBuffer()));
    return "saved" as const;
  }
  const url=URL.createObjectURL(blob),a=document.createElement("a");
  a.href=url;a.download=name;document.body.append(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),60000);
  return "downloaded" as const;
}
export function dataUrlBlob(url:string):Blob {
  const [header,encoded]=url.split(",");
  const binary=atob(encoded);const bytes=Uint8Array.from(binary,char=>char.charCodeAt(0));
  return new Blob([bytes],{type:header.match(/^data:([^;]+)/)?.[1]||"image/png"});
}
