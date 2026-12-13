import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { motion, useReducedMotion } from "framer-motion";
import {
  ArrowUpLeft,
  BookOpen,
  Globe,
  Home as HomeIcon,
  Layers,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Play,
  Search,
  Settings,
  SlidersHorizontal,
  Sun,
  type LucideIcon,
} from "lucide-react";
import { JafarLogo } from "@/components/jafar/JafarLogo";
import { DirectionArrow } from "@/components/jafar/DirectionArrow";
import { CommandPalette, type NavTab } from "@/components/jafar/CommandPalette";
import { ToastHost, type ToastMessage } from "@/components/jafar/Toast";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export type { NavTab };
export type NavPage = NavTab;

interface AppShellProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  theme: "dark" | "light";
  onToggleTheme: () => void;
  language: "en" | "fa";
  onToggleLanguage: () => void;
  selectedIranCount: number;
  selectedAbroadCount: number;
  onOpenSelector?: () => void;
  scanning?: boolean;
  scanProgress?: number; // 0..1
  scanPulse?: boolean;
  isDemoMode?: boolean;
  /** Live sidebar badges */
  serversAllReady?: boolean;
  usableSniCount?: number;
  libraryCount?: number;
  settingsNeedsAttention?: boolean;
  /** Optional Hashem panel URL (Part B integration) */
  hashemUrl?: string | null;
  /** Whether a Hashem panel is currently connected (shows Hashem nav item) */
  hashemConnected?: boolean;
  /** Whether Hashem connection dropped and is reconnecting */
  hashemReconnecting?: boolean;
  /** Initial collapsed override (e.g. for deterministic screenshots) */
  initialCollapsed?: boolean | null;
  onQuickScan?: () => void;
  onCopyTopXray?: () => void;
  toast?: ToastMessage | null;
  onDismissToast?: () => void;
  children: React.ReactNode;
}

const PRIMARY_NAV_ITEMS: { id: NavTab; key: string; icon: LucideIcon }[] = [
  { id: "home", key: "nav.home", icon: HomeIcon },
  { id: "results", key: "nav.results", icon: SlidersHorizontal },
  { id: "library", key: "nav.library", icon: BookOpen },
];

const HASHEM_NAV_ITEM: { id: NavTab; key: string; icon: LucideIcon } = {
  id: "hashem",
  key: "nav.hashem",
  icon: Layers,
};

const SETTINGS_NAV_ITEM: { id: NavTab; key: string; icon: LucideIcon } = {
  id: "settings",
  key: "nav.settings",
  icon: Settings,
};

const ALL_NAV_ITEMS = [...PRIMARY_NAV_ITEMS, SETTINGS_NAV_ITEM];

function ScanProgressRing({
  progress,
  size = 16,
}: {
  progress: number;
  size?: number;
}) {
  const clamped = Math.max(0.08, Math.min(1, progress));
  const r = (size - 3) / 2;
  const c = 2 * Math.PI * r;
  const offset = c * (1 - clamped);
  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      aria-hidden="true"
      className="-rotate-90 shrink-0"
    >
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke="var(--border)"
        strokeWidth="1.75"
      />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke="var(--accent-text)"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeDasharray={c}
        strokeDashoffset={offset}
        style={{ transition: "stroke-dashoffset 180ms ease-out" }}
      />
    </svg>
  );
}

