import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Check,
  Clock,
  Laptop,
  Link2,
  Plus,
  Server as ServerIcon,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import * as api from "@/lib/api";
import type {
  HashemConnection,
  ScanResult,
  ScanRun,
  Server,
  ServerInput,
  ServerRole,
} from "@/lib/types";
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
  scans?: ScanRun[];
  totalSniCount?: number;
  localMode: boolean;
  isDemoMode?: boolean;
  currentActiveSni?: string;
  lastScanRelative?: string | null;
  hashemConn?: HashemConnection | null;
  hashemStatus?: "disconnected" | "connected" | "revoked";
  pendingScanDomains?: string[] | null;
  onClearPendingScan?: () => void;
  onOpenConnectHashem?: () => void;
  isNxMode?: boolean;
  nxLinks?: NxTopologyLink[];
  nxNewNodeIds?: string[];
  nxMissingAgentIds?: string[];
  forcedState?: HomeState | null;
  forcedDialog?: "empty" | "filled" | "connecting" | "tofu" | "error" | null;
  autoDemoScan?: boolean;
  onSaveServer: (input: ServerInput) => Promise<void>;
  onRefreshAll?: () => Promise<void>;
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
const SERVER_PANEL = import.meta.env.VITE_RUNTIME_MODE === "web";

const DEMO_TREND_VALUES = [58, 62, 60, 65, 71, 68, 74, 77, 79, 80];

