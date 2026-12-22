import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  Eye,
  EyeOff,
  FileKey2,
  FolderOpen,
  KeyRound,
  Loader2,
  Server as ServerIcon,
  ShieldAlert,
  ShieldCheck,
  Upload,
  X,
} from "lucide-react";
import * as api from "@/lib/api";
import type { Server, ServerInput, ServerRole, SshKeyInspection } from "@/lib/types";
import { cn } from "@/lib/utils";

export type DialogMode = "add" | "edit" | "enable_testing";

interface ServerDialogProps {
  open: boolean;
  mode?: DialogMode;
  initialRole: ServerRole;
  existingServer?: Server | null;
  /** Fills in a new server's name and address. */
  prefill?: { name: string; host: string };
  onClose: () => void;
  onSaved: (server: Server) => Promise<void> | void;
}

type ConnectStage = "idle" | "connecting" | "tofu" | "host_changed" | "error";

const STEP_IDS = ["reach", "tofu", "auth", "agent"] as const;
type StepId = (typeof STEP_IDS)[number];

function groupFingerprint(fp: string): string {
  const clean = fp.replace(/^SHA256:/i, "").replace(/[^a-zA-Z0-9+/=]/g, "");
  return "SHA256: " + (clean.match(/.{1,4}/g)?.join(" ") ?? fp);
}

function localizedSshError(
  code: string | null | undefined,
  fallback: string,
  port: number,
  isFa: boolean
): string {
  switch (code) {
    case "wrong_password":
      return isFa ? "رمز عبور اشتباه است" : "Wrong password";
    case "key_rejected":
      return isFa ? "کلید SSH توسط سرور رد شد" : "Key rejected by server";
    case "key_needs_passphrase":
      return isFa ? "فایل کلید رمزنگاری شده و به passphrase نیاز دارد" : "Key file needs a passphrase";
    case "wrong_passphrase":
      return isFa ? "عبارت عبور (passphrase) کلید اشتباه است" : "Wrong passphrase";
    case "host_timeout":
      return isFa ? "سرور در دسترس نیست (تایم‌اوت)" : "Host not reachable (timeout)";
    case "port_closed":
      return isFa ? `پورت ${port} روی سرور بسته است` : `Port ${port} closed`;
    case "not_ssh":
      return isFa ? "این پورت سرویس SSH نیست" : "Not an SSH server";
    case "host_key_changed":
      return isFa ? "کلید میزبان (Host Key) تغییر کرده است" : "Host key changed";
    case "public_key_selected":
      return isFa
        ? "این فایل کلید عمومی (.pub) است؛ کلید خصوصی را انتخاب کنید"
        : "This is a public key (.pub). Choose the private key instead.";
    case "key_not_found":
      return isFa ? "فایل کلید خصوصی پیدا نشد" : "Private key file not found";
    default:
      return fallback;
  }
}

