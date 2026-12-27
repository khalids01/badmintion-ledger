// @vitest-environment jsdom
import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { render, screen, cleanup, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Ledger } from "./lib/types";
import { calculate } from "./lib/accounting";
import { demo } from "./test/ledger-fixture";
const store = vi.hoisted(() => ({
  ledger: {} as Record<string, Ledger>,
  clubs: [] as { id: string; name: string }[],
}));
vi.mock("./lib/appwrite", () => ({
  account: { deleteSession: async () => {} },
  currentSession: async () => ({ user: { id: "demo", email: "admin@example.com" } }),
  listClubs: async () => store.clubs,
  createClub: async (_user: string, name: string, ledger: Ledger) => {
    const club = { id: "new-club", name };
    store.clubs = [...store.clubs, club];
    store.ledger[club.id] = ledger;
    return club;
  },
  readLedger: async (club: string) => structuredClone(store.ledger[club]),
  changeLedger: async (club: string, user: string, apply: (ledger: Ledger, userId: string) => void) => {
    const ledger = structuredClone(store.ledger[club]);
    apply(ledger, user);
    store.ledger[club] = ledger;
    return ledger;
  },
}));
vi.mock("./components/ledger-chart", () => ({
  default: () => <div>Monthly chart</div>,
}));
import App from "./App";
import { setLanguage } from "./lib/i18n";
async function mount() {
  const result = render(
    <QueryClientProvider client={new QueryClient()}>
      <App />
    </QueryClientProvider>,
  );
  await screen.findAllByText("Money the club has");
  return result;
}
afterEach(() => {
  cleanup();
  setLanguage("en");
  localStorage.clear();
});
async function openAdd(u: ReturnType<typeof userEvent.setup>) {
  await u.click(screen.getAllByRole("button", { name: "Add" })[0]);
}
async function openAddOnSheet(
  u: ReturnType<typeof userEvent.setup>,
  name: RegExp | string,
) {
  await openAdd(u);
  const dialog = screen.getByRole("dialog");
  await u.click(within(dialog).getByRole("button", { name }));
}
beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  store.ledger = { club: structuredClone(demo) };
  store.clubs = [{ id: "club", name: "Saturday Badminton" }];
});
describe("ledger workflows", () => {
  it("loads the saved ledger without a sample mode", async () => {
    await mount();
    expect(screen.queryByText(/Interactive preview/)).toBeNull();
    expect(screen.getByText("Money the club has")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: /Money the club has/ }).textContent,
    ).toContain("৳7,400");
  });
  it("shows club money first and keeps reports available", async () => {
    const u = userEvent.setup();
    await mount();
    expect(screen.getByText("Money the club has")).toBeTruthy();
    await u.click(screen.getAllByText("Reports", { exact: true })[0]);
    expect(screen.getByText(/Weekly cash received and spent/)).toBeTruthy();
    const selector = screen.getByLabelText("Chart weeks") as HTMLSelectElement;
    expect(selector.value).toBe("2");
    await u.selectOptions(selector, "4");
    expect(selector.value).toBe("4");
    expect(screen.getByText("Monthly income versus expenses")).toBeTruthy();
  });
  it("creates and edits a member", async () => {
    const u = userEvent.setup();
    await mount();
    await u.click(screen.getAllByText("Members", { exact: true })[0]);
    await u.click(screen.getByText("Add member"));
    const dialog = screen.getByRole("dialog");
    await u.type(within(dialog).getByLabelText("Full name"), "Test Player");
    await u.click(within(dialog).getByText("Save member"));
    await screen.findByRole("heading", { name: "Entry created" });
    await u.click(screen.getByLabelText("Close"));
    await u.click(screen.getByRole("button", { name: /Test Player/ }));
    await u.click(screen.getByLabelText("Edit Test Player"));
    await u.clear(screen.getByLabelText("Full name"));
    await u.type(screen.getByLabelText("Full name"), "Updated Player");
    await u.click(screen.getByText("Save member"));
    expect(screen.getByText("Updated Player")).toBeTruthy();
  });
  it("saves a contribution and updates funds", async () => {
    const u = userEvent.setup();
    await mount();
    await openAddOnSheet(u, /^Collect money/);
    await u.type(screen.getByLabelText("Amount (BDT)"), "500");
    await u.selectOptions(screen.getByLabelText("Member"), "m0");
    await u.type(screen.getByLabelText("Description"), "Test contribution");
    await u.click(screen.getByText("Save transaction"));
    await screen.findByRole("heading", { name: "Entry created" });
    await u.click(screen.getByLabelText("Close"));
    expect(
      screen.getByRole("button", { name: /Money the club has/ }).textContent,
    ).toContain("৳7,900");
    await u.click(screen.getAllByText("Transactions", { exact: true })[0]);
    expect(screen.getByText("Test contribution")).toBeTruthy();
  });
  it("assigns custom dues to a selected member", async () => {
    const u = userEvent.setup();
    await mount();
    await openAddOnSheet(u, /^Assign dues/);
    await u.type(screen.getByLabelText("Title"), "Membership fee");
    await u.type(screen.getByLabelText("Default amount (BDT)"), "500");
    await u.click(screen.getByLabelText("Fahim Rahman"));
    await u.type(
      screen.getByLabelText("Custom amount for Fahim Rahman"),
      "700",
    );
    await u.click(screen.getByText("Assign dues to 1 members"));
    await screen.findByRole("heading", { name: "Entry created" });
    await u.click(screen.getByLabelText("Close"));
    expect(calculate(store.ledger.club).members["m2"].assigned).toBe(270000);
    expect(
      screen.getByRole("button", { name: /Fahim Rahman owes the club/ }).textContent,
    ).toContain("৳1,200");
  });
  it("prevents returning more than available club cash", async () => {
    const u = userEvent.setup();
    await mount();
    await openAddOnSheet(u, /^Record money returned/);
    await u.selectOptions(screen.getByLabelText("Member receiving money"), "m0");
    await u.type(screen.getByLabelText("Amount (BDT)"), "100000");
    await u.click(screen.getByText("Save transaction"));
    expect(await screen.findByText(/Cash return exceeds available club cash/)).toBeTruthy();
    expect(screen.getByRole("dialog")).toBeTruthy();
  });
  it("voids a transaction with a reason", async () => {
    const u = userEvent.setup();
    await mount();
    await u.click(screen.getAllByText("Transactions", { exact: true })[0]);
    await u.click(screen.getByText("Evening court booking"));
    await u.click(screen.getByText("Archive transaction"));
    await u.type(
      screen.getByLabelText("Reason (optional)"),
      "Duplicate court entry",
    );
    await u.click(screen.getByText("Confirm archive"));
    await u.click(screen.getAllByText("Home", { exact: true })[0]);
    expect(
      screen.getByRole("button", { name: /Money the club has/ }).textContent,
    ).toContain("৳9,800");
  });
  it("exports transactions through a CSV download", async () => {
    const create = vi.fn(() => "blob:ledger-export"),
      revoke = vi.fn();
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      value: create,
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      value: revoke,
    });
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => {});
    const u = userEvent.setup();
    await mount();
    await u.click(screen.getAllByText("Transactions", { exact: true })[0]);
    await u.click(screen.getByText("CSV export"));
    expect(create).toHaveBeenCalledWith(expect.any(Blob));
    expect(click).toHaveBeenCalledOnce();
    expect(revoke).toHaveBeenCalledWith("blob:ledger-export");
    click.mockRestore();
  });
});

