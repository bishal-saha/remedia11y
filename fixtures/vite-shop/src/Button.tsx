import type { ReactNode } from "react";

export function Button({ label, children }: { label?: string; children?: ReactNode }) {
  return (
    <button type="button" className="icon-button" aria-label={label}>
      {children}
    </button>
  );
}
