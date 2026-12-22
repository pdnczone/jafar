import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { AppShell, type NavTab } from "@/components/layout/AppShell";
import { HomePage, type HomeState } from "@/pages/Home";
import { ResultsPage } from "@/pages/Results";
import { Library } from "@/pages/Library";
import { HashemPage } from "@/pages/Hashem";
import { NxPage } from "@/pages/Nx";
import { Settings, type SettingsSection } from "@/pages/Settings";
import type { NxTopologyLink } from "@/components/jafar/NetworkPathDiagram";
import * as hashem from "@/lib/hashem";
import { ConnectHashemDialog, HashemCertDialog } from "@/components/jafar/ConnectHashemDialog";
import type { ToastMessage } from "@/components/jafar/Toast";
import { getGradeInfo } from "@/lib/grades";
import * as api from "@/lib/api";
import { nx, type NxTopology } from "@/lib/nx";
import type {
  AppSettings,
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

function readSavedSelection(): { iranIds?: string[]; foreignIds?: string[] } | null {
  try {
    return JSON.parse(localStorage.getItem("jafar:selected-pairs") ?? "null");
  } catch {
    return null;
  }
}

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
  collapsed: boolean | null;
} {
  if (typeof window === "undefined") {
    return {
      tab: "home",
      detailOpen: false,
      discoverOpen: false,
      autoDemoScan: false,
      nxDemoMode: false,
      collapsed: null,
    };
  }
  const params = new URLSearchParams(window.location.search);
  const demoAllowed =
    import.meta.env.DEV && !api.isTauriRuntime() && params.get("demo") === "1";
  const rawTab = params.get("tab") as NavTab | null;
  const validTabs: NavTab[] = ["home", "results", "library", "hashem", "settings"];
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
  const knownServerIdsRef = useRef<string[] | null>(null); // null until the first load
  const [snis, setSnis] = useState<SniRecord[]>([]);
  const [scans, setScans] = useState<ScanRun[]>([]);
  const [scanResults, setScanResults] = useState<ScanResult[]>([]);
  const [asnEntriesCount, setAsnEntriesCount] = useState<number>(0);
  const [hashemConn, setHashemConn] = useState<hashem.HashemConnection | null>(null);
  const [hashemFleet, setHashemFleet] = useState<hashem.HashemFleet | null>(null);
  const [hashemError, setHashemError] = useState<string | null>(null);
  const [connectHashemOpen, setConnectHashemOpen] = useState(false);
  const [pendingScanDomains, setPendingScanDomains] = useState<string[] | null>(null);
  const [scanning, setScanning] = useState(overrides.homeState === "scanning");
  const [scanProgress, setScanProgress] = useState(
    overrides.homeState === "scanning" ? 0.42 : 0
  );
  const [scanPulse, setScanPulse] = useState(false);
  const [nxData, setNxData] = useState<NxTopology | null>(null); // null: not the NX addon
  const [nxSni, setNxSni] = useState("");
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
  // The addon rereads NX every few minutes; opening the page shows the latest.
  useEffect(() => {
    void nx.detect().then(setNxData);
  }, [page]);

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

  const refreshHashem = useCallback(async () => {
    let conn = await hashem.getConnection().catch(() => null);
    if (conn?.status === "connected") {
      try {
        setHashemFleet(await hashem.loadFleet());
        setHashemError(null);
      } catch (e) {
        setHashemError(hashem.errorText(e));
        // The sign-in may have ended, or the certificate changed.
        conn = await hashem.getConnection().catch(() => conn);
      }
    } else {
      setHashemFleet(null);
    }
    setHashemConn(conn);
  }, []);

  const disconnectHashem = async () => {
    await hashem.disconnect().catch((e) => showToast(hashem.errorText(e)));
    setHashemFleet(null);
    setHashemError(null);
    await refreshHashem();
  };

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
      const known = knownServerIdsRef.current;
      const saved = known ? null : readSavedSelection();
      const keep = (prev: string[], stored: string[] | undefined, ids: string[]) => {
        if (known) return [...prev.filter((id) => ids.includes(id)), ...ids.filter((id) => !known.includes(id))];
        const old = (stored ?? []).filter((id) => ids.includes(id));
        return old.length ? old : ids;
      };
      setSelectedIranIds((prev) => keep(prev, saved?.iranIds, irIds));
      setSelectedForeignIds((prev) => keep(prev, saved?.foreignIds, frIds));
      knownServerIdsRef.current = [...irIds, ...frIds];

      if (loadedScans[0]?.id) {
        const res = await api.getScanResults(loadedScans[0].id);
        setScanResults(res);
      } else {
        setScanResults([]);
      }
    } catch (err) {
      console.error("Failed to load initial state:", err);
    }
  }, [overrides.lang, overrides.theme]);

  const hashemConnected = hashemConn?.status === "connected";
  useEffect(() => {
    void refreshHashem();
    if (!hashemConnected) return;
    const id = window.setInterval(() => {
      if (!document.hidden) void refreshHashem();
    }, 60_000);
    return () => window.clearInterval(id);
  }, [hashemConnected, refreshHashem]);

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

  const effectiveServers = overrides.homeState === "not_connected" ? [] : servers;
  const effectiveIranIds = overrides.homeState === "not_connected" ? [] : selectedIranIds;
  const effectiveForeignIds = overrides.homeState === "not_connected" ? [] : selectedForeignIds;

  // Hashem's tunnels between servers that Jafar has too.
  const ownServerId = (ip: string) => servers.find((s) => s.host === ip)?.id;
  const hashemLinks = (hashemFleet?.tunnels ?? []).flatMap((x): NxTopologyLink[] => {
    const iran = ownServerId(x.iran.ip);
    const foreign = ownServerId(x.foreign.ip);
    if (!iran || !foreign) return [];
    const reverse = x.mode === "reverse";
    return [{
      id: `hashem-${x.uuid}`,
      fromServerId: reverse ? foreign : iran,
      toServerId: reverse ? iran : foreign,
      kind: reverse ? "tunnel_reverse" : "tunnel_direct",
      label: `${x.name} · ${x.sni}`,
    }];
  });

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
      hashemAvailable={nxData === null}
      nxAvailable={nxData !== null}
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
          pendingScanDomains={pendingScanDomains}
          onClearPendingScan={() => setPendingScanDomains(null)}
          onOpenConnectHashem={nxData === null && !hashemConnected ? () => setConnectHashemOpen(true) : undefined}
          isNxMode={overrides.nxDemoMode}
          nxLinks={hashemLinks.length > 0 ? hashemLinks : overrides.nxDemoMode ? NX_DEMO_LINKS : undefined}
          forcedState={overrides.homeState ?? null}
          forcedDialog={overrides.dialog ?? null}
          autoDemoScan={overrides.autoDemoScan}
          onApplyNx={
            nxData
              ? (domain) => {
                  setNxSni(domain);
                  setPage("nx");
                }
              : undefined
          }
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
          fleetError={hashemError}
          servers={servers}
          results={primaryScanResults}
          onRefresh={refreshHashem}
          onConnect={() => setConnectHashemOpen(true)}
          onDisconnect={disconnectHashem}
          onServerAdded={loadAll}
          onNotify={showToast}
        />
      )}
      {page === "nx" && nxData && (
        <NxPage
          data={nxData}
          onChange={setNxData}
          results={primaryScanResults}
          initialSni={nxSni}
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
          onSaveSettings={handleSaveSettings}
          onSaveServer={handleSaveServer}
          onDeleteServer={handleDeleteServer}
          onNotify={showToast}
        />
      )}
      {hashemConn?.status === "cert_changed" && hashemConn.newCertFingerprint && (
        <HashemCertDialog
          conn={hashemConn}
          onDisconnect={disconnectHashem}
          onTrust={async () => {
            await hashem.trustNewCert(hashemConn.newCertFingerprint!);
            await refreshHashem();
          }}
        />
      )}
      {connectHashemOpen && (
        <ConnectHashemDialog
          last={hashemConn}
          onClose={() => setConnectHashemOpen(false)}
          onConnected={() => {
            setPage("hashem");
            void refreshHashem();
          }}
        />
      )}
    </AppShell>
  );
}

export default App;
