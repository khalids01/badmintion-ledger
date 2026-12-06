import { toPng } from "html-to-image";
export async function tableImage(element: HTMLElement) {
  await document.fonts?.ready;
  return toPng(element, { pixelRatio: 2, skipFonts: true, style: { position: "static", left: "auto", top: "auto" }, backgroundColor: getComputedStyle(element).backgroundColor });
}
export function downloadUrl(url: string, filename: string) {
  const a = document.createElement("a"); a.href = url; a.download = filename;
  document.body.append(a); a.click(); a.remove();
}
export async function tablePdf(element: HTMLElement): Promise<Blob> {
  const { jsPDF } = await import("jspdf");
  // Render separate table pages: no clipped rows, with repeated column headers.
  const rows = Array.from(element.querySelectorAll("tbody tr"));
  const pdf = new jsPDF({ unit: "mm", format: "a4", orientation: element.scrollWidth > 750 ? "landscape" : "portrait" });
  const width = pdf.internal.pageSize.getWidth() - 20, height = pdf.internal.pageSize.getHeight() - 20;
  const chunks: Element[][] = []; let current: Element[] = [], used = 0;
  const scale = width / element.getBoundingClientRect().width;
  const headerHeight = element.getBoundingClientRect().height - rows.reduce((n,r)=>n+r.getBoundingClientRect().height,0);
  for (const row of rows) {
    const h = row.getBoundingClientRect().height;
    if (current.length && (headerHeight + used + h) * scale > height) { chunks.push(current); current=[]; used=0; }
    current.push(row); used+=h;
  }
  if (current.length) chunks.push(current);
  for (const [index, chunk] of chunks.entries()) {
    const clone = element.cloneNode(true) as HTMLElement;
    clone.style.width = `${element.getBoundingClientRect().width}px`;
    clone.style.position="absolute"; clone.style.left="-10000px"; clone.style.top="0";
    const body=clone.querySelector("tbody")!; body.replaceChildren(...chunk.map(row=>row.cloneNode(true)));
    document.body.append(clone);
    try {
      const image=await tableImage(clone);
      const img = new Image(); img.src=image; await img.decode();
      if (index) pdf.addPage();
      pdf.addImage(image,"PNG",10,10,width, Math.min(height,width*img.height/img.width));
    } finally { clone.remove(); }
  }
  return pdf.output("blob");
}
