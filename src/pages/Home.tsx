import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Check,
  Clock,
  Laptop,
  Server as ServerIcon,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import type { ScanResult, Server, ServerInput, ServerRole } from "@/lib/types";
import { getGradeInfo, type GradeInfo } from "@/lib/grades";
import {
  NetworkPathDiagram,
  type NxTopologyLink,
} from "@/components/jafar/NetworkPathDiagram";
import { BestSnisList } from "@/components/jafar/BestSnisList";
import { GradeBadge } from "@/components/jafar/GradeBadge";
import { JafarLogo } from "@/components/jafar/JafarLogo";
import { ServerDialog } from "@/components/jafar/ServerDialog";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export type HomeState = "not_connected" | "ready" | "scanning" | "done";

interface HomePageProps {
  servers: Server[];
  selectedIranIds: string[];
  selectedForeignIds: string[];
  onChangeSelection: (iranIds: string[], foreignIds: string[]) => void;
  allResults: ScanResult[];
  localMode: boolean;
  currentActiveSni?: string;
  lastScanRelative?: string | null;
  isNxMode?: boolean;
  nxLinks?: NxTopologyLink[];
  nxNewNodeIds?: string[];
  nxMissingAgentIds?: string[];
  forcedState?: HomeState | null;
  forcedDialog?: "empty" | "filled" | "connecting" | "tofu" | "error" | null;
  autoDemoScan?: boolean;
  onSaveServer: (input: ServerInput) => Promise<void>;
  onOpenLibrary: () => void;
  onScanningChange?: (scanning: boolean) => void;
  onScanProgressChange?: (progress: number) => void;
  onScanSuccessPulse?: () => void;
}

interface LiveFeedItem {
  id: string;
  domain: string;
  grade: GradeInfo;
}

const SPRING_CALM = { type: "spring" as const, stiffness: 380, damping: 34, mass: 0.9 };
const TREND_VALUES = [58, 62, 60, 65, 71, 68, 74, 77, 79, 80];

