import { ArrowRight } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Consistent directional arrow that flips in RTL (always points Iran -> Abroad).
 */
export function DirectionArrow({ className }: { className?: string }) {
  return (
    <ArrowRight
      className={cn("h-3.5 w-3.5 shrink-0 rtl:rotate-180", className)}
      strokeWidth={1.5}
      aria-hidden="true"
    />
  );
}
