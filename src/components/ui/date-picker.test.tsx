// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, expect, it, vi } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DatePicker } from "./date-picker";
afterEach(cleanup);
it("supports keyboard ISO dates and rejects impossible calendar dates", async () => {
  const change = vi.fn(),
    u = userEvent.setup();
  render(<DatePicker label="Date" value="" onValueChange={change} />);
  await u.type(screen.getByLabelText("Date"), "2026-02-31");
  await u.tab();
  expect(change).not.toHaveBeenCalled();
  expect(screen.getByLabelText("Date")).toHaveValue("");
  await u.type(screen.getByLabelText("Date"), "2026-02-28");
  expect(change).toHaveBeenLastCalledWith("2026-02-28");
});
it("opens a calendar popup and can clear the selected date", async () => {
  const change = vi.fn(),
    u = userEvent.setup();
  render(<DatePicker label="Date" value="2026-12-06" onValueChange={change} />);
  await u.click(screen.getByLabelText("Open calendar: Date"));
  expect(screen.getByRole("grid")).toBeTruthy();
  await u.click(screen.getByRole("button", { name: "Clear date" }));
  expect(change).toHaveBeenCalledWith("");
});