function PassRateTrendCard() {
  const { t, i18n } = useTranslation();
  const isFa = i18n.language === "fa";
  const w = 280;
  const h = 72;
  const padX = 8;
  const padY = 10;
  const stepX = (w - padX * 2) / (TREND_VALUES.length - 1);

  const pts = TREND_VALUES.map((v, i) => {
    const x = padX + i * stepX;
    const y = h - padY - ((v - 40) / 60) * (h - padY * 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(" ");

  const last = TREND_VALUES[TREND_VALUES.length - 1];

  return (
    <div className="rounded-[8px] border border-border bg-surface p-4">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-[13px] font-medium text-text">{t("home.trendTitle")}</h3>
        <div className="flex items-baseline gap-2">
          <bdi dir="ltr" className="font-mono text-[11px] font-medium text-ok-text tabular-nums">
            +22 pts
          </bdi>
          <bdi dir="ltr" className="font-mono text-[14px] font-semibold text-text tabular-nums">
            {last}%
          </bdi>
        </div>
      </div>

      <div dir="ltr" className="mt-3">
        <svg viewBox={`0 0 ${w} ${h}`} className="h-[72px] w-full overflow-visible">
          <line x1={padX} y1={padY} x2={w - padX} y2={padY} stroke="var(--border)" strokeWidth="1" strokeDasharray="3 3" />
          <line x1={padX} y1={h - padY} x2={w - padX} y2={h - padY} stroke="var(--border)" strokeWidth="1" />
          <polyline
            fill="none"
            stroke="var(--line-active)"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            points={pts}
          />
          {TREND_VALUES.map((v, i) => {
            if (i !== 0 && i !== TREND_VALUES.length - 1) return null;
            const x = padX + i * stepX;
            const y = h - padY - ((v - 40) / 60) * (h - padY * 2);
            return <circle key={i} cx={x} cy={y} r="3" fill="var(--line-active)" />;
          })}
        </svg>
        <div className="mt-1 flex items-center justify-between font-mono text-[11px] text-muted">
          <span>-10</span>
          <span>Now</span>
        </div>
      </div>

      <div className="mt-3 flex items-center gap-1.5 border-t border-border pt-2.5 text-[12px] text-muted">
        <Clock className="h-3.5 w-3.5 shrink-0" strokeWidth={1.5} />
        <span>{t("home.nextScan", { time: isFa ? "۵ ساعت دیگر" : "in 5h 45m" })}</span>
      </div>
    </div>
  );
}

export function HomePage({
  servers,
  selectedIranIds,
  selectedForeignIds,
  onChangeSelection,
  allResults,
  localMode,
  currentActiveSni = "swcdn.apple.com",
  lastScanRelative,
  isNxMode = false,
  nxLinks,
  nxNewNodeIds,
  nxMissingAgentIds,
  forcedState,
  forcedDialog = null,
  autoDemoScan = false,
  onSaveServer,
  onOpenLibrary,
  onScanningChange,
  onScanProgressChange,
  onScanSuccessPulse,
}: HomePageProps) {
  const { t, i18n } = useTranslation();
  const isFa = i18n.language === "fa";
  const prefersReduced = useReducedMotion();

  const [viewportWidth, setViewportWidth] = useState<number>(
    typeof window !== "undefined" ? window.innerWidth : 1440
  );
  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  const isMobile = viewportWidth < 768;

  const iranServers = useMemo(() => servers.filter((s) => s.role === "iran"), [servers]);
  const foreignServers = useMemo(() => servers.filter((s) => s.role === "foreign"), [servers]);

  const primaryResults = useMemo(
    () => allResults.filter((r) => r.vantage !== "local"),
    [allResults]
  );

  const derivedInitial: HomeState =
    iranServers.length === 0 || foreignServers.length === 0
      ? "not_connected"
      : primaryResults.length > 0
        ? "done"
        : "ready";

  const [internalState, setInternalState] = useState<HomeState>(
    autoDemoScan ? "ready" : (forcedState ?? derivedInitial)
  );
  const [mapCollapsed, setMapCollapsed] = useState<boolean>(
    (forcedState ?? derivedInitial) === "done" && !isNxMode
  );
  const [scanHovered, setScanHovered] = useState(false);
  const [modalRole, setModalRole] = useState<ServerRole | null>(
    forcedDialog ? "iran" : null
  );
  const [preset, setPreset] = useState<"all" | "last" | "primary">("all");
  const [applyModalDomain, setApplyModalDomain] = useState<string | null>(null);
  const [appliedBackup, setAppliedBackup] = useState<{ oldSni: string; newSni: string; target: string } | null>(null);
  const [agentModalServer, setAgentModalServer] = useState<Server | null>(null);

  // Live scanning state: unique domains, zero duplicates, real progressive list fill
  const [scannedIndex, setScannedIndex] = useState(
    forcedState === "scanning" ? 6 : primaryResults.length
  );

  const state: HomeState = forcedState ?? internalState;

  useEffect(() => {
    onScanningChange?.(state === "scanning");
  }, [state, onScanningChange]);

  useEffect(() => {
    if (state !== "scanning") {
      onScanProgressChange?.(0);
      return;
    }
    const denom = Math.max(primaryResults.length, 1);
    onScanProgressChange?.(Math.min(1, Math.max(0.05, scannedIndex / denom)));
  }, [state, scannedIndex, primaryResults.length, onScanProgressChange]);

  // Auto-start demo scan for recording a full Ready -> Scanning -> Done video
  useEffect(() => {
    if (!autoDemoScan) return;
    const t1 = window.setTimeout(() => {
      setMapCollapsed(false);
      setScannedIndex(0);
      setInternalState("scanning");
    }, 1800);
    return () => window.clearTimeout(t1);
  }, [autoDemoScan]);

  // Progressive scan runner (fills results list live; auto hands over to Done at 120/120)
  useEffect(() => {
    if (state !== "scanning") return;
    if (forcedState === "scanning") return;

    const total = Math.max(primaryResults.length, 10);
    const intervalMs = autoDemoScan ? 1400 : 480;
    const id = window.setInterval(() => {
      setScannedIndex((prev) => {
        const next = prev + 1;
        if (next >= total) {
          window.clearInterval(id);
          // Hand over to Done immediately after final item renders
          window.setTimeout(() => {
            setInternalState("done");
            setMapCollapsed(true);
            onScanSuccessPulse?.();
          }, 220);
          return total;
        }
        return next;
      });
    }, intervalMs);

    return () => window.clearInterval(id);
  }, [state, forcedState, primaryResults.length, autoDemoScan, onScanSuccessPulse]);

  // Keyboard shortcut: Cmd+Enter / Ctrl+Enter starts scan
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && state !== "not_connected" && state !== "scanning") {
        e.preventDefault();
        setScannedIndex(0);
        setInternalState("scanning");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [state]);

  const activeResults =
    state === "scanning"
      ? primaryResults.slice(0, Math.min(scannedIndex, primaryResults.length))
      : state === "done"
        ? primaryResults
        : primaryResults;

  // Unique live feed (last 5 tested, newest first, keyed by unique result id)
  const liveFeed: LiveFeedItem[] = useMemo(() => {
    const slice = primaryResults.slice(0, Math.max(1, scannedIndex));
    return [...slice]
      .reverse()
      .slice(0, 5)
      .map((r) => ({ id: r.id, domain: r.domain, grade: getGradeInfo(r) }));
  }, [primaryResults, scannedIndex]);

  const totalScanDisplay = 120;
  const doneDisplay =
    state === "scanning"
      ? Math.min(totalScanDisplay, Math.round((scannedIndex / Math.max(primaryResults.length, 1)) * totalScanDisplay))
      : totalScanDisplay;

  const outcomeCounts = useMemo(() => {
    let ok = 0;
    let warn = 0;
    let fail = 0;
    for (const r of activeResults) {
      const g = getGradeInfo(r).letter;
      if (g === "A" || g === "B") ok++;
      else if (g === "C") warn++;
      else fail++;
    }
    const denom = Math.max(primaryResults.length, 1);
    return {
      okPct: (ok / denom) * 100,
      warnPct: (warn / denom) * 100,
      failPct: (fail / denom) * 100,
    };
  }, [activeResults, primaryResults.length]);

  const selectedServerCount = selectedIranIds.length + selectedForeignIds.length;
  const selectedIranServers = iranServers.filter((s) => selectedIranIds.includes(s.id));
  const selectedForeignServers = foreignServers.filter((s) => selectedForeignIds.includes(s.id));

  const applyPreset = (p: "all" | "last" | "primary") => {
    setPreset(p);
    if (p === "all") {
      onChangeSelection(
        iranServers.map((s) => s.id),
        foreignServers.map((s) => s.id)
      );
    } else if (p === "primary") {
      onChangeSelection(
        iranServers.slice(0, 1).map((s) => s.id),
        foreignServers.slice(0, 1).map((s) => s.id)
      );
    } else {
      onChangeSelection(
        iranServers.slice(0, 2).map((s) => s.id),
        foreignServers.slice(0, 2).map((s) => s.id)
      );
    }
  };

  const toggleIran = (id: string) => {
    const next = selectedIranIds.includes(id)
      ? selectedIranIds.filter((x) => x !== id)
      : [...selectedIranIds, id];
    onChangeSelection(next, selectedForeignIds);
  };

  const toggleForeign = (id: string) => {
    const next = selectedForeignIds.includes(id)
      ? selectedForeignIds.filter((x) => x !== id)
      : [...selectedForeignIds, id];
    onChangeSelection(selectedIranIds, next);
  };

  const currentConfigResult = primaryResults.find((r) => r.domain === currentActiveSni);
  const currentConfigGrade = currentConfigResult ? getGradeInfo(currentConfigResult) : null;

  const changes = useMemo(
    () => [
      {
        id: "chg-1",
        kind: "drop" as const,
        serverChip: "Tehran-Shatel-01",
        before: isFa ? "www.samsung.com روی " : "www.samsung.com dropped A → C on ",
        after: isFa ? " از A به C افت کرد" : "",
        time: isFa ? "۱۴ دقیقه پیش" : "14m ago",
      },
      {
        id: "chg-2",
        kind: "up" as const,
        serverChip: null as string | null,
        before: isFa ? "۳ دامنه جدید با موفقیت عبور کردند" : "3 new SNIs passed",
        after: "",
        time: isFa ? "۱۴ دقیقه پیش" : "14m ago",
      },
      {
        id: "chg-3",
        kind: "up" as const,
        serverChip: null as string | null,
        before: isFa
          ? "تأخیر www.hetzner.com به 74 ms کاهش یافت"
          : "www.hetzner.com latency improved to 74 ms",
        after: "",
        time: isFa ? "۶ ساعت پیش" : "6h ago",
      },
    ],
    [isFa]
  );

  // --- STATE 1: ONBOARDING (FIRST RUN — NO SERVERS) ---
  if (state === "not_connected") {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center overflow-y-auto bg-bg px-4 py-10 sm:px-6">
        <div className="flex w-full max-w-[680px] flex-col items-center text-center">
          {/* Large wordmark (>= 100px) with tagline */}
          <JafarLogo
            variant="wordmark"
            scanning
            className="h-[96px] w-auto sm:h-[116px]"
          />

          <p className="mt-4 text-[15px] text-muted">
            {isFa
              ? "برای شروع تست SNI، روش اتصال را انتخاب کنید."
              : "Choose how to test SNIs through the filter."}
          </p>

          {/* Two large choice cards */}
          <div className="mt-8 grid w-full grid-cols-1 gap-4 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => setModalRole("iran")}
              className="group flex flex-col items-start rounded-[8px] border border-border bg-surface p-6 text-start transition-all duration-150 hover:-translate-y-0.5 hover:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-text"
            >
              <div className="flex h-10 w-10 items-center justify-center rounded-[8px] border border-border bg-raised text-accent-text">
                <ServerIcon className="h-5 w-5" strokeWidth={1.5} />
              </div>
              <div className="mt-4 text-[16px] font-semibold text-text">
                {isFa ? "افزودن سرور ایران" : "Add Iran server"}
              </div>
              <div className="mt-1 text-[13px] text-muted">
                {isFa ? "تست از سرورهای ایران و خارج" : "Test from your VPS in Iran"}
              </div>
            </button>

            <button
              type="button"
              onClick={() => setInternalState("ready")}
              className="group flex flex-col items-start rounded-[8px] border border-border bg-surface p-6 text-start transition-all duration-150 hover:-translate-y-0.5 hover:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-text"
            >
              <div className="flex h-10 w-10 items-center justify-center rounded-[8px] border border-border bg-raised text-text">
                <Laptop className="h-5 w-5" strokeWidth={1.5} />
              </div>
              <div className="mt-4 text-[16px] font-semibold text-text">
                {isFa ? "تست فقط از همین سیستم" : "Test from this PC only"}
              </div>
              <div className="mt-1 text-[13px] text-muted">
                {isFa ? "بدون نیاز به SSH" : "Use your home or mobile ISP"}
              </div>
            </button>
          </div>
        </div>

        <AnimatePresence>
          {modalRole && (
            <ServerDialog
              mode="add"
              initialRole={modalRole}
              forcedDemoState={forcedDialog}
              onClose={() => setModalRole(null)}
              onSubmit={async (input) => {
                await onSaveServer(input);
                setInternalState("ready");
              }}
            />
          )}
        </AnimatePresence>
      </div>
    );
  }

  // --- STATES 2, 3, 4: READY / SCANNING / DONE (FULLER HOME) ---
  return (
    <div className="relative flex h-full w-full flex-col overflow-y-auto bg-bg">
      <div className="mx-auto flex w-full max-w-[1220px] flex-col gap-6 px-4 py-5 pb-24 sm:px-6 md:pb-8">
        {/* Preset bar above the multi-server map */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            {(
              [
                { id: "all", label: t("home.presetAll") },
                { id: "last", label: t("home.presetLastUsed") },
                { id: "primary", label: t("home.presetPrimary") },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => applyPreset(item.id)}
                className={cn(
                  "h-8 rounded-[6px] border px-3 text-[12px] font-medium transition-colors duration-120",
                  preset === item.id
                    ? "border-accent bg-[color-mix(in_srgb,var(--accent)_12%,transparent)] text-accent-text"
                    : "border-border bg-surface text-muted hover:bg-raised hover:text-text"
                )}
              >
                {item.label}
              </button>
            ))}
          </div>

          <span className="text-[12px] text-muted">
            {lastScanRelative
              ? t("home.lastScan", { time: lastScanRelative })
              : t("home.lastScanNever")}
          </span>
        </div>

        {/* Multi-server Hero Network Map (collapses to compact ~200px strip in Done) */}
        <NetworkPathDiagram
          iranServers={iranServers}
          foreignServers={foreignServers}
          selectedIranIds={selectedIranIds}
          selectedForeignIds={selectedForeignIds}
          localMode={localMode}
          scanning={state === "scanning"}
          done={state === "done"}
          collapsed={state === "done" && mapCollapsed}
          vertical={isMobile}
          nxLinks={nxLinks}
          nxNewNodeIds={nxNewNodeIds}
          nxMissingAgentIds={nxMissingAgentIds}
          onToggleCollapse={() => setMapCollapsed((c) => !c)}
          onToggleIran={toggleIran}
          onToggleForeign={toggleForeign}
          onEnableAgent={(srv) => setAgentModalServer(srv)}
        />

        {/* Hero Scan Button <-> Shared-layout morph to Segmented Progress Bar + Cancel */}
        <div className="flex flex-col items-center gap-4">
          {state === "scanning" ? (
            <motion.div
              layoutId="jafar-scan-stage"
              transition={SPRING_CALM}
              className="grid w-full grid-cols-1 items-center gap-6 rounded-[12px] border border-border bg-surface p-4 md:grid-cols-12"
            >
              {/* Counter + Multi-color segmented progress bar + Cancel */}
              <div className="flex flex-col items-center gap-3 md:col-span-5">
                <div className="flex items-center gap-3">
                  <JafarLogo variant="icon" scanning className="h-10 w-10" />
                  <div
                    dir="ltr"
                    className="font-mono text-[28px] font-semibold leading-none text-text tabular-nums"
                  >
                    {doneDisplay}
                    <span className="text-muted"> / {totalScanDisplay}</span>
                  </div>
                </div>

                <div
                  dir="ltr"
                  className="flex h-2 w-full max-w-[300px] overflow-hidden rounded-full bg-raised"
                >
                  <motion.div
                    className="h-full bg-ok"
                    animate={{ width: `${outcomeCounts.okPct}%` }}
                    transition={SPRING_CALM}
                  />
                  <motion.div
                    className="h-full bg-warn"
                    animate={{ width: `${outcomeCounts.warnPct}%` }}
                    transition={SPRING_CALM}
                  />
                  <motion.div
                    className="h-full bg-fail"
                    animate={{ width: `${outcomeCounts.failPct}%` }}
                    transition={SPRING_CALM}
                  />
                </div>

                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setInternalState("ready")}
                  className="min-h-[36px] px-4"
                >
                  {t("home.cancel")}
                </Button>
              </div>

              {/* Live 5-domain feed (flex-col + AnimatePresence popLayout + unique keys = zero overlap) */}
              <div className="flex h-[168px] flex-col overflow-hidden rounded-[8px] border border-border bg-bg px-3 py-1 md:col-span-7">
                <AnimatePresence mode="popLayout" initial={false}>
                  {liveFeed.map((item, idx) => {
                    const Icon =
                      item.grade.shape === "check"
                        ? Check
                        : item.grade.shape === "triangle"
                          ? AlertTriangle
                          : X;
                    const iconTone =
                      item.grade.letter === "A" || item.grade.letter === "B"
                        ? "text-ok-text"
                        : item.grade.letter === "C"
                          ? "text-warn-text"
                          : "text-fail-text";
                    const fade = idx === 4 ? 0.35 : idx === 3 ? 0.65 : 1;

                    return (
                      <motion.div
                        key={item.id}
                        layout="position"
                        initial={prefersReduced ? false : { opacity: 0, y: -12 }}
                        animate={{ opacity: fade, y: 0 }}
                        exit={prefersReduced ? undefined : { opacity: 0, height: 0 }}
                        transition={{ duration: 0.16, ease: "easeOut" }}
                        className="flex h-8 shrink-0 items-center justify-between gap-2"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <Icon className={cn("h-3.5 w-3.5 shrink-0", iconTone)} strokeWidth={2} />
                          <bdi dir="ltr" className="truncate font-mono text-[13px] text-text">
                            {item.domain}
                          </bdi>
                        </div>
                        <GradeBadge grade={item.grade} size="sm" />
                      </motion.div>
                    );
                  })}
                </AnimatePresence>
              </div>
            </motion.div>
          ) : (
            !isMobile && (
              <motion.button
                layoutId="jafar-scan-stage"
                type="button"
                disabled={selectedServerCount === 0}
                onMouseEnter={() => setScanHovered(true)}
                onMouseLeave={() => setScanHovered(false)}
                onClick={() => {
                  setMapCollapsed(false);
                  setScannedIndex(0);
                  setInternalState("scanning");
                }}
                whileHover={prefersReduced ? undefined : { y: -1 }}
                whileTap={prefersReduced ? undefined : { scale: 0.99 }}
                transition={SPRING_CALM}
                className="inline-flex h-16 min-w-[320px] items-center justify-between gap-5 rounded-[12px] bg-accent px-6 text-accent-fg transition-[filter] duration-150 hover:brightness-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-bg disabled:opacity-45"
              >
                <span className="flex items-center gap-3.5">
                  <JafarLogo
                    variant="mark"
                    scanning={scanHovered}
                    className="h-6 w-auto text-accent-fg"
                  />
                  <span className="text-[16px] font-semibold">
                    {selectedServerCount > 2
                      ? t("home.scanServers", { count: selectedServerCount })
                      : t("home.scanCta")}
                  </span>
                </span>
                <kbd
                  dir="ltr"
                  className="rounded-[5px] border border-black/20 bg-black/10 px-2 py-0.5 font-mono text-[12px] font-medium text-accent-fg/80"
                >
                  ⌘↵
                </kbd>
              </motion.button>
            )
          )}
        </div>

        {/* Fuller Home: Two-column layout on wide screens (Best SNIs left, Fleet/Config/Changes/Trend right), 24px gap */}
        {appliedBackup && (
          <div className="flex items-center justify-between gap-3 rounded-[8px] border border-[color-mix(in_srgb,var(--ok)_40%,transparent)] bg-[color-mix(in_srgb,var(--ok)_10%,transparent)] px-4 py-2.5 text-[13px]">
            <span className="text-text">
              Applied <bdi dir="ltr" className="font-mono font-medium">{appliedBackup.newSni}</bdi> to{" "}
              <bdi dir="ltr" className="font-mono">{appliedBackup.target}</bdi>
            </span>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setAppliedBackup(null)}
            >
              Undo
            </Button>
          </div>
        )}

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left (wider): Ranked Best SNIs Leaderboard */}
          <div className="lg:col-span-8">
            <BestSnisList
              results={activeResults}
              iranServers={selectedIranServers}
              foreignServers={selectedForeignServers}
              scanning={state === "scanning"}
              isNxMode={isNxMode}
              onApplyNx={(domain) => setApplyModalDomain(domain)}
              onAddMoreSnis={onOpenLibrary}
            />
          </div>

          {/* Right column: Current config, compact Fleet status, What changed, Pass-rate trend */}
          <div className="flex flex-col gap-4 lg:col-span-4">
            {/* Current config check */}
            {currentConfigGrade && (
              <div className="rounded-[8px] border border-border bg-surface p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2 text-[13px] font-medium text-text">
                    <ShieldCheck className="h-4 w-4 text-ok-text" strokeWidth={1.6} />
                    {t("home.currentConfig")}
                  </span>
                  <GradeBadge grade={currentConfigGrade} size="sm" />
                </div>
                <div className="mt-2 flex items-center justify-between gap-2">
                  <bdi dir="ltr" className="truncate font-mono text-[13px] text-text">
                    {appliedBackup ? appliedBackup.newSni : currentActiveSni}
                  </bdi>
                  <span
                    className={cn(
                      "text-[12px] font-medium",
                      currentConfigGrade.letter === "A" || currentConfigGrade.letter === "B"
                        ? "text-ok-text"
                        : "text-warn-text"
                    )}
                  >
                    {currentConfigGrade.letter === "A" || currentConfigGrade.letter === "B"
                      ? t("home.currentConfigOk")
                      : t("home.currentConfigWarn")}
                  </span>
                </div>
              </div>
            )}

            {/* Fleet status: compact summary ("5 of 5 ready") + dots; list only problem servers */}
            {(() => {
              const allSelected = [...selectedIranServers, ...selectedForeignServers];
              const problemServers = allSelected.filter((s) =>
                (nxMissingAgentIds ?? []).includes(s.id)
              );
              const readyCount = allSelected.length - problemServers.length;
              return (
                <div className="rounded-[8px] border border-border bg-surface p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-[13px] font-medium text-text">
                      {t("home.fleetStatus")}
                    </h3>
                    <bdi dir="ltr" className="font-mono text-[12px] text-ok-text tabular-nums">
                      {readyCount}/{allSelected.length} {isFa ? "آماده" : "ready"}
                    </bdi>
                  </div>
                  <div className="mt-2.5 flex items-center gap-2">
                    {allSelected.map((srv) => {
                      const hasIssue = (nxMissingAgentIds ?? []).includes(srv.id);
                      return (
                        <span
                          key={srv.id}
                          title={`${srv.name} — ${hasIssue ? "Agent missing" : "Agent ready"}`}
                          className={cn(
                            "h-2.5 w-2.5 rounded-full",
                            hasIssue ? "bg-warn" : "bg-ok"
                          )}
                        />
                      );
                    })}
                  </div>
                  {problemServers.length > 0 && (
                    <div className="mt-3 space-y-1.5 border-t border-border pt-2.5">
                      {problemServers.map((srv) => (
                        <div
                          key={srv.id}
                          className="flex items-center justify-between gap-2 text-[12px]"
                        >
                          <bdi dir="ltr" className="truncate font-mono text-warn-text">
                            {srv.name}
                          </bdi>
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => setAgentModalServer(srv)}
                            className="h-6 px-2 text-[11px]"
                          >
                            Enable testing
                          </Button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })()}

            {/* What changed */}
            {changes.length > 0 && (
              <div className="rounded-[8px] border border-border bg-surface p-4">
                <h3 className="mb-3 text-[13px] font-medium text-text">
                  {t("home.whatChanged")}
                </h3>
                <div className="space-y-2.5">
                  {changes.map((c) => (
                    <div key={c.id} className="flex items-start gap-2 text-[12px]">
                      {c.kind === "drop" ? (
                        <ArrowDownRight
                          className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warn-text"
                          strokeWidth={2}
                        />
                      ) : c.id === "chg-2" ? (
                        <Sparkles
                          className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ok-text"
                          strokeWidth={1.75}
                        />
                      ) : (
                        <ArrowUpRight
                          className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ok-text"
                          strokeWidth={2}
                        />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="leading-relaxed text-text">
                          {c.before}
                          {c.serverChip && (
                            <bdi
                              dir="ltr"
                              className="mx-0.5 inline-block whitespace-nowrap rounded-[4px] border border-border bg-bg px-1.5 py-0.5 font-mono text-[11px] text-text"
                            >
                              {c.serverChip}
                            </bdi>
                          )}
                          {c.after}
                        </div>
                        <div className="mt-0.5 text-[11px] text-muted">{c.time}</div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* 10-scan pass-rate trend */}
            <PassRateTrendCard />
          </div>
        </div>
      </div>

      {/* Mobile sticky full-width Scan button above bottom tab bar */}
      {isMobile && state !== "scanning" && (
        <div className="fixed inset-x-0 bottom-[58px] z-30 border-t border-border bg-surface px-4 py-2.5">
          <button
            type="button"
            disabled={selectedServerCount === 0}
            onClick={() => {
              setMapCollapsed(false);
              setScannedIndex(0);
              setInternalState("scanning");
            }}
            className="flex h-12 w-full items-center justify-center gap-2.5 rounded-[10px] bg-accent text-[15px] font-semibold text-accent-fg active:brightness-95"
          >
            <JafarLogo variant="mark" className="h-5 w-auto text-accent-fg" />
            <span>
              {selectedServerCount > 2
                ? t("home.scanServers", { count: selectedServerCount })
                : t("home.scanCta")}
            </span>
          </button>
        </div>
      )}

      {/* Add / Edit server dialog (when opened on connected Home or via ?dialog=...) */}
      <AnimatePresence>
        {modalRole && (
          <ServerDialog
            mode="add"
            initialRole={modalRole}
            forcedDemoState={forcedDialog}
            onClose={() => setModalRole(null)}
            onSubmit={async (input) => {
              await onSaveServer(input);
            }}
          />
        )}
      </AnimatePresence>

      {/* NX Apply Diff + Confirm Modal */}
      <AnimatePresence>
        {applyModalDomain && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) setApplyModalDomain(null);
            }}
          >
            <div className="w-full max-w-[440px] rounded-[8px] border border-border bg-surface p-4 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-[15px] font-semibold text-text">Apply SNI to tunnel profile</h3>
                <button
                  type="button"
                  onClick={() => setApplyModalDomain(null)}
                  className="text-muted hover:text-text"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="space-y-2 rounded-[6px] border border-border bg-bg p-3 font-mono text-[12px]">
                <div className="text-muted">Target: tunnel-eu · profile #1 (REALITY)</div>
                <div className="text-muted">Affected nodes: Tehran-Shatel-01, Hetzner-FSN1-02</div>
                <div className="pt-1 text-fail-text">- {currentActiveSni}</div>
                <div className="text-ok-text">+ {applyModalDomain}</div>
              </div>
              <div className="flex justify-end gap-2">
                <Button variant="outline" size="sm" onClick={() => setApplyModalDomain(null)}>
                  Cancel
                </Button>
                <Button
                  size="sm"
                  onClick={() => {
                    setAppliedBackup({
                      oldSni: currentActiveSni,
                      newSni: applyModalDomain,
                      target: "tunnel-eu (profile #1)",
                    });
                    setApplyModalDomain(null);
                  }}
                >
                  Confirm & Apply
                </Button>
              </div>
            </div>
          </div>
        )}
      </AnimatePresence>

      {/* NX Enable Testing (SSH or One-Line Install Command) Modal */}
      <AnimatePresence>
        {agentModalServer && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) setAgentModalServer(null);
            }}
          >
            <div className="w-full max-w-[480px] rounded-[8px] border border-border bg-surface p-4 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-[15px] font-semibold text-text">
                  Enable testing · <bdi dir="ltr" className="font-mono">{agentModalServer.name}</bdi>
                </h3>
                <button
                  type="button"
                  onClick={() => setAgentModalServer(null)}
                  className="text-muted hover:text-text"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="space-y-2 rounded-[6px] border border-border bg-bg p-3">
                <div className="text-[12px] font-medium text-text">Copy install command</div>
                <pre dir="ltr" className="overflow-x-auto font-mono text-[11px] text-muted">
                  {`curl -fsSL https://jafar.local/install-agent.sh | bash -s -- --token jfr_once_8k9x2`}
                </pre>
                <div className="text-[11px] text-warn-text">
                  Note: Open the temporary responder port in your firewall; NX Panel does not open ports.
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <Button variant="outline" size="sm" onClick={() => setAgentModalServer(null)}>
                  Install over SSH
                </Button>
                <Button size="sm" onClick={() => setAgentModalServer(null)}>
                  Copy command
                </Button>
              </div>
            </div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
