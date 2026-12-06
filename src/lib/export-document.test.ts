// @vitest-environment jsdom
import { afterEach,it,expect,vi } from "vitest";
import { tablePdf } from "./export-document";
import { toPng } from "html-to-image";
const pdf=vi.hoisted(()=>({addPage:vi.fn(),addImage:vi.fn(),output:vi.fn(()=>new Blob(["pdf"],{type:"application/pdf"})),internal:{pageSize:{getWidth:()=>210,getHeight:()=>297}}}));
vi.mock("html-to-image",()=>({toPng:vi.fn(async()=>"data:image/png;base64,AQID")}));
vi.mock("jspdf",()=>({jsPDF:class {constructor(){return pdf;}}}));
afterEach(()=>{document.body.replaceChildren();vi.restoreAllMocks();vi.unstubAllGlobals();vi.clearAllMocks();});
it("paginates whole rows, repeats headers and cleans up its capture clones",async()=>{
  const paper=document.createElement("div");paper.innerHTML='<h3>Member payments</h3><table><thead><tr><th>Name</th><th>Total paid</th></tr></thead><tbody>'+Array.from({length:15},(_,i)=>`<tr><td>Member ${i}</td><td>৳500</td></tr>`).join("")+'</tbody></table>';document.body.append(paper);
  vi.spyOn(HTMLElement.prototype,"getBoundingClientRect").mockImplementation(function(this:HTMLElement){return {width:500,height:this.tagName==="TR"?60:80+this.querySelectorAll("tbody tr").length*60,x:0,y:0,top:0,left:0,right:500,bottom:0,toJSON:()=>({})};});
  vi.stubGlobal("Image",class {src="";width=500;height=600;decode=async()=>{};});
  const blob=await tablePdf(paper);
  expect(blob.type).toBe("application/pdf");expect(pdf.addPage).toHaveBeenCalledTimes(1);
  expect(toPng).toHaveBeenCalledTimes(2);
  const clones=vi.mocked(toPng).mock.calls.map(([el])=>el);
  expect(clones.every(el=>el.querySelectorAll("thead th").length===2)).toBe(true);
  expect(clones.flatMap(el=>Array.from(el.querySelectorAll("tbody tr")))).toHaveLength(15);
  expect(document.body.children).toHaveLength(1);
});
