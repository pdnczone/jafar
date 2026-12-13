import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { motion } from "framer-motion";
import {
  AlertTriangle,
  Check,
  Link2,
  Loader2,
  ShieldCheck,
  X,
} from "lucide-react";
import * as api from "@/lib/api";
import type { HashemConnection } from "@/lib/types";
import { cn } from "@/lib/utils";

interface ConnectHashemDialogProps {
  onClose: () => void;
  onPaired: (conn: HashemConnection) => void;
}

function formatFingerprintGroups(fp: string): string {
  const clean = fp.trim();
  if (clean.includes(":")) return clean;
  const bare = clean.replace(/^SHA256:/i, "");
  const groups = bare.match(/.{1,2}/g) ?? [bare];
  return `SHA256:${groups.join(":").toUpperCase()}`;
}

export function ConnectHashemDialog({
  onClose,
  onPaired,
}: ConnectHashemDialogProps) {
  const { i18n } = useTranslation();
  const isFa = i18n.language === "fa";

  const [panelUrl, setPanelUrl] = useState("");
  const [code, setCode] = useState("");
  const [deviceName, setDeviceName] = useState("Jafar Desktop");
  const [totpCode, setTotpCode] = useState("");
  const [needs2fa, setNeeds2fa] = useState(false);

  const [stage, setStage] = useState<"form" | "connecting" | "tofu" | "error">("form");
  const [certFp, setCertFp] = useState<string | null>(null);
  const [webpkiValid, setWebpkiValid] = useState(false);
  const [trustMode, setTrustMode] = useState<"pin" | "webpki">("pin");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const urlRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    urlRef.current?.focus();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const localizeError = (codeStr?: string | null, fallback?: string | null): string => {
    switch (codeStr) {
      case "http_not_allowed":
        return isFa
          ? "اتصال HTTP ساده برای پنل‌های راه دور مجاز نیست. در هاشم به «تنظیمات ← اپلیکیشن‌های متصل» بروید و روی «روشن کردن HTTPS برای اپلیکیشن‌ها» بزنید."
          : fallback || 'Plain HTTP is not allowed for remote panels. In Hashem, open Settings → Connected apps and click "Turn on HTTPS for apps".';
      case "hashem_too_old":
        return isFa
          ? "نسخه پنل هاشم قدیمی است. برای اتصال اپلیکیشن، نسخه 3.4.0 یا بالاتر لازم است."
          : fallback || "This Hashem panel is too old. Upgrade Hashem to v3.4.0 or newer.";
      case "totp_required":
        return isFa
          ? "احراز هویت دو مرحله‌ای (2FA) در هاشم فعال است. کد ۶ رقمی را وارد کنید."
          : "2FA is enabled on Hashem. Enter your 6-digit authenticator code.";
      case "pair_locked":
        return isFa
          ? "به دلیل تلاش‌های ناموفق متعدد، جفت‌سازی برای ۱۵ دقیقه قفل شد."
          : "Too many failed pairing attempts. Pairing is locked for 15 minutes.";
      case "invalid_code":
        return isFa
          ? "کد جفت‌سازی نامعتبر یا منقضی شده است."
          : "Invalid or expired pairing code.";
      case "server_hmac_mismatch":
        return isFa
          ? "پاسخ پنل تأیید امنیتی متقابل را رد کرد. جفت‌سازی لغو شد."
          : "Panel response failed mutual authentication check. Pairing aborted.";
      default:
        return fallback || (isFa ? "اتصال به پنل هاشم ناموفق بود." : "Could not connect to Hashem panel.");
    }
  };

  const runPair = async (trustCertFp: string | null, mode: "pin" | "webpki" = trustMode) => {
    setStage("connecting");
    setErrorMsg(null);
    try {
      const res = await api.hashemPair(
        panelUrl.trim(),
        code.trim(),
        deviceName.trim() || "Jafar Desktop",
        totpCode.trim() ? totpCode.trim() : null,
        trustCertFp,
        mode
      );
      if (res.status === "tofu_challenge" && res.certFingerprint) {
        setCertFp(res.certFingerprint);
        setWebpkiValid(Boolean(res.webpkiValid));
        setTrustMode(res.webpkiValid ? "webpki" : "pin");
        setStage("tofu");
        return;
      }
      if (res.status === "paired" && res.connection) {
        onPaired(res.connection);
        onClose();
        return;
      }
      if (res.errorCode === "totp_required") {
        setNeeds2fa(true);
      }
      setErrorMsg(localizeError(res.errorCode, res.message));
      setStage("error");
    } catch (err) {
      setErrorMsg(String(err));
      setStage("error");
    }
  };

  const canSubmit = panelUrl.trim().length > 4 && code.trim().length >= 4 && stage !== "connecting";

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.97, y: 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.97, y: 8 }}
        transition={{ duration: 0.16 }}
        className="w-full max-w-[480px] rounded-[8px] border border-border bg-surface shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-border px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-[6px] border border-border bg-raised text-accent-text">
              <Link2 className="h-4 w-4" strokeWidth={1.75} />
            </div>
            <div>
              <h2 className="text-[15px] font-semibold text-text">
                {isFa ? "اتصال به پنل هاشم" : "Connect Hashem panel"}
              </h2>
              <p className="text-[12px] text-muted">
                {isFa
                  ? "هاشم ← تنظیمات ← اپلیکیشن‌های متصل"
                  : "Hashem → Settings → Connected apps"}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-8 w-8 items-center justify-center rounded-[6px] text-muted hover:bg-raised hover:text-text"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="space-y-4 p-5">
          {stage === "tofu" && certFp ? (
            <div className="space-y-4">
              <div className="flex items-start gap-3 rounded-[8px] border border-accent/35 bg-accent/10 p-3.5">
                <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-accent-text" />
                <div className="text-[13px] text-text">
                  <div className="font-semibold">
                    {isFa ? "تأیید اثر انگشت گواهی TLS پنل" : "Verify panel TLS certificate fingerprint"}
                  </div>
                  <p className="mt-1 text-[12px] text-muted">
                    {isFa
                      ? "اثر انگشت زیر را با «هاشم ← تنظیمات ← اپلیکیشن‌های متصل» مقایسه کنید:"
                      : "Compare with Hashem → Settings → Connected apps:"}
                  </p>
                </div>
              </div>
              <div
                dir="ltr"
                className="rounded-[6px] border border-border bg-bg p-3 font-mono text-[12px] leading-relaxed text-text break-all"
              >
                {formatFingerprintGroups(certFp)}
              </div>
              {webpkiValid && (
                <div className="space-y-2 rounded-[6px] border border-border bg-raised/50 p-3 text-[12px]">
                  <label className="flex cursor-pointer items-center gap-2 text-text">
                    <input
                      type="radio"
                      name="trustMode"
                      checked={trustMode === "webpki"}
                      onChange={() => setTrustMode("webpki")}
                    />
                    <span>
                      {isFa
                        ? "اعتماد به گواهی معتبر CA عمومی این دامنه (مناسب Let's Encrypt)"
                        : "Trust this domain's public CA certificate (recommended for Let's Encrypt)"}
                    </span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-2 text-text">
                    <input
                      type="radio"
                      name="trustMode"
                      checked={trustMode === "pin"}
                      onChange={() => setTrustMode("pin")}
                    />
                    <span>
                      {isFa
                        ? "پین کردن دقیق همین اثر انگشت گواهی"
                        : "Pin this exact certificate fingerprint"}
                    </span>
                  </label>
                </div>
              )}
              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setStage("form")}
                  className="h-10 rounded-[8px] border border-border bg-raised px-4 text-[13px] font-medium text-text hover:bg-surface"
                >
                  {isFa ? "انصراف" : "Cancel"}
                </button>
                <button
                  type="button"
                  onClick={() => runPair(certFp, trustMode)}
                  className="inline-flex h-10 items-center gap-1.5 rounded-[8px] bg-accent px-4 text-[13px] font-semibold text-[#0B0C0E] hover:brightness-105"
                >
                  <Check className="h-4 w-4" />
                  {isFa ? "اعتماد و اتصال" : "Trust and connect"}
                </button>
              </div>
            </div>
          ) : (
            <form
              className="space-y-3.5"
              onSubmit={(e) => {
                e.preventDefault();
                if (canSubmit) runPair(null);
              }}
            >
              <div>
                <label className="mb-1.5 block text-[12px] font-medium text-text">
                  {isFa ? "آدرس پنل هاشم" : "Panel URL"}
                </label>
                <input
                  ref={urlRef}
                  type="text"
                  dir="ltr"
                  value={panelUrl}
                  onChange={(e) => setPanelUrl(e.target.value)}
                  placeholder="e.g. https://panel.example.com:2053/secretpath"
                  className="h-10 w-full rounded-[6px] border border-border bg-bg px-3 font-mono text-[13px] text-text placeholder:text-muted/60 focus:border-accent focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-[12px] font-medium text-text">
                    {isFa ? "کد جفت‌سازی یک‌بارمصرف" : "Pairing code"}
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    placeholder="e.g. hpair_A1B2C3D4-E5F60718"
                    className="h-10 w-full rounded-[6px] border border-border bg-bg px-3 font-mono text-[13px] text-text placeholder:text-muted/60 focus:border-accent focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-[12px] font-medium text-text">
                    {isFa ? "نام این دستگاه" : "Device name"}
                  </label>
                  <input
                    type="text"
                    value={deviceName}
                    onChange={(e) => setDeviceName(e.target.value)}
                    placeholder="Jafar Desktop"
                    className="h-10 w-full rounded-[6px] border border-border bg-bg px-3 text-[13px] text-text placeholder:text-muted/60 focus:border-accent focus:outline-none"
                  />
                </div>
              </div>

              {needs2fa && (
                <div>
                  <label className="mb-1.5 block text-[12px] font-medium text-text">
                    {isFa ? "کد احراز هویت دو مرحله‌ای (2FA)" : "2FA authenticator code"}
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    value={totpCode}
                    onChange={(e) => setTotpCode(e.target.value)}
                    placeholder="123456"
                    className="h-10 w-full rounded-[6px] border border-border bg-bg px-3 font-mono text-[13px] text-text placeholder:text-muted/60 focus:border-accent focus:outline-none"
                  />
                </div>
              )}

              {stage === "error" && errorMsg && (
                <div className="flex items-start gap-2 rounded-[6px] border border-fail/40 bg-fail/10 px-3 py-2.5 text-[12.5px] text-fail-text">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{errorMsg}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={!canSubmit}
                className={cn(
                  "mt-1 flex h-11 w-full items-center justify-center gap-2 rounded-[8px] bg-accent text-[14px] font-semibold text-[#0B0C0E] transition-all",
                  !canSubmit
                    ? "cursor-not-allowed opacity-40"
                    : "hover:brightness-105 active:scale-[0.99]"
                )}
              >
                {stage === "connecting" ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    {isFa ? "در حال اتصال و بررسی گواهی…" : "Connecting & checking certificate…"}
                  </>
                ) : stage === "error" ? (
                  isFa ? "تلاش مجدد" : "Try again"
                ) : (
                  isFa ? "اتصال به هاشم" : "Connect to Hashem"
                )}
              </button>
            </form>
          )}
        </div>
      </motion.div>
    </div>
  );
}
