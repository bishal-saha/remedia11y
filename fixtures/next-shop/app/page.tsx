import { Button } from "@/components/Button";
import { ProductCard } from "@/components/ProductCard";
import { Wishlist } from "@/components/Wishlist";

export default function Home() {
  return (
    <>
      <h1>Boots</h1>
      <ProductCard name="Ridge Trail Boot" image="/boot.svg" />
      <ProductCard name="Scree Runner" image="/boot.svg" alt="Scree Runner trail shoe" />
      <Wishlist />
      <Button label="Share" />
      <Badges />
    </>
  );
}

/** Two badges written on one line: a source line alone cannot say which <img> is which. */
function Badges() {
  return (
    <p className="badges">
      {/* SEEDED image-alt ×2: two images without alt on one line */}
      <img src="/boot.svg" width={16} height={16} /> <img src="/boot.svg" width={20} height={20} />
    </p>
  );
}
