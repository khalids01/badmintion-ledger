import { useEffect, useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import { DayPicker } from "react-day-picker";
import { bn, enGB } from "date-fns/locale";
import { format, isValid, parseISO } from "date-fns";
import { CalendarDays } from "lucide-react";
import { Input } from "./input";
import { getLanguage, t } from "../../lib/i18n";
import "react-day-picker/style.css";
export function validDate(value: string) {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    isValid(parseISO(value)) &&
    format(parseISO(value), "yyyy-MM-dd") === value
  );
}
export function DatePicker({
  value,
  onValueChange,
  label,
  min,
  disabled,
  onBlur,
}: {
  value: string;
  onValueChange: (value: string) => void;
  label: string;
  min?: string;
  disabled?: boolean;
  onBlur?: () => void;
}) {
  const [open, setOpen] = useState(false),
    [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return (
    <div className="ui-date-picker">
      <Input
        aria-label={label}
        placeholder="YYYY-MM-DD"
        value={draft}
        maxLength={10}
        disabled={disabled}
        onChange={(event) => {
          setDraft(event.target.value);
          if (!event.target.value || validDate(event.target.value))
            onValueChange(event.target.value);
        }}
        onBlur={() => {
          if (draft && !validDate(draft)) setDraft(value);
          onBlur?.();
        }}
      />
      <Popover.Root open={open} onOpenChange={setOpen}>
        <Popover.Trigger asChild>
          <button
            type="button"
            className="ui-date-button"
            aria-label={t("Open calendar: {label}", { label })}
            disabled={disabled}
          >
            <CalendarDays size={17} />
          </button>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content
            className="ui-calendar-popover"
            sideOffset={6}
            collisionPadding={10}
            align="end"
          >
            <DayPicker
              mode="single"
              selected={validDate(value) ? parseISO(value) : undefined}
              defaultMonth={validDate(value) ? parseISO(value) : undefined}
              disabled={
                min && validDate(min) ? { before: parseISO(min) } : undefined
              }
              locale={getLanguage() === "bn" ? bn : enGB}
              onSelect={(day) => {
                onValueChange(day ? format(day, "yyyy-MM-dd") : "");
                setOpen(false);
              }}
            />
            <button
              className="text-button"
              type="button"
              onClick={() => {
                onValueChange("");
                setOpen(false);
              }}
            >
              {t("Clear date")}
            </button>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </div>
  );
}
