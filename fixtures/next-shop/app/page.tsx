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
    </>
  );
}