describe("balance explanations", () => {
  it("shows the cash breakdown without club debt", async () => {
    const u = userEvent.setup();
    await mount();
    await u.click(screen.getByRole("button", { name: /Money the club has/ }));
    expect(await screen.findByText("Cash received from members")).toBeTruthy();
    await u.click(screen.getByLabelText("Close"));
    expect(screen.queryByRole("button", { name: /Club debt/ })).toBeNull();
  });
  it("opens the member-funded purchase form from Add expense", async () => {
    const u = userEvent.setup();
    await mount();
    await openAddOnSheet(u, /^Add expense/);
    await u.selectOptions(
      screen.getByLabelText("Who paid?"),
      "member_personal",
    );
    expect(
      screen.getByText("The purchase counts toward the member’s contribution. No club cash moves."),
    ).toBeTruthy();
  });
});

describe("member payment clarity and preferences", () => {
  it("opens a member from the home outstanding list and shows the payment action", async () => {
    const u = userEvent.setup();
    await mount();
    await u.click(
      screen
        .getAllByRole("button")
        .find(
          (b) =>
            /Fahim Rahman/.test(b.textContent || "") &&
            /৳/.test(b.textContent || ""),
        )!,
    );
    const dialog = screen.getByRole("dialog");
    expect(
      within(dialog).getByText("Total paid").closest("div")?.textContent,
    ).toContain("৳1,500");
    expect(
      within(dialog).getByText("Cash given").closest("div")?.textContent,
    ).toContain("৳1,500");
    expect(
      within(dialog).getByRole("button", {
        name: /Record payment for Fahim Rahman/,
      }),
    ).toBeTruthy();
  });
  it("moves profile selection into settings without changing administrator access", async () => {
    const u = userEvent.setup();
    await mount();
    await u.click(screen.getAllByText("Members", { exact: true })[0]);
    await u.click(screen.getByText("Add member"));
    expect(screen.queryByLabelText(/This is me/)).toBeNull();
    await u.click(screen.getByLabelText("Close"));
    await u.click(screen.getByLabelText("Settings"));
    await u.selectOptions(screen.getByLabelText("My member profile"), "m1");
    expect(store.ledger.club.members.find((m) => m.id === "m0")!.is_me).toBe(false);
    expect(store.ledger.club.members.find((m) => m.id === "m1")!.is_me).toBe(true);
    await u.selectOptions(screen.getByLabelText("My member profile"), "");
    expect(store.ledger.club.members.some((m) => m.is_me)).toBe(false);
  });
  it("switches to Bangla, preserves an open form and saves the language preference", async () => {
    const u = userEvent.setup();
    await mount();
    await openAddOnSheet(u, /^Collect money/);
    await u.type(screen.getByLabelText("Amount (BDT)"), "390");
    await u.selectOptions(
      within(screen.getByRole("dialog")).getByLabelText("Language"),
      "bn",
    );
    expect(screen.getByRole("heading", { name: "ফি জমা" })).toBeTruthy();
    expect(
      (screen.getByLabelText("টাকার পরিমাণ (৳)") as HTMLInputElement).value,
    ).toBe("390");
    expect(document.documentElement.lang).toBe("bn");
    expect(localStorage.getItem("ledger-language")).toBe("bn");
    await u.click(screen.getByLabelText("বন্ধ করুন"));
    await u.click(screen.getAllByText("সদস্য", { exact: true })[0]);
    expect(screen.getByText("সক্রিয় সদস্য")).toBeTruthy();
    expect(screen.getAllByText("Shawon Ahmed").length).toBeGreaterThan(0);
    await u.selectOptions(screen.getByLabelText("ভাষা"), "en");
    expect(
      screen.getAllByText("Members", { exact: true }).length,
    ).toBeGreaterThan(0);
  });
});

