import { Button } from "./Button";

function ProductCard({ name, alt }: { name: string; alt?: string }) {
  return (
    <article className="card">
      <h2>{name}</h2>
      {/* SEEDED image-alt when the caller passes no alt (first card) */}
      <img src="/boot.svg" alt={alt} width={120} height={80} />
      {/* SEEDED button-name: icon-only Button without a label */}
      <Button>
        <span aria-hidden="true">+</span>
      </Button>
    </article>
  );
}

export function App() {
  return (
    <main>
      <h1>Boots</h1>
      <ProductCard name="Ridge Trail Boot" />
      <ProductCard name="Scree Runner" alt="Scree Runner trail shoe" />
      {/* SEEDED r11y-keyboard: clickable div with no tabindex */}
      <div role="button" className="wishlist" onClick={() => {}}>
        Save to wishlist
      </div>
      <Button label="Share" />
    </main>
  );
}
