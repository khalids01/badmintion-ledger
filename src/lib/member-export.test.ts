// @vitest-environment jsdom
import { afterEach,it,expect } from "vitest";
import { memberExportRows } from "./member-export";
import { csvContent } from "./accounting";
import { demo } from "../test/ledger-fixture";
import { setLanguage } from "./i18n";
afterEach(()=>setLanguage("en"));
it("exports only the selected names and columns using the same paid total",()=>{
  expect(memberExportRows(demo,{columns:["name","total"],members:["m0"],from:"",to:""})).toEqual([{Name:"Shawon Ahmed","Total paid":"৳4,600"}]);
});
it("exports membership, unknown dates and cancellation correctly",()=>{
  const data=structuredClone(demo);data.members[0].notes="[Temporary member]";
  data.transactions=[{...demo.transactions[0],notes:"Opening ledger import 2026-11-16 · Original date unknown",transaction_date:"2026-11-16T12:00:00+06:00"}, {...demo.transactions[0],id:"void",amount:9999,voided_at:"2026-11-16"}];
  const rows=memberExportRows(data,{columns:["regular","date","total"],members:["m0"],from:"",to:""});
  expect(rows[0]["Regular player"]).toBe("No");expect(rows[0]["Last payment date"]).toBe("—");
  expect(rows[0]["Total paid"]).toBe("৳2,000");
  expect(memberExportRows(data,{columns:["total"],members:["m0"],from:"2026-11-01",to:"2026-11-30"})[0]["Total paid"]).toBe("৳0");
});
it("keeps balances cumulative while payments follow the chosen period",()=>{
  const tx=demo.transactions[0];
  const data={...demo,transactions:[{...tx,amount:500,transaction_date:"2026-10-01T12:00:00+06:00"},{...tx,id:"new",amount:200,transaction_date:"2026-11-01T12:00:00+06:00"}]};
  const rows=memberExportRows(data,{columns:["total","due"],members:["m0"],from:"2026-11-01",to:""});
  expect(rows[0]["Total paid"]).toBe("৳200");expect(rows[0]["Remaining dues"]).toBe("৳1,300");
});
it("localizes exports and escapes spreadsheet formulas",()=>{
  setLanguage("bn");const rows=memberExportRows(demo,{columns:["total"],members:["m0"],from:"",to:""});
  expect(Object.keys(rows[0])).not.toContain("Total paid");
  expect(csvContent([{Name:"=HYPERLINK(\"bad\")",Total:"৳500"}])).toContain("'=HYPERLINK");
});