export function AppShell({
  activeTab,
  onSelectTab,
  theme,
  onToggleTheme,
  language,
  onToggleLanguage,
  selectedIranCount,
  selectedAbroadCount,
  onOpenSelector,
  scanning = false,
  scanProgress = 0.42,
  scanPulse = false,
  isDemoMode = false,
  serversAllReady = true,
  usableSniCount = 5,
  libraryCount = 120,
  settingsNeedsAttention = false,
  hashemUrl = null,
  hashemConnected = false,
  hashemReconnecting = false,
  initialCollapsed = null,
  onQuickScan,
  onCopyTopXray,
  toast = null,
  onDismissToast,
  children,
}: AppShellProps) {
  const { t } = useTranslation();
  const reduceMotion = useReducedMotion();
  const [userCollapsed, setUserCollapsed] = useState<boolean | null>(initialCollapsed);
  const [viewportWidth, setViewportWidth] = useState<number>(
    typeof window !== "undefined" ? window.innerWidth : 1440
  );
  const [paletteOpen, setPaletteOpen] = useState(false);

  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const isMobile = viewportWidth < 768;
  // Auto-collapse main sidebar to 72px rail on Settings so there are never 3 columns
  const expanded =
    activeTab === "settings"
      ? false
      : userCollapsed !== null
        ? !userCollapsed
        : viewportWidth >= 1280;

  const hasSelection = selectedIranCount > 0 || selectedAbroadCount > 0;
  const pct = Math.round(Math.max(0, Math.min(1, scanProgress)) * 100);

  const springTransition = reduceMotion
    ? { duration: 0.01 }
    : { type: "spring" as const, stiffness: 460, damping: 36, mass: 0.8 };

  const handleQuickScan = () => {
    if (onQuickScan) {
      onQuickScan();
    } else {
      onSelectTab("home");
    }
  };

  const getLiveTooltip = (id: NavTab): string | null => {
    if (id === "home") {
      if (scanning) return t("nav.scanningPct", { pct });
      return serversAllReady ? t("nav.serversReady") : t("nav.serversAttention");
    }
    if (id === "results") return String(usableSniCount);
    if (id === "library") return String(libraryCount);
    if (id === "settings" && settingsNeedsAttention) return t("nav.serversAttention");
    return null;
  };

  const renderExpandedLiveInfo = (id: NavTab) => {
    if (id === "home") {
      if (scanning) {
        return <ScanProgressRing progress={scanProgress} size={16} />;
      }
      return (
        <span
          aria-label={serversAllReady ? t("nav.serversReady") : t("nav.serversAttention")}
          className={cn(
            "h-2 w-2 shrink-0 rounded-full",
            serversAllReady ? "bg-ok" : "bg-warn"
          )}
        />
      );
    }
    if (id === "results") {
      return (
        <bdi
          dir="ltr"
          className="font-mono text-[12px] font-medium text-muted tabular-nums"
        >
          {usableSniCount}
        </bdi>
      );
    }
    if (id === "library") {
      return (
        <bdi
          dir="ltr"
          className="font-mono text-[12px] font-medium text-muted tabular-nums"
        >
          {libraryCount}
        </bdi>
      );
    }
    if (id === "settings" && settingsNeedsAttention) {
      return (
        <span
          aria-label={t("nav.serversAttention")}
          className="h-2 w-2 shrink-0 rounded-full bg-warn"
        />
      );
    }
    return null;
  };

  const renderRailLiveCorner = (id: NavTab) => {
    if (id === "home") {
      if (scanning) {
        return (
          <span className="pointer-events-none absolute top-1.5 end-1.5">
            <ScanProgressRing progress={scanProgress} size={12} />
          </span>
        );
      }
      return (
        <span
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute top-2 end-2 h-2 w-2 rounded-full ring-2 ring-surface",
            serversAllReady ? "bg-ok" : "bg-warn"
          )}
        />
      );
    }
    if (id === "settings" && settingsNeedsAttention) {
      return (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute top-2 end-2 h-2 w-2 rounded-full bg-warn ring-2 ring-surface"
        />
      );
    }
    return null;
  };

  const renderNavButton = (item: { id: NavTab; key: string; icon: LucideIcon }) => {
    const Icon = item.icon;
    const active = activeTab === item.id;
    const liveTip = getLiveTooltip(item.id);
    const fullTitle = liveTip ? `${t(item.key)} · ${liveTip}` : t(item.key);

    return (
      <div key={item.id} className="group/nav relative">
        <button
          type="button"
          onClick={() => onSelectTab(item.id)}
          title={!expanded ? fullTitle : undefined}
          aria-label={t(item.key)}
          aria-current={active ? "page" : undefined}
          data-nav-id={item.id}
          className={cn(
            "relative flex items-center rounded-[8px] transition-[color,background-color,transform] [transition-duration:80ms] ease-out active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-text focus-visible:ring-offset-2 focus-visible:ring-offset-surface",
            expanded
              ? "h-11 w-full gap-3 px-3 text-[15px] font-medium"
              : "mx-auto h-12 w-12 justify-center",
            active
              ? "text-text"
              : "text-muted hover:bg-raised/60 hover:text-text"
          )}
        >
          {/* Shared-layout spring active pill */}
          {active && (
            <motion.span
              layoutId="sidebar-active-pill"
              transition={springTransition}
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 rounded-[8px] bg-raised"
            />
          )}

          {/* Shared-layout 3px inline-start accent bar, full row height, rounded */}
          {active && (
            <motion.span
              layoutId="sidebar-active-bar"
              transition={springTransition}
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 start-0 z-10 w-[3px] rounded-full bg-accent-text"
            />
          )}

          <Icon
            className={cn(
              "relative z-10 shrink-0 transition-colors duration-120",
              expanded ? "h-5 w-5" : "h-[22px] w-[22px]",
              active ? "text-accent-text" : "text-muted group-hover/nav:text-text"
            )}
            strokeWidth={1.75}
          />

          {expanded && (
            <>
              <span className="relative z-10 truncate">{t(item.key)}</span>
              <span className="relative z-10 ms-auto flex shrink-0 items-center">
                {renderExpandedLiveInfo(item.id)}
              </span>
            </>
          )}

          {!expanded && renderRailLiveCorner(item.id)}
        </button>

        {/* Styled hover tooltip for collapsed rail showing label + live info */}
        {!expanded && (
          <div
            role="tooltip"
            className="pointer-events-none absolute start-full top-1/2 z-50 ms-2.5 flex -translate-y-1/2 items-center gap-2 whitespace-nowrap rounded-[6px] border border-border bg-raised px-2.5 py-1.5 text-[12px] font-medium text-text opacity-0 shadow-md transition-opacity duration-120 group-hover/nav:opacity-100"
          >
            <span>{t(item.key)}</span>
            {liveTip && (
              <bdi dir="ltr" className="font-mono text-[11px] text-muted">
                {liveTip}
              </bdi>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-bg text-text">
      {/* Expanded sidebar (248px) or 72px icon rail */}
      {!isMobile && (
        <aside
          data-sidebar-mode={expanded ? "expanded" : "collapsed"}
          className={cn(
            "flex h-full shrink-0 flex-col border-e border-border bg-surface transition-[width] duration-150 ease-out",
            expanded ? "w-[248px]" : "w-[72px]"
          )}
        >
          {/* 72px tall header: box-free 64px glasses + 24px Jafar (expanded) OR 44px glasses (rail) */}
          <div
            className={cn(
              "flex h-[72px] shrink-0 items-center border-b border-border",
              expanded ? "justify-start px-4" : "justify-center px-2"
            )}
          >
            <button
              type="button"
              onClick={() => onSelectTab("home")}
              className="flex items-center rounded-[8px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-text focus-visible:ring-offset-2 focus-visible:ring-offset-surface"
              title={t("app.name")}
            >
              <JafarLogo
                variant={expanded ? "sidebar" : "rail"}
                scanning={scanning}
                pulse={scanPulse}
              />
            </button>
          </div>

          {/* Primary nav at top, Settings pinned to bottom above footer with 1px divider + 16px space */}
          <nav
            aria-label="Primary"
            className="flex flex-1 flex-col justify-between p-3"
          >
            <div className="space-y-1">
              {PRIMARY_NAV_ITEMS.map(renderNavButton)}
              {hashemConnected && renderNavButton(HASHEM_NAV_ITEM)}
            </div>

            <div className="mt-4 border-t border-border pt-4">
              {renderNavButton(SETTINGS_NAV_ITEM)}
            </div>
          </nav>

          {/* Sidebar footer: compact connected servers block + collapse button (+ Back to Hashem in Hashem mode) */}
          <div className="border-t border-border p-3">
            {hashemUrl && expanded && (
              <a
                href={hashemUrl}
                className="mb-2 flex h-9 items-center gap-2 rounded-[8px] px-2.5 text-[13px] font-medium text-muted transition-colors duration-120 hover:bg-raised/60 hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-text"
              >
                <ArrowUpLeft className="h-4 w-4 shrink-0 rtl:scale-x-[-1]" strokeWidth={1.75} />
                <span className="truncate">{t("nav.backToHashem")}</span>
              </a>
            )}

            {expanded && hashemReconnecting && (
              <div className="mb-1.5 flex items-center gap-2 rounded-[8px] border border-warn/40 bg-warn/10 px-2.5 py-1.5 text-[11.5px] font-medium text-warn-text">
                <span className="h-2 w-2 animate-pulse rounded-full bg-warn" />
                <span className="truncate">
                  {language === "fa" ? "در حال اتصال مجدد به هاشم…" : "Reconnecting to Hashem…"}
                </span>
              </div>
            )}
            <div
              className={cn(
                "flex items-center gap-2",
                expanded ? "justify-between" : "flex-col justify-center"
              )}
            >
              {expanded ? (
                <button
                  type="button"
                  onClick={onOpenSelector ?? (() => onSelectTab("home"))}
                  className="flex min-w-0 flex-1 items-center gap-2 rounded-[8px] bg-bg/80 px-2.5 py-2 text-[12px] font-medium text-muted transition-colors duration-120 hover:bg-raised hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-text"
                >
                  <span
                    className={cn(
                      "h-2 w-2 shrink-0 rounded-full",
                      hasSelection
                        ? serversAllReady
                          ? "bg-ok"
                          : "bg-warn"
                        : "bg-neutral"
                    )}
                  />
                  <span className="inline-flex min-w-0 items-center gap-1 truncate tabular-nums">
                    <bdi dir="ltr" className="font-mono text-text">
                      {selectedIranCount}
                    </bdi>
                    <span>{t("path.zoneIran")}</span>
                    <span className="text-muted/60">·</span>
                    <bdi dir="ltr" className="font-mono text-text">
                      {selectedAbroadCount}
                    </bdi>
                    <span>{t("path.zoneAbroad")}</span>
                  </span>
                </button>
              ) : (
                hasSelection && (
                  <button
                    type="button"
                    onClick={onOpenSelector ?? (() => onSelectTab("home"))}
                    title={`${selectedIranCount} ${t("path.zoneIran")} · ${selectedAbroadCount} ${t("path.zoneAbroad")}`}
                    aria-label={`${selectedIranCount} ${t("path.zoneIran")} · ${selectedAbroadCount} ${t("path.zoneAbroad")}`}
                    className="group/foot relative flex w-12 flex-col items-center justify-center gap-0.5 rounded-[8px] bg-bg/80 py-1.5 transition-colors hover:bg-raised focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-text"
                  >
                    <span className="flex items-center gap-1 leading-none">
                      <span className={cn("font-mono text-[9px] font-bold tracking-tight", serversAllReady ? "text-ok-text" : "text-warn-text")}>
                        IR
                      </span>
                      <bdi dir="ltr" className="font-mono text-[11px] font-semibold text-text tabular-nums">
                        {selectedIranCount}
                      </bdi>
                    </span>
                    <span className="flex items-center gap-1 leading-none">
                      <Globe className="h-2.5 w-2.5 text-muted" strokeWidth={2} />
                      <bdi dir="ltr" className="font-mono text-[11px] font-medium text-muted tabular-nums">
                        {selectedAbroadCount}
                      </bdi>
                    </span>
                    <span
                      role="tooltip"
                      className="pointer-events-none absolute start-full top-1/2 z-50 ms-2.5 flex -translate-y-1/2 items-center gap-1.5 whitespace-nowrap rounded-[6px] border border-border bg-raised px-2.5 py-1.5 text-[12px] font-medium text-text opacity-0 shadow-md transition-opacity duration-120 group-hover/foot:opacity-100"
                    >
                      <bdi dir="ltr" className="font-mono">{selectedIranCount}</bdi>
                      <span>{t("path.zoneIran")}</span>
                      <span className="text-muted">·</span>
                      <bdi dir="ltr" className="font-mono">{selectedAbroadCount}</bdi>
                      <span>{t("path.zoneAbroad")}</span>
                    </span>
                  </button>
                )
              )}

              <button
                type="button"
                onClick={() => setUserCollapsed(expanded)}
                aria-label={expanded ? t("nav.collapse") : t("nav.expand")}
                title={expanded ? t("nav.collapse") : t("nav.expand")}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] text-muted transition-colors duration-120 hover:bg-raised hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-text focus-visible:ring-offset-2 focus-visible:ring-offset-surface"
              >
                {expanded ? (
                  <PanelLeftClose className="h-[18px] w-[18px] rtl:scale-x-[-1]" strokeWidth={1.75} />
                ) : (
                  <PanelLeftOpen className="h-[18px] w-[18px] rtl:scale-x-[-1]" strokeWidth={1.75} />
                )}
              </button>
            </div>
          </div>
        </aside>
      )}

      {/* Main content area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top bar */}
        <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border bg-surface px-3 sm:px-4">
          <div className="flex min-w-0 items-center gap-2.5">
            {isMobile && (
              <button
                type="button"
                onClick={() => onSelectTab("home")}
                className="flex items-center rounded-[6px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-text"
              >
                <JafarLogo variant="mobile" scanning={scanning} pulse={scanPulse} />
              </button>
            )}

            {/* Unified active selection pill with consistent DirectionArrow */}
            {hasSelection && (
              <button
                type="button"
                onClick={onOpenSelector ?? (() => onSelectTab("home"))}
                className="inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-border bg-bg px-2.5 text-[12px] font-medium text-text transition-colors duration-120 hover:bg-raised focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-text"
              >
                <span className={cn("h-2 w-2 shrink-0 rounded-full", serversAllReady ? "bg-ok" : "bg-warn")} />
                <span className="inline-flex items-center gap-1 tabular-nums">
                  <bdi dir="ltr">{selectedIranCount}</bdi>
                  <span>{t("path.zoneIran")}</span>
                  <DirectionArrow className="text-muted" />
                  <bdi dir="ltr">{selectedAbroadCount}</bdi>
                  <span>{t("path.zoneAbroad")}</span>
                </span>
              </button>
            )}

            {isDemoMode && !isMobile && (
              <span
                title={t("app.demoBannerHint")}
                className="inline-flex items-center gap-1.5 rounded-[6px] border border-[color-mix(in_srgb,var(--warn)_40%,transparent)] bg-[color-mix(in_srgb,var(--warn)_10%,transparent)] px-2 py-0.5 text-[12px] font-medium text-warn-text"
              >
                <span className="h-1.5 w-1.5 rounded-full bg-warn" />
                {t("app.demoBanner")}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            {!isMobile && (
              <button
                type="button"
                onClick={() => setPaletteOpen(true)}
                className="hidden h-8 items-center gap-2 rounded-[6px] border border-border bg-bg px-2.5 text-[12px] text-muted transition-colors duration-120 hover:bg-raised hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-text sm:inline-flex"
              >
                <Search className="h-4 w-4" strokeWidth={1.5} />
                <kbd dir="ltr" className="font-mono text-[11px] text-muted">
                  ⌘K
                </kbd>
              </button>
            )}

            <Button
              variant="ghost"
              size="icon"
              onClick={onToggleLanguage}
              title={t("topbar.toggleLang")}
              aria-label={t("topbar.toggleLang")}
              className="h-8 w-8 font-mono text-[12px]"
            >
              {language === "en" ? "FA" : "EN"}
            </Button>

            <Button
              variant="ghost"
              size="icon"
              onClick={onToggleTheme}
              title={t("topbar.toggleTheme")}
              aria-label={t("topbar.toggleTheme")}
              className="h-8 w-8"
            >
              {theme === "dark" ? (
                <Sun className="h-4 w-4" strokeWidth={1.5} />
              ) : (
                <Moon className="h-4 w-4" strokeWidth={1.5} />
              )}
            </Button>

            {/* Small Scan button in top bar on non-Home screens */}
            {!isMobile && activeTab !== "home" && hasSelection && (
              <Button
                size="sm"
                onClick={handleQuickScan}
                disabled={scanning}
                className="h-8 px-3"
              >
                <Play className="h-4 w-4" strokeWidth={1.5} />
                <span>{scanning ? t("topbar.scanning") : t("topbar.runScan")}</span>
              </Button>
            )}
          </div>
        </header>

        <main className="min-h-0 flex-1 overflow-hidden">{children}</main>

        {/* Mobile (<768px) bottom tab bar: 56px + safe area, 24px icons, 11px labels, active pill, live badges */}
        {isMobile && (
          <nav
            aria-label="Mobile navigation"
            className="grid min-h-[56px] shrink-0 grid-cols-4 border-t border-border bg-surface pt-1 pb-[calc(4px+env(safe-area-inset-bottom))]"
          >
            {ALL_NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectTab(item.id)}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "relative flex min-h-[48px] flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-transform [transition-duration:80ms] active:scale-[0.96] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent-text",
                    active ? "text-text" : "text-muted"
                  )}
                >
                  <span className="relative flex h-8 w-14 items-center justify-center">
                    {active && (
                      <motion.span
                        layoutId="mobile-active-pill"
                        transition={springTransition}
                        aria-hidden="true"
                        className="absolute inset-0 rounded-full bg-raised"
                      />
                    )}
                    <Icon
                      className={cn(
                        "relative z-10 h-6 w-6",
                        active ? "text-accent-text" : "text-muted"
                      )}
                      strokeWidth={1.75}
                    />

                    {/* Live badges on mobile tab bar */}
                    {item.id === "home" &&
                      (scanning ? (
                        <span className="absolute -top-0.5 end-1.5 z-20">
                          <ScanProgressRing progress={scanProgress} size={13} />
                        </span>
                      ) : (
                        <span
                          aria-hidden="true"
                          className={cn(
                            "absolute top-0.5 end-2.5 z-20 h-2 w-2 rounded-full ring-2 ring-surface",
                            serversAllReady ? "bg-ok" : "bg-warn"
                          )}
                        />
                      ))}

                    {item.id === "results" && usableSniCount > 0 && (
                      <bdi
                        dir="ltr"
                        className="absolute -top-0.5 end-1 z-20 rounded-full bg-raised px-1.5 font-mono text-[10px] font-semibold leading-[15px] text-ok-text ring-1 ring-border tabular-nums"
                      >
                        {usableSniCount}
                      </bdi>
                    )}

                    {item.id === "library" && libraryCount > 0 && (
                      <bdi
                        dir="ltr"
                        className="absolute -top-0.5 end-0.5 z-20 rounded-full bg-raised px-1 font-mono text-[10px] font-medium leading-[15px] text-muted ring-1 ring-border tabular-nums"
                      >
                        {libraryCount}
                      </bdi>
                    )}

                    {item.id === "settings" && settingsNeedsAttention && (
                      <span
                        aria-hidden="true"
                        className="absolute top-0.5 end-2.5 z-20 h-2 w-2 rounded-full bg-warn ring-2 ring-surface"
                      />
                    )}
                  </span>
                  <span className={cn("leading-tight", active ? "text-text" : "text-muted")}>
                    {t(item.key)}
                  </span>
                </button>
              );
            })}
          </nav>
        )}
      </div>

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onNavigate={onSelectTab}
        onStartScan={handleQuickScan}
        onToggleTheme={onToggleTheme}
        onToggleLanguage={onToggleLanguage}
        onCopyTopXray={onCopyTopXray}
        theme={theme}
      />

      <ToastHost toast={toast} onDismiss={onDismissToast ?? (() => {})} />
    </div>
  );
}
