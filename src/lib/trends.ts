import type { ScanResult } from "./types";

export type TrendDelta =
  | { kind: "up"; amount: number }
  | { kind: "down"; amount: number }
  | { kind: "new" }
  | null;

/** Rows of the main test point: the Iran server, else this machine. */
export function primaryVantageRows(results: ScanResult[]): ScanResult[] {
  const remote = results.filter((r) => r.vantage !== "local");
  return remote.length > 0 ? remote : results;
}

/** Rank change of every domain between two scans; unchanged ones are left out. */
export function rankTrends(
  current: ScanResult[],
  previous: ScanResult[]
): Map<string, TrendDelta> {
  const ranks = (rows: ScanResult[]) =>
    new Map(
      primaryVantageRows(rows)
        .filter((r) => r.eligible)
        .sort((a, b) => b.score - a.score)
        .map((r, i) => [r.domain, i] as const)
    );
  const before = ranks(previous);
  const out = new Map<string, TrendDelta>();
  for (const [domain, rank] of ranks(current)) {
    const old = before.get(domain);
    if (old === undefined) out.set(domain, { kind: "new" });
    else if (old > rank) out.set(domain, { kind: "up", amount: old - rank });
    else if (old < rank) out.set(domain, { kind: "down", amount: rank - old });
  }
  return out;
}
