import type { ScanResult } from "./types";

/** REALITY success rates are percentages (0–100), or null when not tested. */
export function formatRealityRate(rate?: number | null): string {
  return rate != null ? `${Math.round(rate)}%` : "—";
}

/** Whether the REALITY path through the filter worked; null = not tested. */
export function passedWall(
  r: Pick<ScanResult, "eligible" | "realitySuccessRate">
): boolean | null {
  if (!r.eligible) return false;
  return r.realitySuccessRate == null ? null : r.realitySuccessRate >= 60;
}
