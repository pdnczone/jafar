import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { motion } from "framer-motion";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  Eye,
  EyeOff,
  FolderOpen,
  KeyRound,
  Loader2,
  Server as ServerIcon,
  ShieldAlert,
  ShieldCheck,
  X,
} from "lucide-react";
import type { Server, ServerInput, ServerRole } from "@/lib/types";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export type ServerDialogStep =
  | "form"
  | "connecting"
  | "tofu"
  | "host_key_changed"
  | "error";

export interface ServerDialogProps {
  mode?: "add" | "edit" | "enable_testing";
  initialRole?: ServerRole;
  existingServer?: Server | null;
  forcedDemoState?: "empty" | "filled" | "connecting" | "tofu" | "error" | null;
  onClose: () => void;
  onSubmit: (input: ServerInput) => Promise<void>;
}

const DETECTED_KEYS = [
  "~/.ssh/id_ed25519",
  "~/.ssh/id_rsa",
  "~/.ssh/hetzner_key",
];

const CONNECT_STEPS = [
  "Reaching host",
  "Checking host key",
  "Signing in",
  "Installing agent",
] as const;

function groupFingerprint(fp: string): string {
  const clean = fp.replace(/^SHA256:/, "");
  const chunks = clean.match(/.{1,4}/g) ?? [clean];
  return `SHA256: ${chunks.join(" ")}`;
}

