"use client";
import { useState } from "react";

/** Client Component: a clickable div the keyboard cannot reach. */
export function Wishlist() {
  const [saved, setSaved] = useState(false);
  return (
    // SEEDED r11y-keyboard: clickable div with no tabindex
    <div role="button" className="wishlist" onClick={() => setSaved(!saved)}>
      {saved ? "Saved" : "Save to wishlist"}
    </div>
  );
}
