import { forwardRef } from "react";
export const Input = forwardRef<
  HTMLInputElement,
  React.ComponentProps<"input">
>(function Input({ className, ...props }, ref) {
  return (
    <input
      {...props}
      ref={ref}
      data-slot="input"
      className={`ui-input ${className || ""}`}
    />
  );
});