export function ServerDialog({
  open,
  mode = "add",
  initialRole,
  existingServer = null,
  prefill,
  onClose,
  onSaved,
}: ServerDialogProps) {
  const { t, i18n } = useTranslation();
  const isFa = i18n.language === "fa";

  const [role, setRole] = useState<ServerRole>(existingServer?.role ?? initialRole);
  const [name, setName] = useState(existingServer?.name ?? "");
  const [host, setHost] = useState(existingServer?.host ?? "");
  const [port, setPort] = useState(String(existingServer?.port ?? 22));
  const [username, setUsername] = useState(existingServer?.username ?? "root");
  const [authType, setAuthType] = useState<"key" | "password">(
    existingServer?.authType ?? "key"
  );
  const [keyInputMode, setKeyInputMode] = useState<"file" | "paste">("file");
  const [detectedKeys, setDetectedKeys] = useState<string[]>([]);
  const [keyPath, setKeyPath] = useState(existingServer?.keyPath ?? "");
  const [inlineKey, setInlineKey] = useState("");
  const [keyInspection, setKeyInspection] = useState<SshKeyInspection | null>(null);
  const [passphrase, setPassphrase] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  const [stage, setStage] = useState<ConnectStage>("idle");
  const [failedStepIdx, setFailedStepIdx] = useState<number | null>(null);
  const [errorReason, setErrorReason] = useState<string | null>(null);
  const [realFingerprint, setRealFingerprint] = useState<string>("");
  const [realAlgorithm, setRealAlgorithm] = useState<string>("");
  const [expectedFingerprint, setExpectedFingerprint] = useState<string>("");
  const [confirmChangedCount, setConfirmChangedCount] = useState(0);

  const hostInputRef = useRef<HTMLInputElement>(null);
  const webFileInputRef = useRef<HTMLInputElement>(null);

  // Load real local ~/.ssh keys when opened
  useEffect(() => {
    if (!open) return;
    setRole(existingServer?.role ?? initialRole);
    setName(existingServer?.name ?? prefill?.name ?? "");
    setHost(existingServer?.host ?? prefill?.host ?? "");
    setPort(String(existingServer?.port ?? 22));
    setUsername(existingServer?.username ?? "root");
    setAuthType(existingServer?.authType ?? "key");
    setKeyPath(existingServer?.keyPath ?? "");
    setInlineKey("");
    setPassphrase("");
    setPassword("");
    setStage("idle");
    setFailedStepIdx(null);
    setErrorReason(null);
    setRealFingerprint("");
    setExpectedFingerprint("");
    setConfirmChangedCount(0);
    setKeyInspection(null);

    api.listLocalSshKeys().then((keys) => {
      setDetectedKeys(keys);
      if (!existingServer?.keyPath && keys.length > 0) {
        setKeyPath(keys[0]);
        api.inspectSshKey(keys[0], false).then(setKeyInspection).catch(() => {});
      }
    });

    const timer = window.setTimeout(() => hostInputRef.current?.focus(), 20);
    return () => window.clearTimeout(timer);
  }, [open, initialRole, existingServer, prefill]);

  // Esc closes dialog
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const portNum = Math.max(1, Math.min(65535, Number(port) || 22));
  const isEncryptedKey = Boolean(keyInspection?.encrypted);
  const hasKeyError = Boolean(keyInspection && !keyInspection.valid);

  const canSubmit =
    host.trim().length > 0 &&
    username.trim().length > 0 &&
    portNum > 0 &&
    !hasKeyError &&
    (authType === "password"
      ? password.length > 0 || Boolean(existingServer?.hasSecret)
      : keyInputMode === "paste"
        ? inlineKey.trim().length > 0
        : keyPath.trim().length > 0);

  const buildInput = (): ServerInput => ({
    id: existingServer?.id,
    name: name.trim() || host.trim(),
    role,
    host: host.trim(),
    port: portNum,
    username: username.trim(),
    authType,
    keyPath: authType === "key" && keyInputMode === "file" ? keyPath.trim() : null,
    inlineKey: authType === "key" && keyInputMode === "paste" ? inlineKey.trim() : null,
    secret: authType === "password" ? password || null : passphrase || null,
    realityMode: existingServer?.realityMode ?? "temp_responder",
    realityPort: existingServer?.realityPort ?? 443,
  });

  const runRealConnect = async (trustNewHost: boolean, trustChangedKey = false) => {
    setStage("connecting");
    setFailedStepIdx(null);
    setErrorReason(null);

    try {
      const res = await api.verifyAndSaveServer(
        buildInput(),
        trustNewHost,
        trustChangedKey
      );
      const tRes = res.test;

      if (tRes.status === "tofu_challenge") {
        setRealFingerprint(tRes.fingerprint ?? "");
        setRealAlgorithm(tRes.algorithm ?? "ssh-ed25519");
        setStage("tofu");
        return;
      }

      if (tRes.status === "host_key_changed") {
        setRealFingerprint(tRes.fingerprint ?? "");
        setExpectedFingerprint(tRes.expectedFingerprint ?? "");
        setRealAlgorithm(tRes.algorithm ?? "ssh-ed25519");
        setConfirmChangedCount(0);
        setStage("host_changed");
        return;
      }

      if (tRes.status === "ok" && res.server) {
        await onSaved(res.server);
        onClose();
        return;
      }

      // Specific error on exact stage — keep form filled so user can fix one field and retry
      const stageMap: Record<string, number> = { reach: 0, tofu: 1, auth: 2, agent: 3 };
      setFailedStepIdx(stageMap[tRes.failedStage ?? "auth"] ?? 2);
      if (tRes.errorCode === "key_needs_passphrase" || tRes.errorCode === "wrong_passphrase") {
        setKeyInspection({
          valid: true,
          encrypted: true,
          isPublicKey: false,
          errorCode: tRes.errorCode,
          message: tRes.message,
        });
      }
      setErrorReason(localizedSshError(tRes.errorCode, tRes.message, portNum, isFa));
      setStage("error");
    } catch (err) {
      setFailedStepIdx(0);
      setErrorReason(err instanceof Error ? err.message : String(err));
      setStage("error");
    }
  };

  const handleChooseKeyFile = async () => {
    if (api.isTauriRuntime()) {
      try {
        const { open: openDialog } = await import("@tauri-apps/plugin-dialog");
        const selected = await openDialog({
          multiple: false,
          directory: false,
          title: isFa ? "انتخاب کلید خصوصی SSH" : "Choose SSH Private Key",
        });
        if (typeof selected === "string" && selected.length > 0) {
          setKeyInputMode("file");
          setKeyPath(selected);
          const insp = await api.inspectSshKey(selected, false);
          setKeyInspection(insp);
        }
      } catch (err) {
        setErrorReason(err instanceof Error ? err.message : String(err));
      }
    } else {
      webFileInputRef.current?.click();
    }
  };

  const handleFileObject = async (file: File) => {
    const text = await file.text();
    setKeyInputMode("paste");
    setInlineKey(text);
    const insp = await api.inspectSshKey(text, true);
    setKeyInspection(insp);
  };

  const handleSelectKeyPath = async (p: string) => {
    setKeyPath(p);
    if (!p.trim()) {
      setKeyInspection(null);
      return;
    }
    const insp = await api.inspectSshKey(p, false);
    setKeyInspection(insp);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit || stage === "connecting") return;
    runRealConnect(false, false);
  };

  const titleText =
    mode === "edit"
      ? t("dialog.editServer")
      : mode === "enable_testing"
        ? t("dialog.enableTestingTitle")
        : role === "iran"
          ? t("path.addIran")
          : t("path.addForeign");

  const stepLabels: Record<StepId, string> = {
    reach: t("dialog.stepReach"),
    tofu: t("dialog.stepHostKey"),
    auth: t("dialog.stepSignIn"),
    agent: t("dialog.stepAgent"),
  };

  const inputClass =
    "h-10 w-full rounded-[6px] border border-border bg-bg px-3 text-[13px] text-text placeholder:text-muted/60 focus:border-accent-text focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-text";

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="server-dialog-title"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[480px] rounded-[8px] border border-border bg-surface shadow-2xl"
      >
        {/* Title row */}
        <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-4">
          <div className="flex items-center gap-2.5">
            <ServerIcon className="h-4 w-4 text-accent-text" strokeWidth={1.5} />
            <h2 id="server-dialog-title" className="text-[16px] font-semibold text-text">
              {titleText}
            </h2>
          </div>

          <div className="flex items-center gap-2">
            {mode !== "enable_testing" && (
              <div className="inline-flex rounded-[6px] border border-border bg-bg p-0.5 text-[11px] font-medium">
                {(["iran", "foreign"] as const).map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setRole(r)}
                    className={cn(
                      "rounded-[4px] px-2.5 py-1 transition-colors",
                      role === r ? "bg-raised text-text" : "text-muted hover:text-text"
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
              aria-label={t("dialog.close")}
              className="flex h-8 w-8 items-center justify-center rounded-[6px] text-muted hover:bg-raised hover:text-text"
            >
              <X className="h-4 w-4" strokeWidth={1.5} />
            </button>
          </div>
        </div>

        {/* Real TOFU first-connect view */}
        {stage === "tofu" && (
          <div className="space-y-4 p-5">
            <div className="flex items-start gap-3">
              <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-accent-text" strokeWidth={1.5} />
              <div>
                <h3 className="text-[14px] font-semibold text-text">{t("dialog.tofuTitle")}</h3>
                <p className="mt-0.5 text-[12px] text-muted">
                  <bdi dir="ltr" className="font-mono text-text">
                    {host}:{portNum}
                  </bdi>{" "}
                  · <span className="font-mono">{realAlgorithm}</span>
                </p>
              </div>
            </div>

            <div className="rounded-[6px] border border-border bg-bg p-3.5">
              <div className="text-[11px] font-medium uppercase tracking-wider text-muted">
                {t("dialog.fingerprintLabel")}
              </div>
              <div
                dir="ltr"
                className="mt-1.5 break-all font-mono text-[13px] font-medium leading-6 text-text"
              >
                {groupFingerprint(realFingerprint)}
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setStage("idle")}
                className="h-10 rounded-[6px] border border-border bg-bg px-4 text-[13px] font-medium text-text hover:bg-raised"
              >
                {t("dialog.cancel")}
              </button>
              <button
                type="button"
                onClick={() => runRealConnect(true, false)}
                className="h-10 rounded-[6px] bg-accent px-4 text-[13px] font-semibold text-accent-fg hover:brightness-105"
              >
                {t("dialog.trustAndContinue")}
              </button>
            </div>
          </div>
        )}

        {/* Real Host-key-changed warning (2-click confirm) */}
        {stage === "host_changed" && (
          <div className="space-y-4 p-5">
            <div className="rounded-[6px] border border-[color-mix(in_srgb,var(--fail)_50%,transparent)] bg-[color-mix(in_srgb,var(--fail)_10%,transparent)] p-3.5">
              <div className="flex items-center gap-2 text-[14px] font-semibold text-fail-text">
                <ShieldAlert className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                <span>{t("dialog.hostKeyChanged")}</span>
              </div>
              <div className="mt-3 space-y-2 text-[11px]">
                <div>
                  <div className="text-muted">{t("dialog.previousKey")}</div>
                  <div dir="ltr" className="font-mono text-text break-all">
                    {groupFingerprint(expectedFingerprint)}
                  </div>
                </div>
                <div>
                  <div className="text-fail-text">{t("dialog.newKey")}</div>
                  <div dir="ltr" className="font-mono text-fail-text break-all">
                    {groupFingerprint(realFingerprint)}
                  </div>
                </div>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setStage("idle")}
                className="h-10 rounded-[6px] border border-border bg-bg px-4 text-[13px] font-medium text-text hover:bg-raised"
              >
                {t("dialog.cancel")}
              </button>
              <button
                type="button"
                onClick={() => {
                  if (confirmChangedCount === 0) {
                    setConfirmChangedCount(1);
                  } else {
                    runRealConnect(true, true);
                  }
                }}
                className="h-10 rounded-[6px] bg-fail px-4 text-[13px] font-semibold text-white hover:brightness-105"
              >
                {confirmChangedCount === 0
                  ? t("dialog.trustNewKey")
                  : t("dialog.confirmTrustNewKey")}
              </button>
            </div>
          </div>
        )}

        {/* Main form */}
        {stage !== "tofu" && stage !== "host_changed" && (
          <form onSubmit={handleSubmit} className="space-y-4 p-5">
            {/* Name */}
            <div className="space-y-1.5">
              <label className="block text-[12px] font-medium text-text">
                {t("dialog.nameLabel")}{" "}
                <span className="font-normal text-muted">({t("dialog.optional")})</span>
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={role === "iran" ? "e.g. Tehran-Shatel-01" : "e.g. Hetzner-FSN1-02"}
                className={inputClass}
              />
            </div>

            {/* Host + Port */}
            <div className="grid grid-cols-[1fr_92px] gap-3">
              <div className="space-y-1.5">
                <label className="block text-[12px] font-medium text-text">
                  {t("dialog.hostLabel")}
                </label>
                <input
                  ref={hostInputRef}
                  type="text"
                  dir="ltr"
                  value={host}
                  onChange={(e) => setHost(e.target.value)}
                  placeholder="e.g. 185.141.104.22"
                  className={cn(inputClass, "font-mono")}
                  required
                />
              </div>
              <div className="space-y-1.5">
                <label className="block text-[12px] font-medium text-text">
                  {t("dialog.portLabel")}
                </label>
                <input
                  type="number"
                  dir="ltr"
                  value={port}
                  onChange={(e) => setPort(e.target.value)}
                  min={1}
                  max={65535}
                  className={cn(inputClass, "font-mono")}
                  required
                />
              </div>
            </div>

            {/* Username */}
            <div className="space-y-1.5">
              <label className="block text-[12px] font-medium text-text">
                {t("dialog.usernameLabel")}
              </label>
              <input
                type="text"
                dir="ltr"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="root"
                className={cn(inputClass, "font-mono")}
                required
              />
            </div>

            {/* Auth segmented control */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <label className="block text-[12px] font-medium text-text">
                  {t("dialog.authLabel")}
                </label>
                {authType === "key" && (
                  <button
                    type="button"
                    onClick={() => {
                      setKeyInputMode((m) => (m === "file" ? "paste" : "file"));
                      setKeyInspection(null);
                    }}
                    className="text-[11px] font-medium text-accent-text hover:underline"
                  >
                    {keyInputMode === "file"
                      ? isFa
                        ? "یا متن کلید را پیست کنید"
                        : "Or paste key text"
                      : isFa
                        ? "انتخاب فایل کلید"
                        : "Choose key file"}
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 rounded-[6px] border border-border bg-bg p-0.5 text-[12px] font-medium">
                <button
                  type="button"
                  onClick={() => setAuthType("key")}
                  className={cn(
                    "h-8 rounded-[4px] transition-colors",
                    authType === "key" ? "bg-raised text-text" : "text-muted hover:text-text"
                  )}
                >
                  {t("dialog.sshKey")}
                </button>
                <button
                  type="button"
                  onClick={() => setAuthType("password")}
                  className={cn(
                    "h-8 rounded-[4px] transition-colors",
                    authType === "password" ? "bg-raised text-text" : "text-muted hover:text-text"
                  )}
                >
                  {t("dialog.password")}
                </button>
              </div>

              {authType === "key" ? (
                <div
                  className="space-y-2"
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    const file = e.dataTransfer.files?.[0];
                    if (file) handleFileObject(file);
                  }}
                >
                  <input
                    ref={webFileInputRef}
                    type="file"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleFileObject(f);
                    }}
                  />

                  {keyInputMode === "file" ? (
                    <div className="flex gap-2">
                      <div className="relative flex-1">
                        <KeyRound
                          className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
                          strokeWidth={1.5}
                        />
                        {detectedKeys.length > 0 && detectedKeys.includes(keyPath) ? (
                          <>
                            <select
                              dir="ltr"
                              value={keyPath}
                              onChange={(e) => handleSelectKeyPath(e.target.value)}
                              className="h-10 w-full appearance-none rounded-[6px] border border-border bg-bg ps-9 pe-8 font-mono text-[12px] text-text focus:border-accent-text focus:outline-none"
                            >
                              {detectedKeys.map((k) => (
                                <option key={k} value={k}>
                                  {k}
                                </option>
                              ))}
                            </select>
                            <ChevronDown
                              className="pointer-events-none absolute end-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
                              strokeWidth={1.5}
                            />
                          </>
                        ) : (
                          <input
                            type="text"
                            dir="ltr"
                            value={keyPath}
                            onChange={(e) => handleSelectKeyPath(e.target.value)}
                            placeholder="~/.ssh/id_ed25519 (or drop file here)"
                            className={cn(inputClass, "ps-9 font-mono text-[12px]")}
                          />
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={handleChooseKeyFile}
                        className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-[6px] border border-border bg-bg px-3 text-[12px] font-medium text-text hover:bg-raised"
                      >
                        {api.isTauriRuntime() ? (
                          <FolderOpen className="h-4 w-4 text-muted" strokeWidth={1.5} />
                        ) : (
                          <Upload className="h-4 w-4 text-muted" strokeWidth={1.5} />
                        )}
                        <span>{t("dialog.chooseKey")}</span>
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-1">
                      <textarea
                        dir="ltr"
                        rows={4}
                        value={inlineKey}
                        onChange={async (e) => {
                          const v = e.target.value;
                          setInlineKey(v);
                          if (v.trim()) {
                            setKeyInspection(await api.inspectSshKey(v, true));
                          } else {
                            setKeyInspection(null);
                          }
                        }}
                        placeholder="-----BEGIN OPENSSH PRIVATE KEY-----&#10;… (stored only in OS keychain, never on disk)"
                        className="w-full rounded-[6px] border border-border bg-bg p-2.5 font-mono text-[11px] text-text placeholder:text-muted/60 focus:border-accent-text focus:outline-none"
                      />
                    </div>
                  )}

                  {keyInspection && !keyInspection.valid && (
                    <div className="flex items-center gap-1.5 text-[12px] text-fail-text">
                      <FileKey2 className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                      <span>
                        {localizedSshError(
                          keyInspection.errorCode,
                          keyInspection.message,
                          portNum,
                          isFa
                        )}
                      </span>
                    </div>
                  )}

                  {isEncryptedKey && (
                    <div className="space-y-1.5">
                      <label className="block text-[12px] font-medium text-text">
                        {t("dialog.passphraseLabel")}
                      </label>
                      <input
                        type="password"
                        value={passphrase}
                        onChange={(e) => setPassphrase(e.target.value)}
                        placeholder={t("dialog.passphrasePlaceholder")}
                        className={inputClass}
                      />
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-1.5">
                  <label className="block text-[12px] font-medium text-text">
                    {t("dialog.password")}
                  </label>
                  <div className="relative">
                    <input
                      type={showPassword ? "text" : "password"}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={
                        existingServer?.hasSecret
                          ? isFa
                            ? "رمز فعلی ذخیره شده (برای تغییر وارد کنید)"
                            : "Stored in keychain (enter to replace)"
                          : t("dialog.passwordPlaceholder")
                      }
                      className={cn(inputClass, "pe-10")}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((p) => !p)}
                      aria-label={showPassword ? "Hide password" : "Show password"}
                      className="absolute end-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded text-muted hover:text-text"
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

            {/* Real progress / error stepper */}
            {(stage === "connecting" || stage === "error") && (
              <div className="space-y-2 rounded-[6px] border border-border bg-bg p-3">
                <div className="space-y-1.5">
                  {STEP_IDS.map((sid, idx) => {
                    const isFailed = stage === "error" && failedStepIdx === idx;
                    const isDone =
                      stage === "error" && failedStepIdx !== null && idx < failedStepIdx;
                    const isCurrent = stage === "connecting" && idx === 0;
                    return (
                      <div key={sid} className="flex items-center gap-2 text-[12px]">
                        {isDone ? (
                          <Check className="h-3.5 w-3.5 shrink-0 text-ok-text" strokeWidth={2} />
                        ) : isFailed ? (
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-fail-text" strokeWidth={1.75} />
                        ) : isCurrent ? (
                          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-accent-text" strokeWidth={1.75} />
                        ) : (
                          <span className="h-1.5 w-1.5 mx-1 rounded-full bg-border" />
                        )}
                        <span
                          className={cn(
                            isFailed
                              ? "font-medium text-fail-text"
                              : isDone || isCurrent
                                ? "text-text"
                                : "text-muted"
                          )}
                        >
                          {stepLabels[sid]}
                        </span>
                      </div>
                    );
                  })}
                </div>
                {stage === "error" && errorReason && (
                  <div className="border-t border-border pt-2 text-[12px] font-medium text-fail-text">
                    {errorReason}
                  </div>
                )}
              </div>
            )}

            {/* Primary Connect button */}
            <button
              type="submit"
              disabled={!canSubmit || stage === "connecting"}
              className={cn(
                "flex h-11 w-full items-center justify-center gap-2 rounded-[6px] bg-accent text-[14px] font-semibold text-accent-fg transition-all",
                !canSubmit || stage === "connecting"
                  ? "cursor-not-allowed opacity-40"
                  : "hover:brightness-105 active:scale-[0.99]"
              )}
            >
              {stage === "connecting" && (
                <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
              )}
              <span>
                {stage === "connecting"
                  ? t("dialog.connecting")
                  : stage === "error"
                    ? t("dialog.tryAgain")
                    : t("dialog.connect")}
              </span>
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
