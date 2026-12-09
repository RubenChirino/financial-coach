import { cn } from "@/lib/utils";
import { Monogram } from "./monogram";

/**
 * A bank's mark: the logo its provider supplies, on white, or a square
 * monogram when there is none. Decorative: the row says the bank's name.
 */
export function InstitutionMark({
  name,
  logoUrl,
  size = "md",
  className,
}: {
  name: string;
  logoUrl?: string | null;
  size?: "sm" | "md" | "lg";
  className?: string;
}) {
  if (!logoUrl) return <Monogram name={name} size={size} shape="square" className={className} />;
  const px = size === "sm" ? 32 : size === "md" ? 40 : 48;
  return (
    <span
      aria-hidden
      className={cn("inline-flex shrink-0 overflow-hidden rounded-control bg-white", className)}
      style={{ width: px, height: px }}
    >
      {/* biome-ignore lint/performance/noImgElement: provider logos are tiny remote images; next/image would proxy them through the server for no gain. */}
      <img src={logoUrl} alt="" width={px} height={px} className="h-full w-full object-cover" />
    </span>
  );
}
