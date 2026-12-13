import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ArrowRight,
  CheckCircle2,
  Laptop,
  Loader2,
  Play,
  Radar,
  SlidersHorizontal,
  Square,
  XCircle,
} from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import * as api from "@/lib/api";
import type { AppSettings, ScanResult, SniRecord } from "@/lib/types";
import type { NavPage } from "@/components/layout/AppShell";

interface ScanProps {
  snis: SniRecord[];
  settings: AppSettings;
  onScanComplete: (scanId: string) => Promise<void>;
  onNavigate: (page: NavPage) => void;
}

type ChipState = "queued" | "probing" | "pass" | "fail";

export function Scan({ snis, settings, onScanComplete, onNavigate }: ScanProps) {
  const { t } = useTranslation();
  const [targetSet, setTargetSet] = useState<"all" | "favorites">("all");
  const [workers, setWorkers] = useState(String(settings.workers));
  const [timeoutSec, setTimeoutSec] = useState(String(settings.timeoutSec));
  const [realityAttempts, setRealityAttempts] = useState(
    String(settings.realityAttempts)
  );
  const [includeLocal, setIncludeLocal] = useState(settings.includeLocalMode);

  const [running, setRunning] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [progress, setProgress] = useState({ completed: 0, total: 0 });
  const [chips, setChips] = useState<Record<string, { state: ChipState; score?: number }>>({});
  const [liveResults, setLiveResults] = useState<ScanResult[]>([]);
  const [lastScanId, setLastScanId] = useState<string | null>(null);

  const activeTargets = snis.filter(
    (s) => !s.isBlacklisted && (targetSet === "all" || s.isFavorite)
  );

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    api
      .listenScanEvents((ev) => {
        if (ev.eventType === "status" && ev.message) {
          setStatusMsg(ev.message);
        } else if (ev.eventType === "progress" && ev.domain) {
          setChips((prev) => ({
            ...prev,
            [ev.domain!]: { state: "probing" },
          }));
          if (ev.completed != null && ev.total != null) {
            setProgress({ completed: ev.completed, total: ev.total });
          }
        } else if (ev.eventType === "result" && ev.result) {
          const res = ev.result;
          setLiveResults((prev) => [res, ...prev]);
          if (res.vantage === "iran_vps" || !prevHasIran(res.domain)) {
            setChips((prev) => ({
              ...prev,
              [res.domain]: {
                state: res.eligible ? "pass" : "fail",
                score: res.score,
              },
            }));
          }
          if (ev.completed != null && ev.total != null) {
            setProgress({ completed: ev.completed, total: ev.total });
          }
        } else if (ev.eventType === "error" && ev.message) {
          setErrorMsg(ev.message);
        } else if (ev.eventType === "done") {
          setRunning(false);
          setStatusMsg(
            ev.stage === "cancelled"
              ? "Scan cancelled."
              : ev.message
              ? `Scan finished with error: ${ev.message}`
              : "Scan completed."
          );
          setLastScanId(ev.scanId);
          onScanComplete(ev.scanId);
        }
      })
      .then((fn) => {
        unlisten = fn;
      });
    return () => {
      if (unlisten) unlisten();
    };
  }, [onScanComplete]);

  function prevHasIran(_domain: string) {
    return false;
  }

  const handleStart = async () => {
    setErrorMsg(null);
    setStatusMsg(null);
    setLiveResults([]);
    setLastScanId(null);
    const initialChips: Record<string, { state: ChipState; score?: number }> = {};
    for (const s of activeTargets) {
      initialChips[s.domain] = { state: "queued" };
    }
    setChips(initialChips);
    setProgress({ completed: 0, total: activeTargets.length });
    setRunning(true);

    try {
      const scanId = await api.startScan({
        targetMode: targetSet,
        workers: Number(workers) || 12,
        timeoutSec: Number(timeoutSec) || 6,
        realityAttempts: Number(realityAttempts) || 5,
        includeLocal,
      });
      setLastScanId(scanId);
    } catch (err) {
      setRunning(false);
      setErrorMsg(String(err));
    }
  };

  const handleCancel = async () => {
    await api.cancelScan();
  };

  const pct =
    progress.total > 0
      ? Math.min(100, Math.round((progress.completed / progress.total) * 100))
      : 0;

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{t("scan.title")}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{t("scan.subtitle")}</p>
        </div>
        {lastScanId && !running && (
          <Button variant="outline" onClick={() => onNavigate("results")}>
            {t("scan.viewResults")}
            <ArrowRight className="h-4 w-4" />
          </Button>
        )}
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        <Card className="lg:col-span-4">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <SlidersHorizontal className="h-4 w-4 text-primary" />
              {t("scan.targetSet")}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={running}
                onClick={() => setTargetSet("all")}
                className={`rounded-lg border px-3 py-2 text-xs font-medium ${
                  targetSet === "all"
                    ? "border-primary bg-primary/15 text-primary"
                    : "border-border bg-background/50 text-muted-foreground"
                }`}
              >
                {t("scan.allActive")} ({snis.filter((s) => !s.isBlacklisted).length})
              </button>
              <button
                type="button"
                disabled={running}
                onClick={() => setTargetSet("favorites")}
                className={`rounded-lg border px-3 py-2 text-xs font-medium ${
                  targetSet === "favorites"
                    ? "border-primary bg-primary/15 text-primary"
                    : "border-border bg-background/50 text-muted-foreground"
                }`}
              >
                {t("scan.favoritesOnly")} (
                {snis.filter((s) => s.isFavorite && !s.isBlacklisted).length})
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div className="space-y-1">
                <label className="text-[11px] text-muted-foreground">
                  {t("scan.workers")}
                </label>
                <Input
                  dir="ltr"
                  type="number"
                  disabled={running}
                  value={workers}
                  onChange={(e) => setWorkers(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-muted-foreground">
                  {t("scan.timeout")}
                </label>
                <Input
                  dir="ltr"
                  type="number"
                  disabled={running}
                  value={timeoutSec}
                  onChange={(e) => setTimeoutSec(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-muted-foreground">
                  {t("scan.realityAttempts")}
                </label>
                <Input
                  dir="ltr"
                  type="number"
                  disabled={running}
                  value={realityAttempts}
                  onChange={(e) => setRealityAttempts(e.target.value)}
                />
              </div>
            </div>

            <div className="flex items-start justify-between gap-3 rounded-lg border border-border/70 bg-background/40 p-3">
              <div className="space-y-0.5">
                <div className="flex items-center gap-1.5 text-xs font-medium">
                  <Laptop className="h-3.5 w-3.5 text-primary" />
                  {t("scan.includeLocal")}
                </div>
                <p className="text-[11px] text-muted-foreground">
                  {t("scan.includeLocalDesc")}
                </p>
              </div>
              <Switch
                disabled={running}
                checked={includeLocal}
                onCheckedChange={setIncludeLocal}
              />
            </div>

            {running ? (
              <Button variant="destructive" className="w-full" onClick={handleCancel}>
                <Square className="h-4 w-4" />
                {t("scan.stop")}
              </Button>
            ) : (
              <Button
                className="w-full"
                onClick={handleStart}
                disabled={activeTargets.length === 0}
              >
                <Play className="h-4 w-4" />
                {t("scan.start")} ({activeTargets.length})
              </Button>
            )}

            {errorMsg && (
              <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                {errorMsg}
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="lg:col-span-8">
          <CardHeader>
            <div className="flex items-center justify-between">
              <CardTitle className="flex items-center gap-2">
                <Radar className={`h-4 w-4 text-primary ${running ? "animate-spin" : ""}`} />
                {t("scan.liveProgress")}
              </CardTitle>
              <span className="font-mono text-xs text-muted-foreground">
                {progress.completed} / {progress.total || activeTargets.length} ({pct}%)
              </span>
            </div>
            <CardDescription>{statusMsg || t("scan.readyHint")}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {/* Progress bar */}
            <div className="h-2 w-full overflow-hidden rounded-full bg-secondary">
              <div
                className="h-full bg-gradient-to-r from-teal-400 to-cyan-400 transition-all duration-300"
                style={{ width: `${pct}%` }}
              />
            </div>

            {/* Per-SNI status chips */}
            <div className="flex max-h-56 flex-wrap gap-1.5 overflow-y-auto">
              {activeTargets.map((sni) => {
                const chip = chips[sni.domain];
                const state = chip?.state ?? "queued";
                return (
                  <Badge
                    key={sni.id}
                    variant={
                      state === "pass"
                        ? "success"
                        : state === "fail"
                        ? "destructive"
                        : state === "probing"
                        ? "default"
                        : "outline"
                    }
                    className="gap-1 font-mono text-[11px]"
                  >
                    {state === "probing" && <Loader2 className="h-3 w-3 animate-spin" />}
                    {state === "pass" && <CheckCircle2 className="h-3 w-3" />}
                    {state === "fail" && <XCircle className="h-3 w-3" />}
                    {sni.domain}
                    {state === "pass" && chip?.score != null && (
                      <span className="opacity-80">· {chip.score.toFixed(0)}</span>
                    )}
                  </Badge>
                );
              })}
            </div>

            {/* Live Stream Table */}
            {liveResults.length > 0 && (
              <div className="max-h-60 overflow-y-auto rounded-lg border border-border/60">
                <table className="w-full text-xs">
                  <thead className="sticky top-0 bg-card/95 text-muted-foreground">
                    <tr className="border-b border-border/60">
                      <th className="px-3 py-2 text-start">Domain</th>
                      <th className="px-3 py-2 text-start">Vantage</th>
                      <th className="px-3 py-2 text-start">RTT</th>
                      <th className="px-3 py-2 text-start">REALITY</th>
                      <th className="px-3 py-2 text-end">Score</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/40 font-mono">
                    {liveResults.slice(0, 30).map((r) => (
                      <tr key={r.id}>
                        <td className="px-3 py-1.5 font-medium" dir="ltr">
                          {r.domain}
                        </td>
                        <td className="px-3 py-1.5">
                          <Badge variant="outline" className="text-[10px]">
                            {r.vantage === "local" ? "Local" : "Iran VPS"}
                          </Badge>
                        </td>
                        <td className="px-3 py-1.5">
                          {r.tcpAvgMs != null ? `${r.tcpAvgMs.toFixed(0)}ms` : "—"}
                        </td>
                        <td className="px-3 py-1.5">
                          {r.realitySuccessRate != null
                            ? `${r.realitySuccessRate.toFixed(0)}%`
                            : "—"}
                        </td>
                        <td className="px-3 py-1.5 text-end">
                          {r.eligible ? (
                            <span className="font-semibold text-emerald-400">
                              {r.score.toFixed(1)}
                            </span>
                          ) : (
                            <span className="text-destructive">FAIL</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