describe("cash return persistence", () => {
  it("records only a cash return and preserves the original member contributions", async () => {
    const u = userEvent.setup();
    await mount();
    await openAddOnSheet(u, /^Record money returned/);
    await u.selectOptions(screen.getByLabelText("Member receiving money"), "m0");
    await u.type(screen.getByLabelText("Amount (BDT)"), "500");
    await u.click(screen.getByText("Save transaction"));
    await screen.findByRole("heading", { name: "Entry created" });
    const result = calculate(store.ledger.club);
    expect(result.funds).toBe(calculate(demo).funds - 50000);
    expect(result.members.m0.repaid).toBe(50000);
    expect(result.members.m0.credit).toBe(calculate(demo).members.m0.credit);
  });
});

describe("member navigation", () => {
  it("navigates from Members list to a dedicated detail screen with payment preselected", async () => {
    const u = userEvent.setup();
    await mount();
    await u.click(screen.getAllByText("Members", { exact: true })[0]);
    await u.click(
      screen
        .getAllByRole("button")
        .find(
          (b) =>
            (b.textContent || "").includes("Fahim Rahman") &&
            b.classList.contains("member-row"),
        )!,
    );
    const dialog = screen.getByRole("dialog");
    await u.click(
      within(dialog).getByRole("button", {
        name: /Record payment for Fahim Rahman/,
      }),
    );
    const form = screen.getByRole("dialog");
    expect(
      (within(form).getByLabelText("Member") as HTMLSelectElement).value,
    ).toBe("m2");
    expect(
      within(form).getByRole("heading", { name: "Fee payment" }),
    ).toBeTruthy();
  });
});

