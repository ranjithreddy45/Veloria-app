import type React from "react";

/**
 * A small word beside a control in a list card's toolbar ("From", "Month"):
 * above the control on a phone, before it on a laptop. Server-safe.
 */
export function ToolField({
  label,
  htmlFor,
  children,
  className,
}: {
  label: string;
  htmlFor?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={`flex min-w-0 flex-col gap-1 md:flex-row md:items-center md:gap-2 ${className ?? ""}`}>
      <label htmlFor={htmlFor} className="whitespace-nowrap text-[12px] font-semibold text-muted-foreground">
        {label}
      </label>
      {children}
    </div>
  );
}

/** Two toolbar fields side by side on a phone, in a row on a laptop. */
export const TOOL_FIELD_PAIR = "grid w-full grid-cols-2 gap-2 md:flex md:w-auto md:items-center md:gap-3";
