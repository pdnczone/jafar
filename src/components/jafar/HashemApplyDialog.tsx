import { AlertTriangle, Check, ShieldAlert, ShieldCheck, Users, X } from "lucide-react";
import { Button } from "@/components/ui/button";

export interface HashemApplyDialogProps {
  open: boolean;
  mode: "confirm" | "blocked" | "applied";
  tunnelName: string;
  oldSni: string;
  newSni: string;
  affectedCustomers: number;
  blockReason?: string;
  onConfirm?: () => void;
  onClose: () => void;
}

export function HashemApplyDialog({
  open,
  mode,
  tunnelName,
  oldSni,
  newSni,
  affectedCustomers,
  blockReason,
  onConfirm,
  onClose,
}: HashemApplyDialogProps) {
  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="hashem-apply-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-[2px]"
    >
      <div className="w-full max-w-[480px] rounded-[8px] border border-border bg-surface shadow-2xl">
        <div className="flex items-center justify-between border-b border-border px-5 py-4">
          <div className="flex items-center gap-2.5">
            {mode === "blocked" ? (
              <ShieldAlert className="h-5 w-5 text-fail-text" strokeWidth={1.75} />
            ) : (
              <ShieldCheck className="h-5 w-5 text-accent-text" strokeWidth={1.75} />
            )}
            <h2 id="hashem-apply-title" className="text-[15px] font-semibold text-text">
              {mode === "blocked"
                ? "Apply blocked by foreign-side check"
                : mode === "applied"
                  ? "SNI applied to Xray tunnel"
                  : `Apply SNI to ${tunnelName}`}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-8 w-8 items-center justify-center rounded-[6px] text-muted hover:bg-raised hover:text-text"
          >
            <X className="h-4 w-4" strokeWidth={1.5} />
          </button>
        </div>

        <div className="space-y-4 p-5">
          {/* Diff card */}
          <div className="rounded-[8px] border border-border bg-bg p-3.5">
            <div className="text-[11px] font-medium uppercase tracking-wider text-muted">
              REALITY SNI &amp; target diff ({tunnelName})
            </div>
            <div className="mt-2 flex items-center gap-2 font-mono text-[13px]" dir="ltr">
              <span className="rounded bg-raised px-2 py-0.5 text-muted line-through">
                {oldSni}
              </span>
              <span className="text-muted">→</span>
              <span className="rounded bg-[color-mix(in_srgb,var(--ok)_16%,transparent)] px-2 py-0.5 font-semibold text-ok-text">
                {newSni}
              </span>
            </div>
            <div className="mt-2.5 flex flex-wrap gap-1.5 font-mono text-[11px] text-muted" dir="ltr">
              <span className="rounded border border-border px-1.5 py-0.5">target: {newSni}:443</span>
              <span className="rounded border border-border px-1.5 py-0.5">serverNames</span>
              <span className="rounded border border-border px-1.5 py-0.5">serverName</span>
            </div>
          </div>

          {mode === "blocked" && (
            <div className="rounded-[8px] border border-[color-mix(in_srgb,var(--fail)_45%,transparent)] bg-[color-mix(in_srgb,var(--fail)_10%,transparent)] p-3.5">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-fail-text" strokeWidth={1.75} />
                <div className="space-y-1 text-[13px]">
                  <div className="font-semibold text-fail-text">
                    Foreign server pre-check failed (E-JAFAR-08)
                  </div>
                  <div className="text-text">
                    {blockReason ??
                      "Foreign server (Hetzner-FSN1-02) could not validate TLS 1.3 + X25519 + h2: certificate hostname mismatch."}
                  </div>
                </div>
              </div>
            </div>
          )}

          {mode === "confirm" && (
            <div className="space-y-2.5 text-[13px]">
              <div className="flex items-center gap-2 text-ok-text">
                <Check className="h-4 w-4 shrink-0" strokeWidth={2} />
                <span>Foreign server check passed (TLS 1.3 · X25519 · h2 · valid cert)</span>
              </div>
              {affectedCustomers > 0 && (
                <div className="flex items-center gap-2 rounded-[6px] border border-[color-mix(in_srgb,var(--warn)_40%,transparent)] bg-[color-mix(in_srgb,var(--warn)_10%,transparent)] px-3 py-2 text-warn-text">
                  <Users className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                  <span>
                    <bdi dir="ltr" className="font-mono font-semibold">{affectedCustomers}</bdi>{" "}
                    sold customers currently use this tunnel.
                  </span>
                </div>
              )}
              <div className="text-[12px] text-muted">
                Updates both ends together, logs <code className="font-mono">via_jafar</code>, and rolls back automatically if the tunnel does not come up within 45s.
              </div>
            </div>
          )}

          {mode === "applied" && (
            <div className="flex items-center gap-2 rounded-[8px] border border-[color-mix(in_srgb,var(--ok)_40%,transparent)] bg-[color-mix(in_srgb,var(--ok)_12%,transparent)] px-3.5 py-3 text-[13px] font-medium text-ok-text">
              <Check className="h-4 w-4 shrink-0" strokeWidth={2} />
              <span>Both ends updated · tunnel healthy (14 ms) · audit: via_jafar</span>
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-border px-5 py-3.5">
          <Button variant="ghost" onClick={onClose}>
            {mode === "applied" ? "Done" : "Cancel"}
          </Button>
          {mode === "confirm" && (
            <Button onClick={onConfirm} className="bg-accent text-accent-fg hover:bg-accent/90">
              Confirm &amp; Apply
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
