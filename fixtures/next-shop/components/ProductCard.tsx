import { Button } from "./Button";

/** Server Component: renders the product image from props (alt comes from the caller). */
export function ProductCard({ name, image, alt }: { name: string; image: string; alt?: string }) {
  return (
    <article className="card">
      <h2>{name}</h2>
      {/* SEEDED image-alt when the caller passes no alt (page.tsx, first card) */}
      <img src={image} alt={alt} width={120} height={80} />
      {/* SEEDED button-name: icon-only Button without a label */}
      <Button>
        <span aria-hidden="true">+</span>
      </Button>
    </article>
  );
}
