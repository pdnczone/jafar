import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ExternalLink, Link2, Plus, RefreshCw, Undo2 } from "lucide-react";
import { ServerDialog } from "@/components/jafar/ServerDialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import * as hashem from "@/lib/hashem";
import type { HashemChange, HashemFleet, HashemServer, HashemTunnel } from "@/lib/hashem";
import { passedWall } from "@/lib/reality";
import type { ScanResult, Server } from "@/lib/types";
import { cn } from "@/lib/utils";

interface HashemPageProps {
  conn: hashem.HashemConnection | null;
  fleet: HashemFleet | null;
  /** Why the last refresh failed. */
  fleetError: string | null;
  /** Jafar's own servers, the ones it scans from. */
  servers: Server[];
  /** Best first; the ones that passed are suggested. */
  results: ScanResult[];
  onRefresh: () => Promise<void>;
  onConnect: () => void;
  onDisconnect: () => Promise<void>;
  onServerAdded: () => Promise<void>;
  onNotify: (text: string) => void;
}

type Pending = { tunnel: HashemTunnel; to: string; undo?: HashemChange };

export function HashemPage({
  conn, fleet, fleetError, servers, results, onRefresh, onConnect, onDisconnect, onServerAdded, onNotify,
}: HashemPageProps) {
  const { t, i18n } = useTranslation();
  const [sni, setSni] = useState("");
  const [changes, setChanges] = useState(hashem.listChanges);
  const [pending, setPending] = useState<Pending | null>(null);
  const [bundle, setBundle] = useState<string | null>(null);
  const [step, setStep] = useState<hashem.ChangeStep | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState<HashemServer | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const busy = step !== null;

  const dialogOpen = pending !== null || bundle !== null;
  useEffect(() => {
    if (dialogOpen) dialogRef.current?.showModal();
    else dialogRef.current?.close();
  }, [dialogOpen]);

  // Closing in the middle of a change would leave the two servers different.
  useEffect(() => {
    if (!busy) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy]);

  const explain = (raw: string) => {
    const code = raw.match(/^[A-Z][A-Z0-9_-]+/)?.[0];
    return (code && t(`hashem.error.${code}`, { defaultValue: "" })) || raw;
  };

  const refresh = async () => {
    setRefreshing(true);
    setError(null);
    await onRefresh();
    setRefreshing(false);
  };

  const confirm = async () => {
    if (!pending) return;
    setError(null);
    setStep("check");
    try {
      const { tunnel, to, undo } = pending;
      const res = undo ? await hashem.undoChange(tunnel, undo, setStep) : await hashem.changeSni(tunnel, to, setStep);
      if (res.outcome === "done") onNotify(t("hashem.done", { sni: hashem.cleanSni(to) }));
      if (res.outcome === "rolled_back") setError([t("hashem.rolledBack"), res.reason].filter(Boolean).join(" "));
      if (res.outcome === "needs_import") setBundle(res.bundle ?? null);
    } catch (e) {
      setError(explain(hashem.errorText(e)));
    } finally {
      setPending(null);
      setStep(null);
      setChanges(hashem.listChanges());
      void onRefresh();
    }
  };

  if (!conn || conn.status !== "connected") {
    const ended = conn?.status === "disconnected";
    return (
      <div className="mx-auto max-w-[1000px] p-5">
        <EmptyState
          icon={<Link2 className="h-4 w-4" strokeWidth={1.5} />}
          title={t(ended ? "hashem.sessionEnded" : "hashem.notConnected")}
          description={t("hashem.notConnectedHint")}
          action={<Button onClick={onConnect}>{t(ended ? "hashem.reconnect" : "hashem.connect")}</Button>}
        />
      </div>
    );
  }

  const tunnels = fleet?.tunnels ?? [];
  const suggestions = [...new Set(results.filter((r) => r.eligible && passedWall(r) !== false).map((r) => r.domain))].slice(0, 50);
  const wanted = hashem.cleanSni(sni);
  const shownError = error ?? (fleetError ? [explain(fleetError), fleet && t("hashem.unreachable")].filter(Boolean).join(" ") : null) ?? fleet?.errors[0] ?? null;
  const date = (ms: number) => new Date(ms).toLocaleString(i18n.language === "fa" ? "fa-IR" : undefined);
  const list = "divide-y divide-border rounded-[8px] border border-border bg-surface";
  const row = "flex flex-wrap items-center gap-x-4 gap-y-2 px-3.5 py-2.5";

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-[1000px] space-y-6 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-[20px] font-semibold tracking-tight text-text">{t("nav.hashem")}</h1>
            <bdi dir="ltr" className="mt-0.5 block truncate text-[12px] text-muted rtl:text-right">
              {[new URL(conn.panelUrl).host, fleet?.version].filter(Boolean).join(" · ")}
            </bdi>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" asChild>
              <a href={conn.panelUrl + "/"} target="_blank" rel="noreferrer">
                <ExternalLink strokeWidth={1.5} />
                {t("hashem.openPanel")}
              </a>
            </Button>
            <Button variant="outline" onClick={refresh} disabled={refreshing || busy}>
              <RefreshCw className={cn(refreshing && "animate-spin")} strokeWidth={1.5} />
              {t("hashem.refresh")}
            </Button>
            <Button variant="outline" onClick={onDisconnect} disabled={busy}>{t("hashem.disconnect")}</Button>
          </div>
        </div>

        {shownError && (
          <div role="alert" className="rounded-[8px] border border-[color-mix(in_srgb,var(--fail)_40%,transparent)] px-3.5 py-2.5 text-[13px] text-fail-text">
            <bdi>{shownError}</bdi>
          </div>
        )}

        {fleet && <section className="space-y-3">
          <h2 className="text-[15px] font-semibold text-text">{t("hashem.tunnels")}</h2>
          {tunnels.length === 0 ? (
            <p className="text-[13px] text-muted">{t("hashem.noTunnels")}</p>
          ) : (
            <>
              <label className="block max-w-[420px] space-y-1.5 text-[12px] text-muted">
                {t("hashem.newSni")}
                <Input dir="ltr" list="hashem-sni-suggestions" value={sni} onChange={(e) => setSni(e.target.value)} placeholder="www.example.com" className="font-mono" />
              </label>
              <datalist id="hashem-sni-suggestions">
                {suggestions.map((d) => <option key={d} value={d} />)}
              </datalist>
              <ul className={list}>
                {tunnels.map((x) => (
                  <li key={x.uuid} className={row}>
                    <div className="min-w-0 flex-1 basis-[220px]">
                      <div className="flex items-center gap-2 text-[13px] font-medium text-text">
                        <bdi className="truncate">{x.name}</bdi>
                        <Badge variant={x.state === "up" ? "ok" : x.state === "down" ? "fail" : "muted"}>
                          {t(`hashem.state.${x.state}`, { defaultValue: x.state })}
                        </Badge>
                      </div>
                      <div className="mt-0.5 truncate text-[12px] text-muted">
                        <bdi>{x.iran.name}</bdi> ↔ <bdi>{x.foreign.name}</bdi> · {t(`hashem.${x.mode}`)}
                      </div>
                    </div>
                    <bdi dir="ltr" className="min-w-0 truncate font-mono text-[13px] text-text">{x.sni}</bdi>
                    {x.iranLink === null ? (
                      <span className="text-[12px] text-muted">{t("hashem.needsIran")}</span>
                    ) : (
                      <Button size="sm" variant="outline" disabled={busy || !wanted || wanted === x.sni || x.state === "off"} onClick={() => setPending({ tunnel: x, to: wanted })}>
                        {t("hashem.change")}
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>}

        {changes.length > 0 && (
          <section className="space-y-3">
            <h2 className="text-[15px] font-semibold text-text">{t("hashem.changes")}</h2>
            <ul className={list}>
              {[...changes].reverse().map((c) => {
                const tunnel = tunnels.find((x) => x.uuid === c.uuid && x.sni === c.newSni && x.iranLink !== null);
                return (
                  <li key={c.id} className={cn(row, "text-[13px]")}>
                    <div className="min-w-0 flex-1 basis-[220px]">
                      <bdi className="font-medium text-text">{c.name}</bdi>
                      <div className="text-[12px] text-muted">{date(c.at)}</div>
                    </div>
                    <bdi dir="ltr" className="font-mono text-[12px] text-muted">
                      {c.oldSni} → <span className="text-text">{c.newSni}</span>
                    </bdi>
                    {tunnel ? (
                      <Button size="sm" variant="outline" disabled={busy} onClick={() => setPending({ tunnel, to: c.oldSni, undo: c })}>
                        <Undo2 strokeWidth={1.5} />
                        {t("hashem.undo")}
                      </Button>
                    ) : (
                      fleet && <span className="text-[12px] text-muted">{t("hashem.changedSince")}</span>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        {fleet && (
          <section className="space-y-3">
            <h2 className="text-[15px] font-semibold text-text">{t("hashem.servers")}</h2>
            <ul className={list}>
              {fleet.servers.map((s) => (
                <li key={s.id} className={row}>
                  <div className="min-w-0 flex-1 basis-[220px]">
                    <bdi className="text-[13px] font-medium text-text">{s.name}</bdi>
                    <bdi dir="ltr" className="block truncate font-mono text-[12px] text-muted rtl:text-right">{s.ip}</bdi>
                  </div>
                  {s.side && <Badge variant="muted">{t(`hashem.${s.side}`)}</Badge>}
                  {!s.online && <Badge variant="fail">{t("hashem.offline")}</Badge>}
                  {servers.some((own) => own.host === s.ip) ? (
                    <span className="text-[12px] text-muted">{t("hashem.added")}</span>
                  ) : (
                    s.ip && (
                      <Button size="sm" variant="outline" onClick={() => setAdding(s)}>
                        <Plus strokeWidth={1.5} />
                        {t("hashem.addServer")}
                      </Button>
                    )
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>

      <ServerDialog
        open={adding !== null}
        mode="add"
        initialRole={adding?.side === "iran" ? "iran" : "foreign"}
        prefill={adding ? { name: adding.name, host: adding.ip } : undefined}
        onClose={() => setAdding(null)}
        onSaved={async () => {
          setAdding(null);
          await onServerAdded();
        }}
      />

      <dialog
        ref={dialogRef}
        aria-labelledby="hashem-confirm-title"
        onCancel={(e) => {
          if (busy) e.preventDefault();
        }}
        onClose={() => {
          setPending(null);
          setBundle(null);
        }}
        className="m-auto w-[min(460px,calc(100vw-32px))] rounded-[8px] border border-border bg-surface p-5 text-text backdrop:bg-black/55"
      >
        {bundle !== null ? (
          <div className="space-y-4">
            <h2 id="hashem-confirm-title" className="text-[15px] font-semibold">{t("hashem.bundleTitle")}</h2>
            <p className="text-[13px] text-warn-text">{t("hashem.bundleHint")}</p>
            <textarea readOnly dir="ltr" value={bundle} onFocus={(e) => e.target.select()} className="h-28 w-full resize-none rounded-[6px] border border-border bg-bg p-3 font-mono text-[12px]" />
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setBundle(null)}>{t("hashem.close")}</Button>
              <Button onClick={() => navigator.clipboard.writeText(bundle).then(() => onNotify(t("hashem.copied")))}>
                {t("hashem.copy")}
              </Button>
            </div>
          </div>
        ) : (
          pending && (
            <div className="space-y-4">
              <h2 id="hashem-confirm-title" className="text-[15px] font-semibold">
                {t(pending.undo ? "hashem.confirmUndo" : "hashem.confirm", { name: pending.tunnel.name })}
              </h2>
              <div dir="ltr" className="rounded-[6px] border border-border bg-bg p-3 font-mono text-[13px]">
                <div className="break-all text-fail-text">- {pending.tunnel.sni}</div>
                <div className="break-all text-ok-text">+ {pending.to}</div>
              </div>
              <p aria-live="polite" className={cn("text-[13px]", !busy && !pending.tunnel.foreignManaged ? "text-warn-text" : "text-muted")}>
                {t(busy ? `hashem.step.${step}` : pending.tunnel.foreignManaged ? "hashem.bothEnds" : "hashem.manualWarn")}
              </p>
              <div className="flex justify-end gap-2">
                <Button variant="outline" disabled={busy} onClick={() => setPending(null)}>{t("common.cancel")}</Button>
                <Button disabled={busy} onClick={confirm}>
                  {busy && <RefreshCw className="animate-spin" strokeWidth={1.5} />}
                  {t(pending.undo ? "hashem.undo" : "hashem.change")}
                </Button>
              </div>
            </div>
          )
        )}
      </dialog>
    </div>
  );
}
