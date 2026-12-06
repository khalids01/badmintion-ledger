// @vitest-environment jsdom
import {afterEach,it,expect,vi} from "vitest";
import {render,screen,cleanup,within} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {MemberExport} from "./member-export";
import {demo} from "../test/ledger-fixture";
import {saveFile} from "../lib/save-file";
vi.mock("../lib/save-file",()=>({saveFile:vi.fn(async()=>"saved"),dataUrlBlob:vi.fn()}));
vi.mock("../lib/export-document",()=>({tableImage:vi.fn(),tablePdf:vi.fn(async()=>new Blob(["pdf"],{type:"application/pdf"}))}));
afterEach(()=>{cleanup();vi.clearAllMocks();});
it("defaults to a simple name and total table and supports custom fields",async()=>{
  const u=userEvent.setup();render(<MemberExport data={demo} onClose={()=>{}}/>);
  expect(within(screen.getByRole("table")).getAllByRole("columnheader").map(el=>el.textContent)).toEqual(["Name","Total paid"]);
  expect(screen.getByRole("table").textContent).toContain("৳4,600");
  await u.click(screen.getByText("Customize"));await u.click(screen.getByLabelText("Regular player"));
  expect(within(screen.getByRole("table")).getByRole("columnheader",{name:"Regular player"})).toBeTruthy();
  await u.click(screen.getByLabelText(demo.members[0].name));
  expect(within(screen.getByRole("table")).queryByText(demo.members[0].name)).toBeNull();
});
it("sends a real PDF blob to native/browser saving and reports success",async()=>{
  URL.createObjectURL=vi.fn(()=>"blob:preview");URL.revokeObjectURL=vi.fn();
  const u=userEvent.setup();render(<MemberExport data={demo} onClose={()=>{}}/>);
  await u.click(screen.getByRole("button",{name:"Download PDF"}));
  expect(await screen.findByText("File saved")).toBeTruthy();
  expect(saveFile).toHaveBeenCalledWith(expect.any(Blob),"member-payments.pdf");
});
