import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  Globe,
  Laptop,
  Server as ServerIcon,
  Shield,
  X,
} from "lucide-react";
import type { ScanResult } from "@/lib/types";
import { getGradeInfo } from "@/lib/grades";
import { GradeBadge } from "./GradeBadge";
import { SignalStrip, deriveAttempts } from "./SignalStrip";
import { SplitCopySniButton } from "./BestSnisList";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface SniDetailPanelProps {
  primary: ScanResult;
  localResult?: ScanResult | null;
  onClose: () => void;
}

function formatThroughput(kbps?: number | null): string {
  if (!kbps || kbps <= 0) return "—";
  if (kbps >= 1000) return `${(kbps / 1000).toFixed(1)} Mbps`;
  return `${Math.round(kbps)} Kbps`;
}

export function SniDetailPanel({
  primary,
  localResult,
  onClose,
}: SniDetailPanelProps) {
  const { t } = useTranslation();
  const [techOpen, setTechOpen] = useState(false);

  const grade = getGradeInfo(primary);
  const iranAttempts = deriveAttempts(primary);
  const localAttempts = localResult ? deriveAttempts(localResult) : null;

  const pathSteps = [
    { icon: Laptop, label: t("home.stepPc"), ok: primary.eligible },
    { icon: ServerIcon, label: t("home.stepIran"), ok: primary.dpiStatus !== "rst" },
    {
      icon: Shield,
      label: t("home.stepWall"),
      ok: primary.eligible && (primary.realitySuccessRate ?? 0) >= 0.6,
    },
    { icon: ServerIcon, label: t("home.stepAbroad"), ok: primary.eligible },
    {
      icon: Globe,
      label: t("home.stepSite"),
      ok: primary.certValid && primary.tlsVersion === "TLS 1.3",
    },
  ];

  const checks: { label: string; state: "pass" | "fail" | "warn"; detail: string }[] = [
    {
      label: t("detail.checkReachable"),
      state:
        primary.dpiStatus === "ok"
          ? "pass"
          : primary.dpiStatus === "throttled"
            ? "warn"
            : "fail",
      detail: primary.dpiStatus ? primary.dpiStatus.toUpperCase() : "—",
    },
    {
      label: t("detail.checkTls13"),
      state: primary.tlsVersion === "TLS 1.3" ? "pass" : "fail",
      detail: primary.tlsVersion ?? "—",
    },
    {
      label: t("detail.checkX25519"),
      state: primary.tlsKeyExchange?.toUpperCase().includes("X25519") ? "pass" : "fail",
      detail: primary.tlsKeyExchange ?? "—",
    },
    {
      label: t("detail.checkH2"),
      state: primary.tlsAlpn === "h2" ? "pass" : "fail",
      detail: primary.tlsAlpn ?? "—",
    },
    {
      label: t("detail.checkCert"),
      state: primary.certValid && primary.certSanMatch ? "pass" : "fail",
      detail: primary.certValid && primary.certSanMatch ? "SAN" : "Invalid",
    },
    {
      label: t("detail.checkOcsp"),
      state: primary.ocspStapling ? "pass" : "warn",
      detail: primary.ocspStapling ? "Stapled" : "None",
    },
    {
      label: t("detail.checkHttp"),
      state:
        primary.httpStatus && !primary.httpRedirectCrossDomain
          ? "pass"
          : primary.httpRedirectCrossDomain
            ? "warn"
            : "fail",
      detail: primary.httpStatus ? String(primary.httpStatus) : "—",
    },
  ];

  return (
    <aside
      aria-label={primary.domain}
      className="flex h-full w-full shrink-0 flex-col border-s border-border bg-surface md:w-[440px]"
    >
      {/* Header: Grade Hero + Domain + Close */}
      <div className="flex items-start justify-between gap-3 border-b border-border px-5 py-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5">
            <GradeBadge grade={grade} size="lg" />
            <div className="min-w-0">
              <h2 dir="ltr" className="truncate font-mono text-[16px] font-semibold text-text">
                {primary.domain}
              </h2>
              <div className="mt-0.5 flex items-center gap-2 text-[12px]">
                <span
                  className={cn(
                    "font-medium",
                    grade.letter === "A" || grade.letter === "B"
                      ? "text-ok-text"
                      : grade.letter === "C"
                        ? "text-warn-text"
                        : "text-fail-text"
                  )}
                >
                  {t(`verdict.${grade.verdictKey}`)}
                </span>
                {primary.tcpAvgMs != null && (
                  <bdi dir="ltr" className="font-mono text-muted tabular-nums">
                    · {Math.round(primary.tcpAvgMs)} ms
                  </bdi>
                )}
              </div>
            </div>
          </div>
        </div>

        <Button
          variant="ghost"
          size="icon"
          onClick={onClose}
          aria-label={t("detail.close")}
          className="h-8 w-8"
        >
          <X className="h-4 w-4" strokeWidth={1.5} />
        </Button>
      </div>

      {/* Scrollable body */}
      <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
        {/* SNI Path Diagram (labeled icon steps) */}
        <section>
          <div className="flex flex-wrap items-center gap-1">
            {pathSteps.map((s, idx) => {
              const Icon = s.icon;
              return (
                <div key={s.label} className="inline-flex items-center gap-1">
                  <span
                    className={cn(
                      "inline-flex items-center gap-1 rounded-[5px] border px-1.5 py-0.5 text-[11px] whitespace-nowrap",
                      s.ok
                        ? "border-[color-mix(in_srgb,var(--ok)_35%,transparent)] bg-[color-mix(in_srgb,var(--ok)_8%,transparent)] text-text"
                        : "border-[color-mix(in_srgb,var(--fail)_35%,transparent)] bg-[color-mix(in_srgb,var(--fail)_8%,transparent)] text-fail-text"
                    )}
                  >
                    <Icon className="h-3 w-3 text-muted" strokeWidth={1.5} />
                    <span>{s.label}</span>
                    {s.ok ? (
                      <Check className="h-3 w-3 text-ok-text" strokeWidth={2} />
                    ) : (
                      <X className="h-3 w-3 text-fail-text" strokeWidth={2} />
                    )}
                  </span>
                  {idx < pathSteps.length - 1 && (
                    <ChevronRight className="h-3 w-3 text-muted rtl:rotate-180" strokeWidth={1.5} />
                  )}
                </div>
              );
            })}
          </div>
        </section>

        {/* Iran VPS vs Local PC side by side */}
        <section>
          <h3 className="mb-2 text-[12px] font-medium text-muted">
            {t("detail.sectionVantage")}
          </h3>
          <div className="grid grid-cols-2 gap-2.5">
            <div className="rounded-[8px] border border-border bg-bg p-3">
              <div className="flex items-center justify-between text-[12px]">
                <span className="font-medium text-text">{t("detail.vantageIran")}</span>
                <bdi dir="ltr" className="font-mono text-muted tabular-nums">
                  {primary.realitySuccessRate != null
                    ? `${Math.round(primary.realitySuccessRate * 100)}%`
                    : "—"}
                </bdi>
              </div>
              <div className="mt-2">
                <SignalStrip attempts={iranAttempts} size="md" />
              </div>
              <div className="mt-2.5 space-y-1 text-[12px]">
                <div className="flex items-center justify-between">
                  <span className="text-muted">{t("detail.metricLatency")}</span>
                  <bdi dir="ltr" className="font-mono text-text tabular-nums">
                    {primary.tcpAvgMs != null ? `${Math.round(primary.tcpAvgMs)} ms` : "—"}
                  </bdi>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted">{t("detail.metricThroughput")}</span>
                  <bdi dir="ltr" className="font-mono text-text tabular-nums">
                    {formatThroughput(primary.realityThroughputKbps)}
                  </bdi>
                </div>
              </div>
            </div>

            <div className="rounded-[8px] border border-border bg-bg p-3">
              <div className="flex items-center justify-between text-[12px]">
                <span className="font-medium text-text">{t("detail.vantageLocal")}</span>
                <bdi dir="ltr" className="font-mono text-muted tabular-nums">
                  {localResult?.realitySuccessRate != null
                    ? `${Math.round(localResult.realitySuccessRate * 100)}%`
                    : "—"}
                </bdi>
              </div>
              {localResult && localAttempts ? (
                <>
                  <div className="mt-2">
                    <SignalStrip attempts={localAttempts} size="md" />
                  </div>
                  <div className="mt-2.5 space-y-1 text-[12px]">
                    <div className="flex items-center justify-between">
                      <span className="text-muted">{t("detail.metricLatency")}</span>
                      <bdi dir="ltr" className="font-mono text-text tabular-nums">
                        {localResult.tcpAvgMs != null
                          ? `${Math.round(localResult.tcpAvgMs)} ms`
                          : "—"}
                      </bdi>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-muted">{t("detail.metricThroughput")}</span>
                      <bdi dir="ltr" className="font-mono text-text tabular-nums">
                        {formatThroughput(localResult.realityThroughputKbps)}
                      </bdi>
                    </div>
                  </div>
                </>
              ) : (
                <div className="mt-3 text-[12px] text-muted">
                  {t("detail.vantageMissing")}
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Simple Checklist with icons */}
        <section>
          <h3 className="mb-2 text-[12px] font-medium text-muted">
            {t("detail.sectionChecks")}
          </h3>
          <div className="divide-y divide-border rounded-[8px] border border-border bg-bg">
            {checks.map((item) => (
              <div
                key={item.label}
                className="flex h-8 items-center justify-between px-3 text-[12px]"
              >
                <span className="flex items-center gap-2 text-text">
                  {item.state === "pass" ? (
                    <Check className="h-3.5 w-3.5 text-ok-text" strokeWidth={2} />
                  ) : item.state === "warn" ? (
                    <AlertTriangle className="h-3.5 w-3.5 text-warn-text" strokeWidth={1.75} />
                  ) : (
                    <X className="h-3.5 w-3.5 text-fail-text" strokeWidth={2} />
                  )}
                  <span>{item.label}</span>
                </span>
                <bdi dir="ltr" className="font-mono text-muted">
                  {item.detail}
                </bdi>
              </div>
            ))}
          </div>
        </section>

        {/* Collapsible Technical Details (ASN, issuer, SAN, OCSP, jitter, X25519) */}
        <section className="rounded-[8px] border border-border bg-bg">
          <button
            type="button"
            onClick={() => setTechOpen((o) => !o)}
            aria-expanded={techOpen}
            className="flex h-10 w-full items-center justify-between px-3 text-[13px] font-medium text-text hover:bg-raised/60"
          >
            <span>Technical details</span>
            <ChevronDown
              className={cn(
                "h-4 w-4 text-muted transition-transform duration-150",
                techOpen && "rotate-180"
              )}
              strokeWidth={1.5}
            />
          </button>

          {techOpen && (
            <div className="divide-y divide-border border-t border-border text-[12px]">
              <div className="flex items-center justify-between gap-3 px-3 py-2">
                <span className="text-muted">Score</span>
                <bdi dir="ltr" className="font-mono text-text tabular-nums">
                  {primary.score.toFixed(1)} / 100
                </bdi>
              </div>
              <div className="flex items-center justify-between gap-3 px-3 py-2">
                <span className="text-muted">ASN / Org</span>
                <bdi dir="ltr" className="truncate font-mono text-text">
                  {primary.asn ? `AS${primary.asn}` : "—"} {primary.asnOrg ?? ""}
                </bdi>
              </div>
              <div className="flex items-center justify-between gap-3 px-3 py-2">
                <span className="text-muted">Jitter</span>
                <bdi dir="ltr" className="font-mono text-text tabular-nums">
                  {primary.tcpJitterMs != null ? `${primary.tcpJitterMs.toFixed(1)} ms` : "—"}
                </bdi>
              </div>
              <div className="flex items-center justify-between gap-3 px-3 py-2">
                <span className="text-muted">{t("detail.resolvedIp")}</span>
                <bdi dir="ltr" className="truncate font-mono text-text">
                  {primary.resolvedIps.join(", ") || "—"}
                </bdi>
              </div>
              <div className="flex items-center justify-between gap-3 px-3 py-2">
                <span className="text-muted">{t("detail.certIssuer")}</span>
                <bdi dir="ltr" className="truncate font-mono text-text">
                  {primary.certIssuer ?? "—"}
                </bdi>
              </div>
              <div className="flex items-center justify-between gap-3 px-3 py-2">
                <span className="text-muted">{t("detail.certExpiry")}</span>
                <bdi dir="ltr" className="font-mono text-text tabular-nums">
                  {primary.certExpiry ? primary.certExpiry.slice(0, 10) : "—"}
                </bdi>
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Sticky bottom Copy split button */}
      <div className="flex items-center justify-between gap-3 border-t border-border bg-surface px-5 py-3">
        <span className="text-[12px] text-muted">VLESS REALITY</span>
        <SplitCopySniButton domain={primary.domain} prominent />
      </div>
    </aside>
  );
}
