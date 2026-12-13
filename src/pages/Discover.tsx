import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, Compass, Gauge, Loader2, Plus } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import * as api from "@/lib/api";
import type { DiscoverProbeResult } from "@/lib/types";

interface DiscoverProps {
  defaultCidr?: string;
  defaultRateLimit: number;
  onRefresh: () => Promise<void>;
}

export function Discover({
  defaultCidr,
  defaultRateLimit,
  onRefresh,
}: DiscoverProps) {
  const { t } = useTranslation();
  const [cidr, setCidr] = useState(defaultCidr || "");
  const [rateLimit, setRateLimit] = useState(String(defaultRateLimit));
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState({ completed: 0, total: 0 });
  const [found, setFound] = useState<DiscoverProbeResult[]>([]);
  const [addedDomains, setAddedDomains] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!cidr && defaultCidr) setCidr(defaultCidr);
  }, [defaultCidr, cidr]);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    api
      .listenDiscoverEvents((ev) => {
        if (ev.completed != null && ev.total != null) {
          setProgress({ completed: ev.completed, total: ev.total });
        }
        if (ev.eventType === "discover" && ev.result) {
          setFound((prev) => [ev.result!, ...prev]);
        } else if (ev.eventType === "error" && ev.message) {
          setError(ev.message);
        } else if (ev.eventType === "done") {
          setRunning(false);
        }
      })
      .then((fn) => {
        unlisten = fn;
      });
    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  const handleStart = async () => {
    setError(null);
    setFound([]);
    setProgress({ completed: 0, total: 254 });
    setRunning(true);
    try {
      await api.startDiscover({
        cidr: cidr.trim(),
        rateLimit: Number(rateLimit) || 20,
        timeoutSec: 3,
      });
    } catch (err) {
      setRunning(false);
      setError(String(err));
    }
  };

  const handleAddDomain = async (domain: string, ip: string) => {
    await api.bulkImportSnis([
      {
        domain,
        category: "discovered",
        provider: "Neighbor",
        notes: `Discovered on foreign subnet IP ${ip}`,
        source: "discovered",
        tags: ["discovered", "tls1.3", "h2"],
      },
    ]);
    setAddedDomains((prev) => new Set(prev).add(domain));
    await onRefresh();
  };

  const pct =
    progress.total > 0
      ? Math.min(100, Math.round((progress.completed / progress.total) * 100))
      : 0;

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{t("discover.title")}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t("discover.subtitle")}</p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Compass className="h-4 w-4 text-primary" />
            {t("discover.title")}
          </CardTitle>
          <CardDescription>{t("discover.runNote")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 md:grid-cols-3">
            <div className="space-y-1.5 md:col-span-2">
              <label className="text-xs text-muted-foreground">{t("discover.cidr")}</label>
              <Input
                dir="ltr"
                value={cidr}
                disabled={running}
                onChange={(e) => setCidr(e.target.value)}
                placeholder="95.216.142.0/24"
              />
            </div>
            <div className="space-y-1.5">
              <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Gauge className="h-3.5 w-3.5" />
                {t("discover.rateLimit")}
              </label>
              <Input
                dir="ltr"
                type="number"
                disabled={running}
                value={rateLimit}
                onChange={(e) => setRateLimit(e.target.value)}
              />
            </div>
          </div>

          <div className="flex items-center justify-between gap-4">
            <Button onClick={handleStart} disabled={running || !cidr.trim()}>
              {running ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  {t("discover.running")} ({pct}%)
                </>
              ) : (
                <>
                  <Compass className="h-4 w-4" />
                  {t("discover.start")}
                </>
              )}
            </Button>
            {progress.total > 0 && (
              <span className="font-mono text-xs text-muted-foreground">
                {progress.completed} / {progress.total} IPs · {found.length} TLS 1.3+h2 hosts
              </span>
            )}
          </div>

          {error && (
            <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {error}
            </div>
          )}
        </CardContent>
      </Card>

      {found.length > 0 && (
        <Card>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-border/70 text-muted-foreground">
                  <th className="px-4 py-3 text-start">IP</th>
                  <th className="px-4 py-3 text-start">Certificate SAN Domains</th>
                  <th className="px-4 py-3 text-start">TLS / Issuer</th>
                  <th className="px-4 py-3 text-end">Latency</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/50">
                {found.map((item) => (
                  <tr key={item.ip}>
                    <td className="px-4 py-3 font-mono" dir="ltr">
                      {item.ip}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-1.5">
                        {item.domains.map((dom) => {
                          const isAdded = addedDomains.has(dom);
                          return (
                            <Button
                              key={dom}
                              size="sm"
                              variant={isAdded ? "secondary" : "outline"}
                              disabled={isAdded}
                              onClick={() => handleAddDomain(dom, item.ip)}
                              className="h-7 gap-1 font-mono text-[11px]"
                            >
                              {isAdded ? (
                                <Check className="h-3 w-3 text-emerald-400" />
                              ) : (
                                <Plus className="h-3 w-3 text-primary" />
                              )}
                              {dom}
                            </Button>
                          );
                        })}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <Badge variant="success" className="me-1.5 font-mono text-[10px]">
                        {item.tlsVersion} · {item.alpn}
                      </Badge>
                      <span className="text-muted-foreground">{item.issuer}</span>
                    </td>
                    <td className="px-4 py-3 text-end font-mono">
                      {item.latencyMs.toFixed(1)}ms
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}
