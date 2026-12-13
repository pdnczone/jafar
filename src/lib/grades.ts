import type { ScanResult } from "./types";

export type GradeLetter = "A" | "B" | "C" | "F";
export type VerdictKey = "excellent" | "good" | "risky" | "blocked";

export interface GradeInfo {
  letter: GradeLetter;
  verdictKey: VerdictKey;
  shape: "check" | "triangle" | "x";
}

export function getGradeInfo(result: Pick<ScanResult, "eligible" | "score" | "dpiStatus">): GradeInfo {
  if (!result.eligible || result.dpiStatus === "rst" || result.score < 50) {
    return { letter: "F", verdictKey: "blocked", shape: "x" };
  }
  if (result.dpiStatus === "throttled" || result.score < 75) {
    return { letter: "C", verdictKey: "risky", shape: "triangle" };
  }
  if (result.score >= 90) {
    return { letter: "A", verdictKey: "excellent", shape: "check" };
  }
  return { letter: "B", verdictKey: "good", shape: "check" };
}

export function buildXrayRealitySnippet(domain: string): string {
  return JSON.stringify(
    {
      security: "reality",
      realitySettings: {
        show: false,
        dest: `${domain}:443`,
        xver: 0,
        serverNames: [domain],
        privateKey: "<your-x25519-private-key>",
        shortIds: ["", "0123456789abcdef"],
      },
    },
    null,
    2
  );
}
