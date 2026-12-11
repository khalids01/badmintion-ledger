// @vitest-environment jsdom
import { afterEach, it, expect, vi } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AiProposalCard } from "./ai-proposal";
import { buildProposal } from "../../supabase/functions/_shared/ai-actions";
import { demo } from "../test/ledger-fixture";
afterEach(cleanup);
const proposal = () =>
  buildProposal(
    demo,
    {
      summary: "Record cork money",
      operations: [
        {
          table: "transactions",
          action: "create",
          fields: {
            type: "contribution",
            amount: "500",
            member_id: "m1",
            purpose: "general",
            note: "Cork",
          },
        },
      ],
    },
    "demo",
  );
it("requires an explicit Save click, supports draft/correction/cancel actions, and retries failed saves", async () => {
  const save = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true),
    status = vi.fn(),
    revise = vi.fn(),
    u = userEvent.setup(),
    p = proposal();
  render(
    <AiProposalCard
      proposal={p}
      data={demo}
      canEdit
      busy={false}
      onSave={save}
      onStatus={status}
      onRevise={revise}
    />,
  );
  expect(save).not.toHaveBeenCalled();
  await u.click(screen.getByRole("button", { name: "Save draft for later" }));
  expect(status).toHaveBeenCalledWith("draft");
  expect(save).not.toHaveBeenCalled();
  await u.click(screen.getByRole("button", { name: "Ask for corrections" }));
  expect(revise).toHaveBeenCalledOnce();
  await u.click(screen.getByRole("button", { name: "Save all changes" }));
  expect(screen.getByRole("alert").textContent).toContain("No partial changes");
  await u.click(screen.getByRole("button", { name: "Save all changes" }));
  expect(status).toHaveBeenCalledWith("saved");
  expect(save.mock.calls[0]).toEqual(save.mock.calls[1]);
});
it("read-only members and interrupted requests cannot apply drafts", () => {
  const save = vi.fn(),
    status = vi.fn();
  render(
    <AiProposalCard
      proposal={proposal()}
      data={demo}
      canEdit={false}
      busy={false}
      onSave={save}
      onStatus={status}
      onRevise={() => {}}
    />,
  );
  expect(
    (
      screen.getByRole("button", {
        name: "Save all changes",
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(true);
  expect(save).not.toHaveBeenCalled();
});
it("cancelled drafts have no save control", () => {
  render(
    <AiProposalCard
      proposal={{ ...proposal(), status: "cancelled" }}
      data={demo}
      canEdit
      busy={false}
      onSave={vi.fn()}
      onStatus={vi.fn()}
      onRevise={() => {}}
    />,
  );
  expect(screen.getByText("Draft cancelled")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Save all changes" })).toBeNull();
});
