import type { ReactNode } from "react";

/** Shared button: the host <button> lives here, but its label comes from each call site. */
export function Button({ label, children }: { label?: string; children?: ReactNode }) {
  return (
    <button type="button" className="icon-button" aria-label={label}>
      {children}
    </button>
  );
}
