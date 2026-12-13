import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Activity,
  AlertTriangle,
  ArrowLeftRight,
  Check,
  Cpu,
  Eye,
  EyeOff,
  HardDrive,
  HeartPulse,
  Layers,
  Lock,
  Network,
  Play,
  Plus,
  RefreshCw,
  Server as ServerIcon,
  Settings as SettingsIcon,
  Shield,
  Terminal as TerminalIcon,
  Trash2,
  Users,
  WifiOff,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { HashemClient, lookupHashemError } from "@/lib/hashem/client";
import type { HashemScreenId } from "@/lib/hashem/routeMap";
import type { HashemConnection, HashemFleet } from "@/lib/types";
import { cn } from "@/lib/utils";

interface HashemPageProps {
  conn: HashemConnection | null;
  fleet: HashemFleet | null;
  reconnecting?: boolean;
  onRefreshFleet: () => Promise<void>;
  onNotify?: (msg: string) => void;
}

const HASHEM_TABS: {
  id: HashemScreenId;
  en: string;
  fa: string;
  icon: typeof Activity;
}[] = [
  { id: "overview", en: "Overview", fa: "نمای کلی", icon: Activity },
  { id: "servers", en: "Servers", fa: "سرورها", icon: ServerIcon },
  { id: "tunnels", en: "Tunnels", fa: "تانل‌ها", icon: Network },
  { id: "cluster", en: "Cluster", fa: "کلاستر", icon: Layers },
  { id: "customers", en: "Customers", fa: "مشتریان", icon: Users },
  { id: "health", en: "Health & repair", fa: "سلامت و ترمیم", icon: HeartPulse },
  { id: "sentinel", en: "Sentinel", fa: "سنتینل", icon: Shield },
  { id: "settings", en: "Panel settings", fa: "تنظیمات پنل", icon: SettingsIcon },
  { id: "terminal", en: "Terminal", fa: "ترمینال", icon: TerminalIcon },
];

const ENGINES = [
  { id: "gre-frp", label: "GRE + FRP", desc: "Low overhead kernel GRE with FRP multiplexing" },
  { id: "backhaul", label: "Backhaul", desc: "High-throughput TCP/WS/Mux reverse tunnel" },
  { id: "xray", label: "Xray REALITY", desc: "Stealth TLS 1.3 REALITY tunnel (Jafar SNI tested)" },
  { id: "bagher", label: "Bagher", desc: "UDP/QUIC resilient carrier" },
  { id: "spoof", label: "Spoof", desc: "Raw packet obfuscation carrier" },
  { id: "g6fwd", label: "IPv6 GRE Forward", desc: "IPv6-encapsulated forward tunnel" },
];

interface ConfirmModalState {
  title: string;
  description: string;
  expectedText: string;
  requireTotp?: boolean;
  danger?: boolean;
  onConfirm: (totp?: string) => Promise<void>;
}

