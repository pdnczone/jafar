import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Clock, History as HistoryIcon, TrendingUp } from "lucide-react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import * as api from "@/lib/api";
import type { AppSettings, DomainStabilityPoint, ScanRun } from "@/lib/types";

interface HistoryProps {
  scans: ScanRun[];
  selectedScanId: string | null;
  onSelectScan: (scanId: string) => void;
  settings: AppSettings;
  onSaveSettings: (next: AppSettings) => Promise<void>;
}

export function History({
  scans,
  selectedScanId,
  onSelectScan,
  settings,
  onSaveSettings,
}: HistoryProps) {
  const { t } = useTranslation();
  const [trendDomain, setTrendDomain] = useState("docs.hetzner.com");
  const [points, setPoints] = useState<DomainStabilityPoint[]>([]);

  useEffect(() => {
    api
      .getDomainHistory(trendDomain)
      .then(setPoints)
      .catch(() => setPoints([]));
  }, [trendDomain, scans.length]);

  const chartData = points.map((p, idx) => ({
    label: p.startedAt.length > 10 ? `#${idx + 1}` : p.startedAt,
    score: p.score,
    rtt: p.tcpAvgMs ?? 0,
    reality: p.realitySuccessRate ?? 0,
  }));

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{t("history.title")}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{t("history.subtitle")}</p>
        </div>
        <div className="flex items-center gap-2 rounded-lg border border-border/70 bg-card/60 px-3 py-1.5 text-xs">
          <Clock className="h-3.5 w-3.5 text-primary" />
          <span className="text-muted-foreground">{t("history.schedule")}:</span>
          <select
            value={settings.scheduleIntervalHours}
            onChange={(e) =>
              onSaveSettings({
                ...settings,
                scheduleIntervalHours: Number(e.target.value),
              })
            }
            className="bg-transparent font-medium text-foreground focus:outline-none"
          >
            <option value={0}>{t("history.scheduleOff")}</option>
            <option value={1}>{t("history.every1h")}</option>
            <option value={6}>{t("history.every6h")}</option>
            <option value={24}>{t("history.every24h")}</option>
          </select>
        </div>
      </div>

      {/* Stability Trend Chart */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
          <CardTitle className="flex items-center gap-2 text-sm">
            <TrendingUp className="h-4 w-4 text-primary" />
            {t("history.trendTitle")} — <span className="font-mono">{trendDomain}</span>
          </CardTitle>
          <select
            value={trendDomain}
            onChange={(e) => setTrendDomain(e.target.value)}
            className="h-7 rounded border border-input bg-background px-2 font-mono text-xs"
          >
            <option value="docs.hetzner.com">docs.hetzner.com</option>
            <option value="releases.ubuntu.com">releases.ubuntu.com</option>
            <option value="learn.microsoft.com">learn.microsoft.com</option>
            <option value="www.microsoft.com">www.microsoft.com</option>
            <option value="swcdn.apple.com">swcdn.apple.com</option>
          </select>
        </CardHeader>
        <CardContent className="h-56">
          {chartData.length > 0 ? (
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chartData}>
                <defs>
                  <linearGradient id="scoreGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#2dd4bf" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="#2dd4bf" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                <XAxis
                  dataKey="label"
                  tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 11 }}
                />
                <YAxis
                  domain={[0, 100]}
                  tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 11 }}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: "hsl(var(--card))",
                    borderColor: "hsl(var(--border))",
                    borderRadius: 8,
                    fontSize: 12,
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="score"
                  name="Score"
                  stroke="#2dd4bf"
                  fill="url(#scoreGrad)"
                  strokeWidth={2}
                />
                <Area
                  type="monotone"
                  dataKey="rtt"
                  name="RTT (ms)"
                  stroke="#38bdf8"
                  fill="transparent"
                  strokeWidth={2}
                />
              </AreaChart>
            </ResponsiveContainer>
          ) : (
            <div className="flex h-full items-center justify-center text-xs text-muted-foreground">
              {t("history.empty")}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Scan Runs List */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-sm">
            <HistoryIcon className="h-4 w-4 text-primary" />
            Recorded Scans ({scans.length})
          </CardTitle>
        </CardHeader>
        <CardContent>
          {scans.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              {t("history.empty")}
            </p>
          ) : (
            <div className="space-y-2">
              {scans.map((scan) => (
                <button
                  key={scan.id}
                  onClick={() => onSelectScan(scan.id)}
                  className={`flex w-full items-center justify-between rounded-lg border px-4 py-3 text-start transition ${
                    selectedScanId === scan.id
                      ? "border-primary bg-primary/10"
                      : "border-border/60 bg-background/40 hover:bg-secondary/40"
                  }`}
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-semibold">
                        {new Date(scan.startedAt).toLocaleString()}
                      </span>
                      <Badge
                        variant={
                          scan.status === "completed"
                            ? "success"
                            : scan.status === "failed"
                            ? "destructive"
                            : "warning"
                        }
                      >
                        {scan.status}
                      </Badge>
                      {scan.includeLocal && (
                        <Badge variant="outline" className="text-[10px]">
                          Iran + Local
                        </Badge>
                      )}
                    </div>
                    {scan.errorMessage && (
                      <p className="mt-1 text-xs text-destructive">
                        {scan.errorMessage}
                      </p>
                    )}
                  </div>
                  <span className="font-mono text-xs text-muted-foreground">
                    {scan.completedTargets} / {scan.totalTargets} targets
                  </span>
                </button>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
