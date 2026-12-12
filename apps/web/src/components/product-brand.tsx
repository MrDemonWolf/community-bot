import { publisher } from "@community-bot/ui/brand";

export default function ProductBrand({ size = 42 }: { size?: number }) {
  return (
    <>
      <img src="/brand/logo.svg" alt="" width={size} height={size} />
      <span>Community Bot<small className="byline">by {publisher.name}</small></span>
    </>
  );
}