export function HashemPage({
  conn,
  fleet,
  reconnecting = false,
  onRefreshFleet,
  onNotify,
}: HashemPageProps) {
  const { i18n } = useTranslation();
  const isFa = i18n.language === "fa";

  const [tab, setTab] = useState<HashemScreenId>("overview");
  const [selectedNodeId, setSelectedNodeId] = useState<string>("local");
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [proLockedFeature, setProLockedFeature] = useState<string | null>(null);

  const [dashData, setDashData] = useState<Record<string, unknown> | null>(null);
  const [nodesData, setNodesData] = useState<Record<string, unknown> | null>(null);
  const [tunnelsData, setTunnelsData] = useState<Record<string, unknown> | null>(null);
  const [clusterData, setClusterData] = useState<Record<string, unknown> | null>(null);
  const [customersData, setCustomersData] = useState<Record<string, unknown> | null>(null);
  const [healthData, setHealthData] = useState<Record<string, unknown> | null>(null);
  const [sentinelData, setSentinelData] = useState<Record<string, unknown> | null>(null);
  const [settingsData, setSettingsData] = useState<Record<string, unknown> | null>(null);
  const [auditData, setAuditData] = useState<Record<string, unknown> | null>(null);

  // New tunnel wizard state
  const [wizardOpen, setWizardOpen] = useState(false);
  const [wizStep, setWizStep] = useState<1 | 2 | 3>(1);
  const [wizIran, setWizIran] = useState("");
  const [wizForeign, setWizForeign] = useState("");
  const [wizEngine, setWizEngine] = useState("xray");
  const [wizName, setWizName] = useState("");
  const [wizPort, setWizPort] = useState("443");
  const [wizCarrier, setWizCarrier] = useState("tcp");
  const [wizPathResults, setWizPathResults] = useState<Record<string, string>>({});

  // Sensitive action confirmation modal
  const [confirmState, setConfirmState] = useState<ConfirmModalState | null>(null);
  const [confirmInput, setConfirmInput] = useState("");
  const [confirmTotp, setConfirmTotp] = useState("");
  const [confirmBusy, setConfirmBusy] = useState(false);

  // Secret reveal state
  const [revealedSecrets, setRevealedSecrets] = useState<Record<string, boolean>>({});

  // Access settings form
  const [accessPort, setAccessPort] = useState("");
  const [accessPath, setAccessPath] = useState("");
  const [licenseKey, setLicenseKey] = useState("");

  const role = conn?.role ?? "admin";
  const isViewer = role === "viewer";
  const online = !reconnecting && conn?.status !== "disconnected" && conn?.status !== "cert_changed";

  const client = useMemo(
    () =>
      new HashemClient({
        role,
        online,
        nodeId: selectedNodeId === "local" ? null : selectedNodeId,
      }),
    [role, online, selectedNodeId]
  );

  const loadTabData = useCallback(async () => {
    if (!conn || !online) return;
    setLoading(true);
    setErrorMsg(null);
    setProLockedFeature(null);
    try {
      switch (tab) {
        case "overview": {
          const [d, s] = await Promise.all([
            client.getDashboard().catch(() => client.getStatus()),
            client.getTunnels().catch(() => ({})),
          ]);
          setDashData({ ...d, tunnelHealth: s });
          break;
        }
        case "servers": {
          const [n, p] = await Promise.all([
            client.getNodes().catch(() => ({})),
            client.getPeers().catch(() => ({})),
          ]);
          setNodesData({ nodes: n, peers: p });
          break;
        }
        case "tunnels": {
          const [th, xr] = await Promise.all([
            client.getTunnels().catch(() => ({})),
            client.getXray().catch(() => ({})),
          ]);
          setTunnelsData({ health: th, xray: xr });
          break;
        }
        case "cluster": {
          const c = await client.getCluster();
          setClusterData(c);
          break;
        }
        case "customers": {
          const cu = await client.getCustomers();
          setCustomersData(cu);
          break;
        }
        case "health": {
          const [wd, ap, dr, al] = await Promise.all([
            client.getWatchdog().catch(() => ({})),
            client.getAutopilot().catch(() => ({})),
            client.getDoctor().catch(() => ({})),
            client.getAlerts().catch(() => ({})),
          ]);
          setHealthData({ watchdog: wd, autopilot: ap, doctor: dr, alerts: al });
          break;
        }
        case "sentinel": {
          const sn = await client.getSentinel();
          setSentinelData(sn);
          break;
        }
        case "settings": {
          const [acc, tls, lic, aud] = await Promise.all([
            client.getAccess().catch(() => ({})),
            client.getTls().catch(() => ({})),
            client.getLicense().catch(() => ({})),
            client.getAudit().catch(() => ({})),
          ]);
          setSettingsData({ access: acc, tls, license: lic });
          setAuditData(aud);
          break;
        }
        case "terminal":
          break;
      }
    } catch (err) {
      const info = lookupHashemError(err);
      if (info.isProLocked) {
        setProLockedFeature(tab);
      } else {
        setErrorMsg(info.fix ? `${info.code ? `${info.code}: ` : ""}${info.message} — ${info.fix}` : info.message);
      }
    } finally {
      setLoading(false);
    }
  }, [client, conn, online, tab]);

  useEffect(() => {
    loadTabData();
  }, [loadTabData]);

  const servers = fleet?.nodes ?? [];
  const iranServers = servers.filter((s) => s.side === "iran");
  const foreignServers = servers.filter((s) => s.side !== "iran");
  const tunnels = fleet?.tunnels ?? [];

  const runSafeWrite = async (fn: () => Promise<void>, okText: string) => {
    if (!client.canWrite) return;
    try {
      await fn();
      onNotify?.(okText);
      await onRefreshFleet();
      await loadTabData();
    } catch (err) {
      const info = lookupHashemError(err);
      setErrorMsg(info.fix ? `${info.code ? `${info.code}: ` : ""}${info.message} — ${info.fix}` : info.message);
    }
  };

  return (
    <div className="mx-auto flex h-full w-full max-w-[1320px] flex-col gap-5 px-5 py-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-[20px] font-semibold tracking-tight text-text">
              {isFa ? "کنترل پنل هاشم" : "Hashem Panel Control"}
            </h1>
            {conn && (
              <bdi dir="ltr" className="rounded-[5px] border border-border bg-raised px-2 py-0.5 font-mono text-[11.5px] text-muted">
                {conn.panelVersion} · {conn.deviceName}
              </bdi>
            )}
            {isViewer && (
              <span className="inline-flex items-center gap-1 rounded-[5px] border border-warn/40 bg-warn/10 px-2 py-0.5 text-[11.5px] font-medium text-warn-text">
                <Lock className="h-3 w-3" />
                {isFa ? "فقط خواندنی (Viewer)" : "Read-only (Viewer)"}
              </span>
            )}
          </div>
          <p className="mt-0.5 text-[13px] text-muted">
            {isFa
              ? "مدیریت مستقیم سرورها، تانل‌ها و تنظیمات از طریق API امضاشده هاشم"
              : "Direct control over servers, tunnels, and settings via Hashem's signed API"}
          </p>
        </div>

        <div className="flex items-center gap-2">
          {/* Node picker (like Hashem's own node picker) */}
          {servers.length > 0 && (
            <select
              value={selectedNodeId}
              onChange={(e) => setSelectedNodeId(e.target.value)}
              aria-label="Target Hashem server"
              className="h-9 rounded-[8px] border border-border bg-surface px-3 text-[12.5px] text-text focus:border-accent focus:outline-none"
            >
              <option value="local">{isFa ? "پنل مرکزی (همه)" : "Central panel (all)"}</option>
              {servers.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.name} ({n.side})
                </option>
              ))}
            </select>
          )}
          <Button variant="outline" size="sm" onClick={() => { onRefreshFleet(); loadTabData(); }} disabled={loading}>
            <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
            {isFa ? "بروزرسانی" : "Refresh"}
          </Button>
        </div>
      </div>

      {/* Reconnecting banner (read-only, never queues writes) */}
      {reconnecting && (
        <div className="flex items-center gap-2.5 rounded-[8px] border border-warn/40 bg-warn/10 px-4 py-2.5 text-[13px] text-warn-text">
          <WifiOff className="h-4 w-4 shrink-0" />
          <span>
            {isFa
              ? "در حال اتصال مجدد به هاشم… آخرین وضعیت به صورت فقط-خواندنی نمایش داده می‌شود و تغییرات صف‌بندی نمی‌شوند."
              : "Reconnecting to Hashem… Showing last known state read-only; write actions are disabled and never queued."}
          </span>
        </div>
      )}

      {/* Sub-navigation tabs */}
      <div className="flex items-center gap-1 overflow-x-auto border-b border-border pb-2">
        {HASHEM_TABS.map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={cn(
                "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-[8px] px-3 text-[13px] font-medium transition-colors",
                active
                  ? "bg-raised text-text"
                  : "text-muted hover:bg-raised/60 hover:text-text"
              )}
            >
              <Icon className={cn("h-4 w-4", active && "text-accent-text")} strokeWidth={1.6} />
              <span>{isFa ? item.fa : item.en}</span>
            </button>
          );
        })}
      </div>

      {/* Inline error */}
      {errorMsg && (
        <div className="flex items-start gap-2.5 rounded-[8px] border border-fail/40 bg-fail/10 px-4 py-3 text-[13px] text-fail-text">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Pro lock state (enforced by Hashem server) */}
      {proLockedFeature && (
        <div className="rounded-[10px] border border-border bg-surface p-6 text-center">
          <Lock className="mx-auto h-7 w-7 text-warn-text" />
          <h2 className="mt-3 text-[16px] font-semibold text-text">
            {isFa ? "ویژگی نسخه Pro هاشم" : "Hashem Pro feature"}
          </h2>
          <p className="mx-auto mt-1 max-w-md text-[13px] text-muted">
            {isFa
              ? "این بخش در پنل هاشم نیازمند لایسنس فعال است. برای فعال‌سازی به تنظیمات پنل ← لایسنس بروید."
              : "This feature requires an active Hashem Pro license. Manage or activate your license in Panel settings → License."}
          </p>
          <Button className="mt-4" size="sm" onClick={() => setTab("settings")}>
            {isFa ? "رفتن به لایسنس" : "Open Panel settings → License"}
          </Button>
        </div>
      )}

      {/* Loading skeleton */}
      {loading && !proLockedFeature && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-28 animate-pulse rounded-[10px] border border-border bg-surface" />
          ))}
        </div>
      )}

      {/* Screen 1: Overview */}
      {!loading && !proLockedFeature && tab === "overview" && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-[10px] border border-border bg-surface p-4">
              <div className="text-[12px] text-muted">{isFa ? "سرورها" : "Servers"}</div>
              <div className="mt-1 font-mono text-[22px] font-semibold text-text">
                {servers.filter((s) => s.online).length} / {servers.length}
              </div>
              <div className="mt-1 text-[11.5px] text-muted">
                {iranServers.length} Iran · {foreignServers.length} Abroad
              </div>
            </div>
            <div className="rounded-[10px] border border-border bg-surface p-4">
              <div className="text-[12px] text-muted">{isFa ? "تانل‌ها" : "Tunnels"}</div>
              <div className="mt-1 font-mono text-[22px] font-semibold text-text">{tunnels.length}</div>
              <div className="mt-1 text-[11.5px] text-ok-text">
                {tunnels.filter((t) => t.up !== false).length} {isFa ? "فعال" : "healthy"}
              </div>
            </div>
            <div className="rounded-[10px] border border-border bg-surface p-4">
              <div className="flex items-center gap-1.5 text-[12px] text-muted">
                <Cpu className="h-3.5 w-3.5" /> {isFa ? "منابع پنل" : "Panel resources"}
              </div>
              <div className="mt-1 font-mono text-[16px] font-semibold text-text">
                {String((dashData as Record<string, unknown>)?.cpu ?? "—")} CPU · {String((dashData as Record<string, unknown>)?.ram ?? "—")} RAM
              </div>
            </div>
            <div className="rounded-[10px] border border-border bg-surface p-4">
              <div className="flex items-center gap-1.5 text-[12px] text-muted">
                <HardDrive className="h-3.5 w-3.5" /> {isFa ? "وضعیت اتصال" : "Connection"}
              </div>
              <div className="mt-1 text-[14px] font-semibold text-ok-text">
                {online ? (isFa ? "امضاشده و پین‌شده" : "Signed & TLS-pinned") : (isFa ? "در حال اتصال مجدد" : "Reconnecting")}
              </div>
            </div>
          </div>

          <div className="rounded-[10px] border border-border bg-surface p-4">
            <h2 className="text-[14px] font-semibold text-text">
              {isFa ? "توپولوژی تانل‌های هاشم" : "Hashem tunnel topology"}
            </h2>
            {tunnels.length === 0 ? (
              <div className="py-8 text-center text-[13px] text-muted">
                {isFa ? "هنوز تانلی ساخته نشده است." : "No tunnels configured yet."}
              </div>
            ) : (
              <div className="mt-3 divide-y divide-border">
                {tunnels.map((t) => (
                  <div key={t.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-[13px]">
                    <div className="flex items-center gap-2">
                      <span className={cn("h-2 w-2 rounded-full", t.up !== false ? "bg-ok" : "bg-fail")} />
                      <span className="font-medium text-text">{t.name}</span>
                      <bdi dir="ltr" className="rounded bg-raised px-1.5 py-0.5 font-mono text-[11px] text-muted">
                        {t.engine} {t.mode ? `· ${t.mode}` : ""}
                      </bdi>
                    </div>
                    {t.sni && (
                      <bdi dir="ltr" className="font-mono text-[12px] text-muted">
                        SNI: {t.sni}
                      </bdi>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Screen 2: Servers */}
      {!loading && !proLockedFeature && tab === "servers" && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-[15px] font-semibold text-text">
              {isFa ? "سرورهای ناوگان هاشم" : "Hashem fleet servers"}
            </h2>
            <Button
              size="sm"
              disabled={!client.canWrite}
              onClick={() =>
                runSafeWrite(async () => {
                  await client.call("POST", "/api/nodes", { action: "join_token" });
                }, isFa ? "دستور اتصال سرور جدید ساخته شد" : "Generated one-line join command")
              }
            >
              <Plus className="h-4 w-4" />
              {isFa ? "افزودن سرور" : "Add server"}
            </Button>
          </div>
          {servers.length === 0 ? (
            <div className="rounded-[10px] border border-border bg-surface p-8 text-center text-[13px] text-muted">
              {isFa ? "سروری در هاشم ثبت نشده است." : "No servers registered in Hashem."}
            </div>
          ) : (
            <div className="divide-y divide-border rounded-[10px] border border-border bg-surface">
              {servers.map((srv) => (
                <div key={srv.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  <div className="flex items-center gap-3">
                    <span className={cn("h-2.5 w-2.5 rounded-full", srv.online ? "bg-ok" : "bg-fail")} />
                    <div>
                      <div className="text-[13.5px] font-medium text-text">{srv.name}</div>
                      <div className="font-mono text-[11.5px] text-muted">
                        {srv.side} · {srv.ipv4 ?? "—"} · {srv.kind ?? "node"} · {srv.hashemVersion ?? ""}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button variant="outline" size="sm" onClick={() => setSelectedNodeId(srv.id)}>
                      {isFa ? "باز کردن سرور" : "Open server"}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={!client.canWrite}
                      onClick={() =>
                        setConfirmState({
                          title: isFa ? `حذف سرور ${srv.name}` : `Remove server ${srv.name}`,
                          description: isFa
                            ? "این سرور از ناوگان هاشم جدا می‌شود. برای تأیید نام دقیق آن را تایپ کنید."
                            : "This removes the server from your Hashem fleet. Type the server name to confirm.",
                          expectedText: srv.name,
                          danger: true,
                          onConfirm: async () => {
                            await runSafeWrite(
                              () => client.call("DELETE", `/api/nodes/${encodeURIComponent(srv.id)}`).then(() => {}),
                              `Removed ${srv.name}`
                            );
                          },
                        })
                      }
                    >
                      <Trash2 className="h-4 w-4 text-fail-text" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
          {nodesData && (
            <div className="text-[11.5px] text-muted">
              {isFa ? "همگام‌سازی مستقیم با API نودها و همتاهای هاشم" : "Live synced with Hashem /api/nodes & /api/peers"}
            </div>
          )}
        </div>
      )}

      {/* Screen 3: Tunnels + New Tunnel Wizard */}
      {!loading && !proLockedFeature && tab === "tunnels" && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-[15px] font-semibold text-text">
              {isFa ? "تانل‌های هاشم" : "Hashem tunnels"}
            </h2>
            <Button size="sm" disabled={!client.canWrite} onClick={() => { setWizardOpen(true); setWizStep(1); }}>
              <Plus className="h-4 w-4" />
              {isFa ? "تانل جدید" : "New tunnel"}
            </Button>
          </div>

          {wizardOpen && (
            <div className="rounded-[10px] border border-accent/40 bg-surface p-5 space-y-4">
              <div className="flex items-center justify-between">
                <div className="text-[14px] font-semibold text-text">
                  {isFa ? `ویزارد ساخت تانل — مرحله ${wizStep} از ۳` : `New tunnel wizard — Step ${wizStep} of 3`}
                </div>
                <Button variant="ghost" size="sm" onClick={() => setWizardOpen(false)}>
                  {isFa ? "بستن" : "Close"}
                </Button>
              </div>

              {wizStep === 1 && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[12px] text-muted">{isFa ? "سرور ایران" : "Iran server"}</label>
                    <select value={wizIran} onChange={(e) => setWizIran(e.target.value)} className="h-10 w-full rounded-[6px] border border-border bg-bg px-3 text-[13px] text-text">
                      <option value="">{isFa ? "انتخاب کنید…" : "Select…"}</option>
                      {iranServers.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.ipv4})</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-[12px] text-muted">{isFa ? "سرور خارج" : "Foreign server"}</label>
                    <select value={wizForeign} onChange={(e) => setWizForeign(e.target.value)} className="h-10 w-full rounded-[6px] border border-border bg-bg px-3 text-[13px] text-text">
                      <option value="">{isFa ? "انتخاب کنید…" : "Select…"}</option>
                      {foreignServers.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.ipv4})</option>)}
                    </select>
                  </div>
                  <div className="sm:col-span-2 flex justify-end gap-2">
                    <Button
                      size="sm"
                      onClick={async () => {
                        setWizStep(2);
                        try {
                          const pt = await client.runPathTest({ iran_id: wizIran, foreign_id: wizForeign });
                          setWizPathResults((pt as { results?: Record<string, string> })?.results ?? {});
                        } catch {
                          setWizPathResults({});
                        }
                      }}
                    >
                      {isFa ? "مرحله بعد + تست مسیر" : "Next + Run path test"}
                    </Button>
                  </div>
                </div>
              )}

              {wizStep === 2 && (
                <div className="space-y-3">
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {ENGINES.map((eng) => (
                      <button
                        key={eng.id}
                        type="button"
                        onClick={() => setWizEngine(eng.id)}
                        className={cn(
                          "rounded-[8px] border p-3 text-start transition-colors",
                          wizEngine === eng.id ? "border-accent bg-accent/10" : "border-border bg-bg hover:bg-raised"
                        )}
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-[13px] font-semibold text-text">{eng.label}</span>
                          {wizPathResults[eng.id] && (
                            <span className="font-mono text-[11px] text-ok-text">{wizPathResults[eng.id]}</span>
                          )}
                        </div>
                        <div className="mt-1 text-[11.5px] text-muted">{eng.desc}</div>
                      </button>
                    ))}
                  </div>
                  <div className="flex justify-between">
                    <Button variant="outline" size="sm" onClick={() => setWizStep(1)}>{isFa ? "قبلی" : "Back"}</Button>
                    <Button size="sm" onClick={() => setWizStep(3)}>{isFa ? "مرحله بعد" : "Next"}</Button>
                  </div>
                </div>
              )}

              {wizStep === 3 && (
                <div className="space-y-3">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div>
                      <label className="mb-1 block text-[12px] text-muted">{isFa ? "نام تانل" : "Tunnel name"}</label>
                      <input value={wizName} onChange={(e) => setWizName(e.target.value)} placeholder="eu-xray-01" className="h-10 w-full rounded-[6px] border border-border bg-bg px-3 text-[13px] text-text" />
                    </div>
                    <div>
                      <label className="mb-1 block text-[12px] text-muted">{isFa ? "پورت‌ها" : "Ports"}</label>
                      <input dir="ltr" value={wizPort} onChange={(e) => setWizPort(e.target.value)} placeholder="443" className="h-10 w-full rounded-[6px] border border-border bg-bg px-3 font-mono text-[13px] text-text" />
                    </div>
                    <div>
                      <label className="mb-1 block text-[12px] text-muted">{isFa ? "حامل (Carrier)" : "Carrier"}</label>
                      <select value={wizCarrier} onChange={(e) => setWizCarrier(e.target.value)} className="h-10 w-full rounded-[6px] border border-border bg-bg px-3 text-[13px] text-text">
                        <option value="tcp">TCP</option>
                        <option value="ws">WebSocket</option>
                        <option value="grpc">gRPC</option>
                        <option value="reality">REALITY</option>
                      </select>
                    </div>
                  </div>
                  <div className="flex justify-between">
                    <Button variant="outline" size="sm" onClick={() => setWizStep(2)}>{isFa ? "قبلی" : "Back"}</Button>
                    <Button
                      size="sm"
                      disabled={!client.canWrite}
                      onClick={() =>
                        runSafeWrite(async () => {
                          await client.setupTunnel({
                            name: wizName || `${wizEngine}-tunnel`,
                            iran_id: wizIran,
                            foreign_id: wizForeign,
                            engine: wizEngine,
                            ports: wizPort,
                            carrier: wizCarrier,
                          });
                          setWizardOpen(false);
                        }, isFa ? "تانل در هر دو سمت ساخته شد" : "Tunnel created on both ends")
                      }
                    >
                      <Check className="h-4 w-4" />
                      {isFa ? "ساخت در هر دو سمت" : "Create both ends"}
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}

          {tunnels.length === 0 ? (
            <div className="rounded-[10px] border border-border bg-surface p-8 text-center text-[13px] text-muted">
              {isFa ? "هیچ تانلی وجود ندارد." : "No tunnels configured."}
            </div>
          ) : (
            <div className="divide-y divide-border rounded-[10px] border border-border bg-surface">
              {tunnels.map((t) => (
                <div key={t.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className={cn("h-2 w-2 rounded-full", t.up !== false ? "bg-ok" : "bg-fail")} />
                      <span className="text-[13.5px] font-medium text-text">{t.name}</span>
                      <span className="rounded bg-raised px-1.5 py-0.5 font-mono text-[11px] text-muted">{t.engine}</span>
                    </div>
                    {t.sni && <div className="mt-0.5 font-mono text-[11.5px] text-muted">SNI: {t.sni}</div>}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={!client.canWrite}
                      onClick={() =>
                        runSafeWrite(
                          () => client.tunnelAction({ action: "restart", tunnel_id: t.id }).then(() => {}),
                          `Restarted ${t.name}`
                        )
                      }
                    >
                      <Play className="h-3.5 w-3.5" /> {isFa ? "ری‌استارت" : "Restart"}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={!client.canWrite}
                      onClick={() =>
                        runSafeWrite(
                          () => client.swapCarrier({ tunnel_id: t.id, carrier: "ws" }).then(() => {}),
                          `Carrier swap started for ${t.name} (45s auto-rollback)`
                        )
                      }
                    >
                      <ArrowLeftRight className="h-3.5 w-3.5" /> {isFa ? "تغییر حامل" : "Swap carrier"}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={!client.canWrite}
                      onClick={() =>
                        setConfirmState({
                          title: isFa ? `حذف تانل ${t.name}` : `Remove tunnel ${t.name} (both ends)`,
                          description: isFa
                            ? "این تانل از هر دو سرور ایران و خارج حذف می‌شود. نام تانل را تایپ کنید."
                            : "Removes this tunnel from both Iran and foreign servers. Type the tunnel name to confirm.",
                          expectedText: t.name,
                          danger: true,
                          onConfirm: async () => {
                            await runSafeWrite(
                              () => client.tunnelAction({ action: "remove", tunnel_id: t.id }).then(() => {}),
                              `Removed ${t.name}`
                            );
                          },
                        })
                      }
                    >
                      <Trash2 className="h-4 w-4 text-fail-text" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
          {tunnelsData && <div className="text-[11px] text-muted">{isFa ? "داده زنده از /api/tunnel-health و /api/xray" : "Live data from /api/tunnel-health & /api/xray"}</div>}
        </div>
      )}

      {/* Screen 4: Cluster */}
      {!loading && !proLockedFeature && tab === "cluster" && (
        <div className="rounded-[10px] border border-border bg-surface p-5">
          <h2 className="text-[15px] font-semibold text-text">{isFa ? "کلاستر و Failover" : "Cluster & DNS Failover"}</h2>
          <p className="mt-1 text-[12.5px] text-muted">
            {isFa ? "استخرها، هاب‌ها، توازن بار و Failover خودکار هاشم" : "Pools, hubs, failover/balance modes, and DNS failover"}
          </p>
          <pre dir="ltr" className="mt-3 max-h-80 overflow-auto rounded-[8px] border border-border bg-bg p-3 font-mono text-[11.5px] text-muted">
            {JSON.stringify(clusterData ?? { pools: [] }, null, 2)}
          </pre>
        </div>
      )}

      {/* Screen 5: Customers */}
      {!loading && !proLockedFeature && tab === "customers" && (
        <div className="rounded-[10px] border border-border bg-surface p-5">
          <h2 className="text-[15px] font-semibold text-text">{isFa ? "مشتریان و پلن‌ها" : "Customers & Plans"}</h2>
          <p className="mt-1 text-[12.5px] text-muted">
            {isFa ? "پلن‌ها، مصرف، تانل‌های اختصاصی و صفحات وضعیت" : "Plans, customers, assigned tunnels, usage, and status pages"}
          </p>
          <pre dir="ltr" className="mt-3 max-h-80 overflow-auto rounded-[8px] border border-border bg-bg p-3 font-mono text-[11.5px] text-muted">
            {JSON.stringify(customersData ?? { customers: [] }, null, 2)}
          </pre>
        </div>
      )}

      {/* Screen 6: Health & Repair */}
      {!loading && !proLockedFeature && tab === "health" && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {["watchdog", "autopilot", "doctor", "alerts"].map((k) => (
            <div key={k} className="rounded-[10px] border border-border bg-surface p-4">
              <div className="flex items-center justify-between">
                <h3 className="text-[14px] font-semibold capitalize text-text">{k}</h3>
                {k === "doctor" && (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!client.canWrite}
                    onClick={() =>
                      runSafeWrite(() => client.call("POST", "/api/doctor", {}).then(() => {}), "Doctor diagnostic completed")
                    }
                  >
                    {isFa ? "اجرای Doctor" : "Run Doctor"}
                  </Button>
                )}
              </div>
              <pre dir="ltr" className="mt-2 max-h-48 overflow-auto rounded-[6px] border border-border bg-bg p-2.5 font-mono text-[11px] text-muted">
                {JSON.stringify((healthData as Record<string, unknown>)?.[k] ?? {}, null, 2)}
              </pre>
            </div>
          ))}
        </div>
      )}

      {/* Screen 7: Sentinel */}
      {!loading && !proLockedFeature && tab === "sentinel" && (
        <div className="rounded-[10px] border border-border bg-surface p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-[15px] font-semibold text-text">Sentinel</h2>
              <p className="text-[12.5px] text-muted">
                {isFa ? "پایش زنده اختلال و اتصال مستقیم با پیشنهاد SNI جعفر" : "Live anomaly detection & incident diagnostics linked with Jafar SNI suggestions"}
              </p>
            </div>
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={!client.canWrite}
                onClick={() =>
                  runSafeWrite(() => client.controlSentinel({ action: "restart" }).then(() => {}), "Sentinel restarted")
                }
              >
                {isFa ? "ری‌استارت" : "Restart"}
              </Button>
            </div>
          </div>
          <pre dir="ltr" className="max-h-64 overflow-auto rounded-[8px] border border-border bg-bg p-3 font-mono text-[11.5px] text-muted">
            {JSON.stringify(sentinelData ?? {}, null, 2)}
          </pre>
        </div>
      )}

      {/* Screen 8: Panel Settings */}
      {!loading && !proLockedFeature && tab === "settings" && (
        <div className="space-y-4">
          {/* Access (port/path) with recovery command warning */}
          <div className="rounded-[10px] border border-border bg-surface p-5 space-y-3">
            <h2 className="text-[15px] font-semibold text-text">
              {isFa ? "دسترسی پنل (پورت و مسیر)" : "Panel access (port & path)"}
            </h2>
            <p className="text-[12.5px] text-muted">
              {isFa
                ? "هشدار: مقدار اشتباه می‌تواند دسترسی شما را قطع کند. دستور بازیابی روی سرور: "
                : "Warning: an invalid value can lock you out. Recovery command on the server: "}
              <code dir="ltr" className="rounded bg-bg px-1.5 py-0.5 font-mono text-[11.5px] text-text">
                hashem show-panel-url
              </code>
            </p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <input dir="ltr" value={accessPort} onChange={(e) => setAccessPort(e.target.value)} placeholder="Port (e.g. 7070)" className="h-10 rounded-[6px] border border-border bg-bg px-3 font-mono text-[13px] text-text" />
              <input dir="ltr" value={accessPath} onChange={(e) => setAccessPath(e.target.value)} placeholder="Base path" className="h-10 rounded-[6px] border border-border bg-bg px-3 font-mono text-[13px] text-text" />
            </div>
            <Button
              size="sm"
              disabled={!client.canWrite || (!accessPort && !accessPath)}
              onClick={() =>
                setConfirmState({
                  title: isFa ? "تغییر آدرس پنل هاشم" : "Change Hashem panel access",
                  description: isFa
                    ? "برای تأیید عبارت ACCESS را تایپ کنید. در صورت خطا از hashem show-panel-url روی سرور استفاده کنید."
                    : "Type ACCESS to confirm. Recovery command: hashem show-panel-url.",
                  expectedText: "ACCESS",
                  danger: true,
                  onConfirm: async () => {
                    await runSafeWrite(
                      () => client.saveAccess({ port: Number(accessPort) || undefined, base_path: accessPath || undefined }).then(() => {}),
                      "Updated panel access"
                    );
                  },
                })
              }
            >
              {isFa ? "ذخیره دسترسی" : "Save access"}
            </Button>
          </div>

          {/* License (through Hashem's own route only) */}
          <div className="rounded-[10px] border border-border bg-surface p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-[15px] font-semibold text-text">{isFa ? "لایسنس هاشم" : "Hashem license"}</h2>
              <button
                type="button"
                onClick={() => setRevealedSecrets((s) => ({ ...s, lic: !s.lic }))}
                className="inline-flex items-center gap-1 text-[12px] text-muted hover:text-text"
              >
                {revealedSecrets.lic ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                {revealedSecrets.lic ? (isFa ? "مخفی" : "Hide") : (isFa ? "نمایش" : "Reveal")}
              </button>
            </div>
            <div className="flex gap-2">
              <input
                type={revealedSecrets.lic ? "text" : "password"}
                dir="ltr"
                value={licenseKey}
                onChange={(e) => setLicenseKey(e.target.value)}
                placeholder="Hashem license key"
                className="h-10 flex-1 rounded-[6px] border border-border bg-bg px-3 font-mono text-[13px] text-text"
              />
              <Button
                size="sm"
                disabled={!client.canWrite || !licenseKey.trim()}
                onClick={() =>
                  runSafeWrite(() => client.activateLicense(licenseKey.trim()).then(() => {}), "License submitted to Hashem")
                }
              >
                {isFa ? "فعال‌سازی" : "Activate"}
              </Button>
            </div>
          </div>

          {/* Audit log (via_app:<device>) */}
          <div className="rounded-[10px] border border-border bg-surface p-5">
            <h2 className="text-[15px] font-semibold text-text">{isFa ? "گزارش ممیزی (Audit Log)" : "Audit log"}</h2>
            <pre dir="ltr" className="mt-2 max-h-56 overflow-auto rounded-[8px] border border-border bg-bg p-3 font-mono text-[11px] text-muted">
              {JSON.stringify(auditData ?? settingsData ?? {}, null, 2)}
            </pre>
          </div>
        </div>
      )}

      {/* Screen 9: Terminal (desktop only, admin only, opens Hashem's native terminal safely) */}
      {!loading && !proLockedFeature && tab === "terminal" && (
        <div className="rounded-[10px] border border-border bg-surface p-6 space-y-3">
          <div className="flex items-center gap-2 text-[15px] font-semibold text-text">
            <TerminalIcon className="h-5 w-5 text-accent-text" />
            <span>
              {isFa ? "ترمینال ریشه روی سرور هاشم" : `Root shell on ${conn?.panelUrl ?? "Hashem"}`}
            </span>
          </div>
          <p className="text-[13px] text-muted">
            {isFa
              ? "برای حفظ امنیت حداکثری (بررسی اصالت WebSocket، کنترل نشست و 2FA بومی هاشم)، ترمینال مستقیماً در صفحه ترمینال خود هاشم باز می‌شود."
              : "To preserve Hashem's native WebSocket origin checks, session timeout, and 2FA re-verification without proxying raw PTY streams, Terminal opens Hashem's own terminal page directly."}
          </p>
          <Button
            disabled={!client.canWrite || !conn?.panelUrl}
            onClick={() =>
              setConfirmState({
                title: isFa ? "باز کردن ترمینال ریشه" : "Open root terminal",
                description: isFa
                  ? "دسترسی ریشه به سرور. برای ادامه عبارت TERMINAL را تایپ کنید."
                  : "Root shell access on your Hashem server. Type TERMINAL to proceed.",
                expectedText: "TERMINAL",
                requireTotp: true,
                danger: true,
                onConfirm: async () => {
                  if (conn?.panelUrl) {
                    window.open(`${conn.panelUrl.replace(/\/$/, "")}/#terminal`, "_blank", "noopener");
                  }
                },
              })
            }
          >
            <TerminalIcon className="h-4 w-4" />
            {isFa ? "باز کردن ترمینال هاشم ↗" : "Open Hashem terminal ↗"}
          </Button>
        </div>
      )}

      {/* Typed confirmation modal for sensitive actions */}
      {confirmState && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-[440px] rounded-[10px] border border-border bg-surface p-5 shadow-2xl space-y-3">
            <h3 className={cn("text-[16px] font-semibold", confirmState.danger ? "text-fail-text" : "text-text")}>
              {confirmState.title}
            </h3>
            <p className="text-[13px] text-muted">{confirmState.description}</p>
            <div>
              <label className="mb-1 block text-[12px] text-muted">
                {isFa ? `تایپ کنید: ${confirmState.expectedText}` : `Type "${confirmState.expectedText}" to confirm`}
              </label>
              <input
                dir="ltr"
                value={confirmInput}
                onChange={(e) => setConfirmInput(e.target.value)}
                className="h-10 w-full rounded-[6px] border border-border bg-bg px-3 font-mono text-[13px] text-text"
              />
            </div>
            {confirmState.requireTotp && (
              <div>
                <label className="mb-1 block text-[12px] text-muted">
                  {isFa ? "کد 2FA (در صورت فعال بودن)" : "2FA code (if enabled in Hashem)"}
                </label>
                <input
                  dir="ltr"
                  value={confirmTotp}
                  onChange={(e) => setConfirmTotp(e.target.value)}
                  placeholder="123456"
                  className="h-10 w-full rounded-[6px] border border-border bg-bg px-3 font-mono text-[13px] text-text"
                />
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setConfirmState(null);
                  setConfirmInput("");
                  setConfirmTotp("");
                }}
              >
                {isFa ? "انصراف" : "Cancel"}
              </Button>
              <Button
                size="sm"
                disabled={confirmBusy || confirmInput.trim() !== confirmState.expectedText}
                onClick={async () => {
                  setConfirmBusy(true);
                  try {
                    await confirmState.onConfirm(confirmTotp.trim() || undefined);
                    setConfirmState(null);
                    setConfirmInput("");
                    setConfirmTotp("");
                  } finally {
                    setConfirmBusy(false);
                  }
                }}
              >
                {isFa ? "تأیید و اجرا" : "Confirm"}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
