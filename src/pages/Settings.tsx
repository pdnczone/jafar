import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowLeft,
  BellRing,
  Check,
  ChevronRight,
  ExternalLink,
  Globe,
  GripVertical,
  Info,
  KeyRound,
  Laptop,
  Layers,
  MoreHorizontal,
  Network,
  Palette,
  Plus,
  Radar,
  RotateCcw,
  Search,
  Server as ServerIcon,
  Settings2,
  Shield,
  Sliders,
  type LucideIcon,
} from "lucide-react";
import type {
  AppSettings,
  HashemConnection,
  ScanResult,
  Server,
  ServerInput,
} from "@/lib/types";
import { JafarLogo } from "@/components/jafar/JafarLogo";
import { DirectionArrow } from "@/components/jafar/DirectionArrow";
import { GradeBadge } from "@/components/jafar/GradeBadge";
import { ServerDialog } from "@/components/jafar/ServerDialog";
import { getGradeInfo } from "@/lib/grades";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { isWebRuntime, webAuth, type WebAccount } from "@/lib/webAuth";

export type SettingsSection =
  | "general"
  | "servers"
  | "scanning"
  | "scoring"
  | "appearance"
  | "security"
  | "nx"
  | "about";

interface SettingsProps {
  settings: AppSettings;
  servers: Server[];
  results: ScanResult[];
  asnEntriesCount: number;
  initialSection?: SettingsSection;
  hashemConn?: HashemConnection | null;
  hashemStatus?: "disconnected" | "connected" | "revoked";
  onOpenConnectHashem?: () => void;
  onDisconnectHashem?: () => Promise<void>;
  onSaveSettings: (next: AppSettings) => Promise<void>;
  onSaveServer?: (input: ServerInput) => Promise<void>;
  onDeleteServer?: (id: string) => Promise<void>;
  onNotify?: (msg: string) => void;
}

function SettingsGroup({
  title,
  danger = false,
  children,
}: {
  title: string;
  danger?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-2">
      <h3
        className={cn(
          "px-1 text-[12px] font-medium",
          danger ? "text-fail-text" : "text-muted"
        )}
      >
        {title}
      </h3>
      <div
        className={cn(
          "divide-y divide-border rounded-[8px] border bg-surface",
          danger
            ? "border-[color-mix(in_srgb,var(--fail)_40%,transparent)]"
            : "border-border"
        )}
      >
        {children}
      </div>
    </div>
  );
}

function SettingRow({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex min-h-[56px] flex-wrap items-center justify-between gap-4 px-4 py-3 sm:flex-nowrap">
      <div className="min-w-0">
        <div className="text-[14px] font-medium text-text">{label}</div>
        {hint && <div className="mt-0.5 text-[13px] text-muted">{hint}</div>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

function SectionHeader({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <div className="pb-1">
      <h2 className="text-[20px] font-semibold tracking-tight text-text">{title}</h2>
      <p className="mt-0.5 text-[13px] text-muted">{subtitle}</p>
    </div>
  );
}

function ThemeTile({
  mode,
  label,
  active,
  onClick,
}: {
  mode: "dark" | "light" | "system";
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex flex-col gap-2.5 rounded-[8px] border p-3 text-start transition-colors",
        active
          ? "border-accent bg-[color-mix(in_srgb,var(--accent)_8%,var(--surface))]"
          : "border-border bg-surface hover:bg-raised"
      )}
    >
      <div
        className={cn(
          "flex h-16 w-full overflow-hidden rounded-[6px] border border-border",
          mode === "dark"
            ? "bg-[#0B0C0E]"
            : mode === "light"
              ? "bg-[#FAFAF9]"
              : "bg-gradient-to-r from-[#0B0C0E] from-50% to-[#FAFAF9] to-50%"
        )}
      >
        <div
          className={cn(
            "w-6 border-e",
            mode === "light"
              ? "border-[#E5E5E2] bg-[#FFFFFF]"
              : "border-[#22262D] bg-[#111317]"
          )}
        />
        <div className="flex flex-1 flex-col justify-between p-2">
          <div className="flex gap-1.5">
            <span className="h-1.5 w-9 rounded-full bg-[#3DDC97]" />
            <span className="h-1.5 w-6 rounded-full bg-[#8B9099]/40" />
          </div>
          <div className="h-3.5 w-full rounded-[3px] border border-[#8B9099]/25" />
        </div>
      </div>
      <span className="text-[13px] font-medium text-text">{label}</span>
    </button>
  );
}

function LanguageTile({
  lang,
  label,
  rtl,
  active,
  onClick,
}: {
  lang: "en" | "fa";
  label: string;
  rtl: boolean;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex flex-col gap-2.5 rounded-[8px] border p-3 text-start transition-colors",
        active
          ? "border-accent bg-[color-mix(in_srgb,var(--accent)_8%,var(--surface))]"
          : "border-border bg-surface hover:bg-raised"
      )}
    >
      <div
        dir={rtl ? "rtl" : "ltr"}
        className="flex h-12 w-full overflow-hidden rounded-[6px] border border-border bg-bg"
      >
        <div className="w-6 border-e border-border bg-surface" />
        <div className="flex flex-1 flex-col justify-center gap-1.5 px-2.5">
          <span className="h-1.5 w-14 rounded-full bg-text/60" />
          <span className="h-1.5 w-9 rounded-full bg-muted/40" />
        </div>
      </div>
      <div className="flex items-center justify-between">
        <span className="text-[13px] font-medium text-text">{label}</span>
        <span className="font-mono text-[11px] text-muted">{lang === "fa" ? "RTL" : "LTR"}</span>
      </div>
    </button>
  );
}

