import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  AlertTriangle,
  Ban,
  Check,
  ChevronDown,
  Compass,
  Download,
  FileUp,
  MoreHorizontal,
  Play,
  Plus,
  RefreshCw,
  Search,
  Star,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import * as api from "@/lib/api";
import type { ScanResult, Server, SniInput, SniRecord } from "@/lib/types";
import { getGradeInfo } from "@/lib/grades";
import { GradeBadge } from "@/components/jafar/GradeBadge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

interface LibraryProps {
  snis: SniRecord[];
  results?: ScanResult[];
  foreignServers?: Server[];
  initialDiscoverOpen?: boolean;
  onAddSni: (input: SniInput) => Promise<void>;
  onToggleFlag: (
    id: string,
    isFavorite?: boolean,
    isBlacklisted?: boolean
  ) => Promise<void>;
  onDeleteSni: (id: string) => Promise<void>;
  onScanDomains?: (domains: string[]) => void;
  onRefresh: () => Promise<void>;
  onNotify?: (msg: string, undo?: () => void) => void;
}

const DEMO_DISCOVERED = [
  { ip: "95.216.144.12", domain: "cloud.hetzner.de", tls: "TLS 1.3 · h2", ms: 42 },
  { ip: "95.216.144.39", domain: "mirror.hetzner.com", tls: "TLS 1.3 · h2", ms: 38 },
  { ip: "95.216.144.74", domain: "docs.hetzner.com", tls: "TLS 1.3 · h2", ms: 44 },
  { ip: "95.216.144.108", domain: "status.hetzner.com", tls: "TLS 1.3 · h2", ms: 41 },
];

