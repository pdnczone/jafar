import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { AppShell, type NavTab } from "@/components/layout/AppShell";
import { HomePage, type HomeState } from "@/pages/Home";
import { ResultsPage } from "@/pages/Results";
import { Library } from "@/pages/Library";
import { Settings, type SettingsSection } from "@/pages/Settings";
import type { NxTopologyLink } from "@/components/jafar/NetworkPathDiagram";
import { HashemApplyDialog } from "@/components/jafar/HashemApplyDialog";
import type { ToastMessage } from "@/components/jafar/Toast";
import { getGradeInfo } from "@/lib/grades";
import * as api from "@/lib/api";
import type {
  AppSettings,
  ScanResult,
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
  const rawTab = params.get("tab") as NavTab | null;
  const validTabs: NavTab[] = ["home", "results", "library", "settings"];
  const tab = rawTab && validTabs.includes(rawTab) ? rawTab : "home";
  const rawTheme = params.get("theme");
  const theme =
    rawTheme === "light" || rawTheme === "dark" ? rawTheme : undefined;
  const rawLang = params.get("lang");
  const lang = rawLang === "fa" || rawLang === "en" ? rawLang : undefined;
  const rawState = params.get("state") as HomeState | null;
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
  const rawDialog = params.get("dialog");
  const validDialogs = ["empty", "filled", "connecting", "tofu", "error"] as const;
  const dialog = validDialogs.includes(rawDialog as (typeof validDialogs)[number])
    ? (rawDialog as (typeof validDialogs)[number])
    : undefined;
  const rawView = params.get("view");
  const resultsView =
    rawView === "list" || rawView === "table" || rawView === "history"
      ? rawView
      : undefined;
  const detailOpen = params.get("detail") === "1";
  const discoverOpen = params.get("discover") === "1";
  const autoDemoScan = params.get("demo_scan") === "1";
  const nxDemoMode = params.get("nx") === "1";
  const rawHashem = params.get("hashem");
  const hashemMode =
    rawHashem === "standalone"
      ? "standalone"
      : rawHashem === "1" || rawHashem === "central"
        ? "central"
        : null;
  const rawApply = params.get("hashem_apply");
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
  const [scanResults, setScanResults] = useState<ScanResult[]>([]);
  const [asnEntriesCount, setAsnEntriesCount] = useState<number>(0);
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
    !api.isTauriRuntime() && import.meta.env.VITE_RUNTIME_MODE !== "web";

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
      setAsnEntriesCount(asnCount);

      // Initialize or restore remembered multi-server selection
      const irIds = loadedServers.filter((s) => s.role === "iran").map((s) => s.id);
      const frIds = loadedServers.filter((s) => s.role === "foreign").map((s) => s.id);
      setSelectedIranIds((prev) => (prev.length ? prev.filter((id) => irIds.includes(id)) : irIds));
      setSelectedForeignIds((prev) => (prev.length ? prev.filter((id) => frIds.includes(id)) : frIds));

      if (loadedScans[0]?.id) {
        const res = await api.getScanResults(loadedScans[0].id);
        setScanResults(res);
      }
    } catch (err) {
      console.error("Failed to load initial state:", err);
    }
  }, [overrides.lang, overrides.theme]);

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

  const topDomain = scanResults.find((r) => r.vantage !== "local" && r.eligible)?.domain;

  const handleCopyTopXray = topDomain
    ? () => {
        navigator.clipboard?.writeText(topDomain).catch(() => {});
      }
    : undefined;

  const lastScanRelative =
    settings.language === "fa" ? "۱۴ دقیقه پیش" : "14m ago";

  const usableSniCount = scanResults.filter((r) => {
    if (r.vantage === "local") return false;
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
      hashemUrl={overrides.hashemMode ? "https://hashem.local:7443/" : null}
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
      {overrides.hashemMode === "standalone" && (
        <div className="flex items-center justify-between gap-3 border-b border-border bg-[color-mix(in_srgb,var(--warn)_10%,transparent)] px-5 py-2 text-[12px]">
          <div className="flex items-center gap-2 text-warn-text">
            <span className="h-2 w-2 rounded-full bg-warn" />
            <span>
              Standalone Hashem (Peer Link · 2 peers) — <b className="font-mono">Vultr-AMS-03</b> needs Hashem ≥ 2.18.0 for foreign REALITY path tests (Iran-side checks active).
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
          localMode={settings.includeLocalMode}
          lastScanRelative={lastScanRelative}
          isNxMode={overrides.nxDemoMode || overrides.hashemMode !== null}
          nxLinks={
            overrides.hashemMode === "standalone"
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
                    label: "peer-2 · needs ≥ 2.18",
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
          servers={servers}
          initialView={overrides.resultsView}
          initialDetailOpen={overrides.detailOpen}
          onStartScan={() => setPage("home")}
        />
      )}
      {page === "library" && (
        <Library
          snis={snis}
          results={scanResults}
          foreignServers={servers.filter((s) => s.role === "foreign")}
          initialDiscoverOpen={overrides.discoverOpen}
          onAddSni={handleAddSni}
          onToggleFlag={handleToggleSniFlag}
          onDeleteSni={handleDeleteSni}
          onRefresh={loadAll}
          onNotify={showToast}
        />
      )}
      {page === "settings" && (
        <Settings
          settings={settings}
          servers={servers}
          results={scanResults}
          asnEntriesCount={asnEntriesCount}
          initialSection={overrides.settingsSection}
          onSaveSettings={handleSaveSettings}
          onSaveServer={handleSaveServer}
          onDeleteServer={handleDeleteServer}
          onNotify={showToast}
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
