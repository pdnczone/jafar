import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import * as hashem from "@/lib/hashem";

interface ConnectHashemDialogProps {
  /** The panel of a sign-in that has ended. */
  last: hashem.HashemConnection | null;
  onClose: () => void;
  onConnected: (conn: hashem.HashemConnection) => void;
}

export function ConnectHashemDialog({ last, onClose, onConnected }: ConnectHashemDialogProps) {
  const { t } = useTranslation();
  const [panelUrl, setPanelUrl] = useState(last?.panelUrl ?? "");
  const [username, setUsername] = useState(last?.username || "admin");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [needsCode, setNeedsCode] = useState(false);
  const [certFp, setCertFp] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => dialogRef.current?.showModal(), []);

  const signIn = async (trustCertFp: string | null) => {
    setBusy(true);
    setError(null);
    try {
      const res = await hashem.login({ panelUrl, username: username.trim(), password, code, trustCertFp });
      if (res.status === "connected" && res.connection) {
        onConnected(res.connection);
        onClose();
        return;
      }
      if (res.status === "confirm_cert") {
        setCertFp(res.certFingerprint ?? null);
        return;
      }
      setCertFp(null);
      if (res.errorCode === "E-AUTH-09" || res.errorCode === "E-AUTH-11") setNeedsCode(true);
      setError(t(`hashem.error.${res.errorCode}`, { defaultValue: res.message || t("hashem.error.unreachable") }));
    } catch (e) {
      setError(hashem.errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const field = "block space-y-1.5 text-[12px] font-medium text-text";

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="hashem-login-title"
      onClose={onClose}
      className="m-auto w-[min(440px,calc(100vw-32px))] rounded-[8px] border border-border bg-surface p-5 text-text backdrop:bg-black/55"
    >
      {certFp ? (
        <div className="space-y-4">
          <h2 id="hashem-login-title" className="text-[15px] font-semibold">{t("hashem.login.certTitle")}</h2>
          <p className="text-[13px] text-muted">{t("hashem.login.certHint")}</p>
          <div dir="ltr" className="break-all rounded-[6px] border border-border bg-bg p-3 font-mono text-[12px]">{certFp}</div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" disabled={busy} onClick={() => setCertFp(null)}>{t("hashem.login.back")}</Button>
            <Button disabled={busy} onClick={() => signIn(certFp)}>
              {t(busy ? "hashem.login.busy" : "hashem.login.trust")}
            </Button>
          </div>
        </div>
      ) : (
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void signIn(last?.trustMode === "pin" && last.panelUrl === panelUrl ? last.certFingerprint : null);
          }}
        >
          <h2 id="hashem-login-title" className="text-[15px] font-semibold">{t("hashem.login.title")}</h2>
          <label className={field}>
            {t("hashem.login.url")}
            <Input dir="ltr" required value={panelUrl} onChange={(e) => setPanelUrl(e.target.value)} placeholder="https://panel.example.com:7443/path" className="font-mono" />
          </label>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className={field}>
              {t("hashem.login.username")}
              <Input dir="ltr" required autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} />
            </label>
            <label className={field}>
              {t("hashem.login.password")}
              <Input dir="ltr" required type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
            </label>
          </div>
          {needsCode && (
            <label className={field}>
              {t("hashem.login.code")}
              <Input dir="ltr" autoFocus autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} className="font-mono" />
            </label>
          )}
          {error && <p role="alert" className="text-[13px] text-fail-text"><bdi>{error}</bdi></p>}
          <div className="flex items-center justify-between gap-3">
            <span className="text-[12px] text-muted">{t("hashem.login.note")}</span>
            <div className="flex gap-2">
              <Button type="button" variant="outline" onClick={onClose}>{t("common.cancel")}</Button>
              <Button type="submit" disabled={busy}>{t(busy ? "hashem.login.busy" : "hashem.login.submit")}</Button>
            </div>
          </div>
        </form>
      )}
    </dialog>
  );
}

/** Shown when the panel answers with another certificate than the pinned one. */
export function HashemCertDialog({
  conn,
  onTrust,
  onDisconnect,
}: {
  conn: hashem.HashemConnection;
  onTrust: () => Promise<void>;
  onDisconnect: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const dialogRef = useRef<HTMLDialogElement>(null);
  useEffect(() => dialogRef.current?.showModal(), []);
  const fingerprint = "break-all rounded-[6px] border border-border bg-bg p-3 font-mono text-[12px]";
  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="hashem-cert-title"
      onCancel={(e) => e.preventDefault()}
      className="m-auto w-[min(480px,calc(100vw-32px))] rounded-[8px] border border-border bg-surface p-5 text-text backdrop:bg-black/55"
    >
      <div className="space-y-4">
        <h2 id="hashem-cert-title" className="text-[15px] font-semibold text-fail-text">{t("hashem.cert.title")}</h2>
        <p className="text-[13px] text-muted">{t("hashem.cert.hint")}</p>
        <div className="space-y-1.5 text-[12px] text-muted">
          {t("hashem.cert.old")}
          <div dir="ltr" className={fingerprint}>{conn.certFingerprint}</div>
        </div>
        <div className="space-y-1.5 text-[12px] text-muted">
          {t("hashem.cert.new")}
          <div dir="ltr" className={fingerprint + " text-text"}>{conn.newCertFingerprint}</div>
        </div>
        <div className="flex justify-end gap-2">
          <Button onClick={onDisconnect}>{t("hashem.disconnect")}</Button>
          <Button variant="outline" onClick={onTrust}>{t("hashem.cert.trust")}</Button>
        </div>
      </div>
    </dialog>
  );
}