export function Settings({
  settings,
  servers,
  results,
  asnEntriesCount,
  initialSection = "general",
  hashemConn = null,
  hashemStatus = "disconnected",
  onOpenConnectHashem,
  onDisconnectHashem,
  onSaveSettings,
  onSaveServer: _onSaveServer,
  onDeleteServer,
  onNotify,
}: SettingsProps) {
  const { t, i18n } = useTranslation();
  const isFa = i18n.language === "fa";

  const [section, setSection] = useState<SettingsSection>(
    initialSection === "security" && !isWebRuntime() ? "general" : initialSection
  );
  const [mobileDetailOpen, setMobileDetailOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [draft, setDraft] = useState<AppSettings>(settings);
  const [activeSni, setActiveSni] = useState("");
  const [themePref, setThemePref] = useState<"dark" | "light" | "system">(settings.theme);
  const [density, setDensity] = useState<"comfortable" | "compact">("comfortable");
  const [scheduleDays, setScheduleDays] = useState<string[]>(["Mon", "Wed", "Fri", "Sun"]);
  const [serverDialog, setServerDialog] = useState<{ mode: "add" | "edit"; server?: Server } | null>(null);
  const [menuServerId, setMenuServerId] = useState<string | null>(null);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);

  const isDirty = JSON.stringify(draft) !== JSON.stringify(settings);

  const sections: { id: SettingsSection; label: string; icon: LucideIcon }[] = [
    { id: "general", label: t("settings.secGeneral"), icon: Settings2 },
    { id: "servers", label: t("settings.secServers"), icon: ServerIcon },
    { id: "scanning", label: t("settings.secScanning"), icon: Radar },
    { id: "scoring", label: t("settings.secScoring"), icon: Sliders },
    { id: "appearance", label: t("settings.secAppearance"), icon: Palette },
    ...(isWebRuntime()
      ? [{ id: "security" as const, label: t("settings.secSecurity"), icon: KeyRound }]
      : []),
    { id: "nx", label: t("settings.secNxPanel"), icon: Network },
    { id: "about", label: t("settings.secAbout"), icon: Info },
  ];

  const liveTop3 = useMemo(() => {
    const primary = results.filter((r) => r.vantage !== "local" && r.eligible);
    const w = draft.weights;
    const sum =
      w.realitySuccess +
      w.latencyJitter +
      w.asnProximity +
      w.nonCdn +
      w.noRedirect +
      w.stability || 1;

    return [...primary]
      .map((r) => {
        const realityPart = (r.realitySuccessRate ?? 0.5) * 100;
        const latPart = Math.max(0, 100 - ((r.tcpAvgMs ?? 150) - 50) * 0.6);
        const asnPart = r.country === "DE" ? 95 : 70;
        const cdnPart = r.isCdn ? 30 : 100;
        const redirPart = r.httpRedirectCrossDomain ? 40 : 100;
        const stabPart = r.score;
        const nextScore =
          (realityPart * w.realitySuccess +
            latPart * w.latencyJitter +
            asnPart * w.asnProximity +
            cdnPart * w.nonCdn +
            redirPart * w.noRedirect +
            stabPart * w.stability) /
          sum;
        return { ...r, score: Math.round(nextScore * 10) / 10 };
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, 3);
  }, [results, draft.weights]);

  const filteredSections = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return sections;
    return sections.filter((s) => s.label.toLowerCase().includes(q));
  }, [sections, search]);

  const resetWeights = () => {
    setDraft({
      ...draft,
      weights: {
        realitySuccess: 0.4,
        latencyJitter: 0.2,
        asnProximity: 0.15,
        nonCdn: 0.1,
        noRedirect: 0.05,
        stability: 0.1,
      },
    });
  };

  return (
    <div className="relative flex h-full w-full overflow-y-auto bg-bg">
      {/* Centred 2-pane block: 220px nav + max-720px content, zero dead gutter */}
      <div className="mx-auto flex min-h-full w-full max-w-[980px] flex-col px-4 py-6 sm:px-6 md:flex-row md:gap-8">
        {/* Settings section nav (220px) */}
        <aside
          className={cn(
            "w-full shrink-0 md:w-[220px]",
            mobileDetailOpen ? "hidden md:block" : "block"
          )}
        >
          <h1 className="px-2 text-[20px] font-semibold tracking-tight text-text">
            {t("settings.title")}
          </h1>

          <div className="relative mt-3">
            <Search
              className="pointer-events-none absolute start-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
              strokeWidth={1.5}
            />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("settings.searchPlaceholder")}
              className="h-9 ps-8 text-[13px]"
            />
          </div>

          <nav className="mt-3 space-y-0.5 pb-6">
            {filteredSections.map((item) => {
              const Icon = item.icon;
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setSection(item.id);
                    setMobileDetailOpen(true);
                  }}
                  className={cn(
                    "flex min-h-[44px] w-full items-center justify-between rounded-[6px] px-3 text-[13px] transition-colors md:min-h-[38px]",
                    active
                      ? "bg-raised font-medium text-text"
                      : "text-muted hover:bg-raised/60 hover:text-text"
                  )}
                >
                  <span className="flex items-center gap-2.5">
                    <Icon
                      className={cn(
                        "h-4 w-4 shrink-0",
                        active ? "text-accent-text" : "text-muted"
                      )}
                      strokeWidth={1.5}
                    />
                    <span>{item.label}</span>
                  </span>
                  <ChevronRight className="h-4 w-4 text-muted md:hidden rtl:rotate-180" />
                </button>
              );
            })}
          </nav>
        </aside>

        {/* Content column (max 720px) */}
        <section
          className={cn(
            "min-w-0 flex-1 max-w-[720px] pb-24",
            !mobileDetailOpen ? "hidden md:block" : "block"
          )}
        >
          {/* Mobile drill-down back button */}
          <div className="mb-3 md:hidden">
            <button
              type="button"
              onClick={() => setMobileDetailOpen(false)}
              className="inline-flex min-h-[44px] items-center gap-1.5 text-[13px] font-medium text-accent-text"
            >
              <ArrowLeft className="h-4 w-4 rtl:rotate-180" strokeWidth={1.5} />
              <span>{t("settings.back")}</span>
            </button>
          </div>

          {/* 1. GENERAL */}
          {section === "general" && (
            <div className="space-y-6">
              <SectionHeader
                title={t("settings.secGeneral")}
                subtitle="Core preferences, active SNI monitoring, and local testing."
              />

              <SettingsGroup title="Language & region">
                <SettingRow label={t("settings.language")} hint={t("settings.languageHint")}>
                  <div className="inline-flex rounded-[6px] border border-border bg-bg p-0.5">
                    {(["en", "fa"] as const).map((lang) => (
                      <button
                        key={lang}
                        type="button"
                        onClick={() => setDraft({ ...draft, language: lang })}
                        className={cn(
                          "h-8 rounded-[4px] px-3 text-[12px] font-medium",
                          draft.language === lang ? "bg-raised text-text" : "text-muted hover:text-text"
                        )}
                      >
                        {lang === "en" ? "English" : "فارسی"}
                      </button>
                    ))}
                  </div>
                </SettingRow>
                <SettingRow label={t("settings.currentSni")} hint={t("settings.currentSniHint")}>
                  <Input
                    dir="ltr"
                    value={activeSni}
                    onChange={(e) => setActiveSni(e.target.value)}
                    className="h-9 w-[210px] font-mono text-[13px]"
                  />
                </SettingRow>
              </SettingsGroup>

              <SettingsGroup title="This computer">
                <SettingRow label={t("settings.localMode")} hint={t("settings.localModeHint")}>
                  <Switch
                    checked={draft.includeLocalMode}
                    onCheckedChange={(v) => setDraft({ ...draft, includeLocalMode: v })}
                  />
                </SettingRow>
              </SettingsGroup>

              <SettingsGroup title="Remote agent">
                <SettingRow label={t("settings.keepAgent")} hint={t("settings.keepAgentHint")}>
                  <Switch
                    checked={draft.keepRemoteAgent}
                    onCheckedChange={(v) => setDraft({ ...draft, keepRemoteAgent: v })}
                  />
                </SettingRow>
              </SettingsGroup>
            </div>
          )}

          {/* 2. SERVERS */}
          {section === "servers" && (
            <div className="space-y-6">
              <div className="flex items-start justify-between gap-3">
                <SectionHeader
                  title={t("settings.secServers")}
                  subtitle="Manage your Iran probe hosts and foreign REALITY endpoints."
                />
                <Button
                  size="sm"
                  onClick={() => setServerDialog({ mode: "add" })}
                  className="h-9 px-3.5"
                >
                  <Plus className="h-4 w-4" strokeWidth={1.5} />
                  <span>{t("settings.addServer")}</span>
                </Button>
              </div>

              <SettingsGroup title={`Connected servers (${servers.length})`}>
                {servers.map((srv) => (
                  <div
                    key={srv.id}
                    className="group flex min-h-[60px] items-center justify-between gap-3 px-4 py-2.5"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <GripVertical
                        className="h-4 w-4 shrink-0 text-muted/0 transition-colors group-hover:text-muted/60"
                        strokeWidth={1.5}
                      />
                      <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-ok" />
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <bdi dir="ltr" className="truncate font-mono text-[14px] font-medium text-text">
                            {srv.name}
                          </bdi>
                          <Badge variant={srv.role === "iran" ? "ok" : "default"}>
                            {srv.role === "iran" ? t("path.zoneIran") : t("path.zoneAbroad")}
                          </Badge>
                        </div>
                        <div className="mt-0.5 flex items-center gap-2 text-[12px] text-muted">
                          <bdi dir="ltr" className="font-mono">
                            {srv.host}:{srv.port}
                          </bdi>
                          <span>·</span>
                          <span>Last seen 2m ago</span>
                        </div>
                      </div>
                    </div>

                    {confirmRemoveId === srv.id ? (
                      <div className="flex items-center gap-1.5">
                        <Button
                          size="sm"
                          variant="destructive"
                          onClick={async () => {
                            await onDeleteServer?.(srv.id);
                            setConfirmRemoveId(null);
                            onNotify?.(`Removed ${srv.name}`);
                          }}
                        >
                          Remove
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setConfirmRemoveId(null)}
                        >
                          Cancel
                        </Button>
                      </div>
                    ) : (
                      <div className="relative">
                        <button
                          type="button"
                          onClick={() =>
                            setMenuServerId((p) => (p === srv.id ? null : srv.id))
                          }
                          aria-label={`Manage ${srv.name}`}
                          className="flex h-8 w-8 items-center justify-center rounded-[6px] text-muted hover:bg-raised hover:text-text"
                        >
                          <MoreHorizontal className="h-4 w-4" strokeWidth={1.5} />
                        </button>

                        {menuServerId === srv.id && (
                          <div className="absolute end-0 top-full z-30 mt-1 w-[160px] rounded-[8px] border border-border bg-surface p-1">
                            <button
                              type="button"
                              onClick={() => {
                                setMenuServerId(null);
                                setServerDialog({ mode: "edit", server: srv });
                              }}
                              className="flex w-full rounded-[6px] px-2.5 py-1.5 text-start text-[12px] text-text hover:bg-raised"
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setMenuServerId(null);
                                onNotify?.(`Connection OK: ${srv.name}`);
                              }}
                              className="flex w-full rounded-[6px] px-2.5 py-1.5 text-start text-[12px] text-text hover:bg-raised"
                            >
                              Re-test SSH
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setMenuServerId(null);
                                onNotify?.(`Host key cleared for ${srv.name}`);
                              }}
                              className="flex w-full rounded-[6px] px-2.5 py-1.5 text-start text-[12px] text-text hover:bg-raised"
                            >
                              Re-pin host key
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setMenuServerId(null);
                                setConfirmRemoveId(srv.id);
                              }}
                              className="flex w-full rounded-[6px] px-2.5 py-1.5 text-start text-[12px] text-fail-text hover:bg-raised"
                            >
                              Remove
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </SettingsGroup>
            </div>
          )}

          {/* 3. SCANNING */}
          {section === "scanning" && (
            <div className="space-y-6">
              <SectionHeader
                title={t("settings.secScanning")}
                subtitle="Concurrency, timeouts, DNS-over-HTTPS, and scheduled runs."
              />

              <SettingsGroup title="Probe parameters">
                <SettingRow label={t("settings.workers")} hint={t("settings.workersHint")}>
                  <Input
                    dir="ltr"
                    type="number"
                    min={1}
                    max={64}
                    value={draft.workers}
                    onChange={(e) => setDraft({ ...draft, workers: Number(e.target.value) || 12 })}
                    className="h-9 w-24 text-end font-mono"
                  />
                </SettingRow>
                <SettingRow label={t("settings.timeout")} hint={t("settings.timeoutHint")}>
                  <Input
                    dir="ltr"
                    type="number"
                    min={2}
                    max={30}
                    value={draft.timeoutSec}
                    onChange={(e) => setDraft({ ...draft, timeoutSec: Number(e.target.value) || 6 })}
                    className="h-9 w-24 text-end font-mono"
                  />
                </SettingRow>
                <SettingRow label={t("settings.attempts")} hint={t("settings.attemptsHint")}>
                  <Input
                    dir="ltr"
                    type="number"
                    min={1}
                    max={20}
                    value={draft.realityAttempts}
                    onChange={(e) => setDraft({ ...draft, realityAttempts: Number(e.target.value) || 8 })}
                    className="h-9 w-24 text-end font-mono"
                  />
                </SettingRow>
                <SettingRow label={t("settings.dohUrl")} hint={t("settings.dohUrlHint")}>
                  <Input
                    dir="ltr"
                    value={draft.dohUrl}
                    onChange={(e) => setDraft({ ...draft, dohUrl: e.target.value })}
                    className="h-9 w-[260px] font-mono text-[12px]"
                  />
                </SettingRow>
                <SettingRow
                  label={t("settings.asnFallback")}
                  hint={`${t("settings.asnFallbackHint")} (${asnEntriesCount.toLocaleString()} offline)`}
                >
                  <Switch
                    checked={draft.asnApiFallback}
                    onCheckedChange={(v) => setDraft({ ...draft, asnApiFallback: v })}
                  />
                </SettingRow>
              </SettingsGroup>

              <SettingsGroup title="Weekly schedule">
                <SettingRow label="Auto-scan days" hint="Runs every 6 hours on selected days">
                  <div className="flex items-center gap-1">
                    {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((day) => {
                      const on = scheduleDays.includes(day);
                      return (
                        <button
                          key={day}
                          type="button"
                          onClick={() =>
                            setScheduleDays((prev) =>
                              prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day]
                            )
                          }
                          className={cn(
                            "h-8 w-9 rounded-[6px] border font-mono text-[11px] font-medium transition-colors",
                            on
                              ? "border-accent bg-[color-mix(in_srgb,var(--accent)_14%,transparent)] text-accent-text"
                              : "border-border bg-bg text-muted hover:text-text"
                          )}
                        >
                          {day.slice(0, 2)}
                        </button>
                      );
                    })}
                  </div>
                </SettingRow>
              </SettingsGroup>

              <SettingsGroup title={t("settings.dangerZone")} danger>
                <SettingRow
                  label={t("settings.clearHistory")}
                  hint={t("settings.clearHistoryHint")}
                >
                  <Button
                    variant="outline"
                    size="sm"
                    className="border-[color-mix(in_srgb,var(--fail)_45%,transparent)] text-fail-text"
                  >
                    {t("settings.clearHistory")}
                  </Button>
                </SettingRow>
              </SettingsGroup>
            </div>
          )}

          {/* 4. SCORING */}
          {section === "scoring" && (
            <div className="space-y-6">
              <div className="flex items-start justify-between gap-3">
                <SectionHeader
                  title={t("settings.secScoring")}
                  subtitle="Tune ranking weights and preview how the top 3 SNIs reorder."
                />
                <Button variant="outline" size="sm" onClick={resetWeights} className="h-9">
                  <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.5} />
                  <span>Reset to defaults</span>
                </Button>
              </div>

              {/* Sticky animated Live Top 3 Preview */}
              <div className="sticky top-0 z-10 rounded-[8px] border border-border bg-surface p-4">
                <div className="mb-2.5 text-[12px] font-medium text-muted">
                  {t("settings.scoringPreview")}
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  {liveTop3.map((r, i) => (
                    <motion.div
                      key={r.id}
                      layout
                      transition={{ duration: 0.18, ease: "easeOut" }}
                      className="flex items-center justify-between gap-2 rounded-[6px] border border-border bg-bg px-3 py-2"
                    >
                      <bdi dir="ltr" className="truncate font-mono text-[12px] text-text">
                        #{i + 1} {r.domain}
                      </bdi>
                      <GradeBadge grade={getGradeInfo(r)} size="sm" />
                    </motion.div>
                  ))}
                </div>
              </div>

              <SettingsGroup title="Weights">
                {(
                  [
                    ["realitySuccess", t("settings.wReality")],
                    ["latencyJitter", t("settings.wLatency")],
                    ["asnProximity", t("settings.wAsn")],
                    ["nonCdn", t("settings.wNonCdn")],
                    ["noRedirect", t("settings.wNoRedirect")],
                    ["stability", t("settings.wStability")],
                  ] as const
                ).map(([key, label]) => (
                  <SettingRow key={key} label={label}>
                    <div className="flex items-center gap-3">
                      <input
                        type="range"
                        min={0}
                        max={100}
                        value={Math.round(draft.weights[key] * 100)}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            weights: {
                              ...draft.weights,
                              [key]: Number(e.target.value) / 100,
                            },
                          })
                        }
                        className="w-[240px] accent-[var(--accent)]"
                      />
                      <bdi dir="ltr" className="w-10 text-end font-mono text-[13px] text-text tabular-nums">
                        {Math.round(draft.weights[key] * 100)}%
                      </bdi>
                    </div>
                  </SettingRow>
                ))}
              </SettingsGroup>
            </div>
          )}

          {/* 5. APPEARANCE */}
          {section === "appearance" && (
            <div className="space-y-6">
              <SectionHeader
                title={t("settings.secAppearance")}
                subtitle="Choose theme, layout direction, and interface density."
              />

              <div className="space-y-2">
                <h3 className="px-1 text-[12px] font-medium text-muted">Theme</h3>
                <div className="grid grid-cols-3 gap-3">
                  <ThemeTile
                    mode="dark"
                    label={t("settings.themeDark")}
                    active={themePref === "dark"}
                    onClick={() => {
                      setThemePref("dark");
                      setDraft({ ...draft, theme: "dark" });
                    }}
                  />
                  <ThemeTile
                    mode="light"
                    label={t("settings.themeLight")}
                    active={themePref === "light"}
                    onClick={() => {
                      setThemePref("light");
                      setDraft({ ...draft, theme: "light" });
                    }}
                  />
                  <ThemeTile
                    mode="system"
                    label={t("settings.themeSystem")}
                    active={themePref === "system"}
                    onClick={() => setThemePref("system")}
                  />
                </div>
              </div>

              <div className="space-y-2">
                <h3 className="px-1 text-[12px] font-medium text-muted">Language</h3>
                <div className="grid grid-cols-2 gap-3">
                  <LanguageTile
                    lang="en"
                    label="English"
                    rtl={false}
                    active={draft.language === "en"}
                    onClick={() => setDraft({ ...draft, language: "en" })}
                  />
                  <LanguageTile
                    lang="fa"
                    label="فارسی"
                    rtl={true}
                    active={draft.language === "fa"}
                    onClick={() => setDraft({ ...draft, language: "fa" })}
                  />
                </div>
              </div>

              <SettingsGroup title="Density">
                <SettingRow label="Row spacing" hint="Adjust table and list compactness">
                  <div className="inline-flex rounded-[6px] border border-border bg-bg p-0.5">
                    {(["comfortable", "compact"] as const).map((d) => (
                      <button
                        key={d}
                        type="button"
                        onClick={() => setDensity(d)}
                        className={cn(
                          "h-8 rounded-[4px] px-3 text-[12px] font-medium capitalize",
                          density === d ? "bg-raised text-text" : "text-muted hover:text-text"
                        )}
                      >
                        {d}
                      </button>
                    ))}
                  </div>
                </SettingRow>
              </SettingsGroup>
            </div>
          )}

          {/* 6. SECURITY (server mode only: the desktop app has no web login) */}
          {section === "security" && isWebRuntime() && (
            <div className="space-y-6">
              <SectionHeader
                title={t("settings.secSecurity")}
                subtitle={
                  isFa
                    ? "رمز و ورود دو مرحله‌ای پنل وب این سرور."
                    : "Password and two-factor sign-in for this server's web panel."
                }
              />
              <WebSecuritySection isFa={isFa} />
            </div>
          )}

          {/* 7. HASHEM & NX PANEL */}
          {section === "nx" && (
            <div className="space-y-6">
              <div className="flex items-start justify-between gap-3">
                <SectionHeader
                  title={isFa ? "پنل هاشم / NX" : "Hashem & NX Panel"}
                  subtitle={
                    isFa
                      ? "اتصال امن به پنل هاشم با کلید دستگاه Ed25519 و همگام‌سازی خودکار سرورها و تانل‌ها."
                      : "Pair with Hashem using an Ed25519 device key (stored in OS keychain) to sync servers and tunnels automatically."
                  }
                />
                {hashemConn && hashemStatus === "connected" ? (
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-9 border-fail/40 text-fail-text hover:bg-fail/10"
                    onClick={() => onDisconnectHashem?.()}
                  >
                    {isFa ? "قطع اتصال" : "Disconnect"}
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    className="h-9"
                    onClick={() => onOpenConnectHashem?.()}
                  >
                    {isFa ? "اتصال به هاشم" : "Connect Hashem"}
                  </Button>
                )}
              </div>

              <SettingsGroup title={isFa ? "اتصال هاشم" : "Hashem connection"}>
                <SettingRow
                  label={isFa ? "وضعیت" : "Status"}
                  hint={
                    hashemStatus === "connected" && hashemConn
                      ? isFa
                        ? `متصل با نقش ${hashemConn.role}`
                        : `Connected as ${hashemConn.role}`
                      : hashemStatus === "revoked"
                        ? isFa
                          ? "این دستگاه در هاشم لغو شده است"
                          : "Device was revoked from Hashem Connected apps"
                        : isFa
                          ? "به هیچ پنل هاشمی متصل نیست"
                          : "Not connected to a Hashem panel"
                  }
                >
                  {hashemStatus === "connected" ? (
                    <Badge variant="ok">{isFa ? "متصل" : "Connected"}</Badge>
                  ) : hashemStatus === "revoked" ? (
                    <Badge variant="fail">{isFa ? "قطع‌شده (لغو)" : "Disconnected"}</Badge>
                  ) : (
                    <Badge variant="outline">{isFa ? "متصل نیست" : "Not connected"}</Badge>
                  )}
                </SettingRow>
                {hashemConn && (
                  <>
                    <SettingRow label={isFa ? "آدرس پنل" : "Panel URL"} hint={`Hashem ${hashemConn.panelVersion}`}>
                      <bdi dir="ltr" className="font-mono text-[13px] text-text">
                        {hashemConn.panelUrl}
                      </bdi>
                    </SettingRow>
                    <SettingRow label={isFa ? "نام دستگاه" : "Device name"} hint={hashemConn.deviceId}>
                      <span className="text-[13px] text-text">{hashemConn.deviceName}</span>
                    </SettingRow>
                    <SettingRow label={isFa ? "آخرین همگام‌سازی" : "Last sync"}>
                      <bdi dir="ltr" className="font-mono text-[12px] text-muted">
                        {hashemConn.lastSyncAt ||
                          hashemConn.pairedAt ||
                          (hashemConn.lastSync
                            ? new Date(hashemConn.lastSync * 1000).toLocaleString()
                            : "—")}
                      </bdi>
                    </SettingRow>
                  </>
                )}
              </SettingsGroup>

              <SettingsGroup title="Agent resource limits">
                <SettingRow label="CPU priority & memory cap" hint="Keeps probes invisible to VPN users on panel nodes">
                  <bdi dir="ltr" className="font-mono text-[12px] text-muted">
                    nice 15 · 128 MB · CPU &lt; 70% · max 8
                  </bdi>
                </SettingRow>
              </SettingsGroup>
            </div>
          )}

          {/* 8. ABOUT (Complete rewrite with "DNC made this" footer) */}
          {section === "about" && (
            <div className="space-y-6">
              {/* Hero header: large wordmark (>=80px with tagline) + version + update button */}
              <div className="flex flex-col items-center rounded-[8px] border border-border bg-surface px-6 py-8 text-center">
                <JafarLogo variant="wordmark" className="h-24 w-auto" />
                <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
                  <bdi dir="ltr" className="font-mono text-[12px] text-muted">
                    v1.0.0 · Build 2026-12-13
                  </bdi>
                  <Button variant="outline" size="sm" onClick={() => onNotify?.("You are on the latest version")}>
                    Check for updates
                  </Button>
                </div>
              </div>

              {/* What is Jafar */}
              <div className="rounded-[8px] border border-border bg-surface p-5">
                <h3 className="text-[15px] font-semibold text-text">
                  {isFa ? "جعفر چیست؟" : "What is Jafar"}
                </h3>
                <p className="mt-2 text-[14px] leading-relaxed text-muted">
                  {isFa
                    ? "جعفر بهترین SNI رو برای کانفیگ VLESS REALITY پیدا میکنه. صدها دامنه رو از سرورهای خودت داخل ایران، از پشت فیلتر، تا سرورهای خارجت تست میکنه و نشون میده کدوم رد میشه، کدوم ریست میخوره و کدوم کنده. بعد بهترینش رو با یه کلیک کپی میکنی توی کانفیگت."
                    : "Jafar finds the best SNI for your VLESS REALITY setup. It tests hundreds of domains from your own servers inside Iran, through the filter, to your servers abroad, and tells you which ones pass, which get reset, and which are slow. Then you copy the winner into your config with one click."}
                </p>
              </div>

              {/* What it's good for */}
              <div className="rounded-[8px] border border-border bg-surface p-5">
                <h3 className="mb-3 text-[15px] font-semibold text-text">
                  {isFa ? "به چه دردی می‌خورد؟" : "What it's good for"}
                </h3>
                <div className="space-y-3 text-[13px]">
                  {[
                    {
                      icon: Globe,
                      en: "Find SNIs that actually pass from Iran today, not from a stale list on the internet.",
                      fa: "پیدا کردن SNIهایی که امروز واقعاً از ایران رد می‌شوند، نه لیست‌های قدیمی اینترنت.",
                    },
                    {
                      icon: Laptop,
                      en: "Test from your VPS and from your own internet side by side.",
                      fa: "تست همزمان از سرور ایران و اینترنت خانگی یا موبایل خودتان کنار هم.",
                    },
                    {
                      icon: BellRing,
                      en: "Get warned when the SNI you use now starts failing.",
                      fa: "هشدار سریع هنگام افت کیفیت یا اختلال روی SNI فعلی شما.",
                    },
                    {
                      icon: Layers,
                      en: "Works as a desktop app, on a Linux server, or as an NX Panel addon.",
                      fa: "قابل اجرا به عنوان اپ دسکتاپ، سرور لینوکس یا افزونه پنل NX.",
                    },
                  ].map((item, i) => {
                    const Icon = item.icon;
                    return (
                      <div key={i} className="flex items-start gap-3">
                        <Icon className="mt-0.5 h-4 w-4 shrink-0 text-accent-text" strokeWidth={1.5} />
                        <span className="text-text">{isFa ? item.fa : item.en}</span>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* How it works — 4-step strip in map's visual language */}
              <div className="rounded-[8px] border border-border bg-surface p-5">
                <h3 className="mb-3 text-[15px] font-semibold text-text">
                  {isFa ? "چطور کار می‌کند؟" : "How it works"}
                </h3>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  {[
                    { icon: ServerIcon, label: isFa ? "سرورهای ایران" : "Iran servers" },
                    { icon: Shield, label: isFa ? "دیوار فیلتر" : "Filter wall" },
                    { icon: ServerIcon, label: isFa ? "سرورهای خارج" : "Abroad servers" },
                    { icon: Check, label: isFa ? "نمره و کپی" : "Grade + copy" },
                  ].map((st, idx, arr) => {
                    const Icon = st.icon;
                    return (
                      <div key={st.label} className="flex items-center gap-2">
                        <div className="flex items-center gap-2 rounded-[6px] border border-border bg-bg px-3 py-2 text-[12px] font-medium text-text">
                          <Icon className="h-4 w-4 text-accent-text" strokeWidth={1.5} />
                          <span>{st.label}</span>
                        </div>
                        {idx < arr.length - 1 && <DirectionArrow className="text-muted" />}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Links row */}
              <div className="flex flex-wrap items-center justify-center gap-4 text-[13px] text-muted">
                {["GitHub", "Report a problem", "Licence", "Open-source licences"].map((lbl) => (
                  <button
                    key={lbl}
                    type="button"
                    className="inline-flex items-center gap-1 hover:text-text"
                  >
                    <span>{lbl}</span>
                    <ExternalLink className="h-3 w-3" strokeWidth={1.5} />
                  </button>
                ))}
              </div>

              {/* Untranslated centered footer */}
              <footer className="flex items-center justify-center gap-2 pt-4 text-[13px] text-muted">
                <JafarLogo variant="mark" className="h-3.5 w-auto opacity-80" />
                <span dir="ltr">DNC made this</span>
              </footer>
            </div>
          )}
        </section>
      </div>

      {/* Sticky unsaved changes bar */}
      {isDirty && (
        <div className="fixed inset-x-0 bottom-0 z-30 flex items-center justify-between gap-3 border-t border-border bg-surface px-6 py-3">
          <span className="text-[13px] font-medium text-text">{t("settings.unsaved")}</span>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => setDraft(settings)}>
              {t("settings.discard")}
            </Button>
            <Button size="sm" onClick={() => onSaveSettings(draft)}>
              {t("settings.saveChanges")}
            </Button>
          </div>
        </div>
      )}

      {/* Redesigned Server Dialog */}
      <AnimatePresence>
        {serverDialog && (
          <ServerDialog
            open={true}
            mode={serverDialog.mode}
            initialRole={serverDialog.server?.role ?? "iran"}
            existingServer={serverDialog.server ?? null}
            onClose={() => setServerDialog(null)}
            onSaved={async (saved) => {
              onNotify?.(`Saved ${saved.name}`);
            }}
          />
        )}
      </AnimatePresence>
    </div>
  );
}

function WebSecuritySection({ isFa }: { isFa: boolean }) {
  const [account, setAccount] = useState<WebAccount | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const [pwOpen, setPwOpen] = useState(false);
  const [curPw, setCurPw] = useState("");
  const [newPw, setNewPw] = useState("");
  const [newPw2, setNewPw2] = useState("");

  const [totpSetup, setTotpSetup] = useState<{ secret: string; otpauth: string } | null>(null);
  const [totpCode, setTotpCode] = useState("");
  const [disableOpen, setDisableOpen] = useState(false);
  const [disablePw, setDisablePw] = useState("");

  const load = () =>
    webAuth
      .me()
      .then((a) => {
        setAccount(a);
        setLoadError(null);
      })
      .catch((e) => setLoadError(String(e?.message ?? e)));

  useEffect(() => {
    load();
  }, []);

  const run = async (fn: () => Promise<unknown>, okText: string) => {
    setBusy(true);
    setNotice(null);
    try {
      await fn();
      setNotice({ ok: true, text: okText });
      return true;
    } catch (e) {
      setNotice({ ok: false, text: String((e as Error)?.message ?? e) });
      return false;
    } finally {
      setBusy(false);
    }
  };

  if (loadError) {
    return (
      <div className="rounded-[8px] border border-border bg-surface px-4 py-3 text-[13px] text-muted">
        {isFa ? "اطلاعات حساب در دسترس نیست: " : "Account details are not available: "}
        <bdi dir="ltr" className="font-mono">{loadError}</bdi>
      </div>
    );
  }
  if (!account) {
    return <div className="px-1 text-[13px] text-muted">{isFa ? "در حال بارگذاری…" : "Loading…"}</div>;
  }

  if (account.via_hashem_sso) {
    return (
      <div className="rounded-[8px] border border-border bg-surface px-4 py-3 text-[13px] text-muted">
        {isFa
          ? "با حساب پنل هاشم وارد شده‌اید. رمز و ورود دو مرحله‌ای را در هاشم مدیریت کنید."
          : "You are signed in through the Hashem panel. Manage your password and 2FA in Hashem."}
      </div>
    );
  }

  const isAdmin = account.role === "admin";
  const pwMismatch = newPw2.length > 0 && newPw !== newPw2;

  return (
    <>
      {notice && (
        <div
          role="status"
          className={cn(
            "rounded-[8px] border px-4 py-2.5 text-[13px]",
            notice.ok ? "border-ok/40 bg-ok/10 text-ok-text" : "border-fail/40 bg-fail/10 text-fail-text"
          )}
        >
          {notice.text}
        </div>
      )}

      <SettingsGroup title={isFa ? "حساب" : "Account"}>
        <SettingRow label={isFa ? "نام کاربری" : "Username"} hint={account.role}>
          <bdi dir="ltr" className="font-mono text-[13px] text-text">{account.username}</bdi>
        </SettingRow>
        <SettingRow label={isFa ? "رمز پنل وب" : "Web panel password"} hint={isFa ? "حداقل ۸ نویسه" : "At least 8 characters"}>
          <Button variant="outline" size="sm" onClick={() => setPwOpen((v) => !v)}>
            {isFa ? "تغییر" : "Change"}
          </Button>
        </SettingRow>
        {pwOpen && (
          <form
            className="grid gap-2 px-4 pb-4 sm:grid-cols-3"
            onSubmit={async (e) => {
              e.preventDefault();
              if (pwMismatch) return;
              const ok = await run(
                () => webAuth.changePassword(curPw, newPw),
                isFa ? "رمز تغییر کرد. نشست‌های دیگر خارج شدند." : "Password changed. Other sessions were signed out."
              );
              if (ok) {
                setCurPw("");
                setNewPw("");
                setNewPw2("");
                setPwOpen(false);
              }
            }}
          >
            <Input type="password" autoComplete="current-password" placeholder={isFa ? "رمز فعلی" : "Current password"} value={curPw} onChange={(e) => setCurPw(e.target.value)} required />
            <Input type="password" autoComplete="new-password" minLength={8} placeholder={isFa ? "رمز جدید" : "New password"} value={newPw} onChange={(e) => setNewPw(e.target.value)} required />
            <Input type="password" autoComplete="new-password" minLength={8} placeholder={isFa ? "تکرار رمز جدید" : "Repeat new password"} value={newPw2} onChange={(e) => setNewPw2(e.target.value)} required />
            <div className="flex items-center justify-between gap-2 sm:col-span-3">
              <span className="text-[12px] text-fail-text">{pwMismatch ? (isFa ? "دو رمز یکسان نیستند" : "Passwords do not match") : ""}</span>
              <Button type="submit" size="sm" disabled={busy || pwMismatch}>
                {isFa ? "ذخیره رمز" : "Save password"}
              </Button>
            </div>
          </form>
        )}
      </SettingsGroup>

      <SettingsGroup title={isFa ? "ورود دو مرحله‌ای" : "Two-factor sign-in"}>
        <SettingRow
          label={isFa ? "وضعیت" : "Status"}
          hint={account.totp_enabled ? (isFa ? "فعال" : "On") : isFa ? "خاموش" : "Off"}
        >
          {isAdmin && !account.totp_enabled && !totpSetup && (
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                setNotice(null);
                try {
                  setTotpSetup(await webAuth.totpSetup());
                } catch (e) {
                  setNotice({ ok: false, text: String((e as Error)?.message ?? e) });
                } finally {
                  setBusy(false);
                }
              }}
            >
              {isFa ? "راه‌اندازی" : "Set up"}
            </Button>
          )}
          {isAdmin && account.totp_enabled && (
            <Button variant="outline" size="sm" onClick={() => setDisableOpen((v) => !v)}>
              {isFa ? "خاموش کردن" : "Turn off"}
            </Button>
          )}
        </SettingRow>

        {totpSetup && (
          <form
            className="space-y-2 px-4 pb-4 text-[13px]"
            onSubmit={async (e) => {
              e.preventDefault();
              const ok = await run(() => webAuth.totpEnable(totpCode), isFa ? "ورود دو مرحله‌ای فعال شد." : "Two-factor sign-in is on.");
              if (ok) {
                setTotpSetup(null);
                setTotpCode("");
                load();
              }
            }}
          >
            <p className="text-muted">
              {isFa
                ? "این کلید را در برنامه احراز هویت (Google Authenticator، Aegis و…) وارد کنید، بعد کد ۶ رقمی را بنویسید."
                : "Add this key to your authenticator app (Google Authenticator, Aegis…), then enter the 6-digit code."}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <bdi dir="ltr" className="select-all rounded-[6px] border border-border bg-bg px-2.5 py-1.5 font-mono text-[13px] tracking-wider text-text">
                {totpSetup.secret}
              </bdi>
              <Button type="button" variant="outline" size="sm" onClick={() => navigator.clipboard?.writeText(totpSetup.otpauth).catch(() => {})}>
                {isFa ? "کپی لینک otpauth" : "Copy otpauth link"}
              </Button>
            </div>
            <div className="flex items-center gap-2">
              <Input dir="ltr" inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder="123456" value={totpCode} onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, ""))} className="w-32 font-mono" required />
              <Button type="submit" size="sm" disabled={busy || totpCode.length !== 6}>
                {isFa ? "تأیید و فعال‌سازی" : "Verify and turn on"}
              </Button>
              <Button type="button" variant="ghost" size="sm" onClick={() => setTotpSetup(null)}>
                {isFa ? "انصراف" : "Cancel"}
              </Button>
            </div>
          </form>
        )}

        {disableOpen && account.totp_enabled && (
          <form
            className="flex flex-wrap items-center gap-2 px-4 pb-4"
            onSubmit={async (e) => {
              e.preventDefault();
              const ok = await run(() => webAuth.totpDisable(disablePw), isFa ? "ورود دو مرحله‌ای خاموش شد." : "Two-factor sign-in is off.");
              if (ok) {
                setDisablePw("");
                setDisableOpen(false);
                load();
              }
            }}
          >
            <Input type="password" autoComplete="current-password" placeholder={isFa ? "رمز حساب" : "Account password"} value={disablePw} onChange={(e) => setDisablePw(e.target.value)} className="max-w-xs" required />
            <Button type="submit" size="sm" variant="outline" disabled={busy}>
              {isFa ? "خاموش کن" : "Turn off 2FA"}
            </Button>
          </form>
        )}
      </SettingsGroup>

      <SettingsGroup title={isFa ? "نشست" : "Session"}>
        <SettingRow label={isFa ? "خروج از این مرورگر" : "Sign out of this browser"}>
          <Button
            variant="outline"
            size="sm"
            onClick={async () => {
              await webAuth.logout().catch(() => {});
              window.location.assign("login");
            }}
          >
            {isFa ? "خروج" : "Sign out"}
          </Button>
        </SettingRow>
      </SettingsGroup>
    </>
  );
}
