import { useTranslation } from "react-i18next";
import {
  Database,
  Globe,
  Laptop,
  Radar,
  Server as ServerIcon,
  ShieldAlert,
  Sparkles,
  Star,
} from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import type { DashboardSummary } from "@/lib/types";

interface DashboardProps {
  summary: DashboardSummary | null;
  onNavigate: (page: string) => void;
}

export function Dashboard({ summary, onNavigate }: DashboardProps) {
  const { t } = useTranslation();

  const stats = [
    {
      label: t("dashboard.totalSnis"),
      value: summary?.totalSnis ?? 0,
      icon: Database,
      accent: "text-primary",
    },
    {
      label: t("dashboard.favorites"),
      value: summary?.favoriteSnis ?? 0,
      icon: Star,
      accent: "text-amber-400",
    },
    {
      label: t("dashboard.blacklisted"),
      value: summary?.blacklistedSnis ?? 0,
      icon: ShieldAlert,
      accent: "text-rose-400",
    },
    {
      label: t("dashboard.totalScans"),
      value: summary?.totalScans ?? 0,
      icon: Radar,
      accent: "text-cyan-400",
    },
  ];

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">
            {t("dashboard.title")}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {t("dashboard.subtitle")}
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <Button variant="outline" onClick={() => onNavigate("servers")}>
            <ServerIcon className="h-4 w-4" />
            {t("dashboard.configureServers")}
          </Button>
          <Button onClick={() => onNavigate("scan")}>
            <Radar className="h-4 w-4" />
            {t("dashboard.startScan")}
          </Button>
        </div>
      </div>

      {/* Stats Grid */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {stats.map((item) => {
          const Icon = item.icon;
          return (
            <Card key={item.label}>
              <CardContent className="flex items-center justify-between p-5">
                <div>
                  <p className="text-xs text-muted-foreground">{item.label}</p>
                  <p className="mt-1.5 font-mono text-2xl font-bold">
                    {item.value}
                  </p>
                </div>
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-secondary/70">
                  <Icon className={`h-5 w-5 ${item.accent}`} />
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>

      {/* Vantage Points */}
      <div>
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-muted-foreground">
          {t("dashboard.vantageOverview")}
        </h2>
        <div className="grid gap-4 md:grid-cols-3">
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between">
                <CardTitle className="flex items-center gap-2 text-sm">
                  <ServerIcon className="h-4 w-4 text-emerald-400" />
                  {t("common.iranVps")}
                </CardTitle>
                <Badge variant={summary?.iranServer ? "success" : "warning"}>
                  {summary?.iranServer
                    ? t("common.configured")
                    : t("common.notConfigured")}
                </Badge>
              </div>
              <CardDescription>
                {summary?.iranServer
                  ? `${summary.iranServer.name} (${summary.iranServer.host}:${summary.iranServer.port})`
                  : t("servers.noServers")}
              </CardDescription>
            </CardHeader>
          </Card>

          <Card>
            <CardHeader>
              <div className="flex items-center justify-between">
                <CardTitle className="flex items-center gap-2 text-sm">
                  <Globe className="h-4 w-4 text-cyan-400" />
                  {t("common.foreignVps")}
                </CardTitle>
                <Badge variant={summary?.foreignServer ? "default" : "outline"}>
                  {summary?.foreignServer
                    ? summary.foreignServer.realityMode === "existing_xray"
                      ? "Xray :443"
                      : `Responder :${summary.foreignServer.realityPort}`
                    : t("common.notConfigured")}
                </Badge>
              </div>
              <CardDescription>
                {summary?.foreignServer
                  ? `${summary.foreignServer.name} (${summary.foreignServer.host})`
                  : t("servers.foreignRole")}
              </CardDescription>
            </CardHeader>
          </Card>

          <Card>
            <CardHeader>
              <div className="flex items-center justify-between">
                <CardTitle className="flex items-center gap-2 text-sm">
                  <Laptop className="h-4 w-4 text-primary" />
                  {t("common.localMode")}
                </CardTitle>
                <Badge variant="default">uTLS Chrome</Badge>
              </div>
              <CardDescription>{t("dashboard.localDesc")}</CardDescription>
            </CardHeader>
          </Card>
        </div>
      </div>

      {/* Top 10 Recommendations */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-primary" />
            {t("dashboard.topPicks")}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {summary?.topResults && summary.topResults.length > 0 ? (
            <div className="space-y-2">
              {summary.topResults.map((r, idx) => (
                <div
                  key={r.id}
                  className="flex items-center justify-between rounded-lg border border-border/60 bg-background/50 px-4 py-2.5"
                >
                  <div className="flex items-center gap-3">
                    <span className="font-mono text-xs text-muted-foreground">
                      #{idx + 1}
                    </span>
                    <span className="font-mono text-sm font-semibold">
                      {r.domain}
                    </span>
                    {r.recommendationReason && (
                      <span className="text-xs text-muted-foreground">
                        — {r.recommendationReason}
                      </span>
                    )}
                  </div>
                  <Badge variant="success" className="font-mono">
                    {r.score.toFixed(1)}
                  </Badge>
                </div>
              ))}
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border/80 py-10 text-center">
              <Radar className="mb-3 h-8 w-8 text-muted-foreground/50" />
              <p className="max-w-md text-sm text-muted-foreground">
                {t("dashboard.topPicksEmpty")}
              </p>
              <Button
                className="mt-4"
                variant="outline"
                onClick={() => onNavigate("library")}
              >
                <Database className="h-4 w-4" />
                {t("nav.library")} ({summary?.totalSnis ?? 0})
              </Button>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