function PassRateTrendCard({
  values,
  nextScanLabel,
}: {
  values: number[];
  nextScanLabel?: string | null;
}) {
  const { t } = useTranslation();
  if (values.length < 2) return null;
  const w = 280;
  const h = 72;
  const padX = 8;
  const padY = 10;
  const stepX = (w - padX * 2) / (values.length - 1);

  const pts = values
    .map((v, i) => {
      const x = padX + i * stepX;
      const y = h - padY - (Math.max(0, Math.min(100, v)) / 100) * (h - padY * 2);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");

  const first = values[0];
  const last = values[values.length - 1];
  const delta = last - first;

  return (
    <div className="rounded-[8px] border border-border bg-surface p-4">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-[13px] font-medium text-text">{t("home.trendTitle")}</h3>
        <div className="flex items-baseline gap-2">
          <bdi
            dir="ltr"
            className={cn(
              "font-mono text-[11px] font-medium tabular-nums",
              delta >= 0 ? "text-ok-text" : "text-fail-text"
            )}
          >
            {delta >= 0 ? `+${delta}` : delta} pts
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
          {values.map((v, i) => {
            if (i !== 0 && i !== values.length - 1) return null;
            const x = padX + i * stepX;
            const y = h - padY - (Math.max(0, Math.min(100, v)) / 100) * (h - padY * 2);
            return <circle key={i} cx={x} cy={y} r="3" fill="var(--line-active)" />;
          })}
        </svg>
        <div className="mt-1 flex items-center justify-between font-mono text-[11px] text-muted">
          <span>-{values.length}</span>
          <span>Now</span>
        </div>
      </div>

      {nextScanLabel && (
        <div className="mt-3 flex items-center gap-1.5 border-t border-border pt-2.5 text-[12px] text-muted">
          <Clock className="h-3.5 w-3.5 shrink-0" strokeWidth={1.5} />
          <span>{t("home.nextScan", { time: nextScanLabel })}</span>
        </div>
      )}
    </div>
  );
}

export function HomePage({
  servers,
  selectedIranIds,
  selectedForeignIds,
  onChangeSelection,
  allResults,
  scans = [],
  totalSniCount = 0,
  localMode,
  isDemoMode = false,
  currentActiveSni,
  lastScanRelative,
  hashemConn = null,
  hashemStatus = "disconnected",
  pendingScanDomains = null,
  onClearPendingScan,
  onOpenConnectHashem,
  isNxMode = false,
  nxLinks,
  nxNewNodeIds,
  nxMissingAgentIds,
  forcedState,
  forcedDialog = null,
  autoDemoScan = false,
  onSaveServer: _onSaveServer,
  onRefreshAll,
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
    () => allResults.filter((r) => r.vantage !== "local" || iranServers.length === 0),
    [allResults, iranServers.length]
  );

  const [localOnlyChosen, setLocalOnlyChosen] = useState(false);

  const derivedInitial: HomeState =
    iranServers.length === 0 && foreignServers.length === 0 && !localOnlyChosen
      ? "not_connected"
      : primaryResults.length > 0
        ? "done"
        : "ready";

  const [internalState, setInternalState] = useState<HomeState>(
    autoDemoScan ? "ready" : (forcedState ?? derivedInitial)
  );
  // A local-only scan already ran: reopen on its results instead of the
  // first-run chooser (the choice itself is not persisted).
  useEffect(() => {
    if (forcedState || internalState !== "not_connected") return;
    if (iranServers.length === 0 && foreignServers.length === 0 && allResults.some((r) => r.vantage === "local")) {
      setLocalOnlyChosen(true);
      setInternalState("done");
    }
  }, [forcedState, internalState, iranServers.length, foreignServers.length, allResults]);

  // Sync state when servers are loaded asynchronously from SQLite on startup
  useEffect(() => {
    if (forcedState) return;
    if (internalState === "not_connected" && (iranServers.length > 0 || foreignServers.length > 0)) {
      setInternalState(primaryResults.length > 0 ? "done" : "ready");
    }
  }, [forcedState, internalState, iranServers.length, foreignServers.length, primaryResults.length]);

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

  // Real live scan state
  const [liveResults, setLiveResults] = useState<ScanResult[]>([]);
  const [liveCompleted, setLiveCompleted] = useState(0);
  const [liveTotal, setLiveTotal] = useState(0);
  const [liveStatusMsg, setLiveStatusMsg] = useState<string | null>(null);
  const [scanErrorMsg, setScanErrorMsg] = useState<string | null>(null);
  const unlistenRef = useRef<(() => void) | null>(null);

  // Demo-only progressive index
  const [scannedIndex, setScannedIndex] = useState(
    forcedState === "scanning" ? 6 : primaryResults.length
  );

  const state: HomeState = forcedState ?? internalState;

  const startRealOrDemoScan = useCallback(
    async (overrideDomains?: string[] | null) => {
      setScanErrorMsg(null);
      setMapCollapsed(false);
      if (isDemoMode) {
        setScannedIndex(0);
        setInternalState("scanning");
        return;
      }
      setLiveResults([]);
      setLiveCompleted(0);
      setLiveTotal(overrideDomains?.length || totalSniCount || 0);
      setLiveStatusMsg(
        isFa ? "در حال آماده‌سازی اسکن…" : "Preparing scan…"
      );
      setInternalState("scanning");

      try {
        if (unlistenRef.current) {
          unlistenRef.current();
          unlistenRef.current = null;
        }
        const unlisten = await api.listenScanEvents((ev) => {
          if (ev.total && ev.total > 0) setLiveTotal(ev.total);
          if (ev.completed != null) setLiveCompleted(ev.completed);
          if (ev.eventType === "status" && ev.message) {
            setLiveStatusMsg(ev.message);
          } else if (ev.eventType === "result" && ev.result) {
            const r = ev.result;
            setLiveResults((prev) => {
              const filtered = prev.filter((x) => !(x.domain === r.domain && x.vantage === r.vantage));
              return [...filtered, r];
            });
          } else if (ev.eventType === "error" && ev.message && !ev.domain) {
            setScanErrorMsg(ev.message);
          } else if (ev.eventType === "done") {
            setInternalState("done");
            setMapCollapsed(true);
            setLiveStatusMsg(null);
            onScanSuccessPulse?.();
            onRefreshAll?.();
            if (unlistenRef.current) {
              unlistenRef.current();
              unlistenRef.current = null;
            }
          }
        });
        unlistenRef.current = unlisten;

        const includeLocal = localMode || iranServers.length === 0;
        await api.startScan({
          targetMode: overrideDomains && overrideDomains.length > 0 ? "selected" : "all",
          domains: overrideDomains && overrideDomains.length > 0 ? overrideDomains : undefined,
          includeLocal,
        });
      } catch (err) {
        setScanErrorMsg(String(err));
        setInternalState("ready");
      }
    },
    [isDemoMode, isFa, iranServers.length, localMode, onRefreshAll, onScanSuccessPulse, totalSniCount]
  );

  // Trigger scan immediately when user clicked "Scan selected" / "Scan all" from Library
  useEffect(() => {
    if (!pendingScanDomains) return;
    const doms = pendingScanDomains;
    onClearPendingScan?.();
    startRealOrDemoScan(doms.length > 0 ? doms : null);
  }, [pendingScanDomains, onClearPendingScan, startRealOrDemoScan]);

  useEffect(() => {
    return () => {
      if (unlistenRef.current) {
        unlistenRef.current();
        unlistenRef.current = null;
      }
    };
  }, []);

  const handleCancelScan = async () => {
    if (!isDemoMode) {
      try {
        await api.cancelScan();
      } catch {
        // ignore
      }
      if (unlistenRef.current) {
        unlistenRef.current();
        unlistenRef.current = null;
      }
    }
    setLiveStatusMsg(null);
    setInternalState("ready");
  };

  useEffect(() => {
    onScanningChange?.(state === "scanning");
  }, [state, onScanningChange]);

  useEffect(() => {
    if (state !== "scanning") {
      onScanProgressChange?.(0);
      return;
    }
    if (isDemoMode) {
      const denom = Math.max(primaryResults.length, 1);
      onScanProgressChange?.(Math.min(1, Math.max(0.05, scannedIndex / denom)));
    } else {
      const denom = Math.max(liveTotal, 1);
      onScanProgressChange?.(Math.min(1, Math.max(0.03, liveCompleted / denom)));
    }
  }, [state, isDemoMode, scannedIndex, primaryResults.length, liveCompleted, liveTotal, onScanProgressChange]);

  // Auto-start demo scan (ONLY in dev ?demo=1 mode)
  useEffect(() => {
    if (!isDemoMode || !autoDemoScan) return;
    const t1 = window.setTimeout(() => {
      setMapCollapsed(false);
      setScannedIndex(0);
      setInternalState("scanning");
    }, 1800);
    return () => window.clearTimeout(t1);
  }, [isDemoMode, autoDemoScan]);

  // Demo-only progressive scan runner (never runs in real/release builds)
  useEffect(() => {
    if (!isDemoMode) return;
    if (state !== "scanning") return;
    if (forcedState === "scanning") return;

    const total = Math.max(primaryResults.length, 10);
    const intervalMs = autoDemoScan ? 1400 : 480;
    const id = window.setInterval(() => {
      setScannedIndex((prev) => {
        const next = prev + 1;
        if (next >= total) {
          window.clearInterval(id);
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
  }, [isDemoMode, state, forcedState, primaryResults.length, autoDemoScan, onScanSuccessPulse]);

  // Keyboard shortcut: Cmd+Enter / Ctrl+Enter starts scan
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && state !== "not_connected" && state !== "scanning") {
        e.preventDefault();
        startRealOrDemoScan(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [state, startRealOrDemoScan]);

  const activeResults =
    state === "scanning"
      ? isDemoMode
        ? primaryResults.slice(0, Math.min(scannedIndex, primaryResults.length))
        : liveResults
      : primaryResults;

  // Unique live feed (last 5 tested, newest first, keyed by unique result id)
  const liveFeed: LiveFeedItem[] = useMemo(() => {
    const slice = isDemoMode
      ? primaryResults.slice(0, Math.max(1, scannedIndex))
      : liveResults;
    return [...slice]
      .reverse()
      .slice(0, 5)
      .map((r) => ({ id: r.id, domain: r.domain, grade: getGradeInfo(r) }));
  }, [isDemoMode, primaryResults, scannedIndex, liveResults]);

  const totalScanDisplay = isDemoMode
    ? Math.max(primaryResults.length, 10)
    : liveTotal || totalSniCount || primaryResults.length;
  const doneDisplay =
    state === "scanning"
      ? isDemoMode
        ? Math.min(totalScanDisplay, scannedIndex)
        : Math.min(totalScanDisplay, liveCompleted || liveResults.length)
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
    const denom = Math.max(totalScanDisplay, activeResults.length, 1);
    return {
      okPct: (ok / denom) * 100,
      warnPct: (warn / denom) * 100,
      failPct: (fail / denom) * 100,
    };
  }, [activeResults, totalScanDisplay]);

  const selectedServerCount = selectedIranIds.length + selectedForeignIds.length;
  const canScan = selectedServerCount > 0 || localMode || localOnlyChosen;
  const missingForeign = foreignServers.length === 0;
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

  const currentConfigResult = currentActiveSni
    ? primaryResults.find((r) => r.domain === currentActiveSni)
    : undefined;
  const currentConfigGrade = currentConfigResult ? getGradeInfo(currentConfigResult) : null;

  const trendValues = useMemo(() => {
    if (isDemoMode) return DEMO_TREND_VALUES;
    const completed = scans
      .filter((s) => s.status === "completed" && s.totalTargets > 0)
      .slice(0, 10)
      .reverse();
    if (completed.length < 2) return [];
    return completed.map((s) =>
      Math.round((s.completedTargets / Math.max(s.totalTargets, 1)) * 100)
    );
  }, [isDemoMode, scans]);

  const changes = useMemo(() => {
    if (!isDemoMode) return [];
    return [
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
    ];
  }, [isDemoMode, isFa]);

  // --- STATE 1: ONBOARDING (FIRST RUN — NO SERVERS) ---
  if (state === "not_connected") {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center overflow-y-auto bg-bg px-4 py-10 sm:px-6">
        <div className="flex w-full max-w-[780px] flex-col items-center text-center">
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

          {/* Three clear setup choices: Add Iran server / Test from this PC / Connect Hashem */}
          <div className="mt-8 grid w-full grid-cols-1 gap-4 sm:grid-cols-3">
            <button
              type="button"
              onClick={() => setModalRole("iran")}
              className="group flex flex-col items-start rounded-[8px] border border-border bg-surface p-5 text-start transition-all duration-150 hover:-translate-y-0.5 hover:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-text"
            >
              <div className="flex h-10 w-10 items-center justify-center rounded-[8px] border border-border bg-raised text-accent-text">
                <ServerIcon className="h-5 w-5" strokeWidth={1.5} />
              </div>
              <div className="mt-4 text-[15px] font-semibold text-text">
                {isFa ? "افزودن سرور ایران" : "Add Iran server"}
              </div>
              <div className="mt-1 text-[12.5px] text-muted">
                {isFa ? "تست از سرورهای ایران و خارج" : "Test from your VPS in Iran"}
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                setLocalOnlyChosen(true);
                setInternalState("ready");
              }}
              className="group flex flex-col items-start rounded-[8px] border border-border bg-surface p-5 text-start transition-all duration-150 hover:-translate-y-0.5 hover:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-text"
            >
              <div className="flex h-10 w-10 items-center justify-center rounded-[8px] border border-border bg-raised text-text">
                <Laptop className="h-5 w-5" strokeWidth={1.5} />
              </div>
              <div className="mt-4 text-[15px] font-semibold text-text">
                {SERVER_PANEL
                  ? isFa ? "تست فقط از همین سرور" : "Test from this server only"
                  : isFa ? "تست فقط از همین سیستم" : "Test from this PC only"}
              </div>
              <div className="mt-1 text-[12.5px] text-muted">
                {SERVER_PANEL
                  ? isFa ? "همین سرور ایران نقطه تست است" : "This Iran server is the test point"
                  : isFa ? "بدون نیاز به SSH" : "Use your home or mobile ISP"}
              </div>
            </button>

            <button
              type="button"
              onClick={() => onOpenConnectHashem?.()}
              className="group flex flex-col items-start rounded-[8px] border border-border bg-surface p-5 text-start transition-all duration-150 hover:-translate-y-0.5 hover:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-text"
            >
              <div className="flex h-10 w-10 items-center justify-center rounded-[8px] border border-border bg-raised text-accent-text">
                <Link2 className="h-5 w-5" strokeWidth={1.5} />
              </div>
              <div className="mt-4 text-[15px] font-semibold text-text">
                {isFa ? "اتصال به پنل هاشم" : "Connect Hashem"}
              </div>
              <div className="mt-1 text-[12.5px] text-muted">
                {isFa ? "دریافت خودکار سرورها و تانل‌ها" : "Import servers & tunnels automatically"}
              </div>
            </button>
          </div>
        </div>

        <AnimatePresence>
          {modalRole && (
            <ServerDialog
              open={true}
              mode="add"
              initialRole={modalRole}
              onClose={() => setModalRole(null)}
              onSaved={async () => {
                await onRefreshAll?.();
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
        {/* 3-step setup progress strip (always clickable, never a dead end) */}
        {!hashemConn && (iranServers.length === 0 || foreignServers.length === 0) && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-border bg-surface px-3.5 py-2.5">
            <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
              <button
                type="button"
                onClick={() => setModalRole("iran")}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-[6px] border px-2.5 py-1 font-medium transition-colors",
                  iranServers.length > 0 || localOnlyChosen
                    ? "border-ok/35 bg-ok/10 text-ok-text"
                    : "border-accent bg-accent/10 text-accent-text hover:bg-accent/15"
                )}
              >
                {iranServers.length > 0 || localOnlyChosen ? (
                  <Check className="h-3.5 w-3.5" />
                ) : (
                  <Plus className="h-3.5 w-3.5" />
                )}
                {iranServers.length > 0
                  ? isFa ? "سرور ایران" : "Iran server"
                  : localOnlyChosen
                    ? SERVER_PANEL
                      ? isFa ? "همین سرور" : "This server"
                      : isFa ? "همین سیستم" : "This PC"
                    : isFa ? "افزودن سرور ایران" : "Add Iran server"}
              </button>
              <span className="text-muted">→</span>
              <button
                type="button"
                onClick={() => setModalRole("foreign")}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-[6px] border px-2.5 py-1 font-medium transition-colors",
                  foreignServers.length > 0
                    ? "border-ok/35 bg-ok/10 text-ok-text"
                    : "border-accent bg-accent/10 text-accent-text hover:bg-accent/15"
                )}
              >
                {foreignServers.length > 0 ? (
                  <Check className="h-3.5 w-3.5" />
                ) : (
                  <Plus className="h-3.5 w-3.5" />
                )}
                {foreignServers.length > 0
                  ? isFa ? "سرور خارج" : "Foreign server"
                  : isFa ? "افزودن سرور خارج" : "Add foreign server"}
              </button>
              <span className="text-muted">→</span>
              <button
                type="button"
                disabled={!canScan || state === "scanning"}
                onClick={() => startRealOrDemoScan(null)}
                className="inline-flex items-center gap-1.5 rounded-[6px] border border-border bg-raised px-2.5 py-1 font-medium text-text hover:border-accent disabled:opacity-45"
              >
                {isFa ? "اسکن" : "Scan"}
              </button>
            </div>
            <button
              type="button"
              onClick={() => onOpenConnectHashem?.()}
              className="inline-flex items-center gap-1.5 rounded-[6px] border border-border bg-bg px-2.5 py-1 text-[12px] font-medium text-muted hover:border-accent hover:text-text"
            >
              <Link2 className="h-3.5 w-3.5 text-accent-text" />
              {isFa ? "اتصال به هاشم" : "Connect Hashem"}
            </button>
          </div>
        )}

        {/* Preset bar + quick add slots above the multi-server map */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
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
            {!hashemConn && (
              <>
                <button
                  type="button"
                  onClick={() => setModalRole("iran")}
                  className="inline-flex h-8 items-center gap-1 rounded-[6px] border border-dashed border-border bg-surface px-2.5 text-[12px] text-muted hover:border-accent hover:text-text"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {isFa ? "سرور ایران" : "Iran"}
                </button>
                <button
                  type="button"
                  onClick={() => setModalRole("foreign")}
                  className="inline-flex h-8 items-center gap-1 rounded-[6px] border border-dashed border-border bg-surface px-2.5 text-[12px] text-muted hover:border-accent hover:text-text"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {isFa ? "سرور خارج" : "Foreign"}
                </button>
                <button
                  type="button"
                  onClick={() => onOpenConnectHashem?.()}
                  className="inline-flex h-8 items-center gap-1 rounded-[6px] border border-border bg-surface px-2.5 text-[12px] text-muted hover:border-accent hover:text-text"
                >
                  <Link2 className="h-3.5 w-3.5 text-accent-text" />
                  {isFa ? "هاشم" : "Hashem"}
                </button>
              </>
            )}
          </div>

          <span className="text-[12px] text-muted">
            {hashemStatus === "connected" && hashemConn
              ? isFa
                ? `هاشم متصل (${hashemConn.panelVersion})`
                : `Hashem ${hashemConn.panelVersion}`
              : lastScanRelative
                ? t("home.lastScan", { time: lastScanRelative })
                : t("home.lastScanNever")}
          </span>
        </div>

        {/* Clear notice when scanning/ready without a foreign server */}
        {missingForeign && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-warn/35 bg-warn/10 px-3.5 py-2 text-[12.5px] text-warn-text">
            <span>
              {isFa
                ? "تست مسیر REALITY نیاز به سرور خارج دارد. بررسی‌های DNS، TLS 1.3، X25519، h2، گواهی، HTTP و ASN بدون سرور خارج هم انجام می‌شوند."
                : "REALITY path testing needs a foreign server — DNS, TLS 1.3, X25519, h2, cert, HTTP & ASN checks still run."}
            </span>
            <button
              type="button"
              onClick={() => setModalRole("foreign")}
              className="inline-flex items-center gap-1 rounded-[6px] border border-warn/45 bg-surface px-2.5 py-1 text-[12px] font-medium text-text hover:border-accent"
            >
              <Plus className="h-3.5 w-3.5" />
              {isFa ? "افزودن سرور خارج" : "Add foreign server"}
            </button>
          </div>
        )}

        {scanErrorMsg && (
          <div className="flex items-center justify-between gap-2 rounded-[8px] border border-fail/40 bg-fail/10 px-3.5 py-2 text-[12.5px] text-fail-text">
            <span>{scanErrorMsg}</span>
            <button
              type="button"
              onClick={() => setScanErrorMsg(null)}
              className="text-muted hover:text-text"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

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

                {liveStatusMsg && (
                  <p className="text-center text-[11.5px] text-muted">{liveStatusMsg}</p>
                )}

                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleCancelScan}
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
                disabled={!canScan}
                onMouseEnter={() => setScanHovered(true)}
                onMouseLeave={() => setScanHovered(false)}
                onClick={() => startRealOrDemoScan(null)}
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

            {/* 10-scan pass-rate trend (only shown when >= 2 scans exist) */}
            <PassRateTrendCard
              values={trendValues}
              nextScanLabel={isDemoMode ? (isFa ? "۵ ساعت دیگر" : "in 5h 45m") : null}
            />
          </div>
        </div>
      </div>

      {/* Mobile sticky full-width Scan button above bottom tab bar */}
      {isMobile && state !== "scanning" && (
        <div className="fixed inset-x-0 bottom-[58px] z-30 border-t border-border bg-surface px-4 py-2.5">
          <button
            type="button"
            disabled={!canScan}
            onClick={() => startRealOrDemoScan(null)}
            className="flex h-12 w-full items-center justify-center gap-2.5 rounded-[10px] bg-accent text-[15px] font-semibold text-accent-fg active:brightness-95 disabled:opacity-45"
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

      {/* Add / Edit server dialog */}
      <AnimatePresence>
        {modalRole && (
          <ServerDialog
            open={true}
            mode="add"
            initialRole={modalRole}
            onClose={() => setModalRole(null)}
            onSaved={async () => {
              await onRefreshAll?.();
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
                <div className="pt-1 text-fail-text">- {currentActiveSni ?? "—"}</div>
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
                      oldSni: currentActiveSni ?? "—",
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
