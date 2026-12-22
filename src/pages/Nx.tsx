import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Network, RefreshCw, Undo2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { nx, type NxChange, type NxDiff, type NxSide, type NxTarget, type NxTopology } from "@/lib/nx";
import { passedWall } from "@/lib/reality";
import type { ScanResult } from "@/lib/types";
import { cn } from "@/lib/utils";

interface NxPageProps {
  data: NxTopology;
  onChange: (data: NxTopology) => void;
  /** Best first; the ones that passed are suggested. */
  results: ScanResult[];
  /** An SNI picked on another page. */
  initialSni?: string;
  onNotify: (text: string) => void;
}

type Pending = { target: NxTarget; diff: NxDiff } | { undo: NxChange };

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function NxPage({ data, onChange, results, initialSni = "", onNotify }: NxPageProps) {
  const { t, i18n } = useTranslation();
  const [sni, setSni] = useState(initialSni);
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    if (pending) dialogRef.current?.showModal();
    else dialogRef.current?.close();
  }, [pending]);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const refresh = () => run(async () => onChange(await nx.refresh()));

  const preview = (target: NxTarget) =>
    run(async () => {
      const { diff } = await nx.apply(target, sni, true);
      setPending({ target, diff });
    });

  const confirm = () =>
    run(async () => {
      if (!pending) return;
      try {
        if ("undo" in pending) {
          const { restored_sni } = await nx.undo(pending.undo.id);
          onNotify(t("nx.undone", { sni: restored_sni }));
        } else {
          await nx.apply(pending.target, pending.diff.new_sni, false);
          onNotify(t("nx.applied", { sni: pending.diff.new_sni }));
        }
      } finally {
        setPending(null);
        // Whatever happened, show what NX has now.
        onChange(await nx.refresh().catch(() => nx.topology()));
      }
    });

  const targetName = (x: { kind: NxTarget["kind"]; name: string; profile: number }) =>
    x.kind === "tunnel" ? t("nx.tunnelProfile", { name: x.name, n: x.profile + 1 }) : x.name;

  const suggestions = [...new Set(results.filter((r) => r.eligible && passedWall(r) !== false).map((r) => r.domain))].slice(0, 50);
  const shownError = error ?? (data.registered && data.error ? data.error : null);
  const date = (ms: number) => new Date(ms).toLocaleString(i18n.language === "fa" ? "fa-IR" : undefined);

  const change: { name: string; from: string; to: string; users: boolean } | null = !pending
    ? null
    : "undo" in pending
      ? {
          name: targetName({ ...pending.undo, kind: pending.undo.target_kind }),
          from: pending.undo.new_sni,
          to: pending.undo.old_sni,
          users: pending.undo.users_must_refresh,
        }
      : {
          name: targetName(pending.target),
          from: pending.diff.old_sni,
          to: pending.diff.new_sni,
          users: pending.diff.users_must_refresh,
        };

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-[1000px] space-y-6 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-[20px] font-semibold tracking-tight text-text">{t("nav.nx")}</h1>
            {data.synced_at && (
              <p className="mt-0.5 text-[12px] text-muted">
                {t("nx.syncedAt", { time: date(Date.parse(data.synced_at)) })}
              </p>
            )}
          </div>
          <Button variant="outline" onClick={refresh} disabled={busy || !data.registered}>
            <RefreshCw className={cn(busy && "animate-spin")} strokeWidth={1.5} />
            {t("nx.refresh")}
          </Button>
        </div>

        {shownError && (
          <div role="alert" className="rounded-[8px] border border-[color-mix(in_srgb,var(--fail)_40%,transparent)] px-3.5 py-2.5 text-[13px] text-fail-text">
            <bdi>{shownError}</bdi>
          </div>
        )}

        {!data.registered ? (
          <EmptyState
            icon={<Network className="h-4 w-4" strokeWidth={1.5} />}
            title={t("nx.notRegistered")}
            description={t("nx.notRegisteredHint")}
          />
        ) : (
          <>
            <section className="space-y-3">
              <h2 className="text-[15px] font-semibold text-text">{t("nx.targets")}</h2>
              <label className="block max-w-[420px] space-y-1.5 text-[12px] text-muted">
                {t("nx.newSni")}
                <Input
                  dir="ltr"
                  list="nx-sni-suggestions"
                  value={sni}
                  onChange={(e) => setSni(e.target.value)}
                  placeholder="www.example.com"
                  className="font-mono"
                />
              </label>
              <datalist id="nx-sni-suggestions">
                {suggestions.map((d) => (
                  <option key={d} value={d} />
                ))}
              </datalist>

              {data.targets.length === 0 ? (
                <p className="text-[13px] text-muted">{t("nx.noTargets")}</p>
              ) : (
                <ul className="divide-y divide-border rounded-[8px] border border-border bg-surface">
                  {data.targets.map((x) => (
                    <li key={`${x.kind}:${x.id}:${x.profile}`} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-3.5 py-2.5">
                      <div className="min-w-0 flex-1 basis-[220px]">
                        <div className="flex items-center gap-2 text-[13px] font-medium text-text">
                          <span className="truncate">{targetName(x)}</span>
                          <Badge variant="muted">{x.kind === "tunnel" ? t("nx.tunnel") : t("nx.inbound")}</Badge>
                        </div>
                        <bdi dir="ltr" className="mt-0.5 block truncate text-[12px] text-muted rtl:text-right">
                          {[x.detail, x.port && `:${x.port}`, x.nodes.join(" ↔ ")].filter(Boolean).join(" · ")}
                        </bdi>
                      </div>
                      <bdi dir="ltr" className="min-w-0 truncate font-mono text-[13px] text-text">{x.sni}</bdi>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy || !sni.trim() || sni.trim().toLowerCase() === x.sni}
                        onClick={() => preview(x)}
                      >
                        {t("nx.change")}
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {data.changes.length > 0 && (
              <section className="space-y-3">
                <h2 className="text-[15px] font-semibold text-text">{t("nx.changes")}</h2>
                <ul className="divide-y divide-border rounded-[8px] border border-border bg-surface">
                  {[...data.changes].reverse().map((c) => (
                    <li key={c.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-3.5 py-2.5 text-[13px]">
                      <div className="min-w-0 flex-1 basis-[220px]">
                        <span className="font-medium text-text">{targetName({ ...c, kind: c.target_kind })}</span>
                        <div className="text-[12px] text-muted">{date(c.created_at * 1000)}</div>
                      </div>
                      <bdi dir="ltr" className="font-mono text-[12px] text-muted">
                        {c.old_sni} → <span className="text-text">{c.new_sni}</span>
                      </bdi>
                      <Button size="sm" variant="outline" disabled={busy} onClick={() => setPending({ undo: c })}>
                        <Undo2 strokeWidth={1.5} />
                        {t("nx.undo")}
                      </Button>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <section className="space-y-3">
              <h2 className="text-[15px] font-semibold text-text">{t("nx.nodes")}</h2>
              <ul className="divide-y divide-border rounded-[8px] border border-border bg-surface">
                {data.nodes.map((n) => (
                  <li key={n.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-3.5 py-2.5">
                    <div className="min-w-0 flex-1 basis-[220px]">
                      <bdi className="text-[13px] font-medium text-text">{n.name}</bdi>
                      <bdi dir="ltr" className="block truncate font-mono text-[12px] text-muted rtl:text-right">
                        {[n.address, n.country].filter(Boolean).join(" · ")}
                      </bdi>
                    </div>
                    <Badge variant={n.status === "connected" ? "ok" : "muted"}>
                      {t(`nx.status.${n.status}`, { defaultValue: n.status })}
                    </Badge>
                    {n.needs_confirmation && <Badge variant="warn">{t("nx.checkSide")}</Badge>}
                    <select
                      aria-label={t("nx.side", { name: n.name })}
                      value={n.pinned ? n.side : ""}
                      disabled={busy}
                      onChange={(e) => {
                        const side = e.target.value as NxSide | "";
                        void run(async () => onChange(await nx.setSide(n.id, side)));
                      }}
                      className="h-8 rounded-[6px] border border-border bg-surface px-2 text-[12px] text-text"
                    >
                      <option value="">
                        {n.pinned ? t("nx.auto") : t("nx.autoIs", { side: t(`nx.${n.side}`) })}
                      </option>
                      <option value="iran">{t("nx.iran")}</option>
                      <option value="abroad">{t("nx.abroad")}</option>
                    </select>
                  </li>
                ))}
              </ul>
            </section>
          </>
        )}
      </div>

      <dialog
        ref={dialogRef}
        aria-labelledby="nx-confirm-title"
        onCancel={(e) => {
          if (busy) e.preventDefault();
        }}
        onClose={() => setPending(null)}
        className="m-auto w-[min(440px,calc(100vw-32px))] rounded-[8px] border border-border bg-surface p-5 text-text backdrop:bg-black/55"
      >
        {change && (
          <div className="space-y-4">
            <h2 id="nx-confirm-title" className="text-[15px] font-semibold">
              {t(pending && "undo" in pending ? "nx.confirmUndo" : "nx.confirmApply", { name: change.name })}
            </h2>
            <div dir="ltr" className="rounded-[6px] border border-border bg-bg p-3 font-mono text-[13px]">
              <div className="break-all text-fail-text">- {change.from}</div>
              <div className="break-all text-ok-text">+ {change.to}</div>
            </div>
            <p className={cn("text-[13px]", change.users ? "text-warn-text" : "text-muted")}>
              {t(change.users ? "nx.usersMustRefresh" : "nx.tunnelRebuilds")}
            </p>
            <div className="flex justify-end gap-2">
              <Button variant="outline" disabled={busy} onClick={() => setPending(null)}>
                {t("common.cancel")}
              </Button>
              <Button disabled={busy} onClick={confirm}>
                {t(pending && "undo" in pending ? "nx.undo" : "nx.change")}
              </Button>
            </div>
          </div>
        )}
      </dialog>
    </div>
  );
}