export function ServerDialog({
  mode = "add",
  initialRole = "iran",
  existingServer = null,
  forcedDemoState = null,
  onClose,
  onSubmit,
}: ServerDialogProps) {
  const { t } = useTranslation();
  const hostInputRef = useRef<HTMLInputElement>(null);

  const [role, setRole] = useState<ServerRole>(existingServer?.role ?? initialRole);
  const [name, setName] = useState(
    existingServer?.name ??
      (forcedDemoState && forcedDemoState !== "empty" ? "Tehran-Shatel-01" : "")
  );
  const [host, setHost] = useState(
    existingServer?.host ??
      (forcedDemoState && forcedDemoState !== "empty" ? "185.141.104.22" : "")
  );
  const [port, setPort] = useState(String(existingServer?.port ?? 22));
  const [username, setUsername] = useState(existingServer?.username ?? "root");
  const [authType, setAuthType] = useState<"key" | "password">(
    existingServer?.authType ?? "key"
  );
  const [keyPath, setKeyPath] = useState(
    existingServer?.keyPath ?? DETECTED_KEYS[0]
  );
  const [keyEncrypted, setKeyEncrypted] = useState(false);
  const [passphrase, setPassphrase] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  const [step, setStep] = useState<ServerDialogStep>(() => {
    if (forcedDemoState === "connecting") return "connecting";
    if (forcedDemoState === "tofu") return "tofu";
    if (forcedDemoState === "error") return "error";
    return "form";
  });
  const [activeConnectIdx, setActiveConnectIdx] = useState(
    forcedDemoState === "connecting" ? 2 : forcedDemoState === "error" ? 0 : 0
  );
  const [errorReason, setErrorReason] = useState(
    forcedDemoState === "error" ? "Port 22 closed" : ""
  );
  const [confirmChangedTwice, setConfirmChangedTwice] = useState(false);

  const demoFingerprint = "SHA256:8kP9vQ2mR5tN7xL4cF1bW3zY6hJ0dE9aU2sK4vM1nP8";
  const oldFingerprint = "SHA256:3mX7qW9rT2pL5nV8cB4kF1jH6dG0sA2eU9yR4zN7wQ1";

  useEffect(() => {
    if (step === "form") {
      setTimeout(() => hostInputRef.current?.focus(), 20);
    }
  }, [step]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const canSubmit = host.trim().length > 0 && username.trim().length > 0;

  const startConnectFlow = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!canSubmit) return;
    setErrorReason("");
    setStep("connecting");
    setActiveConnectIdx(0);

    await new Promise((r) => setTimeout(r, 420));
    setActiveConnectIdx(1);
    await new Promise((r) => setTimeout(r, 420));

    // First-time connect shows TOFU inside the same dialog
    if (!existingServer?.hostKeyFingerprint) {
      setStep("tofu");
      return;
    }

    await finishConnectAfterTrust();
  };

  const finishConnectAfterTrust = async () => {
    setStep("connecting");
    setActiveConnectIdx(2);
    await new Promise((r) => setTimeout(r, 420));
    setActiveConnectIdx(3);
    await new Promise((r) => setTimeout(r, 480));

    await onSubmit({
      id: existingServer?.id,
      name: name.trim() || `${role === "iran" ? "Iran" : "Abroad"}-${host.trim()}`,
      role,
      host: host.trim(),
      port: Number(port) || 22,
      username: username.trim(),
      authType,
      keyPath: authType === "key" ? keyPath.trim() : null,
      secret: authType === "password" ? password : passphrase || null,
    });
    onClose();
  };

  const titleText =
    mode === "edit"
      ? "Edit server"
      : mode === "enable_testing"
        ? "Enable testing"
        : role === "iran"
          ? "Add Iran server"
          : "Add foreign server";

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <motion.div
        role="dialog"
        aria-modal="true"
        aria-label={titleText}
        initial={{ opacity: 0, scale: 0.97, y: 6 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.97, y: 6 }}
        transition={{ duration: 0.16, ease: "easeOut" }}
        className="w-full max-w-[480px] overflow-hidden rounded-[8px] border border-border bg-surface"
      >
        {/* Title row with role segmented control */}
        <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-4">
          <div className="flex items-center gap-2.5">
            <ServerIcon className="h-4 w-4 text-accent-text" strokeWidth={1.5} />
            <h2 className="text-[15px] font-semibold text-text">{titleText}</h2>
          </div>

          <div className="flex items-center gap-2">
            {mode !== "enable_testing" && (
              <div className="inline-flex rounded-[6px] border border-border bg-bg p-0.5">
                {(["iran", "foreign"] as const).map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setRole(r)}
                    className={cn(
                      "h-7 rounded-[4px] px-2.5 text-[12px] font-medium transition-colors",
                      role === r
                        ? "bg-raised text-text"
                        : "text-muted hover:text-text"
                    )}
                  >
                    {r === "iran" ? t("path.zoneIran") : t("path.zoneAbroad")}
                  </button>
                ))}
              </div>
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="flex h-7 w-7 items-center justify-center rounded-[6px] text-muted hover:bg-raised hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-text"
            >
              <X className="h-4 w-4" strokeWidth={1.5} />
            </button>
          </div>
        </div>

        {/* TOFU Fingerprint Step (inside same dialog) */}
        {(step === "tofu" || step === "host_key_changed") && (
          <div className="space-y-4 p-5">
            {step === "host_key_changed" ? (
              <div className="rounded-[8px] border border-[color-mix(in_srgb,var(--fail)_45%,transparent)] bg-[color-mix(in_srgb,var(--fail)_10%,transparent)] p-3.5">
                <div className="flex items-center gap-2 text-[14px] font-semibold text-fail-text">
                  <ShieldAlert className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                  <span>Host key changed</span>
                </div>
                <div className="mt-2.5 space-y-2 font-mono text-[12px]">
                  <div>
                    <div className="text-[11px] text-muted">Previous fingerprint</div>
                    <bdi dir="ltr" className="text-muted line-through">
                      {groupFingerprint(oldFingerprint)}
                    </bdi>
                  </div>
                  <div>
                    <div className="text-[11px] text-fail-text">New fingerprint</div>
                    <bdi dir="ltr" className="text-text">
                      {groupFingerprint(demoFingerprint)}
                    </bdi>
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex items-center gap-2 text-[14px] font-medium text-text">
                  <ShieldCheck className="h-4 w-4 text-accent-text" strokeWidth={1.5} />
                  <span>Verify host key</span>
                  <bdi dir="ltr" className="font-mono text-[12px] text-muted">
                    {host}:{port}
                  </bdi>
                </div>

                <div className="rounded-[6px] border border-border bg-bg p-3.5">
                  <div className="mb-1 text-[11px] text-muted">ED25519 fingerprint</div>
                  <bdi dir="ltr" className="block break-all font-mono text-[13px] leading-relaxed text-text">
                    {groupFingerprint(demoFingerprint)}
                  </bdi>
                </div>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <Button variant="outline" onClick={() => setStep("form")} className="h-10 px-4">
                Cancel
              </Button>
              {step === "host_key_changed" ? (
                <Button
                  variant="destructive"
                  onClick={() => {
                    if (!confirmChangedTwice) {
                      setConfirmChangedTwice(true);
                    } else {
                      finishConnectAfterTrust();
                    }
                  }}
                  className="h-10 px-4"
                >
                  {confirmChangedTwice ? "Confirm new host key" : "Trust new key"}
                </Button>
              ) : (
                <button
                  type="button"
                  onClick={finishConnectAfterTrust}
                  className="inline-flex h-10 items-center justify-center rounded-[6px] bg-accent px-5 text-[13px] font-semibold text-[#0B0C0E] hover:brightness-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-text focus-visible:ring-offset-2 focus-visible:ring-offset-surface"
                >
                  Trust and continue
                </button>
              )}
            </div>
          </div>
        )}

        {/* Form + Connecting + Error */}
        {(step === "form" || step === "connecting" || step === "error") && (
          <form onSubmit={startConnectFlow} className="space-y-4 p-5">
            {/* 1. Name (optional) */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-[13px] font-medium text-text">Name</label>
                <span className="text-[11px] text-muted">Optional</span>
              </div>
              <Input
                dir="ltr"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={role === "iran" ? "e.g. Tehran-Shatel-01" : "e.g. Hetzner-FSN1-02"}
                className="h-10 font-mono text-[13px] placeholder:text-muted/55"
              />
            </div>

            {/* 2. Host + Port on one row */}
            <div className="grid grid-cols-12 gap-3">
              <div className="col-span-9 space-y-1.5">
                <label className="text-[13px] font-medium text-text">Host</label>
                <Input
                  ref={hostInputRef}
                  dir="ltr"
                  value={host}
                  onChange={(e) => setHost(e.target.value)}
                  placeholder={role === "iran" ? "e.g. 185.141.104.22" : "e.g. 95.216.144.81"}
                  required
                  className="h-10 font-mono text-[13px] placeholder:text-muted/55"
                />
              </div>
              <div className="col-span-3 space-y-1.5">
                <label className="text-[13px] font-medium text-text">Port</label>
                <Input
                  dir="ltr"
                  value={port}
                  onChange={(e) => setPort(e.target.value)}
                  className="h-10 font-mono text-[13px]"
                />
              </div>
            </div>

            {/* 3. Username */}
            <div className="space-y-1.5">
              <label className="text-[13px] font-medium text-text">Username</label>
              <Input
                dir="ltr"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="h-10 font-mono text-[13px]"
              />
            </div>

            {/* 4. Auth segmented control */}
            <div className="space-y-2.5">
              <label className="text-[13px] font-medium text-text">Authentication</label>
              <div className="grid grid-cols-2 gap-1 rounded-[6px] border border-border bg-bg p-1">
                <button
                  type="button"
                  onClick={() => setAuthType("key")}
                  className={cn(
                    "h-8 rounded-[4px] text-[13px] font-medium transition-colors",
                    authType === "key"
                      ? "bg-raised text-text"
                      : "text-muted hover:text-text"
                  )}
                >
                  SSH key
                </button>
                <button
                  type="button"
                  onClick={() => setAuthType("password")}
                  className={cn(
                    "h-8 rounded-[4px] text-[13px] font-medium transition-colors",
                    authType === "password"
                      ? "bg-raised text-text"
                      : "text-muted hover:text-text"
                  )}
                >
                  Password
                </button>
              </div>

              {authType === "key" ? (
                <div className="space-y-2.5">
                  <div className="space-y-1.5">
                    <label className="text-[12px] text-muted">Private key file</label>
                    <div className="flex items-center gap-2">
                      <div className="relative flex-1">
                        <KeyRound
                          className="pointer-events-none absolute start-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
                          strokeWidth={1.5}
                        />
                        <select
                          dir="ltr"
                          value={keyPath}
                          onChange={(e) => setKeyPath(e.target.value)}
                          className="h-10 w-full appearance-none rounded-[6px] border border-border bg-bg pe-8 ps-9 font-mono text-[13px] text-text focus:border-accent focus:outline-none"
                        >
                          {DETECTED_KEYS.map((k) => (
                            <option key={k} value={k}>
                              {k}
                            </option>
                          ))}
                        </select>
                        <ChevronDown
                          className="pointer-events-none absolute end-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
                          strokeWidth={1.5}
                        />
                      </div>
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => setKeyPath("~/.ssh/id_ed25519")}
                        className="h-10 shrink-0 px-3"
                      >
                        <FolderOpen className="h-4 w-4" strokeWidth={1.5} />
                        <span>Choose…</span>
                      </Button>
                    </div>
                  </div>

                  <label className="inline-flex cursor-pointer items-center gap-2 text-[12px] text-muted">
                    <input
                      type="checkbox"
                      checked={keyEncrypted}
                      onChange={(e) => setKeyEncrypted(e.target.checked)}
                      className="rounded border-border accent-[var(--accent)]"
                    />
                    <span>Key has a passphrase</span>
                  </label>

                  {keyEncrypted && (
                    <Input
                      dir="ltr"
                      type="password"
                      value={passphrase}
                      onChange={(e) => setPassphrase(e.target.value)}
                      placeholder="Enter key passphrase"
                      className="h-10 font-mono text-[13px] placeholder:text-muted/55"
                    />
                  )}
                </div>
              ) : (
                <div className="space-y-1.5">
                  <label className="text-[12px] text-muted">SSH password</label>
                  <div className="relative">
                    <Input
                      dir="ltr"
                      type={showPassword ? "text" : "password"}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Enter server password"
                      className="h-10 pe-10 font-mono text-[13px] placeholder:text-muted/55"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((s) => !s)}
                      aria-label={showPassword ? "Hide password" : "Show password"}
                      className="absolute end-2.5 top-1/2 -translate-y-1/2 text-muted hover:text-text"
                    >
                      {showPassword ? (
                        <EyeOff className="h-4 w-4" strokeWidth={1.5} />
                      ) : (
                        <Eye className="h-4 w-4" strokeWidth={1.5} />
                      )}
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Connecting / Error progress steps */}
            {(step === "connecting" || step === "error") && (
              <div className="space-y-2 rounded-[6px] border border-border bg-bg p-3">
                {CONNECT_STEPS.map((label, idx) => {
                  const isDone = idx < activeConnectIdx;
                  const isCurrent = idx === activeConnectIdx;
                  const isFailed = step === "error" && isCurrent;
                  return (
                    <div
                      key={label}
                      className="flex items-center justify-between gap-2 text-[12px]"
                    >
                      <span
                        className={cn(
                          "flex items-center gap-2",
                          isFailed
                            ? "font-medium text-fail-text"
                            : isDone
                              ? "text-text"
                              : isCurrent
                                ? "font-medium text-text"
                                : "text-muted/60"
                        )}
                      >
                        {isFailed ? (
                          <AlertTriangle className="h-3.5 w-3.5 text-fail-text" strokeWidth={1.75} />
                        ) : isDone ? (
                          <Check className="h-3.5 w-3.5 text-ok-text" strokeWidth={2} />
                        ) : isCurrent ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin text-accent-text" strokeWidth={1.75} />
                        ) : (
                          <span className="h-3.5 w-3.5 rounded-full border border-border" />
                        )}
                        <span>{label}</span>
                      </span>
                      {isFailed && errorReason && (
                        <span className="font-mono text-[11px] text-fail-text">
                          {errorReason}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Primary 44px Connect / Try again button */}
            {step !== "connecting" && (
              <button
                type="submit"
                disabled={!canSubmit}
                className={cn(
                  "flex h-11 w-full items-center justify-center rounded-[6px] bg-accent text-[14px] font-semibold text-[#0B0C0E] transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-text focus-visible:ring-offset-2 focus-visible:ring-offset-surface",
                  canSubmit
                    ? "hover:brightness-95 active:scale-[0.99]"
                    : "pointer-events-none opacity-40"
                )}
              >
                {step === "error" ? "Try again" : "Connect"}
              </button>
            )}
          </form>
        )}
      </motion.div>
    </div>
  );
}
