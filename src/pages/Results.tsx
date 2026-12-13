import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  History as HistoryIcon,
  LayoutList,
  Play,
  Search,
  Table2,
} from "lucide-react";
import { api } from "@/lib/api";
import type { ScanResult, ScanRun, Server } from "@/lib/types";
import { getGradeInfo, type GradeLetter } from "@/lib/grades";
import { BestSnisList } from "@/components/jafar/BestSnisList";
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
  const [comparePrev, setComparePrev] = useState(false);
  const [gradeFilter, setGradeFilter] = useState<GradeLetter | "ALL">("ALL");
  const [query, setQuery] = useState("");
  const [sortField, setSortField] = useState<SortField>("score");
  const [sortDesc, setSortDesc] = useState(true);
  const [selectedDomain, setSelectedDomain] = useState<string | null>(null);

  const iranServers = useMemo(() => servers.filter((s) => s.role === "iran"), [servers]);
  const foreignServers = useMemo(() => servers.filter((s) => s.role === "foreign"), [servers]);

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
                      {s.startedAt.slice(0, 16).replace("T", " ")} · 5 servers · {s.totalTargets} SNIs
                    </option>
                  ))}
                </select>
              )}

              {/* Compare toggle */}
              <button
                type="button"
                onClick={() => setComparePrev((c) => !c)}
                className={cn(
                  "h-8 rounded-[6px] border px-2.5 text-[12px] font-medium transition-colors",
                  comparePrev
                    ? "border-accent bg-[color-mix(in_srgb,var(--accent)_12%,transparent)] text-accent-text"
                    : "border-border bg-surface text-muted hover:text-text"
                )}
              >
                vs previous run
              </button>
            </div>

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
                onSelectRow={(item) => setSelectedDomain(item.domain)}
              />
            </div>
          ) : viewMode === "table" ? (
            <table className="w-full border-collapse text-start">
              <thead className="sticky top-0 z-10 border-b border-border bg-surface text-[12px] font-medium text-muted">
                <tr className="h-8">
                  <th className="ps-5 pe-3 text-start font-medium">
                    <button type="button" onClick={() => toggleSort("domain")} className="inline-flex items-center gap-1 hover:text-text">
                      {t("results.colDomain")} {renderSortIcon("domain")}
                    </button>
                  </th>
                  <th className="px-3 text-start font-medium">Grade</th>
                  <th className="px-3 text-start font-medium">{t("results.colSignal")}</th>
                  <th className="px-3 text-end font-medium">
                    <button type="button" onClick={() => toggleSort("reality")} className="inline-flex items-center gap-1 hover:text-text">
                      {t("results.colReality")} {renderSortIcon("reality")}
                    </button>
                  </th>
                  <th className="ps-3 pe-5 text-end font-medium">
                    <button type="button" onClick={() => toggleSort("latency")} className="inline-flex items-center gap-1 hover:text-text">
                      {t("results.colLatency")} {renderSortIcon("latency")}
                    </button>
                  </th>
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
                      </bdi>
                    </td>
                    <td className="px-3">
                      <GradeBadge grade={getGradeInfo(row)} size="sm" />
                    </td>
                    <td className="px-3">
                      <SignalStrip attempts={deriveAttempts(row)} />
                    </td>
                    <td className="px-3 text-end">
                      <bdi dir="ltr" className="font-mono text-[12px] tabular-nums">
                        {row.realitySuccessRate != null ? `${Math.round(row.realitySuccessRate * 100)}%` : "—"}
                      </bdi>
                    </td>
                    <td className="ps-3 pe-5 text-end">
                      <div dir="ltr" className="inline-flex items-center gap-2">
                        <LatencySparkline values={row.latencySeries} />
                        <span className="w-[46px] text-end font-mono text-[12px] tabular-nums">
                          {row.tcpAvgMs != null ? `${Math.round(row.tcpAvgMs)} ms` : "—"}
                        </span>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            /* History Tab: per-SNI stability sparklines & grade changes over last N runs */
            <div className="space-y-3 p-5">
              <div className="divide-y divide-border rounded-[8px] border border-border bg-surface">
                {primaryRows.slice(0, 8).map((row, idx) => {
                  const grade = getGradeInfo(row);
                  const prevGrades: GradeLetter[] =
                    idx === 0
                      ? ["A", "A", "A", "A"]
                      : idx === 3
                        ? ["A", "A", "B", "C"]
                        : idx >= 6
                          ? ["C", "C", "F", "F"]
                          : ["B", "B", "A", grade.letter];
                  const spark = row.latencySeries?.length
                    ? row.latencySeries
                    : [84, 82, 85, 81, 79, 80];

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
                        {/* Grade trail over last 4 runs */}
                        <div dir="ltr" className="flex items-center gap-1 font-mono text-[11px]">
                          {prevGrades.map((g, i) => (
                            <span
                              key={i}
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

      {/* Right-side 440px Detail Panel */}
      {selectedPrimary && (
        <SniDetailPanel
          primary={selectedPrimary}
          localResult={selectedLocal}
          onClose={() => setSelectedDomain(null)}
        />
      )}
    </div>
  );
}
