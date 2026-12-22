import type { AttemptSample, ScanResult } from "@/lib/types";
import { cn } from "@/lib/utils";

interface SignalStripProps {
  attempts?: AttemptSample[];
  totalSlots?: number;
  size?: "sm" | "md";
  className?: string;
}

/**
 * Fallback builder when a ScanResult from older records only has summary rates.
 */
export function deriveAttempts(result: ScanResult, count = 8): AttemptSample[] {
  if (result.attempts && result.attempts.length > 0) {
    return result.attempts;
  }
  // Not tested: leave every tick pending instead of showing a made-up pass.
  if (result.realitySuccessRate == null && result.eligible) return [];
  const okCount = Math.round(((result.realitySuccessRate ?? 0) / 100) * count);
  const failStatus =
    result.dpiStatus === "rst"
      ? "rst"
      : result.dpiStatus === "throttled"
        ? "throttled"
        : "timeout";
  const samples: AttemptSample[] = [];
  for (let i = 0; i < count; i++) {
    samples.push(
      i < okCount
        ? { status: "ok", latencyMs: result.realityAvgMs ?? result.tcpAvgMs ?? null }
        : { status: failStatus, latencyMs: null }
    );
  }
  return samples;
}

const TICK_COLORS: Record<AttemptSample["status"], string> = {
  ok: "bg-ok",
  rst: "bg-fail",
  throttled: "bg-warn",
  timeout: "bg-neutral",
  pending: "border border-border bg-transparent",
};

const TICK_LABELS: Record<AttemptSample["status"], string> = {
  ok: "Survived",
  rst: "Reset (RST)",
  throttled: "Throttled",
  timeout: "Timeout",
  pending: "Pending",
};

/**
 * Signature Signal Lab element: thin row of vertical ticks, one per attempt.
 * Strictly LTR even in RTL locales — time always flows left-to-right.
 */
export function SignalStrip({
  attempts = [],
  totalSlots,
  size = "sm",
  className,
}: SignalStripProps) {
  const slots = totalSlots ?? Math.max(attempts.length, 8);
  const items: AttemptSample[] = Array.from({ length: slots }, (_, idx) => {
    return attempts[idx] ?? { status: "pending", latencyMs: null };
  });

  const tickSize = size === "md" ? "h-3.5 w-[4px]" : "h-3 w-[3px]";

  return (
    <div
      dir="ltr"
      className={cn("inline-flex items-center gap-[2px] align-middle", className)}
      role="img"
      aria-label={`Signal strip: ${attempts.filter((a) => a.status === "ok").length} of ${slots} survived`}
    >
      {items.map((sample, idx) => {
        const label = sample.latencyMs
          ? `#${idx + 1}: ${TICK_LABELS[sample.status]} (${Math.round(sample.latencyMs)} ms)`
          : `#${idx + 1}: ${TICK_LABELS[sample.status]}`;
        return (
          <span
            key={idx}
            title={label}
            className={cn(
              "inline-block rounded-[1px] transition-colors duration-150",
              tickSize,
              TICK_COLORS[sample.status]
            )}
          />
        );
      })}
    </div>
  );
}
