import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Columns3,
  Download,
  History as HistoryIcon,
  LayoutList,
  Play,
  Search,
  SlidersHorizontal,
  Table2,
} from "lucide-react";
import { api } from "@/lib/api";
import type { DomainStabilityPoint, ScanResult, ScanRun, Server } from "@/lib/types";
import { formatRealityRate } from "@/lib/reality";
import { rankTrends } from "@/lib/trends";
import { getGradeInfo, type GradeLetter } from "@/lib/grades";
import { BestSnisList, TrendBadge } from "@/components/jafar/BestSnisList";
import { GradeBadge } from "@/components/jafar/GradeBadge";
import { SignalStrip, deriveAttempts } from "@/components/jafar/SignalStrip";
import { LatencySparkline } from "@/components/jafar/LatencySparkline";
import { SniDetailPanel } from "@/components/jafar/SniDetailPanel";
import { JafarLogo } from "@/components/jafar/JafarLogo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

type ResultsViewMode = "list" | "table" | "history";
type SortField = "score" | "domain" | "latency" | "reality";

interface ResultsPageProps {
  servers?: Server[];
  initialView?: ResultsViewMode;
  initialDetailOpen?: boolean;
  onStartScan?: () => void;
}

export function ResultsPage({
  servers = [],
  initialView = "list",
  initialDetailOpen = false,
  onStartScan,
}: ResultsPageProps) {
  const { t } = useTranslation();
  const [scans, setScans] = useState<ScanRun[]>([]);
  const [selectedScanId, setSelectedScanId] = useState<string>("");
  const [results, setResults] = useState<ScanResult[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [viewMode, setViewMode] = useState<ResultsViewMode>(initialView);
  const [advancedMode, setAdvancedMode] = useState(false);
  const [colPickerOpen, setColPickerOpen] = useState(false);
  const [visibleCols, setVisibleCols] = useState<Record<string, boolean>>({
    score: true,
    tls: true,
    cert: true,
    http: true,
    asn: true,
    dpi: true,
    reality: true,
    latency: true,
  });
  const [comparePrev, setComparePrev] = useState(false);
  const [gradeFilter, setGradeFilter] = useState<GradeLetter | "ALL">("ALL");
  const [query, setQuery] = useState("");
  const [sortField, setSortField] = useState<SortField>("score");
  const [sortDesc, setSortDesc] = useState(true);
  const [selectedDomain, setSelectedDomain] = useState<string | null>(null);

  const [previousResults, setPreviousResults] = useState<ScanResult[] | null>(null);
  const [histories, setHistories] = useState<Record<string, DomainStabilityPoint[]>>({});

  const selectedScan = scans.find((s) => s.id === selectedScanId);
  const previousScan = scans
    .slice(scans.findIndex((s) => s.id === selectedScanId) + 1)
    .find((s) => s.status === "completed");
  const iranServers = useMemo(
    () => servers.filter((s) => s.id === selectedScan?.iranServerId),
    [servers, selectedScan?.iranServerId]
  );
  const foreignServers = useMemo(
    () => servers.filter((s) => s.id === selectedScan?.foreignServerId),
    [servers, selectedScan?.foreignServerId]
  );

  useEffect(() => {
    let active = true;
    setLoading(true);
    api
      .listScans()
      .then((list) => {
        if (!active) return;
        setScans(list);
        if (list.length > 0) setSelectedScanId(list[0].id);
        else setLoading(false);
      })
      .catch((e) => {
        if (!active) return;
        setError(String(e));
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!selectedScanId) return;
    let active = true;
    setLoading(true);
    api
      .getScanResults(selectedScanId)
      .then((rows) => {
        if (!active) return;
        setResults(rows);
        setLoading(false);
        if (initialDetailOpen) {
          const first = rows.find((r) => r.vantage !== "local") ?? rows[0];
          if (first) setSelectedDomain(first.domain);
        }
      })
      .catch((e) => {
        if (!active) return;
        setError(String(e));
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [selectedScanId, initialDetailOpen]);

  const { primaryRows, localByDomain } = useMemo(() => {
    const locals = new Map<string, ScanResult>();
    const irans: ScanResult[] = [];
    for (const row of results) {
      if (row.vantage === "local") locals.set(row.domain, row);
      else irans.push(row);
    }
    return { primaryRows: irans.length > 0 ? irans : results, localByDomain: locals };
  }, [results]);

  // "vs previous run": rank changes against the completed scan before this one
  useEffect(() => {
    setPreviousResults(null);
    if (!comparePrev || !previousScan?.id) return;
    let active = true;
    api
      .getScanResults(previousScan.id)
      .then((rows) => active && setPreviousResults(rows))
      .catch((e) => active && setError(String(e)));
    return () => {
      active = false;
    };
  }, [comparePrev, previousScan?.id]);

  const trends = useMemo(
    () => (previousResults ? rankTrends(results, previousResults) : undefined),
    [results, previousResults]
  );

  // History tab: past scans of the top rows
  const historyRows = useMemo(() => primaryRows.slice(0, 8), [primaryRows]);
  useEffect(() => {
    if (viewMode !== "history") return;
    let active = true;
    Promise.all(
      historyRows.map((r) =>
        api
          .getDomainHistory(r.domain)
          .then((pts) => [r.domain, pts] as const)
          .catch(() => [r.domain, []] as const)
      )
    ).then((list) => {
      if (active) setHistories(Object.fromEntries(list) as Record<string, DomainStabilityPoint[]>);
    });
    return () => {
      active = false;
    };
  }, [viewMode, historyRows]);

  const gradeCounts = useMemo(() => {
    const counts: Record<GradeLetter, number> = { A: 0, B: 0, C: 0, F: 0 };
    for (const r of primaryRows) counts[getGradeInfo(r).letter]++;
    return counts;
  }, [primaryRows]);

  const filteredRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = primaryRows.filter((r) => {
      if (gradeFilter !== "ALL" && getGradeInfo(r).letter !== gradeFilter) return false;
      if (q) {
        const hay = `${r.domain} ${r.asnOrg ?? ""} ${r.asn ? `as${r.asn}` : ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    list.sort((a, b) => {
      let cmp = 0;
      if (sortField === "domain") cmp = a.domain.localeCompare(b.domain);
      else if (sortField === "latency") cmp = (a.tcpAvgMs ?? 99999) - (b.tcpAvgMs ?? 99999);
      else if (sortField === "reality") cmp = (a.realitySuccessRate ?? -1) - (b.realitySuccessRate ?? -1);
      else cmp = a.score - b.score;
      return sortDesc ? -cmp : cmp;
    });
    return list;
  }, [primaryRows, gradeFilter, query, sortField, sortDesc]);

  const selectedPrimary = useMemo(
    () => primaryRows.find((r) => r.domain === selectedDomain) ?? null,
    [primaryRows, selectedDomain]
  );
  const selectedLocal = selectedPrimary ? localByDomain.get(selectedPrimary.domain) ?? null : null;

  // j/k/Enter/Esc keyboard navigation in Detailed table
  useEffect(() => {
    if (viewMode !== "table") return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return;
      if (!filteredRows.length) return;
      const idx = filteredRows.findIndex((r) => r.domain === selectedDomain);
      if (e.key === "j" || e.key === "ArrowDown") {
        e.preventDefault();
        setSelectedDomain(filteredRows[(idx + 1) % filteredRows.length].domain);
      } else if (e.key === "k" || e.key === "ArrowUp") {
        e.preventDefault();
        setSelectedDomain(filteredRows[(idx - 1 + filteredRows.length) % filteredRows.length].domain);
      } else if (e.key === "Escape") {
        setSelectedDomain(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [viewMode, filteredRows, selectedDomain]);

  const toggleSort = (field: SortField) => {
    if (sortField === field) setSortDesc((d) => !d);
    else {
      setSortField(field);
      setSortDesc(field !== "domain" && field !== "latency");
    }
  };

  const toggleCol = (key: string) => {
    setVisibleCols((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const exportScan = (fmt: "json" | "csv") => {
    const rows = filteredRows;
    let content = "";
    let mime = "application/json";
    if (fmt === "json") {
      content = JSON.stringify(rows, null, 2);
    } else {
      mime = "text/csv;charset=utf-8";
      const header = [
        "domain",
        "grade",
        "score",
        "eligible",
        "dpi_status",
        "reality_success_rate",
        "reality_avg_ms",
        "reality_throughput_kbps",
        "tcp_min_ms",
        "tcp_avg_ms",
        "tcp_jitter_ms",
        "tls_version",
        "tls_key_exchange",
        "tls_alpn",
        "cert_valid",
        "ocsp_stapling",
        "http_status",
        "asn",
        "asn_org",
        "country",
        "is_cdn",
        "resolved_ips",
      ].join(",");
      const esc = (v: unknown) => {
        const s = v == null ? "" : String(v);
        return s.includes(",") || s.includes('"') ? `"${s.replace(/"/g, '""')}"` : s;
      };
      const lines = rows.map((r) =>
        [
          r.domain,
          getGradeInfo(r).letter,
          r.score.toFixed(1),
          r.eligible,
          r.dpiStatus ?? "",
          r.realitySuccessRate != null ? Math.round(r.realitySuccessRate) + "%" : "",
          r.realityAvgMs ?? "",
          r.realityThroughputKbps ?? "",
          r.tcpMinMs ?? "",
          r.tcpAvgMs ?? "",
          r.tcpJitterMs ?? "",
          r.tlsVersion ?? "",
          r.tlsKeyExchange ?? "",
          r.tlsAlpn ?? "",
          r.certValid,
          r.ocspStapling,
          r.httpStatus ?? "",
          r.asn ?? "",
          r.asnOrg ?? "",
          r.country ?? "",
          r.isCdn,
          r.resolvedIps.join(";"),
        ]
          .map(esc)
          .join(",")
      );
      content = [header, ...lines].join("\n");
    }
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `jafar-scan-${selectedScanId.slice(0, 8) || "results"}.${fmt}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const renderSortIcon = (field: SortField) =>
    sortField !== field ? (
      <ArrowUpDown className="h-3 w-3 text-muted/60" strokeWidth={1.5} />
    ) : sortDesc ? (
      <ArrowDown className="h-3 w-3 text-text" strokeWidth={1.5} />
    ) : (
      <ArrowUp className="h-3 w-3 text-text" strokeWidth={1.5} />
    );

  // Empty state: box-free glasses + "No scans yet" + Scan button
  if (!loading && primaryRows.length === 0) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center bg-bg px-6 text-center">
        <JafarLogo variant="rail" className="mb-4 h-8 w-[76px]" />
        <h1 className="text-[18px] font-semibold text-text">No scans yet</h1>
        <p className="mt-1 text-[13px] text-muted">
          Run your first scan to rank SNI candidates.
        </p>
        {onStartScan && (
          <Button onClick={onStartScan} className="mt-5 h-10 px-5">
            <Play className="h-4 w-4" strokeWidth={1.5} />
            <span>{t("home.scanCta")}</span>
          </Button>
        )}
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 w-full overflow-hidden bg-bg">
      {/* Main column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Consistent Page Header */}
        <div className="border-b border-border bg-bg px-5 py-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-[20px] font-semibold tracking-tight text-text">
                {t("results.title")}
              </h1>

              {/* Run picker */}
              {scans.length > 0 && (
                <select
                  dir="ltr"
                  value={selectedScanId}
                  onChange={(e) => setSelectedScanId(e.target.value)}
                  className="h-8 rounded-[6px] border border-border bg-surface px-2.5 font-mono text-[12px] text-text focus:border-accent focus:outline-none"
                >
                  {scans.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.startedAt.slice(0, 16).replace("T", " ")} · {s.totalTargets} SNIs · {s.status}
                    </option>
                  ))}
                </select>
              )}

              {/* Compare toggle */}
              <button
                type="button"
                disabled={!previousScan}
                aria-pressed={comparePrev}
                onClick={() => setComparePrev((c) => !c)}
                className={cn(
                  "h-8 rounded-[6px] border px-2.5 text-[12px] font-medium transition-colors disabled:opacity-45",
                  comparePrev
                    ? "border-accent bg-[color-mix(in_srgb,var(--accent)_12%,transparent)] text-accent-text"
                    : "border-border bg-surface text-muted hover:text-text"
                )}
              >
                vs previous run
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {/* Advanced toggle */}
              <button
                type="button"
                onClick={() => {
                  setAdvancedMode((prev) => {
                    const next = !prev;
                    if (next) setViewMode("table");
                    return next;
                  });
                }}
                className={cn(
                  "inline-flex h-8 items-center gap-1.5 rounded-[6px] border px-2.5 text-[12px] font-medium transition-colors",
                  advancedMode
                    ? "border-accent bg-[color-mix(in_srgb,var(--accent)_14%,transparent)] text-accent-text"
                    : "border-border bg-surface text-muted hover:text-text"
                )}
              >
                <SlidersHorizontal className="h-3.5 w-3.5" strokeWidth={1.5} />
                <span>Advanced</span>
              </button>

              {advancedMode && (
                <>
                  <div className="relative">
                    <button
                      type="button"
                      onClick={() => setColPickerOpen((o) => !o)}
                      className="inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-border bg-surface px-2.5 text-[12px] font-medium text-muted hover:text-text"
                    >
                      <Columns3 className="h-3.5 w-3.5" />
                      <span>Columns</span>
                    </button>
                    {colPickerOpen && (
                      <div className="absolute end-0 top-9 z-30 w-44 rounded-[8px] border border-border bg-surface p-2 shadow-xl">
                        {[
                          ["score", "Score"],
                          ["tls", "TLS / X25519 / ALPN"],
                          ["cert", "Cert / OCSP"],
                          ["http", "HTTP"],
                          ["asn", "ASN / Org / CDN"],
                          ["dpi", "DPI Status"],
                          ["reality", "REALITY"],
                          ["latency", "TCP Latency"],
                        ].map(([k, label]) => (
                          <label
                            key={k}
                            className="flex cursor-pointer items-center gap-2 rounded-[4px] px-2 py-1 text-[12px] text-text hover:bg-raised"
                          >
                            <input
                              type="checkbox"
                              checked={!!visibleCols[k]}
                              onChange={() => toggleCol(k)}
                              className="accent-[var(--accent)]"
                            />
                            <span>{label}</span>
                          </label>
                        ))}
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => exportScan("json")}
                    className="inline-flex h-8 items-center gap-1 rounded-[6px] border border-border bg-surface px-2.5 text-[12px] font-medium text-muted hover:text-text"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>JSON</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => exportScan("csv")}
                    className="inline-flex h-8 items-center gap-1 rounded-[6px] border border-border bg-surface px-2.5 text-[12px] font-medium text-muted hover:text-text"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>CSV</span>
                  </button>
                </>
              )}

              {/* View switcher: List | Detailed | History */}
              <div className="inline-flex rounded-[6px] border border-border bg-surface p-0.5">
              {(
                [
                  { id: "list", label: "List", icon: LayoutList },
                  { id: "table", label: "Detailed", icon: Table2 },
                  { id: "history", label: "History", icon: HistoryIcon },
                ] as const
              ).map((tab) => {
                const Icon = tab.icon;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setViewMode(tab.id)}
                    className={cn(
                      "inline-flex h-7 items-center gap-1.5 rounded-[4px] px-2.5 text-[12px] font-medium transition-colors",
                      viewMode === tab.id
                        ? "bg-raised text-text"
                        : "text-muted hover:text-text"
                    )}
                  >
                    <Icon className="h-3.5 w-3.5" strokeWidth={1.5} />
                    <span>{tab.label}</span>
                  </button>
                );
              })}
              </div>
            </div>
          </div>

          {/* Filter bar: Grade chips (A/B/C/F with counts) + search */}
          {viewMode !== "history" && (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setGradeFilter("ALL")}
                  className={cn(
                    "h-7 rounded-[6px] border px-2.5 text-[12px] font-medium transition-colors",
                    gradeFilter === "ALL"
                      ? "border-accent bg-[color-mix(in_srgb,var(--accent)_12%,transparent)] text-accent-text"
                      : "border-border bg-surface text-muted hover:text-text"
                  )}
                >
                  All <bdi dir="ltr" className="ms-1 font-mono">{primaryRows.length}</bdi>
                </button>
                {(["A", "B", "C", "F"] as const).map((g) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => setGradeFilter(g)}
                    className={cn(
                      "h-7 rounded-[6px] border px-2.5 font-mono text-[12px] font-medium transition-colors",
                      gradeFilter === g
                        ? "border-accent bg-[color-mix(in_srgb,var(--accent)_12%,transparent)] text-accent-text"
                        : "border-border bg-surface text-muted hover:text-text"
                    )}
                  >
                    {g} <span className="ms-1 text-muted">{gradeCounts[g]}</span>
                  </button>
                ))}
              </div>

              <div className="relative w-full sm:w-[240px]">
                <Search
                  className="pointer-events-none absolute start-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
                  strokeWidth={1.5}
                />
                <Input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={t("results.searchPlaceholder")}
                  className="h-8 ps-8 text-[12px]"
                />
              </div>
            </div>
          )}
        </div>

        {/* Inline error */}
        {error && (
          <div className="mx-5 mt-3 rounded-[6px] border border-[color-mix(in_srgb,var(--fail)_35%,transparent)] bg-[color-mix(in_srgb,var(--fail)_8%,transparent)] px-3 py-2 text-[12px] text-fail-text">
            {error}
          </div>
        )}

        {/* Content body */}
        <div className="min-h-0 flex-1 overflow-y-auto">
          {loading ? (
            <div className="space-y-2 p-5">
              {Array.from({ length: 7 }).map((_, i) => (
                <Skeleton key={i} className="h-12 w-full rounded-[8px]" />
              ))}
            </div>
          ) : viewMode === "list" ? (
            <div className="p-5">
              <BestSnisList
                results={filteredRows}
                iranServers={iranServers}
                foreignServers={foreignServers}
                selectedDomain={selectedDomain}
                trends={trends}
                onSelectRow={(item) => setSelectedDomain(item.domain)}
              />
            </div>
          ) : viewMode === "table" ? (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-start">
                <thead className="sticky top-0 z-10 border-b border-border bg-surface text-[12px] font-medium text-muted">
                  <tr className="h-8">
                    <th className="ps-5 pe-3 text-start font-medium">
                      <button type="button" onClick={() => toggleSort("domain")} className="inline-flex items-center gap-1 hover:text-text">
                        {t("results.colDomain")} {renderSortIcon("domain")}
                      </button>
                    </th>
                    <th className="px-3 text-start font-medium">Grade</th>
                    {advancedMode && visibleCols.score && (
                      <th className="px-3 text-end font-medium">
                        <button type="button" onClick={() => toggleSort("score")} className="inline-flex items-center gap-1 hover:text-text">
                          Score {renderSortIcon("score")}
                        </button>
                      </th>
                    )}
                    <th className="px-3 text-start font-medium">{t("results.colSignal")}</th>
                    {advancedMode && visibleCols.tls && (
                      <th className="px-3 text-start font-medium">TLS / KX / ALPN</th>
                    )}
                    {advancedMode && visibleCols.cert && (
                      <th className="px-3 text-start font-medium">Cert / OCSP</th>
                    )}
                    {advancedMode && visibleCols.http && (
                      <th className="px-3 text-end font-medium">HTTP</th>
                    )}
                    {advancedMode && visibleCols.asn && (
                      <th className="px-3 text-start font-medium">ASN / Org</th>
                    )}
                    {advancedMode && visibleCols.dpi && (
                      <th className="px-3 text-start font-medium">DPI</th>
                    )}
                    {(!advancedMode || visibleCols.reality) && (
                      <th className="px-3 text-end font-medium">
                        <button type="button" onClick={() => toggleSort("reality")} className="inline-flex items-center gap-1 hover:text-text">
                          {t("results.colReality")} {renderSortIcon("reality")}
                        </button>
                      </th>
                    )}
                    {(!advancedMode || visibleCols.latency) && (
                      <th className="ps-3 pe-5 text-end font-medium">
                        <button type="button" onClick={() => toggleSort("latency")} className="inline-flex items-center gap-1 hover:text-text">
                          {t("results.colLatency")} {renderSortIcon("latency")}
                        </button>
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border text-[13px]">
                  {filteredRows.map((row) => (
                    <tr
                      key={row.id}
                      onClick={() => setSelectedDomain(row.domain)}
                      className={cn(
                        "h-9 cursor-pointer transition-colors",
                        row.domain === selectedDomain ? "bg-raised" : "bg-bg hover:bg-surface"
                      )}
                    >
                      <td className="ps-5 pe-3">
                        <bdi dir="ltr" className={cn("font-mono", !row.eligible && "text-muted line-through")}>
                          {row.domain}
                        </bdi>{" "}
                        <TrendBadge trend={trends?.get(row.domain) ?? null} />
                      </td>
                      <td className="px-3">
                        <GradeBadge grade={getGradeInfo(row)} size="sm" />
                      </td>
                      {advancedMode && visibleCols.score && (
                        <td className="px-3 text-end">
                          <bdi dir="ltr" className="font-mono text-[12px] tabular-nums text-text">
                            {row.score.toFixed(1)}
                          </bdi>
                        </td>
                      )}
                      <td className="px-3">
                        <SignalStrip attempts={deriveAttempts(row)} />
                      </td>
                      {advancedMode && visibleCols.tls && (
                        <td className="px-3">
                          <bdi dir="ltr" className="whitespace-nowrap font-mono text-[11.5px] text-muted">
                            {row.tlsVersion ?? "—"} · {row.tlsKeyExchange ?? "—"} · {row.tlsAlpn ?? "—"}
                          </bdi>
                        </td>
                      )}
                      {advancedMode && visibleCols.cert && (
                        <td className="px-3">
                          <bdi dir="ltr" className="whitespace-nowrap font-mono text-[11.5px] text-muted">
                            {row.certValid && row.certSanMatch ? "OK" : "Bad"} · {row.ocspStapling ? "OCSP" : "—"}
                          </bdi>
                        </td>
                      )}
                      {advancedMode && visibleCols.http && (
                        <td className="px-3 text-end">
                          <bdi dir="ltr" className="font-mono text-[11.5px] text-muted tabular-nums">
                            {row.httpStatus ?? "—"}
                            {row.httpRedirectCrossDomain ? " ↗" : ""}
                          </bdi>
                        </td>
                      )}
                      {advancedMode && visibleCols.asn && (
                        <td className="px-2">
                          <bdi
                            dir="ltr"
                            title={`${row.asn ? `AS${row.asn}` : "—"} ${row.asnOrg ?? ""} ${row.isCdn ? "(CDN)" : ""}`.trim()}
                            className="block max-w-[130px] truncate font-mono text-[11px] text-muted"
                          >
                            {row.asn ? `AS${row.asn}` : "—"} {row.asnOrg ?? ""} {row.isCdn ? "(CDN)" : ""}
                          </bdi>
                        </td>
                      )}
                      {advancedMode && visibleCols.dpi && (
                        <td className="px-3">
                          <bdi dir="ltr" className="font-mono text-[11.5px] uppercase text-muted">
                            {row.dpiStatus ?? "—"}
                          </bdi>
                        </td>
                      )}
                      {(!advancedMode || visibleCols.reality) && (
                        <td className="px-3 text-end">
                          <bdi dir="ltr" className="font-mono text-[12px] tabular-nums">
                            {formatRealityRate(row.realitySuccessRate)}
                          </bdi>
                        </td>
                      )}
                      {(!advancedMode || visibleCols.latency) && (
                        <td className="ps-3 pe-5 text-end">
                          <div dir="ltr" className="inline-flex items-center gap-2">
                            <LatencySparkline values={row.latencySeries} />
                            <span className="w-[56px] text-end font-mono text-[12px] tabular-nums">
                              {row.tcpAvgMs != null ? `${Math.round(row.tcpAvgMs)} ms` : "—"}
                            </span>
                          </div>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            /* History Tab: per-SNI stability sparklines & grade changes over last N runs */
            <div className="space-y-3 p-5">
              <div className="divide-y divide-border rounded-[8px] border border-border bg-surface">
                {historyRows.map((row) => {
                  const grade = getGradeInfo(row);
                  const points = (histories[row.domain] ?? []).slice(-10);
                  const spark = points.flatMap((p) => (p.tcpAvgMs != null ? [p.tcpAvgMs] : []));

                  return (
                    <div
                      key={row.id}
                      onClick={() => setSelectedDomain(row.domain)}
                      className="flex cursor-pointer flex-wrap items-center justify-between gap-3 px-4 py-3 hover:bg-raised/50"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <GradeBadge grade={grade} size="sm" />
                        <bdi dir="ltr" className="truncate font-mono text-[13px] font-medium text-text">
                          {row.domain}
                        </bdi>
                      </div>

                      <div className="flex items-center gap-5">
                        {/* Grades of the last 5 scans, oldest first */}
                        <div dir="ltr" className="flex items-center gap-1 font-mono text-[11px]">
                          {points.slice(-5).map((p) => ({ p, g: getGradeInfo(p).letter })).map(({ p, g }) => (
                            <span
                              key={p.scanId}
                              title={p.startedAt.slice(0, 16).replace("T", " ")}
                              className={cn(
                                "rounded-[4px] border border-border px-1.5 py-0.5",
                                g === "A" || g === "B"
                                  ? "text-ok-text"
                                  : g === "C"
                                    ? "text-warn-text"
                                    : "text-fail-text"
                              )}
                            >
                              {g}
                            </span>
                          ))}
                        </div>

                        <LatencySparkline values={spark} width={72} height={18} />

                        <bdi dir="ltr" className="w-16 whitespace-nowrap text-end font-mono text-[12px] text-muted tabular-nums">
                          {row.tcpAvgMs != null ? `${Math.round(row.tcpAvgMs)} ms` : "—"}
                        </bdi>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Right-side 440px Detail Panel — overlays in Advanced mode so table never scrolls horizontally at 1440px */}
      {selectedPrimary && (
        <div className={cn(advancedMode && "fixed inset-y-0 end-0 z-30 shadow-2xl")}>
          <SniDetailPanel
            primary={selectedPrimary}
            localResult={selectedLocal}
            advanced={advancedMode}
            onToggleAdvanced={() => setAdvancedMode((v) => !v)}
            onClose={() => setSelectedDomain(null)}
          />
        </div>
      )}
    </div>
  );
}
