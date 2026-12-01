import Link from "next/link";
import type { ReactNode } from "react";
import { CartIcon } from "@/components/CartIcon";
import "./style.css";

export const metadata = { title: "Kestrel Outfitters (Next fixture)" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <header className="site-header">
          <a href="/">Kestrel</a>
          <nav aria-label="Main">
            <a href="/cart">Cart</a>
            {/* SEEDED link-name: icon-only link; the <a> is rendered inside next/link */}
            <Link href="/cart" className="cart-icon">
              <CartIcon />
            </Link>
          </nav>
        </header>
        <main>{children}</main>
      </body>
    </html>
  );
}