it("opens the spreadsheet view over the same saved ledger", async () => {
  const u = userEvent.setup();
  await mount();
  await u.click(screen.getByLabelText("Settings"));
  await u.click(screen.getByRole("button", { name: "Table view" }));
  for (const name of [
    "Players",
    "Payments",
    "Expenses",
    "Money returned",
    "Unrecorded",
  ])
    expect(screen.getByRole("tab", { name })).toBeTruthy();
  expect(screen.getByRole("table").textContent).toContain("Shawon Ahmed");
  await u.click(screen.getByRole("tab", { name: "Expenses" }));
  expect(screen.getByRole("table")).toBeTruthy();
});
it("offers Close or Add another after creation and resets the next form", async () => {
  const u = userEvent.setup();
  await mount();
  await u.click(screen.getAllByText("Members", { exact: true })[0]);
  await u.click(screen.getByText("Add member"));
  await u.type(screen.getByLabelText("Full name"), "First new player");
  await u.click(screen.getByText("Save member"));
  expect(
    await screen.findByRole("heading", { name: "Entry created" }),
  ).toBeTruthy();
  await u.click(screen.getByRole("button", { name: "Add another" }));
  expect((screen.getByLabelText("Full name") as HTMLInputElement).value).toBe(
    "",
  );
});
it("recovers an archived payment from Transactions and returns it to the active ledger", async () => {
  store.ledger.club = {
    ...demo,
    transactions: demo.transactions.map((tx) =>
      tx.id === "t1"
        ? {
            ...tx,
            description: "Recoverable payment",
            voided_at: tx.created_at,
            void_reason: "Archived for recovery",
          }
        : tx,
    ),
  };
  const u = userEvent.setup();
  await mount();
  await u.click(screen.getAllByText("Transactions", { exact: true })[0]);
  expect(screen.queryByText("Recoverable payment")).toBeNull();
  await u.click(screen.getByRole("button", { name: "Archived (1)" }));
  expect(screen.getByText("Recoverable payment")).toBeTruthy();
  await u.click(screen.getByRole("button", { name: "Restore" }));
  await u.click(screen.getByRole("button", { name: "Restore" }));
  expect(
    store.ledger.club.transactions.find((tx) => tx.id === "t1")!.voided_at,
  ).toBeNull();
  await u.click(screen.getByRole("button", { name: "Active transactions" }));
  expect(screen.getByText("Recoverable payment")).toBeTruthy();
});

