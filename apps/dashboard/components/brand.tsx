import Link from "next/link";
import { cn } from "@/lib/utils";

export function Brand({
  className,
  light = false,
  href = "/",
}: {
  className?: string;
  light?: boolean;
  href?: string;
}) {
  return (
    <Link
      href={href}
      aria-label="Neksora home"
      className={cn("inline-flex w-fit items-center rounded-md", className)}
    >
      {/* SVG wordmarks remain sharp at every device pixel ratio. */}
      <img
        src={`/brand/logo-${light ? "white" : "dark"}.svg`}
        alt="neksora"
        width={154}
        height={35}
      />
    </Link>
  );
}
