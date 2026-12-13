import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { AppShell, type NavTab } from "@/components/layout/AppShell";
import { HomePage, type HomeState } from "@/pages/Home";
import { ResultsPage } from "@/pages/Results";
import { Library } from "@/pages/Library";
import { HashemPage } from "@/pages/Hashem";
import { Settings, type SettingsSection } from "@/pages/Settings";
import type { NxTopologyLink } from "@/components/jafar/NetworkPathDiagram";
import { HashemApplyDialog } from "@/components/jafar/HashemApplyDialog";
import { ConnectHashemDialog } from "@/components/jafar/ConnectHashemDialog";
import type { ToastMessage } from "@/components/jafar/Toast";
import { getGradeInfo } from "@/lib/grades";
import * as api from "@/lib/api";
import type {
  AppSettings,
  HashemConnection,
  HashemFleet,
  ScanResult,
  ScanRun,
  Server,
  ServerInput,
  SniInput,
  SniRecord,
} from "@/lib/types";

const DEFAULT_SETTINGS: AppSettings = {
  theme: "dark",
  language: "en",
  dohUrl: "https://cloudflare-dns.com/dns-query",
  workers: 12,
  timeoutSec: 6,
  realityAttempts: 8,
  keepRemoteAgent: true,
  includeLocalMode: true,
  discoverRateLimit: 20,
  scheduleIntervalHours: 0,
  asnApiFallback: false,
  weights: {
    realitySuccess: 0.4,
    latencyJitter: 0.2,
    asnProximity: 0.15,
    nonCdn: 0.1,
    noRedirect: 0.05,
    stability: 0.1,
  },
};

function readInitialOverrides(): {
  tab: NavTab;
  theme?: "dark" | "light";
  lang?: "en" | "fa";
  homeState?: HomeState;
  settingsSection?: SettingsSection;
  dialog?: "empty" | "filled" | "connecting" | "tofu" | "error";
  resultsView?: "list" | "table" | "history";
  detailOpen: boolean;
  discoverOpen: boolean;
  autoDemoScan: boolean;
  nxDemoMode: boolean;
  hashemMode: "central" | "standalone" | null;
  hashemApply: "confirm" | "blocked" | "applied" | null;
  collapsed: boolean | null;
} {
  if (typeof window === "undefined") {
    return {
      tab: "home",
      detailOpen: false,
      discoverOpen: false,
      autoDemoScan: false,
      nxDemoMode: false,
      hashemMode: null,
      hashemApply: null,
      collapsed: null,
    };
  }
  const params = new URLSearchParams(window.location.search);
  const demoAllowed =
    import.meta.env.DEV && !api.isTauriRuntime() && params.get("demo") === "1";
  const rawTab = params.get("tab") as NavTab | null;
  const validTabs: NavTab[] = ["home", "results", "library", "settings"];
  const tab = rawTab && validTabs.includes(rawTab) ? rawTab : "home";
  const rawTheme = params.get("theme");
  const theme =
    rawTheme === "light" || rawTheme === "dark" ? rawTheme : undefined;
  const rawLang = params.get("lang");
  const lang = rawLang === "fa" || rawLang === "en" ? rawLang : undefined;
  const rawState = demoAllowed ? (params.get("state") as HomeState | null) : null;
  const validStates: HomeState[] = ["not_connected", "ready", "scanning", "done"];
  const homeState =
    rawState && validStates.includes(rawState) ? rawState : undefined;
  const rawSection = params.get("section") as SettingsSection | null;
  const validSections: SettingsSection[] = [
    "general",
    "servers",
    "scanning",
    "scoring",
    "appearance",
    "security",
    "nx",
    "about",
  ];
  const settingsSection =
    rawSection && validSections.includes(rawSection) ? rawSection : undefined;
  const rawDialog = demoAllowed ? params.get("dialog") : null;
  const validDialogs = ["empty", "filled", "connecting", "tofu", "error"] as const;
  const dialog = validDialogs.includes(rawDialog as (typeof validDialogs)[number])
    ? (rawDialog as (typeof validDialogs)[number])
    : undefined;
  const rawView = params.get("view");
  const resultsView =
    rawView === "list" || rawView === "table" || rawView === "history"
      ? rawView
      : undefined;
  const detailOpen = demoAllowed && params.get("detail") === "1";
  const discoverOpen = demoAllowed && params.get("discover") === "1";
  const autoDemoScan = demoAllowed && params.get("demo_scan") === "1";
  const nxDemoMode = demoAllowed && params.get("nx") === "1";
  const rawHashem = demoAllowed ? params.get("hashem") : null;
  const hashemMode =
    rawHashem === "standalone"
      ? "standalone"
      : rawHashem === "1" || rawHashem === "central"
        ? "central"
        : null;
  const rawApply = demoAllowed ? params.get("hashem_apply") : null;
  const hashemApply =
    rawApply === "confirm" || rawApply === "blocked" || rawApply === "applied"
      ? rawApply
      : null;
  const rawCollapsed = params.get("collapsed");
  const collapsed =
    rawCollapsed === "1" ? true : rawCollapsed === "0" ? false : null;
  return {
    tab,
    theme,
    lang,
    homeState,
    settingsSection,
    dialog,
    resultsView,
    detailOpen,
    discoverOpen,
    autoDemoScan,
    nxDemoMode,
    hashemMode,
    hashemApply,
    collapsed,
  };
}

