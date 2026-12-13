import { AlertTriangle, Check, X } from "lucide-react";
import type { GradeInfo } from "@/lib/grades";
import { cn } from "@/lib/utils";

interface GradeBadgeProps {
  grade: GradeInfo;
  size?: "sm" | "md" | "lg";
  className?: string;
}

const GRADE_STYLES: Record<GradeInfo["letter"], string> = {
  A: "border-[color-mix(in_srgb,var(--ok)_45%,transparent)] bg-[color-mix(in_srgb,var(--ok)_12%,transparent)] text-ok-text",
  B: "border-[color-mix(in_srgb,var(--ok-soft)_40%,transparent)] bg-[color-mix(in_srgb,var(--ok-soft)_10%,transparent)] text-ok-soft-text",
  C: "border-[color-mix(in_srgb,var(--warn)_45%,transparent)] bg-[color-mix(in_srgb,var(--warn)_12%,transparent)] text-warn-text",
  F: "border-[color-mix(in_srgb,var(--fail)_40%,transparent)] bg-[color-mix(in_srgb,var(--fail)_10%,transparent)] text-fail-text",
};

/**
 * Color + icon + letter grade badge (never color alone).
 */
export function GradeBadge({ grade, size = "md", className }: GradeBadgeProps) {
  const Icon =
    grade.shape === "check"
      ? Check
      : grade.shape === "triangle"
        ? AlertTriangle
        : X;

  if (size === "lg") {
    return (
      <div
        dir="ltr"
        className={cn(
          "inline-flex items-center gap-2 rounded-[8px] border px-3 py-1.5",
          GRADE_STYLES[grade.letter],
          className
        )}
      >
        <Icon className="h-4 w-4 shrink-0" strokeWidth={2} />
        <span className="font-mono text-[24px] font-semibold leading-none">
          {grade.letter}
        </span>
      </div>
    );
  }

  if (size === "sm") {
    return (
      <span
        dir="ltr"
        className={cn(
          "inline-flex items-center gap-1 rounded-[5px] border px-1.5 py-0.5 font-mono text-[12px] font-semibold leading-none",
          GRADE_STYLES[grade.letter],
          className
        )}
      >
        <Icon className="h-3 w-3 shrink-0" strokeWidth={2} />
        <span>{grade.letter}</span>
      </span>
    );
  }

  return (
    <span
      dir="ltr"
      className={cn(
        "inline-flex items-center gap-1.5 rounded-[6px] border px-2 py-1 font-mono text-[14px] font-semibold leading-none",
        GRADE_STYLES[grade.letter],
        className
      )}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
      <span>{grade.letter}</span>
    </span>
  );
}
