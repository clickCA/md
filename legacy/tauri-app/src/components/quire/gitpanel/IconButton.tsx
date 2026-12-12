import type { ReactNode } from "react";

export function IconButton({
  label,
  onClick,
  disabled,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      disabled={disabled}
      className="flex size-6 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-50"
    >
      {children}
    </button>
  );
}

/** Branch picker (plan P2 "Branches"): switch with a clean tree only —
    the backend refuses a dirty vault, so nothing is ever lost. Creating a
    branch never switches; loading is event-driven (open / create). */
