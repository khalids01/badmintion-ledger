import { DatePicker } from "./ui/date-picker";
import { useEffect, useRef, useState } from "react";
import { Modal } from "./ui/dialog";
import { csvContent } from "../lib/accounting";
import { t } from "../lib/i18n";
import { exportColumns, memberExportRows, type ExportColumn } from "../lib/member-export";
import { isTemporaryMember } from "../lib/presentation";
import { tableImage, tablePdf } from "../lib/export-document";
import { saveFile, dataUrlBlob } from "../lib/save-file";
import type { Ledger } from "../lib/types";

export function MemberExport({ data, onClose }: {data: Ledger; onClose:()=>void}) {
  const [columns,setColumns]=useState<ExportColumn[]>(["name","total"]);
  const [members,setMembers]=useState(data.members.map(m=>m.id));
  const [from,setFrom]=useState(""),[to,setTo]=useState("");
  const [status,setStatus]=useState("");
  const [busy,setBusy]=useState(false),[error,setError]=useState("");
  const [file,setFile]=useState<{url:string; name:string; blob:Blob}|null>(null);
  const preview=useRef<HTMLDivElement>(null);
  useEffect(()=>()=>{if(file?.url.startsWith("blob:")) URL.revokeObjectURL(file.url);},[file]);
  const valid=!!columns.length && !!members.length && !(from && to && from>to);
  const rows=valid ? memberExportRows(data,{columns,members,from,to}) : [];
  async function save(format:"png"|"pdf"|"csv") {
    if(!valid || busy) return;
    setError("");setStatus("");setBusy(true);setFile(null);
    try {
      const name=`member-payments.${format}`;
      const blob=format==="csv" ? new Blob([csvContent(rows)],{type:"text/csv;charset=utf-8"})
        : format==="pdf" ? await tablePdf(preview.current!) : dataUrlBlob(await tableImage(preview.current!));
      const result=await saveFile(blob,name);
      if(result!=="cancelled") {setFile({url:URL.createObjectURL(blob),name,blob});setStatus(t(result==="saved"?"File saved":"Download ready"));}

    } catch {setError(t("Export failed. Please try again."));} finally {setBusy(false);}
  }
  return <Modal title={t("Export member payments")} onClose={onClose}><div className="form">
    <details><summary>{t("Customize")}</summary><div className="export-options">
      <fieldset className="choice-group"><legend>{t("Columns")}</legend>{(Object.keys(exportColumns) as ExportColumn[]).map(key=><label className="checkbox" key={key}><input type="checkbox" checked={columns.includes(key)} onChange={e=>setColumns(e.target.checked?[...columns,key]:columns.filter(c=>c!==key))}/>{t(exportColumns[key])}</label>)}</fieldset>
      <fieldset className="choice-group"><legend>{t("Members")}</legend><div className="chip-row">
        <button className="chip" onClick={()=>setMembers(data.members.map(m=>m.id))}>{t("Everyone")}</button>
        <button className="chip" onClick={()=>setMembers(data.members.filter(m=>!isTemporaryMember(m)).map(m=>m.id))}>{t("Regular players")}</button>
        <button className="chip" onClick={()=>setMembers(data.members.filter(isTemporaryMember).map(m=>m.id))}>{t("Temporary players")}</button>
      </div>{data.members.map(m=><label className="checkbox" key={m.id}><input type="checkbox" checked={members.includes(m.id)} onChange={e=>setMembers(e.target.checked?[...members,m.id]:members.filter(id=>id!==m.id))}/>{m.name}</label>)}</fieldset>
      <div className="form-columns"><label>{t("From date")}<DatePicker label={t("From date")} value={from} onValueChange={setFrom}/></label><label>{t("To date")}<DatePicker label={t("To date")} value={to} min={from} onValueChange={setTo}/></label></div>
      <p className="form-hint">{t("Payments use the selected period. Dues and money returned are cumulative through the end date. Unknown payment dates are excluded from date ranges.")}</p>
    </div></details>
    {!valid && <p role="alert">{t("Select at least one column and member, and a valid date range.")}</p>}
    <div className="export-scroll"><div className="export-paper" ref={preview}><h3>{t("Member payments")}</h3><p>{from || to ? `${from || "…"} — ${to || "…"}` : t("All time")}</p><table><thead><tr>{columns.map(c=><th key={c}>{t(exportColumns[c])}</th>)}</tr></thead><tbody>{rows.map((row,i)=><tr key={i}>{Object.values(row).map((v,j)=><td key={j}>{v}</td>)}</tr>)}</tbody></table></div></div>
    <div className="export-buttons">{(["png","pdf","csv"] as const).map(format=><button key={format} className="button secondary" disabled={!valid||busy} onClick={()=>void save(format)}>{t(format==="png"?"Download image":format==="pdf"?"Download PDF":"CSV export")}</button>)}</div>
    {busy && <p role="status">{t("Preparing download…")}</p>}{error && <p role="alert">{error}</p>}
    {status && <p role="status">{status}</p>}
    {file && <button className="button secondary" onClick={()=>void saveFile(file.blob,file.name).catch(()=>setError(t("Export failed. Please try again.")))}>{t("Save file")}</button>}
  </div></Modal>;
}