// NX Demo Fixture: 2 tunnels (1 reverse, 1 direct) + 1 direct non-tunnel node
const NX_DEMO_LINKS: NxTopologyLink[] = [
  {
    id: "nx-tun-rev",
    fromServerId: "srv-foreign-1",
    toServerId: "srv-iran-1",
    kind: "tunnel_reverse",
    label: "tunnel-eu · reverse",
  },
  {
    id: "nx-tun-dir",
    fromServerId: "srv-iran-2",
    toServerId: "srv-foreign-2",
    kind: "tunnel_direct",
    label: "tunnel-de · direct",
  },
  {
    id: "nx-direct-1",
    fromServerId: "srv-iran-1",
    toServerId: "srv-foreign-3",
    kind: "direct",
  },
];

export function App() {
  const { i18n } = useTranslation();
  const overrides = readInitialOverrides();

  const [page, setPage] = useState<NavTab>(overrides.tab);
  const [settings, setSettings] = useState<AppSettings>({
    ...DEFAULT_SETTINGS,
    theme: overrides.theme ?? DEFAULT_SETTINGS.theme,
    language: overrides.lang ?? DEFAULT_SETTINGS.language,
  });
  const [servers, setServers] = useState<Server[]>([]);
  const [selectedIranIds, setSelectedIranIds] = useState<string[]>([]);
  const [selectedForeignIds, setSelectedForeignIds] = useState<string[]>([]);
  const [snis, setSnis] = useState<SniRecord[]>([]);
  const [scans, setScans] = useState<ScanRun[]>([]);
  const [scanResults, setScanResults] = useState<ScanResult[]>([]);
  const [asnEntriesCount, setAsnEntriesCount] = useState<number>(0);
  const [hashemConn, setHashemConn] = useState<HashemConnection | null>(null);
  const [hashemFleet, setHashemFleet] = useState<HashemFleet | null>(null);
  const [hashemStatus, setHashemStatus] = useState<"disconnected" | "connected" | "revoked" | "cert_changed" | "reconnecting">("disconnected");
  const [certChangedInfo, setCertChangedInfo] = useState<{ oldFp: string; newFp: string } | null>(null);
  const [connectHashemOpen, setConnectHashemOpen] = useState(false);
  const [pendingScanDomains, setPendingScanDomains] = useState<string[] | null>(null);
  const [scanning, setScanning] = useState(overrides.homeState === "scanning");
  const [scanProgress, setScanProgress] = useState(
    overrides.homeState === "scanning" ? 0.42 : 0
  );
  const [scanPulse, setScanPulse] = useState(false);
  const [hashemApplyModal, setHashemApplyModal] = useState<"confirm" | "blocked" | "applied" | null>(
    overrides.hashemApply
  );
  const [crashReport, setCrashReport] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastMessage | null>(null);

  useEffect(() => {
    if (!api.isTauriRuntime()) return;
    import("@tauri-apps/api/core")
      .then(({ invoke }) => invoke<string | null>("get_last_crash_report"))
      .then((rep) => {
        if (rep && rep.trim().length > 0) setCrashReport(rep);
      })
      .catch(() => {});
  }, []);

  const dismissCrashReport = () => {
    setCrashReport(null);
    if (api.isTauriRuntime()) {
      import("@tauri-apps/api/core")
        .then(({ invoke }) => invoke("clear_last_crash_report"))
        .catch(() => {});
    }
  };
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((text: string, onUndo?: () => void) => {
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    setToast({ id: String(Date.now()), text, onUndo });
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
    }, 3000);
  }, []);

  const isDemoMode =
    import.meta.env.DEV &&
    !api.isTauriRuntime() &&
    import.meta.env.VITE_RUNTIME_MODE !== "web" &&
    new URLSearchParams(window.location.search).get("demo") === "1";

  const refreshHashemFleet = useCallback(async () => {
    try {
      const conn = await api.hashemGetConnection();
      setHashemConn(conn);
      if (!conn) {
        setHashemFleet(null);
        setHashemStatus("disconnected");
        setCertChangedInfo(null);
        return;
      }
      if (conn.status === "cert_changed" && conn.newCertFingerprint) {
        setHashemStatus("cert_changed");
        setCertChangedInfo({ oldFp: conn.certFingerprint, newFp: conn.newCertFingerprint });
        return;
      }
      try {
        const fleet = await api.hashemFetchFleet();
        setHashemFleet(fleet);
        setHashemStatus("connected");
        setCertChangedInfo(null);
      } catch (err) {
        const raw = String(err);
        if (raw.includes("CERT_CHANGED:")) {
          const payload = raw.split("CERT_CHANGED:")[1] ?? "";
          const [oldFp, newFp] = payload.split("|");
          setHashemStatus("cert_changed");
          setCertChangedInfo({ oldFp: oldFp || conn.certFingerprint, newFp: newFp || "" });
          return;
        }
        const msg = raw.toLowerCase();
        if (msg.includes("revoked") || msg.includes("401") || msg.includes("403") || msg.includes("unauthorized")) {
          setHashemFleet(null);
          setHashemStatus("revoked");
        } else {
          setHashemStatus("reconnecting");
        }
      }
    } catch {
      // ignore in non-tauri mode
    }
  }, []);

  const loadAll = useCallback(async () => {
    try {
      const [
        loadedSettings,
        loadedServers,
        loadedSnis,
        loadedScans,
        asnCount,
      ] = await Promise.all([
        api.getSettings(),
        api.listServers(),
        api.listSnis(),
        api.listScans(),
        api.getAsnDbStatus(),
      ]);
      setSettings((prev) => ({
        ...loadedSettings,
        theme: overrides.theme ?? loadedSettings.theme ?? prev.theme,
        language: overrides.lang ?? loadedSettings.language ?? prev.language,
      }));
      setServers(loadedServers);
      setSnis(loadedSnis);
      setScans(loadedScans);
      setAsnEntriesCount(asnCount);

      // Initialize or restore remembered multi-server selection
      const irIds = loadedServers.filter((s) => s.role === "iran").map((s) => s.id);
      const frIds = loadedServers.filter((s) => s.role === "foreign").map((s) => s.id);
      setSelectedIranIds((prev) => (prev.length ? prev.filter((id) => irIds.includes(id)) : irIds));
      setSelectedForeignIds((prev) => (prev.length ? prev.filter((id) => frIds.includes(id)) : frIds));

      if (loadedScans[0]?.id) {
        const res = await api.getScanResults(loadedScans[0].id);
        setScanResults(res);
      } else {
        setScanResults([]);
      }
      await refreshHashemFleet();
    } catch (err) {
      console.error("Failed to load initial state:", err);
    }
  }, [overrides.lang, overrides.theme, refreshHashemFleet]);

  useEffect(() => {
    if (!hashemConn) return;
    const id = window.setInterval(() => {
      refreshHashemFleet();
    }, 15000);
    return () => window.clearInterval(id);
  }, [hashemConn, refreshHashemFleet]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    const root = document.documentElement;
    if (settings.theme === "dark") {
      root.classList.add("dark");
    } else {
      root.classList.remove("dark");
    }
    const isRtl = settings.language === "fa";
    root.dir = isRtl ? "rtl" : "ltr";
    root.lang = settings.language;
    if (i18n.language !== settings.language) {
      i18n.changeLanguage(settings.language);
    }
  }, [settings.theme, settings.language, i18n]);

  const handleSaveSettings = async (next: AppSettings) => {
    setSettings(next);
    await api.saveSettings(next);
  };

  const handleToggleTheme = () => {
    handleSaveSettings({
      ...settings,
      theme: settings.theme === "dark" ? "light" : "dark",
    });
  };

  const handleToggleLanguage = () => {
    handleSaveSettings({
      ...settings,
      language: settings.language === "en" ? "fa" : "en",
    });
  };

  const handleSaveServer = async (input: ServerInput) => {
    await api.saveServer(input);
    await loadAll();
  };

  const handleDeleteServer = async (id: string) => {
    await api.deleteServer(id);
    await loadAll();
  };

  const handleAddSni = async (input: SniInput) => {
    await api.addSni(input);
    await loadAll();
  };

  const handleToggleSniFlag = async (
    id: string,
    isFavorite?: boolean,
    isBlacklisted?: boolean
  ) => {
    await api.setSniFlags(id, isFavorite, isBlacklisted);
    await loadAll();
  };

  const handleDeleteSni = async (id: string) => {
    await api.deleteSni(id);
    await loadAll();
  };

  const handleChangeSelection = (iranIds: string[], foreignIds: string[]) => {
    setSelectedIranIds(iranIds);
    setSelectedForeignIds(foreignIds);
    try {
      localStorage.setItem(
        "jafar:selected-pairs",
        JSON.stringify({ iranIds, foreignIds })
      );
    } catch {
      // ignore storage errors
    }
  };

  // Merge live Hashem fleet nodes when paired and connected
  const fleetNodes = Array.isArray(hashemFleet?.nodes) ? hashemFleet.nodes : [];
  const fleetTunnels = Array.isArray(hashemFleet?.tunnels) ? hashemFleet.tunnels : [];

  const hashemServers: Server[] =
    hashemStatus === "connected" && hashemFleet
      ? fleetNodes.map((n) => ({
          id: `hashem:${n.id}`,
          name: n.name,
          role: n.side === "iran" ? "iran" : "foreign",
          host: n.ipv4 || n.id,
          port: 22,
          username: "hashem",
          authType: "key",
          hasSecret: false,
          realityMode: "existing_xray",
          realityPort: 443,
          lastConnectedAt: n.online ? new Date().toISOString() : null,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        }))
      : [];

  const mergedServers = hashemServers.length > 0 ? hashemServers : servers;

  const effectiveServers =
    overrides.homeState === "not_connected" ? [] : mergedServers;
  const effectiveIranIds =
    overrides.homeState === "not_connected"
      ? []
      : hashemServers.length > 0
        ? hashemServers.filter((s) => s.role === "iran").map((s) => s.id)
        : selectedIranIds;
  const effectiveForeignIds =
    overrides.homeState === "not_connected"
      ? []
      : hashemServers.length > 0
        ? hashemServers.filter((s) => s.role === "foreign").map((s) => s.id)
        : selectedForeignIds;

  const validHashemTunnels = fleetTunnels.filter(
    (t) => t.iranNodeId !== "" && t.foreignNodeId !== ""
  );
  const liveHashemLinks: NxTopologyLink[] | undefined =
    hashemStatus === "connected" && hashemFleet && validHashemTunnels.length > 0
      ? validHashemTunnels.map((t) => ({
          id: `hashem-tun-${t.id}`,
          fromServerId:
            t.mode === "reverse"
              ? `hashem:${t.foreignNodeId}`
              : `hashem:${t.iranNodeId}`,
          toServerId:
            t.mode === "reverse"
              ? `hashem:${t.iranNodeId}`
              : `hashem:${t.foreignNodeId}`,
          kind: t.mode === "reverse" ? "tunnel_reverse" : "tunnel_direct",
          label: `${t.name} · ${t.engine}${t.mode ? ` · ${t.mode}` : ""}`,
        }))
      : undefined;

  // Local-vantage rows count only when the scan had no remote vantage.
  const remoteScanResults = scanResults.filter((r) => r.vantage !== "local");
  const primaryScanResults = remoteScanResults.length > 0 ? remoteScanResults : scanResults;
  const topDomain = primaryScanResults.find((r) => r.eligible)?.domain;

  const handleCopyTopXray = topDomain
    ? () => {
        navigator.clipboard?.writeText(topDomain).catch(() => {});
      }
    : undefined;

  const lastScanRelative = (() => {
    const started = scans[0]?.startedAt;
    if (!started) return null;
    const diffMs = Math.max(0, Date.now() - new Date(started).getTime());
    const mins = Math.round(diffMs / 60000);
    if (mins < 1) return settings.language === "fa" ? "هم‌اکنون" : "just now";
    if (mins < 60) return settings.language === "fa" ? `${mins} دقیقه پیش` : `${mins}m ago`;
    const hrs = Math.round(mins / 60);
    if (hrs < 24) return settings.language === "fa" ? `${hrs} ساعت پیش` : `${hrs}h ago`;
    const days = Math.round(hrs / 24);
    return settings.language === "fa" ? `${days} روز پیش` : `${days}d ago`;
  })();

  const usableSniCount = primaryScanResults.filter((r) => {
    const g = getGradeInfo(r).letter;
    return g === "A" || g === "B";
  }).length;
  const libraryCount = snis.length;
  const serversAllReady =
    !overrides.nxDemoMode &&
    effectiveServers.length > 0 &&
    effectiveServers.every((s) => Boolean(s.lastConnectedAt));
  const settingsNeedsAttention = overrides.nxDemoMode || !serversAllReady;

  return (
    <AppShell
      activeTab={page}
      onSelectTab={setPage}
      theme={settings.theme}
      onToggleTheme={handleToggleTheme}
      language={settings.language}
      onToggleLanguage={handleToggleLanguage}
      selectedIranCount={effectiveIranIds.length}
      selectedAbroadCount={effectiveForeignIds.length}
      onOpenSelector={() => setPage("home")}
      scanning={scanning}
      scanProgress={scanProgress}
      scanPulse={scanPulse}
      isDemoMode={isDemoMode}
      serversAllReady={serversAllReady}
      usableSniCount={usableSniCount}
      libraryCount={libraryCount}
      settingsNeedsAttention={settingsNeedsAttention}
      hashemUrl={overrides.hashemMode ? "https://hashem.local:7443/" : hashemConn?.panelUrl ?? null}
      hashemConnected={Boolean(overrides.hashemMode) || hashemStatus === "connected" || hashemStatus === "reconnecting"}
      hashemReconnecting={hashemStatus === "reconnecting"}
      initialCollapsed={overrides.collapsed}
      onQuickScan={() => setPage("home")}
      onCopyTopXray={handleCopyTopXray}
      toast={toast}
      onDismissToast={() => setToast(null)}
    >
      {crashReport && (
        <div className="flex items-center justify-between gap-3 border-b border-border bg-[color-mix(in_srgb,var(--fail)_10%,transparent)] px-5 py-2 text-[12px]">
          <span className="text-fail-text font-medium">
            Jafar closed unexpectedly last time
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(crashReport).catch(() => {});
                showToast("Crash report copied to clipboard");
                dismissCrashReport();
              }}
              className="rounded-[6px] border border-[color-mix(in_srgb,var(--fail)_40%,transparent)] px-2.5 py-0.5 font-medium text-fail-text hover:bg-[color-mix(in_srgb,var(--fail)_16%,transparent)]"
            >
              Copy report
            </button>
            <button
              type="button"
              onClick={dismissCrashReport}
              className="text-muted hover:text-text"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}
      {hashemStatus === "revoked" && (
        <div className="flex items-center justify-between gap-3 border-b border-border bg-[color-mix(in_srgb,var(--fail)_10%,transparent)] px-5 py-2 text-[12px]">
          <span className="font-medium text-fail-text">
            {settings.language === "fa"
              ? "اتصال به پنل هاشم لغو شد (Disconnected). دوباره جفت‌سازی کنید."
              : "Hashem connection disconnected (device revoked in Hashem). Pair again to reconnect."}
          </span>
          <button
            type="button"
            onClick={() => setConnectHashemOpen(true)}
            className="rounded-[6px] border border-[color-mix(in_srgb,var(--fail)_40%,transparent)] px-2.5 py-0.5 font-medium text-fail-text hover:bg-[color-mix(in_srgb,var(--fail)_16%,transparent)]"
          >
            {settings.language === "fa" ? "اتصال مجدد" : "Reconnect"}
          </button>
        </div>
      )}
      {overrides.hashemMode === "standalone" && (
        <div className="flex items-center justify-between gap-3 border-b border-border bg-[color-mix(in_srgb,var(--warn)_10%,transparent)] px-5 py-2 text-[12px]">
          <div className="flex items-center gap-2 text-warn-text">
            <span className="h-2 w-2 rounded-full bg-warn" />
            <span>
              Standalone Hashem (Peer Link · 2 peers) — <b className="font-mono">Vultr-AMS-03</b> needs Hashem ≥ 3.4.0 for foreign REALITY path tests (Iran-side checks active).
            </span>
          </div>
          <a
            href="#update-peer"
            onClick={(e) => {
              e.preventDefault();
              showToast("Opening Hashem update flow for Vultr-AMS-03…");
            }}
            className="shrink-0 rounded-[6px] border border-[color-mix(in_srgb,var(--warn)_45%,transparent)] px-2.5 py-1 font-medium text-warn-text hover:bg-[color-mix(in_srgb,var(--warn)_16%,transparent)]"
          >
            Update it ↗
          </a>
        </div>
      )}
      {page === "home" && (
        <HomePage
          servers={effectiveServers}
          selectedIranIds={effectiveIranIds}
          selectedForeignIds={effectiveForeignIds}
          onChangeSelection={handleChangeSelection}
          allResults={scanResults}
          scans={scans}
          totalSniCount={snis.filter((s) => !s.isBlacklisted).length}
          localMode={settings.includeLocalMode}
          isDemoMode={isDemoMode}
          lastScanRelative={lastScanRelative}
          hashemConn={hashemConn}
          hashemStatus={hashemStatus === "connected" ? "connected" : hashemStatus === "revoked" ? "revoked" : "disconnected"}
          pendingScanDomains={pendingScanDomains}
          onClearPendingScan={() => setPendingScanDomains(null)}
          onOpenConnectHashem={() => setConnectHashemOpen(true)}
          isNxMode={
            overrides.nxDemoMode ||
            overrides.hashemMode !== null ||
            hashemStatus === "connected"
          }
          nxLinks={
            liveHashemLinks
              ? liveHashemLinks
              : overrides.hashemMode === "standalone"
                ? [
                    {
                      id: "hashem-peer-1",
                      fromServerId: "srv-iran-1",
                      toServerId: "srv-foreign-1",
                      kind: "tunnel_direct",
                      label: "peer-1 · frp",
                    },
                    {
                      id: "hashem-peer-2",
                      fromServerId: "srv-iran-1",
                      toServerId: "srv-foreign-3",
                      kind: "tunnel_direct",
                      label: "peer-2 · needs ≥ 3.4.0",
                    },
                  ]
                : overrides.hashemMode === "central"
                  ? [
                      {
                        id: "hashem-xray-1",
                        fromServerId: "srv-foreign-1",
                        toServerId: "srv-iran-1",
                        kind: "tunnel_reverse",
                        label: "xray-eu-01 · reverse",
                      },
                      {
                        id: "hashem-xray-2",
                        fromServerId: "srv-iran-2",
                        toServerId: "srv-foreign-2",
                        kind: "tunnel_direct",
                        label: "xray-de-02 · direct",
                      },
                    ]
                  : overrides.nxDemoMode
                    ? NX_DEMO_LINKS
                    : undefined
          }
          nxNewNodeIds={
            overrides.nxDemoMode || overrides.hashemMode === "central"
              ? ["srv-foreign-3"]
              : undefined
          }
          nxMissingAgentIds={
            overrides.nxDemoMode
              ? ["srv-foreign-2"]
              : overrides.hashemMode === "standalone"
                ? ["srv-foreign-3"]
                : undefined
          }
          forcedState={overrides.homeState ?? null}
          forcedDialog={overrides.dialog ?? null}
          autoDemoScan={overrides.autoDemoScan}
          onSaveServer={handleSaveServer}
          onRefreshAll={loadAll}
          onOpenLibrary={() => setPage("library")}
          onScanningChange={setScanning}
          onScanProgressChange={setScanProgress}
          onScanSuccessPulse={() => {
            setScanPulse(true);
            setTimeout(() => setScanPulse(false), 800);
          }}
        />
      )}
      {page === "results" && (
        <ResultsPage
          servers={effectiveServers}
          initialView={overrides.resultsView}
          initialDetailOpen={overrides.detailOpen}
          onStartScan={() => setPage("home")}
        />
      )}
      {page === "library" && (
        <Library
          snis={snis}
          results={scanResults}
          foreignServers={effectiveServers.filter((s) => s.role === "foreign")}
          initialDiscoverOpen={overrides.discoverOpen}
          onAddSni={handleAddSni}
          onToggleFlag={handleToggleSniFlag}
          onDeleteSni={handleDeleteSni}
          onScanDomains={(doms) => {
            setPendingScanDomains(doms);
            setPage("home");
          }}
          onRefresh={loadAll}
          onNotify={showToast}
        />
      )}
      {page === "hashem" && (
        <HashemPage
          conn={hashemConn}
          fleet={hashemFleet}
          reconnecting={hashemStatus === "reconnecting"}
          onRefreshFleet={refreshHashemFleet}
          onNotify={showToast}
        />
      )}
      {page === "settings" && (
        <Settings
          settings={settings}
          servers={effectiveServers}
          results={scanResults}
          asnEntriesCount={asnEntriesCount}
          initialSection={overrides.settingsSection}
          hashemConn={hashemConn}
          hashemStatus={hashemStatus === "connected" ? "connected" : hashemStatus === "revoked" ? "revoked" : "disconnected"}
          onOpenConnectHashem={() => setConnectHashemOpen(true)}
          onDisconnectHashem={async () => {
            await api.hashemDisconnect();
            setHashemConn(null);
            setHashemFleet(null);
            setHashemStatus("disconnected");
            showToast(
              settings.language === "fa"
                ? "اتصال به پنل هاشم قطع شد"
                : "Disconnected from Hashem panel"
            );
          }}
          onSaveSettings={handleSaveSettings}
          onSaveServer={handleSaveServer}
          onDeleteServer={handleDeleteServer}
          onNotify={showToast}
        />
      )}
      {hashemStatus === "cert_changed" && certChangedInfo && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-[520px] rounded-[8px] border border-fail/50 bg-surface p-5 shadow-2xl">
            <h3 className="text-[16px] font-semibold text-fail-text">
              {settings.language === "fa" ? "گواهی TLS پنل هاشم تغییر کرده است" : "Panel certificate changed"}
            </h3>
            <p className="mt-1.5 text-[13px] text-muted">
              {settings.language === "fa"
                ? "همگام‌سازی متوقف شد. پیش از ادامه، اثر انگشت جدید را با «هاشم ← تنظیمات ← اپلیکیشن‌های متصل» مقایسه کنید."
                : "Syncing has stopped. Compare the new fingerprint with Hashem → Settings → Connected apps before trusting it."}
            </p>
            <div className="mt-4 space-y-2.5 text-[12px]">
              <div>
                <div className="mb-1 text-muted">{settings.language === "fa" ? "اثر انگشت قبلی (پین‌شده)" : "Previous pinned fingerprint"}</div>
                <div dir="ltr" className="rounded-[6px] border border-border bg-bg p-2.5 font-mono text-muted break-all">
                  {certChangedInfo.oldFp}
                </div>
              </div>
              <div>
                <div className="mb-1 font-medium text-fail-text">{settings.language === "fa" ? "اثر انگشت جدید سرور" : "New server fingerprint"}</div>
                <div dir="ltr" className="rounded-[6px] border border-fail/40 bg-fail/10 p-2.5 font-mono text-text break-all">
                  {certChangedInfo.newFp}
                </div>
              </div>
            </div>
            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={async () => {
                  await api.hashemDisconnect();
                  setHashemConn(null);
                  setHashemFleet(null);
                  setHashemStatus("disconnected");
                  setCertChangedInfo(null);
                }}
                className="h-9 rounded-[8px] border border-border bg-raised px-3.5 text-[13px] font-medium text-text hover:bg-surface"
              >
                {settings.language === "fa" ? "قطع اتصال" : "Disconnect"}
              </button>
              <button
                type="button"
                onClick={async () => {
                  const updated = await api.hashemTrustNewCert(certChangedInfo.newFp);
                  setHashemConn(updated);
                  setCertChangedInfo(null);
                  await refreshHashemFleet();
                  showToast(
                    settings.language === "fa"
                      ? "گواهی جدید پین شد"
                      : "New panel certificate pinned"
                  );
                }}
                className="h-9 rounded-[8px] bg-fail px-3.5 text-[13px] font-semibold text-white hover:brightness-110"
              >
                {settings.language === "fa" ? "اعتماد به گواهی جدید" : "Trust new certificate"}
              </button>
            </div>
          </div>
        </div>
      )}
      {connectHashemOpen && (
        <ConnectHashemDialog
          onClose={() => setConnectHashemOpen(false)}
          onPaired={async (conn) => {
            setHashemConn(conn);
            setHashemStatus("connected");
            await refreshHashemFleet();
            showToast(
              settings.language === "fa"
                ? `متصل به هاشم (${conn.panelVersion})`
                : `Connected to Hashem (${conn.panelVersion})`
            );
          }}
        />
      )}
      <HashemApplyDialog
        open={hashemApplyModal !== null}
        mode={hashemApplyModal ?? "confirm"}
        tunnelName="xray-eu-01"
        oldSni="www.samsung.com"
        newSni={hashemApplyModal === "blocked" ? "bad-cert.example.com" : "www.hetzner.com"}
        affectedCustomers={14}
        onConfirm={() => {
          setHashemApplyModal("applied");
          showToast("Applied www.hetzner.com to xray-eu-01 (audit: via_jafar)");
        }}
        onClose={() => setHashemApplyModal(null)}
      />
    </AppShell>
  );
}

export default App;
