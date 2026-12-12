import Link from "next/link";
import ProductBrand from "./product-brand";

export default function PublicHeader({ active }: { active?: "channel" | "privacy" | "terms" }) {
  return <header className="public-site-header">
    <div className="brand public-site-brand"><ProductBrand size={38} /></div>
    <nav aria-label="Public site">
      <Link href="/privacy" aria-current={active === "privacy" ? "page" : undefined}>Privacy</Link>
      <Link href="/terms" aria-current={active === "terms" ? "page" : undefined}>Terms</Link>
      <Link className="button" href="/login">Staff sign in</Link>
    </nav>
  </header>;
}
