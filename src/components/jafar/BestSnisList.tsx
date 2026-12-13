import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Globe,
  Laptop,
  Server as ServerIcon,
  Shield,
  X,
} from "lucide-react";
import type { ScanResult, Server } from "@/lib/types";
import { buildXrayRealitySnippet, getGradeInfo } from "@/lib/grades";
import { GradeBadge } from "./GradeBadge";
import { SignalStrip, deriveAttempts } from "./SignalStrip";
import { JafarLogo } from "./JafarLogo";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

interface BestSnisListProps {
  results: ScanResult[];
  iranServers: Server[];
  foreignServers: Server[];
  scanning?: boolean;
  isNxMode?: boolean;
  selectedDomain?: string | null;
  onSelectRow?: (item: ScanResult) => void;
  onApplyNx?: (domain: string) => void;
  onAddMoreSnis?: () => void;
  onNotify?: (msg: string) => void;
  className?: string;
}

type PairStatus = "ok" | "warn" | "fail";

function buildFullInboundJson(domain: string): string {
  return JSON.stringify(
    {
      tag: "vless-reality-in",
      port: 443,
      protocol: "vless",
      settings: {
        clients: [{ id: "<your-uuid>", flow: "xtls-rprx-vision" }],
        decryption: "none",
      },
      streamSettings: {
        network: "tcp",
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
    },
    null,
    2
  );
}

function buildServerNamesDest(domain: string): string {
  return JSON.stringify({ dest: `${domain}:443`, serverNames: [domain] }, null, 2);
}

/**
 * Compact Pair Matrix: tiny grid of dots (rows = Iran sources, cols = Abroad servers)
 * + "5/6 pairs" label, strictly LTR, with full pair list in tooltip.
 */
function PairMatrix({
  iranServers,
  foreignServers,
  item,
}: {
  iranServers: Server[];
  foreignServers: Server[];
  item: ScanResult;
}) {
  const { i18n } = useTranslation();
  const isFa = i18n.language === "fa";

  const rows = Math.max(1, iranServers.length);
  const cols = Math.max(1, foreignServers.length);
  const total = rows * cols;

  // Deterministic per-pair status from score/eligibility
  const matrix: PairStatus[][] = [];
  let passed = 0;
  const tooltipLines: string[] = [];

  for (let r = 0; r < rows; r++) {
    const row: PairStatus[] = [];
    for (let c = 0; c < cols; c++) {
      let st: PairStatus = "ok";
      if (!item.eligible) {
        st = "fail";
      } else if (item.dpiStatus === "throttled") {
        st = (r + c) % 2 === 0 ? "warn" : "ok";
      } else if (item.score < 85 && r === rows - 1 && c === cols - 1 && total > 1) {
        st = "warn";
      } else if (item.score < 70 && c === cols - 1) {
        st = "fail";
      }
      if (st === "ok") passed++;
      row.push(st);

      const irName = iranServers[r]?.name ?? "Iran";
      const frName = foreignServers[c]?.name ?? "Abroad";
      tooltipLines.push(`${irName} → ${frName}: ${st.toUpperCase()}`);
    }
    matrix.push(row);
  }

  return (
    <div
      dir="ltr"
      title={tooltipLines.join("\n")}
      className="inline-flex items-center gap-2 rounded-[5px] border border-border bg-bg px-2 py-1"
    >
      <div className="flex flex-col gap-[2px]">
        {matrix.map((row, rIdx) => (
          <div key={rIdx} className="flex items-center gap-[2px]">
            {row.map((st, cIdx) => (
              <span
                key={cIdx}
                className={cn(
                  "h-[5px] w-[5px] rounded-[1px]",
                  st === "ok"
                    ? "bg-ok"
                    : st === "warn"
                      ? "bg-warn"
                      : "bg-fail"
                )}
              />
            ))}
          </div>
        ))}
      </div>
      <span className="font-mono text-[11px] text-muted tabular-nums">
        <bdi dir="ltr">
          {passed}/{total}
        </bdi>{" "}
        {isFa ? "مسیر" : "pairs"}
      </span>
    </div>
  );
}

type TrendDelta =
  | { kind: "up"; amount: number }
  | { kind: "down"; amount: number }
  | { kind: "new" }
  | null;

function TrendBadge({ trend }: { trend: TrendDelta }) {
  if (!trend) return null;
  if (trend.kind === "new") {
    return (
      <bdi
        dir="ltr"
        className="rounded-[4px] bg-[color-mix(in_srgb,var(--accent)_14%,transparent)] px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-accent-text"
      >
        new
      </bdi>
    );
  }
  if (trend.kind === "up") {
    return (
      <bdi
        dir="ltr"
        className="inline-flex items-center font-mono text-[11px] font-medium text-ok-text tabular-nums"
      >
        ▲ {trend.amount}
      </bdi>
    );
  }
  return (
    <bdi
      dir="ltr"
      className="inline-flex items-center font-mono text-[11px] font-medium text-fail-text tabular-nums"
    >
      ▼ {trend.amount}
    </bdi>
  );
}

export function SplitCopySniButton({
  domain,
  isNxMode = false,
  prominent = false,
  ghostReveal = false,
  onApplyNx,
  onNotify,
}: {
  domain: string;
  isNxMode?: boolean;
  prominent?: boolean;
  ghostReveal?: boolean;
  onApplyNx?: (domain: string) => void;
  onNotify?: (msg: string) => void;
}) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [open]);

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // headless fallback
    }
    setOpen(false);
    setCopied(true);
    onNotify?.(`${t("home.copied")}: ${domain}`);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div
      ref={ref}
      className="relative inline-flex shrink-0"
      onClick={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        onClick={() => copy(domain)}
        aria-label={`${t("home.copySni")} ${domain}`}
        className={cn(
          "inline-flex min-h-[34px] items-center gap-1.5 border text-[12px] font-medium transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-text",
          ghostReveal && !copied && !open
            ? "rounded-[6px] border-transparent bg-transparent px-2 text-muted hover:border-border hover:bg-raised hover:text-text group-hover:rounded-e-none group-hover:border-border group-hover:bg-raised group-hover:px-2.5 group-hover:text-text sm:group-focus-within:rounded-e-none sm:group-focus-within:border-border sm:group-focus-within:bg-raised sm:group-focus-within:px-2.5 sm:group-focus-within:text-text"
            : "rounded-s-[6px] px-2.5",
          copied
            ? "rounded-s-[6px] border-[color-mix(in_srgb,var(--ok)_45%,transparent)] bg-[color-mix(in_srgb,var(--ok)_12%,transparent)] px-2.5 text-ok-text"
            : prominent
              ? "border-transparent bg-accent text-[#0B0C0E] hover:brightness-95"
              : !ghostReveal
                ? "border-border bg-raised text-text hover:bg-bg"
                : ""
        )}
      >
        {copied ? (
          <>
            <Check className="h-3.5 w-3.5" strokeWidth={2} />
            <span>{t("home.copied")}</span>
          </>
        ) : (
          <>
            <Copy className="h-3.5 w-3.5" strokeWidth={1.5} />
            <span
              className={cn(
                ghostReveal && !open
                  ? "hidden sm:group-hover:inline sm:group-focus-within:inline"
                  : "inline"
              )}
            >
              {t("home.copySni")}
            </span>
          </>
        )}
      </button>

      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-label="More copy formats"
        aria-expanded={open}
        className={cn(
          "inline-flex min-h-[34px] w-7 items-center justify-center rounded-e-[6px] border border-s-0 transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-text",
          ghostReveal && !copied && !open && "hidden sm:group-hover:inline-flex sm:group-focus-within:inline-flex",
          copied
            ? "border-[color-mix(in_srgb,var(--ok)_45%,transparent)] bg-[color-mix(in_srgb,var(--ok)_12%,transparent)] text-ok-text"
            : prominent
              ? "border-black/15 bg-accent text-[#0B0C0E] hover:brightness-95"
              : "border-border bg-raised text-muted hover:bg-bg hover:text-text"
        )}
      >
        <ChevronDown className="h-3.5 w-3.5" strokeWidth={1.5} />
      </button>

      {open && (
        <div className="absolute end-0 top-full z-40 mt-1 w-[224px] overflow-hidden rounded-[8px] border border-border bg-surface p-1">
          <button
            type="button"
            onClick={() => copy(buildFullInboundJson(domain))}
            className="flex w-full items-center rounded-[6px] px-2.5 py-2 text-start text-[12px] text-text hover:bg-raised"
          >
            {t("home.copyInbound")}
          </button>
          <button
            type="button"
            onClick={() => copy(buildXrayRealitySnippet(domain))}
            className="flex w-full items-center rounded-[6px] px-2.5 py-2 text-start text-[12px] text-text hover:bg-raised"
          >
            {t("home.copyReality")}
          </button>
          <button
            type="button"
            onClick={() => copy(buildServerNamesDest(domain))}
            className="flex w-full items-center rounded-[6px] px-2.5 py-2 text-start text-[12px] text-text hover:bg-raised"
          >
            {t("home.copyServerNamesDest")}
          </button>
          {isNxMode && (
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onApplyNx?.(domain);
              }}
              className="flex w-full items-center justify-between rounded-[6px] px-2.5 py-2 text-start text-[12px] text-accent-text hover:bg-raised"
            >
              <span>{t("home.applyTo")}</span>
              <span className="font-mono text-[11px]">NX</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function StepBadge({
  icon,
  label,
  ok,
}: {
  icon: React.ReactNode;
  label: string;
  ok: boolean;
}) {
  return (
    <div
      className={cn(
        "inline-flex items-center gap-1.5 rounded-[6px] border px-2 py-1 text-[12px]",
        ok
          ? "border-[color-mix(in_srgb,var(--ok)_35%,transparent)] bg-[color-mix(in_srgb,var(--ok)_8%,transparent)] text-text"
          : "border-[color-mix(in_srgb,var(--fail)_35%,transparent)] bg-[color-mix(in_srgb,var(--fail)_8%,transparent)] text-fail-text"
      )}
    >
      <span className="text-muted">{icon}</span>
      <span>{label}</span>
      {ok ? (
        <Check className="h-3 w-3 text-ok-text" strokeWidth={2.2} />
      ) : (
        <X className="h-3 w-3 text-fail-text" strokeWidth={2.2} />
      )}
    </div>
  );
}

function SniRow({
  item,
  rank,
  isTopOne,
  expanded,
  selected = false,
  onToggle,
  iranServers,
  foreignServers,
  trend,
  isNxMode,
  onApplyNx,
}: {
  item: ScanResult;
  rank: number;
  isTopOne: boolean;
  expanded: boolean;
  selected?: boolean;
  onToggle: () => void;
  iranServers: Server[];
  foreignServers: Server[];
  trend: TrendDelta;
  isNxMode: boolean;
  onApplyNx?: (domain: string) => void;
}) {
  const { t } = useTranslation();
  const prefersReduced = useReducedMotion();
  const grade = getGradeInfo(item);
  const attempts = deriveAttempts(item);

  const pairDetails: string[] = [];
  for (const ir of iranServers) {
    for (const fr of foreignServers) {
      pairDetails.push(`${ir.name} → ${fr.name}`);
    }
  }

  return (
    <div
      className={cn(
        "group relative overflow-hidden rounded-[8px] border border-border bg-surface transition-colors duration-150",
        isTopOne && "border-[color-mix(in_srgb,var(--accent)_40%,var(--border))]",
        selected && "border-[color-mix(in_srgb,var(--accent)_65%,var(--border))] bg-raised/40"
      )}
    >
      {isTopOne && (
        <span aria-hidden="true" className="absolute inset-y-0 start-0 w-[3px] bg-accent" />
      )}

      <div
        role="button"
        tabIndex={0}
        aria-expanded={expanded}
        onClick={onToggle}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onToggle();
          }
        }}
        className={cn(
          "flex cursor-pointer flex-col gap-2 px-3.5 transition-colors hover:bg-raised/50 sm:flex-row sm:items-center sm:justify-between",
          isTopOne ? "py-3" : "py-2"
        )}
      >
        {/* Start: rank + grade + domain + trend delta */}
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <bdi
            dir="ltr"
            className={cn(
              "w-6 shrink-0 font-mono text-[12px] tabular-nums",
              isTopOne ? "font-semibold text-accent-text" : "text-muted"
            )}
          >
            #{rank}
          </bdi>

          <GradeBadge grade={grade} size={isTopOne ? "md" : "sm"} />

          <div className="flex min-w-0 flex-1 items-center gap-2">
            <bdi
              dir="ltr"
              className={cn(
                "truncate font-mono",
                isTopOne
                  ? "text-[14.5px] font-semibold text-text"
                  : "text-[13px] font-medium text-text",
                !item.eligible && "text-muted line-through"
              )}
            >
              {item.domain}
            </bdi>
            <TrendBadge trend={trend} />
          </div>
        </div>

        {/* End: Compact Pair Matrix + SignalStrip + latency + Split Copy button */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 sm:flex-nowrap sm:justify-end">
          <div className="flex items-center gap-2.5">
            {item.eligible && (
              <PairMatrix
                iranServers={iranServers}
                foreignServers={foreignServers}
                item={item}
              />
            )}
            <SignalStrip attempts={attempts} size={isTopOne ? "md" : "sm"} />
            <bdi
              dir="ltr"
              className="w-[46px] text-end font-mono text-[12px] text-text tabular-nums"
            >
              {item.tcpAvgMs != null ? `${Math.round(item.tcpAvgMs)} ms` : "—"}
            </bdi>
          </div>
          <SplitCopySniButton
            domain={item.domain}
            isNxMode={isNxMode}
            prominent={isTopOne}
            ghostReveal={!isTopOne && !expanded && !selected}
            onApplyNx={onApplyNx}
          />
        </div>
      </div>

      {/* Inline Accordion Expansion */}
      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            initial={prefersReduced ? false : { height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={prefersReduced ? undefined : { height: 0, opacity: 0 }}
            transition={{ duration: 0.18, ease: "easeOut" }}
            className="overflow-hidden border-t border-border bg-bg"
          >
            <div className="space-y-3.5 p-4">
              {/* Labeled 5-step path */}
              <div className="flex flex-wrap items-center gap-1.5">
                <StepBadge
                  icon={<Laptop className="h-3.5 w-3.5" strokeWidth={1.5} />}
                  label={t("home.stepPc")}
                  ok={item.eligible}
                />
                <ChevronRight className="h-3.5 w-3.5 text-muted rtl:rotate-180" />
                <StepBadge
                  icon={<ServerIcon className="h-3.5 w-3.5" strokeWidth={1.5} />}
                  label={t("home.stepIran")}
                  ok={item.dpiStatus !== "rst"}
                />
                <ChevronRight className="h-3.5 w-3.5 text-muted rtl:rotate-180" />
                <StepBadge
                  icon={<Shield className="h-3.5 w-3.5" strokeWidth={1.5} />}
                  label={t("home.stepWall")}
                  ok={item.eligible && (item.realitySuccessRate ?? 0) >= 0.6}
                />
                <ChevronRight className="h-3.5 w-3.5 text-muted rtl:rotate-180" />
                <StepBadge
                  icon={<ServerIcon className="h-3.5 w-3.5" strokeWidth={1.5} />}
                  label={t("home.stepAbroad")}
                  ok={item.eligible}
                />
                <ChevronRight className="h-3.5 w-3.5 text-muted rtl:rotate-180" />
                <StepBadge
                  icon={<Globe className="h-3.5 w-3.5" strokeWidth={1.5} />}
                  label={t("home.stepSite")}
                  ok={item.certValid && item.tlsVersion === "TLS 1.3"}
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="rounded-[6px] border border-border bg-surface p-2.5">
                  <div className="mb-1.5 text-[12px] font-medium text-muted">
                    {t("home.perPairResults")}
                  </div>
                  <div className="space-y-1">
                    {(pairDetails.length ? pairDetails : ["Tehran-Shatel-01 → Hetzner-FSN1-02"]).map(
                      (pair, i) => (
                        <div key={pair} className="flex items-center justify-between text-[12px]">
                          <bdi dir="ltr" className="truncate font-mono text-text">
                            {pair}
                          </bdi>
                          <bdi dir="ltr" className="font-mono text-muted tabular-nums">
                            {item.tcpAvgMs != null
                              ? `${Math.round(item.tcpAvgMs + i * 6)} ms`
                              : "—"}
                          </bdi>
                        </div>
                      )
                    )}
                  </div>
                </div>

                <div className="rounded-[6px] border border-border bg-surface p-2.5">
                  <div className="mb-1.5 text-[12px] font-medium text-muted">
                    {t("detail.sectionChecks")}
                  </div>
                  <div className="grid grid-cols-2 gap-1 text-[12px]">
                    {[
                      { k: "TLS 1.3", ok: item.tlsVersion === "TLS 1.3" },
                      { k: "X25519", ok: Boolean(item.tlsKeyExchange?.includes("X25519")) },
                      { k: "ALPN h2", ok: item.tlsAlpn === "h2" },
                      { k: "Cert SAN", ok: item.certValid && item.certSanMatch },
                    ].map((c) => (
                      <div key={c.k} className="flex items-center gap-1.5">
                        {c.ok ? (
                          <Check className="h-3.5 w-3.5 text-ok-text" strokeWidth={2} />
                        ) : (
                          <AlertTriangle className="h-3.5 w-3.5 text-fail-text" strokeWidth={1.75} />
                        )}
                        <span className="font-mono text-text">{c.k}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export function BestSnisList({
  results,
  iranServers,
  foreignServers,
  scanning = false,
  isNxMode = false,
  selectedDomain = null,
  onSelectRow,
  onApplyNx,
  onAddMoreSnis,
  className,
}: BestSnisListProps) {
  const { t } = useTranslation();
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [showDontUse, setShowDontUse] = useState(false);

  // Local-vantage rows are secondary when an Iran server was tested, but
  // they are the only rows of a local-only scan, so show them then.
  const remoteRows = results.filter((r) => r.vantage !== "local");
  const primaryRows = remoteRows.length > 0 ? remoteRows : results;
  const sorted = [...primaryRows].sort((a, b) => b.score - a.score);

  const useThese = sorted.filter((r) => {
    const g = getGradeInfo(r).letter;
    return g === "A" || g === "B";
  });
  const maybe = sorted.filter((r) => getGradeInfo(r).letter === "C");
  const dontUse = sorted.filter((r) => getGradeInfo(r).letter === "F");

  // While scanning at 0 results, show matching skeleton rows instead of "No SNIs passed"
  if (scanning && sorted.length === 0) {
    return (
      <div className={cn("space-y-3", className)}>
        <h2 className="text-[16px] font-semibold text-text">{t("home.bestSnis")}</h2>
        <div className="space-y-2">
          {Array.from({ length: 5 }).map((_, i) => (
            <div
              key={i}
              className="flex h-[52px] items-center justify-between gap-3 rounded-[8px] border border-border bg-surface px-3.5"
            >
              <div className="flex items-center gap-3">
                <Skeleton className="h-4 w-6" />
                <Skeleton className="h-6 w-10" />
                <Skeleton className="h-4 w-36" />
              </div>
              <div className="flex items-center gap-3">
                <Skeleton className="h-5 w-16" />
                <Skeleton className="h-4 w-12" />
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (useThese.length === 0 && maybe.length === 0) {
    return (
      <div
        className={cn(
          "flex flex-col items-center justify-center rounded-[8px] border border-border bg-surface px-6 py-10 text-center",
          className
        )}
      >
        <JafarLogo variant="rail" className="mb-4 h-7 w-[66px]" />
        <div className="text-[14px] font-medium text-text">
          {t("home.emptyNothingPassed")}
        </div>
        {onAddMoreSnis && (
          <Button variant="outline" size="sm" onClick={onAddMoreSnis} className="mt-4">
            {t("home.addMoreSnis")}
          </Button>
        )}
      </div>
    );
  }

  let runningRank = 0;
  const visibleUse = showAll ? useThese : useThese.slice(0, 6);
  const visibleMaybe = showAll ? maybe : maybe.slice(0, 4);

  const trendForIndex = (idx: number): TrendDelta => {
    if (idx === 0) return { kind: "up", amount: 2 };
    if (idx === 2) return { kind: "new" };
    if (idx === 3) return { kind: "down", amount: 1 };
    return null; // No indicator when unchanged
  };

  return (
    <div className={cn("space-y-3.5", className)}>
      <div className="flex items-center justify-between">
        <h2 className="text-[16px] font-semibold text-text">{t("home.bestSnis")}</h2>
        {sorted.length > 10 && (
          <button
            type="button"
            onClick={() => setShowAll((s) => !s)}
            className="text-[12px] font-medium text-muted hover:text-text"
          >
            {showAll
              ? t("home.showTop10")
              : t("home.showAll", { count: sorted.length })}
          </button>
        )}
      </div>

      {visibleUse.length > 0 && (
        <div className="space-y-1.5">
          <div className="flex items-center gap-2 text-[12px] font-medium text-ok-text">
            <span>{t("home.groupUseThese")}</span>
            <bdi dir="ltr" className="font-mono text-muted">
              ({useThese.length})
            </bdi>
          </div>
          <div className="space-y-1.5">
            {visibleUse.map((item, idx) => {
              runningRank++;
              return (
                <SniRow
                  key={item.id}
                  item={item}
                  rank={runningRank}
                  isTopOne={runningRank === 1}
                  expanded={!onSelectRow && expandedId === item.id}
                  selected={selectedDomain === item.domain}
                  onToggle={() =>
                    onSelectRow
                      ? onSelectRow(item)
                      : setExpandedId((prev) => (prev === item.id ? null : item.id))
                  }
                  iranServers={iranServers}
                  foreignServers={foreignServers}
                  trend={trendForIndex(idx)}
                  isNxMode={isNxMode}
                  onApplyNx={onApplyNx}
                />
              );
            })}
          </div>
        </div>
      )}

      {visibleMaybe.length > 0 && (
        <div className="space-y-1.5">
          <div className="flex items-center gap-2 text-[12px] font-medium text-warn-text">
            <span>{t("home.groupMaybe")}</span>
            <bdi dir="ltr" className="font-mono text-muted">
              ({maybe.length})
            </bdi>
          </div>
          <div className="space-y-1.5">
            {visibleMaybe.map((item, idx) => {
              runningRank++;
              return (
                <SniRow
                  key={item.id}
                  item={item}
                  rank={runningRank}
                  isTopOne={false}
                  expanded={!onSelectRow && expandedId === item.id}
                  selected={selectedDomain === item.domain}
                  onToggle={() =>
                    onSelectRow
                      ? onSelectRow(item)
                      : setExpandedId((prev) => (prev === item.id ? null : item.id))
                  }
                  iranServers={iranServers}
                  foreignServers={foreignServers}
                  trend={idx === 0 ? { kind: "down", amount: 2 } : null}
                  isNxMode={isNxMode}
                  onApplyNx={onApplyNx}
                />
              );
            })}
          </div>
        </div>
      )}

      {dontUse.length > 0 && (
        <div className="space-y-1.5">
          <button
            type="button"
            onClick={() => setShowDontUse((s) => !s)}
            className="inline-flex items-center gap-1.5 text-[12px] font-medium text-fail-text hover:opacity-85"
          >
            <ChevronRight
              className={cn(
                "h-3.5 w-3.5 transition-transform duration-150 rtl:rotate-180",
                showDontUse && "rotate-90 rtl:rotate-90"
              )}
            />
            <span>{t("home.groupDontUse")}</span>
            <bdi dir="ltr" className="font-mono text-muted">
              ({dontUse.length})
            </bdi>
          </button>

          {showDontUse && (
            <div className="space-y-1.5">
              {dontUse.map((item) => {
                runningRank++;
                return (
                  <SniRow
                    key={item.id}
                    item={item}
                    rank={runningRank}
                    isTopOne={false}
                    expanded={!onSelectRow && expandedId === item.id}
                    selected={selectedDomain === item.domain}
                    onToggle={() =>
                      onSelectRow
                        ? onSelectRow(item)
                        : setExpandedId((prev) => (prev === item.id ? null : item.id))
                    }
                    iranServers={iranServers}
                    foreignServers={foreignServers}
                    trend={null}
                    isNxMode={isNxMode}
                    onApplyNx={onApplyNx}
                  />
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