it("starts from paper balances entered in Bangla and English digits", async () => {
  store.clubs = [];
  store.ledger = {};
  const u = userEvent.setup();
  render(<QueryClientProvider client={new QueryClient()}><App /></QueryClientProvider>);
  await u.type(await screen.findByLabelText("Club name"), "Friday Futsal");
  await u.click(screen.getByRole("button", { name: "Continue" }));
  await u.click(screen.getByRole("button", { name: /We already have records/ }));
  await u.type(screen.getByLabelText("Money the club has"), "২৪০০");
  const owedBy = within(screen.getByRole("group", { name: "Who owes the club?" }));
  await u.type(owedBy.getByLabelText("Name"), "Rafi");
  await u.type(owedBy.getByLabelText("Amount (BDT)"), "200");
  const owedTo = within(screen.getByRole("group", { name: "Who does the club owe?" }));
  await u.type(owedTo.getByLabelText("Name"), "Mina");
  await u.type(owedTo.getByLabelText("Amount (BDT)"), "600");
  await u.click(screen.getByRole("button", { name: "Open my ledger" }));
  expect((await screen.findByRole("button", { name: /Money the club has/ })).textContent).toContain("৳2,400");
  expect(screen.getByRole("button", { name: /Rafi owes the club/ }).textContent).toContain("৳200");
  expect(screen.getByRole("button", { name: /Club owes Mina/ }).textContent).toContain("৳600");
  expect(calculate(store.ledger["new-club"])).toMatchObject({ collected: 0, expenses: 0 });
});

it("records a payment and a new member together from Money in", async () => {
  const u = userEvent.setup();
  await mount();
  await u.click(screen.getByRole("button", { name: "Money in" }));
  await u.type(screen.getByLabelText("Amount (BDT)"), "১০০");
  await u.selectOptions(screen.getByLabelText("Who paid?"), "new");
  await u.type(screen.getByLabelText("Name", { exact: true }), "Mina");
  await u.click(screen.getByRole("button", { name: "Save" }));
  expect((await screen.findByRole("button", { name: /Money the club has.*7,500/ }))).toBeTruthy();
  expect(store.ledger.club.members.some((member) => member.name === "Mina")).toBe(true);
});

it("switches between isolated clubs without showing the previous balance", async () => {
  store.clubs.push({ id: "empty", name: "Friday Futsal" });
  store.ledger.empty = { members: [], transactions: [], dues: [], expense_categories: [] };
  const u = userEvent.setup();
  await mount();
  await u.selectOptions(screen.getByLabelText("Switch club"), "empty");
  expect(await screen.findByRole("button", { name: /Money the club has.*৳0/ })).toBeTruthy();
  expect(screen.queryByText("Evening court booking")).toBeNull();
  cleanup();
  await mount();
  expect(screen.getByRole("button", { name: /Money the club has.*৳0/ })).toBeTruthy();

});

it("splits a cost exactly without recording new cash movement", async () => {
  const u = userEvent.setup();
  await mount();
  await u.click(screen.getByRole("button", { name: "Split a cost" }));
  const dialog = within(screen.getByRole("dialog"));
  await u.type(dialog.getByLabelText("What was this for?"), "Court booking");
  await u.type(dialog.getByLabelText("Amount (BDT)"), "১০০");
  const people = dialog.getAllByRole("checkbox").slice(0, 3);
  for (const person of people) await u.click(person);
  const preview = within(dialog.getByRole("region", { name: "What each person will owe" }));
  expect(preview.getAllByRole("listitem").map((item) => item.textContent?.split(" · ")[1]))
    .toEqual(["৳33.34", "৳33.33", "৳33.33"]);
  await u.click(dialog.getByRole("button", { name: "Save split" }));
  await screen.findByText("Cost split saved");
  const ledger = store.ledger.club;
  expect(ledger.dues.filter((charge) => charge.title === "Court booking").map((charge) => charge.amount)).toEqual(["33.34", "33.33", "33.33"]);
  expect(calculate(ledger).funds).toBe(calculate(demo).funds);
});

it("reloads the active club when data changes elsewhere", async () => {
  const u = userEvent.setup();
  await mount();
  store.ledger.club.transactions = [];
  await u.click(screen.getByRole("button", { name: "Reload data" }));
  await screen.findByText("Ledger reloaded");
  expect(screen.getByRole("button", { name: /Money the club has.*৳0/ })).toBeTruthy();
});