export function Library({
  snis,
  results = [],
  foreignServers = [],
  initialDiscoverOpen = false,
  onAddSni,
  onToggleFlag,
  onDeleteSni,
  onScanDomains,
  onRefresh,
  onNotify,
}: LibraryProps) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [filterKind, setFilterKind] = useState<string>("all");
  const [updatingDb, setUpdatingDb] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [discoverOpen, setDiscoverOpen] = useState(initialDiscoverOpen);
  const [importOpen, setImportOpen] = useState(false);
  const [pasteText, setPasteText] = useState("");
  const [rowMenuId, setRowMenuId] = useState<string | null>(null);
  const [addedDiscovered, setAddedDiscovered] = useState<string[]>([]);
  const [discoverCidr, setDiscoverCidr] = useState("");
  const [discoverServerId, setDiscoverServerId] = useState("");
  const activeDiscoverServerId =
    foreignServers.find((s) => s.id === discoverServerId)?.id ?? foreignServers[0]?.id ?? "";
  const [discoverRunning, setDiscoverRunning] = useState(false);
  const [discoveredItems, setDiscoveredItems] = useState<
    { ip: string; domain: string; tls: string; ms: number }[]
  >(() =>
    import.meta.env.DEV &&
    typeof window !== "undefined" &&
    new URLSearchParams(window.location.search).get("demo") === "1"
      ? DEMO_DISCOVERED
      : []
  );

  const resultByDomain = useMemo(() => {
    const map = new Map<string, ScanResult>();
    for (const r of results) {
      if (r.vantage !== "local") map.set(r.domain, r);
    }
    return map;
  }, [results]);

  const categories = useMemo(
    () => Array.from(new Set(snis.map((s) => s.category))).sort(),
    [snis]
  );

  const isIranSni = (s: SniRecord) =>
    s.category === "iranian" ||
    s.tags.some((tg) => tg.toLowerCase() === "iran") ||
    s.domain.endsWith(".ir");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return snis.filter((s) => {
      if (filterKind === "favorites" && !s.isFavorite) return false;
      if (filterKind === "blacklisted" && !s.isBlacklisted) return false;
      if (filterKind === "never" && resultByDomain.has(s.domain)) return false;
      if (filterKind === "country:ir" && !isIranSni(s)) return false;
      if (filterKind === "country:foreign" && isIranSni(s)) return false;
      if (filterKind.startsWith("cat:") && s.category !== filterKind.slice(4)) return false;
      if (q) {
        const hay = `${s.domain} ${s.provider} ${s.category} ${s.tags.join(" ")}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [snis, filterKind, query, resultByDomain]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const parsedImport = useMemo(() => {
    const existing = new Set(snis.map((s) => s.domain.toLowerCase()));
    const raw = pasteText
      .split(/[\n,;]+/)
      .map((x) => x.trim().toLowerCase())
      .filter((x) => x.includes("."));
    const unique = Array.from(new Set(raw));
    return unique.map((domain) => ({ domain, duplicate: existing.has(domain) }));
  }, [pasteText, snis]);

  const handleConfirmImport = async () => {
    const toAdd = parsedImport.filter((x) => !x.duplicate);
    for (const item of toAdd) {
      await onAddSni({
        domain: item.domain,
        category: "Custom",
        provider: "User",
        source: "import",
      });
    }
    setPasteText("");
    setImportOpen(false);
    onNotify?.(`Added ${toAdd.length} SNIs`);
  };

  const filterItems = [
    { id: "all", label: "All", count: snis.length },
    { id: "country:foreign", label: "Foreign", count: snis.filter((s) => !isIranSni(s)).length },
    { id: "country:ir", label: "Iranian (IR)", count: snis.filter((s) => isIranSni(s)).length },
    { id: "favorites", label: "Favourites", count: snis.filter((s) => s.isFavorite).length },
    { id: "blacklisted", label: "Blacklisted", count: snis.filter((s) => s.isBlacklisted).length },
    { id: "never", label: "Never tested", count: snis.filter((s) => !resultByDomain.has(s.domain)).length },
  ];

  return (
    <div className="relative flex h-full w-full overflow-hidden bg-bg">
      {/* Left filter column (desktop) */}
      <aside className="hidden w-[212px] shrink-0 flex-col border-e border-border bg-bg p-3 md:flex">
        <div className="space-y-0.5">
          {filterItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setFilterKind(item.id)}
              className={cn(
                "flex h-9 w-full items-center justify-between rounded-[6px] px-2.5 text-[13px] transition-colors",
                filterKind === item.id
                  ? "bg-raised font-medium text-text"
                  : "text-muted hover:bg-raised/60 hover:text-text"
              )}
            >
              <span>{item.label}</span>
              <bdi dir="ltr" className="font-mono text-[11px] text-muted">
                {item.count}
              </bdi>
            </button>
          ))}
        </div>

        <div className="mt-5 px-2.5 text-[11px] font-medium text-muted">
          Categories
        </div>
        <div className="mt-1.5 space-y-0.5 overflow-y-auto">
          {categories.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setFilterKind(`cat:${cat}`)}
              className={cn(
                "flex h-8 w-full items-center justify-between rounded-[6px] px-2.5 text-[12px] transition-colors",
                filterKind === `cat:${cat}`
                  ? "bg-raised font-medium text-text"
                  : "text-muted hover:bg-raised/60 hover:text-text"
              )}
            >
              <span className="truncate">{cat}</span>
              <bdi dir="ltr" className="font-mono text-[11px] text-muted">
                {snis.filter((s) => s.category === cat).length}
              </bdi>
            </button>
          ))}
        </div>
      </aside>

      {/* Main list column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Consistent Page Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-bg px-5 py-4">
          <div className="flex items-baseline gap-2.5">
            <h1 className="text-[20px] font-semibold tracking-tight text-text">
              {t("nav.library")}
            </h1>
            <bdi dir="ltr" className="font-mono text-[13px] text-muted">
              {snis.length}
            </bdi>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-full sm:w-[220px]">
              <Search
                className="pointer-events-none absolute start-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
                strokeWidth={1.5}
              />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search domains…"
                className="h-8 ps-8 text-[12px]"
              />
            </div>

            <Button
              size="sm"
              variant="outline"
              disabled={updatingDb}
              onClick={async () => {
                setUpdatingDb(true);
                try {
                  const res = await api.updateSniDatabase();
                  await onRefresh();
                  onNotify?.(`SNI list updated (+${res.added} from ${res.source})`);
                } catch (err) {
                  onNotify?.(String(err));
                } finally {
                  setUpdatingDb(false);
                }
              }}
              className="h-8 px-2.5"
            >
              <RefreshCw className={cn("h-3.5 w-3.5", updatingDb && "animate-spin")} strokeWidth={1.5} />
              <span>Update list</span>
            </Button>

            <Button
              size="sm"
              variant="outline"
              disabled={filtered.length === 0}
              onClick={() =>
                onScanDomains?.(filtered.length < snis.length ? filtered.map((s) => s.domain) : [])
              }
              className="h-8 px-2.5"
            >
              <Play className="h-3.5 w-3.5" strokeWidth={1.5} />
              <span>
                {filtered.length < snis.length ? `Scan these ${filtered.length}` : "Scan all"}
              </span>
            </Button>

            {/* Add SNIs split button */}
            <div className="relative inline-flex">
              <Button
                size="sm"
                onClick={() => setImportOpen(true)}
                className="h-8 rounded-e-none px-3"
              >
                <Plus className="h-4 w-4" strokeWidth={1.5} />
                <span>Add SNIs</span>
              </Button>
              <button
                type="button"
                onClick={() => setAddMenuOpen((o) => !o)}
                aria-label="More add options"
                className="inline-flex h-8 w-7 items-center justify-center rounded-e-[6px] border-s border-black/15 bg-accent text-[#0B0C0E] hover:brightness-95"
              >
                <ChevronDown className="h-3.5 w-3.5" strokeWidth={1.5} />
              </button>

              {addMenuOpen && (
                <div className="absolute end-0 top-full z-40 mt-1 w-[190px] rounded-[8px] border border-border bg-surface p-1">
                  <button
                    type="button"
                    onClick={() => {
                      setAddMenuOpen(false);
                      setImportOpen(true);
                    }}
                    className="flex w-full items-center gap-2 rounded-[6px] px-2.5 py-2 text-[12px] text-text hover:bg-raised"
                  >
                    <FileUp className="h-4 w-4 text-muted" strokeWidth={1.5} />
                    <span>Paste or import file</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAddMenuOpen(false);
                      setDiscoverOpen(true);
                    }}
                    className="flex w-full items-center gap-2 rounded-[6px] px-2.5 py-2 text-[12px] text-accent-text hover:bg-raised"
                  >
                    <Compass className="h-4 w-4" strokeWidth={1.5} />
                    <span>Find new SNIs</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Mobile filter chips */}
        <div className="flex gap-1.5 overflow-x-auto border-b border-border px-4 py-2 md:hidden">
          {filterItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setFilterKind(item.id)}
              className={cn(
                "h-7 shrink-0 rounded-[6px] border px-2.5 text-[12px] font-medium",
                filterKind === item.id
                  ? "border-accent bg-[color-mix(in_srgb,var(--accent)_12%,transparent)] text-accent-text"
                  : "border-border bg-surface text-muted"
              )}
            >
              {item.label}
            </button>
          ))}
        </div>

        {/* SNI rows */}
        <div className="min-h-0 flex-1 overflow-y-auto p-4 pb-20 sm:p-5">
          <div className="divide-y divide-border rounded-[8px] border border-border bg-surface">
            {filtered.map((sni) => {
              const res = resultByDomain.get(sni.domain);
              const grade = res ? getGradeInfo(res) : null;
              const checked = selectedIds.includes(sni.id);

              return (
                <div
                  key={sni.id}
                  className="flex min-h-[52px] items-center justify-between gap-3 px-3.5 py-2 transition-colors hover:bg-raised/40"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleSelect(sni.id)}
                      aria-label={`Select ${sni.domain}`}
                      className="h-4 w-4 rounded border-border accent-[var(--accent)]"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <bdi
                          dir="ltr"
                          className={cn(
                            "truncate font-mono text-[13px] font-medium",
                            sni.isBlacklisted ? "text-muted line-through" : "text-text"
                          )}
                        >
                          {sni.domain}
                        </bdi>
                        <Badge variant="muted" className="text-[11px]">
                          {sni.category}
                        </Badge>
                        <span className="hidden text-[12px] text-muted sm:inline">
                          {sni.provider}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-3">
                    {grade ? (
                      <GradeBadge grade={grade} size="sm" />
                    ) : (
                      <span className="text-[11px] text-muted">Untested</span>
                    )}

                    <span className="hidden text-[12px] text-muted lg:inline">
                      {res ? "14m ago" : "—"}
                    </span>

                    <button
                      type="button"
                      onClick={() => onToggleFlag(sni.id, !sni.isFavorite, undefined)}
                      aria-label={`Favourite ${sni.domain}`}
                      className="flex h-8 w-8 items-center justify-center rounded-[6px] text-muted hover:bg-raised hover:text-text"
                    >
                      <Star
                        className={cn(
                          "h-4 w-4",
                          sni.isFavorite && "fill-[var(--warn)] text-warn-text"
                        )}
                        strokeWidth={1.5}
                      />
                    </button>

                    <div className="relative">
                      <button
                        type="button"
                        onClick={() =>
                          setRowMenuId((prev) => (prev === sni.id ? null : sni.id))
                        }
                        aria-label={`Actions for ${sni.domain}`}
                        className="flex h-8 w-8 items-center justify-center rounded-[6px] text-muted hover:bg-raised hover:text-text"
                      >
                        <MoreHorizontal className="h-4 w-4" strokeWidth={1.5} />
                      </button>

                      {rowMenuId === sni.id && (
                        <div className="absolute end-0 top-full z-30 mt-1 w-[150px] rounded-[8px] border border-border bg-surface p-1">
                          <button
                            type="button"
                            onClick={() => {
                              setRowMenuId(null);
                              onToggleFlag(sni.id, undefined, !sni.isBlacklisted);
                              onNotify?.(
                                sni.isBlacklisted
                                  ? `Restored ${sni.domain}`
                                  : `Blacklisted ${sni.domain}`,
                                () => onToggleFlag(sni.id, undefined, sni.isBlacklisted)
                              );
                            }}
                            className="flex w-full items-center gap-2 rounded-[6px] px-2.5 py-1.5 text-[12px] text-text hover:bg-raised"
                          >
                            <Ban className="h-3.5 w-3.5 text-muted" strokeWidth={1.5} />
                            <span>{sni.isBlacklisted ? "Unblacklist" : "Blacklist"}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setRowMenuId(null);
                              onDeleteSni(sni.id);
                            }}
                            className="flex w-full items-center gap-2 rounded-[6px] px-2.5 py-1.5 text-[12px] text-fail-text hover:bg-raised"
                          >
                            <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} />
                            <span>Remove</span>
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Sticky Bulk Action Bar */}
        {selectedIds.length > 0 && (
          <div className="flex items-center justify-between gap-3 border-t border-border bg-surface px-5 py-2.5">
            <span className="text-[13px] font-medium text-text">
              <bdi dir="ltr" className="font-mono">{selectedIds.length}</bdi> selected
            </span>
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  const doms = snis
                    .filter((s) => selectedIds.includes(s.id))
                    .map((s) => s.domain);
                  if (doms.length > 0) onScanDomains?.(doms);
                }}
              >
                <Play className="h-3.5 w-3.5" strokeWidth={1.5} />
                <span>Scan selected</span>
              </Button>
              <Button size="sm" variant="outline">
                <Tag className="h-3.5 w-3.5" strokeWidth={1.5} />
                <span>Add tag</span>
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  const doms = snis
                    .filter((s) => selectedIds.includes(s.id))
                    .map((s) => s.domain)
                    .join("\n");
                  navigator.clipboard?.writeText(doms).catch(() => {});
                  onNotify?.(`Copied ${selectedIds.length} domains`);
                }}
              >
                <Download className="h-3.5 w-3.5" strokeWidth={1.5} />
                <span>Export</span>
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setSelectedIds([])}
              >
                Clear
              </Button>
            </div>
          </div>
        )}
      </div>

      {/* Full-height "Find new SNIs" (Discover) Side Sheet */}
      {discoverOpen && (
        <aside className="flex h-full w-full shrink-0 flex-col border-s border-border bg-surface sm:w-[440px]">
          <div className="flex items-center justify-between border-b border-border px-5 py-4">
            <div className="flex items-center gap-2">
              <Compass className="h-4 w-4 text-accent-text" strokeWidth={1.5} />
              <h2 className="text-[16px] font-semibold text-text">Find new SNIs</h2>
            </div>
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setDiscoverOpen(false)}
              className="h-8 w-8"
            >
              <X className="h-4 w-4" strokeWidth={1.5} />
            </Button>
          </div>

          <div className="flex-1 space-y-4 overflow-y-auto p-5">
            <div className="flex items-start gap-2.5 rounded-[8px] border border-[color-mix(in_srgb,var(--warn)_40%,transparent)] bg-[color-mix(in_srgb,var(--warn)_10%,transparent)] p-3 text-[12px] text-warn-text">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.5} />
              <span>
                Runs on your foreign VPS with rate limiting (max 20 req/s). Scan only ranges allowed by your host.
              </span>
            </div>

            <div className="space-y-3">
              <div className="space-y-1">
                <label className="text-[12px] text-muted">Foreign server</label>
                <select
                  dir="ltr"
                  value={activeDiscoverServerId}
                  onChange={(e) => setDiscoverServerId(e.target.value)}
                  disabled={foreignServers.length === 0 || discoverRunning}
                  className="h-9 w-full rounded-[6px] border border-border bg-bg px-2.5 font-mono text-[13px] text-text"
                >
                  {foreignServers.length === 0 && (
                    <option value="">No foreign server added yet</option>
                  )}
                  {foreignServers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.host})
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex gap-2">
                <Input
                  dir="ltr"
                  value={discoverCidr}
                  onChange={(e) => setDiscoverCidr(e.target.value)}
                  placeholder="e.g. 203.0.113.0/24"
                  className="h-9 font-mono text-[13px]"
                />
                <Button
                  className="h-9 shrink-0 px-4"
                  disabled={discoverRunning || !discoverCidr.trim() || !activeDiscoverServerId}
                  onClick={async () => {
                    setDiscoverRunning(true);
                    setDiscoveredItems([]);
                    let unlisten: (() => void) | null = null;
                    try {
                      unlisten = await api.listenDiscoverEvents((ev) => {
                        if (ev.eventType === "discover" && ev.result) {
                          const r = ev.result;
                          setDiscoveredItems((prev) => [
                            ...prev,
                            ...r.domains.map((domain) => ({
                              ip: r.ip,
                              domain,
                              tls: `${r.tlsVersion} · ${r.alpn}`,
                              ms: Math.round(r.latencyMs),
                            })),
                          ]);
                        } else if (ev.eventType === "error" && ev.message) {
                          onNotify?.(ev.message);
                        } else if (ev.eventType === "done") {
                          setDiscoverRunning(false);
                          unlisten?.();
                        }
                      });
                      await api.startDiscover({
                        cidr: discoverCidr.trim(),
                        serverId: activeDiscoverServerId,
                      });
                    } catch (err) {
                      setDiscoverRunning(false);
                      unlisten?.();
                      onNotify?.(String(err));
                    }
                  }}
                >
                  {discoverRunning ? "Scanning…" : "Scan"}
                </Button>
              </div>
            </div>

            <div className="divide-y divide-border rounded-[8px] border border-border bg-bg">
              {discoveredItems.length === 0 && (
                <div className="px-3 py-6 text-center text-[12px] text-muted">
                  {discoverRunning
                    ? "Probing subnet neighbors…"
                    : "Enter a CIDR subnet and click Scan to discover TLS 1.3 + h2 neighbors."}
                </div>
              )}
              {discoveredItems.map((item) => {
                const added = addedDiscovered.includes(item.domain);
                return (
                  <div
                    key={item.domain}
                    className="flex items-center justify-between gap-2 px-3 py-2.5"
                  >
                    <div className="min-w-0">
                      <bdi dir="ltr" className="block truncate font-mono text-[13px] text-text">
                        {item.domain}
                      </bdi>
                      <bdi dir="ltr" className="font-mono text-[11px] text-muted">
                        {item.ip} · {item.tls} · {item.ms} ms
                      </bdi>
                    </div>
                    <Button
                      size="sm"
                      variant={added ? "outline" : "secondary"}
                      disabled={added}
                      onClick={() => {
                        setAddedDiscovered((prev) => [...prev, item.domain]);
                        onAddSni({
                          domain: item.domain,
                          category: "Discovered",
                          provider: "Neighbour",
                          source: "discover",
                        });
                      }}
                    >
                      {added ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-ok-text" strokeWidth={2} />
                          <span>Added</span>
                        </>
                      ) : (
                        <>
                          <Plus className="h-3.5 w-3.5" strokeWidth={1.5} />
                          <span>Add</span>
                        </>
                      )}
                    </Button>
                  </div>
                );
              })}
            </div>
          </div>
        </aside>
      )}

      {/* Import TXT/CSV/JSON Drag-and-Drop Modal */}
      {importOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setImportOpen(false);
          }}
        >
          <div className="w-full max-w-[480px] rounded-[8px] border border-border bg-surface">
            <div className="flex items-center justify-between border-b border-border px-5 py-4">
              <h2 className="text-[15px] font-semibold text-text">Import SNIs</h2>
              <button
                type="button"
                onClick={() => setImportOpen(false)}
                className="text-muted hover:text-text"
              >
                <X className="h-4 w-4" strokeWidth={1.5} />
              </button>
            </div>
            <div className="space-y-4 p-5">
              <div className="rounded-[8px] border border-dashed border-border bg-bg p-4 text-center">
                <FileUp className="mx-auto h-5 w-5 text-muted" strokeWidth={1.5} />
                <div className="mt-1.5 text-[13px] text-text">
                  Drop TXT, CSV, or JSON — or paste domains below
                </div>
              </div>
              <textarea
                dir="ltr"
                rows={4}
                value={pasteText}
                onChange={(e) => setPasteText(e.target.value)}
                placeholder={"www.hetzner.com\nupdates.cdn-apple.com"}
                className="w-full rounded-[6px] border border-border bg-bg p-3 font-mono text-[12px] text-text placeholder:text-muted/55 focus:border-accent focus:outline-none"
              />
              {parsedImport.length > 0 && (
                <div className="max-h-32 space-y-1 overflow-y-auto rounded-[6px] border border-border bg-bg p-2.5 text-[12px]">
                  {parsedImport.map((p) => (
                    <div key={p.domain} className="flex items-center justify-between">
                      <bdi dir="ltr" className="font-mono text-text">
                        {p.domain}
                      </bdi>
                      <Badge variant={p.duplicate ? "warn" : "ok"}>
                        {p.duplicate ? "Duplicate" : "New"}
                      </Badge>
                    </div>
                  ))}
                </div>
              )}
              <div className="flex justify-end gap-2">
                <Button variant="outline" onClick={() => setImportOpen(false)}>
                  Cancel
                </Button>
                <Button
                  disabled={parsedImport.filter((x) => !x.duplicate).length === 0}
                  onClick={handleConfirmImport}
                >
                  Add {parsedImport.filter((x) => !x.duplicate).length} SNIs
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
