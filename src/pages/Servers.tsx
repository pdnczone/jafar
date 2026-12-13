import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  AlertTriangle,
  CheckCircle2,
  Fingerprint,
  Globe,
  KeyRound,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  Server as ServerIcon,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import * as api from "@/lib/api";
import type {
  AuthType,
  RealityMode,
  Server,
  ServerInput,
  ServerRole,
  SshTestResponse,
} from "@/lib/types";

interface ServersProps {
  servers: Server[];
  onSaveServer: (input: ServerInput) => Promise<void>;
  onDeleteServer: (id: string) => Promise<void>;
  onRefresh: () => Promise<void>;
}

export function Servers({
  servers,
  onSaveServer,
  onDeleteServer,
  onRefresh,
}: ServersProps) {
  const { t } = useTranslation();
  const [role, setRole] = useState<ServerRole>("iran");
  const [name, setName] = useState("");
  const [host, setHost] = useState("");
  const [port, setPort] = useState("22");
  const [username, setUsername] = useState("root");
  const [authType, setAuthType] = useState<AuthType>("key");
  const [keyPath, setKeyPath] = useState("~/.ssh/id_ed25519");
  const [secret, setSecret] = useState("");
  const [realityMode, setRealityMode] = useState<RealityMode>("temp_responder");
  const [realityPort, setRealityPort] = useState("443");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [testingId, setTestingId] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, SshTestResponse>>({});

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      await onSaveServer({
        name: name.trim() || (role === "iran" ? "Iran VPS" : "Foreign VPS"),
        role,
        host: host.trim(),
        port: Number(port) || 22,
        username: username.trim(),
        authType,
        keyPath: authType === "key" ? keyPath.trim() : null,
        secret: secret || null,
        realityMode,
        realityPort: Number(realityPort) || 443,
      });
      setName("");
      setHost("");
      setSecret("");
    } catch (err) {
      setError(String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleTestSsh = async (serverId: string, trustNewHost: boolean) => {
    setTestingId(serverId);
    try {
      const resp = await api.testServerSsh(serverId, trustNewHost);
      setTestResults((prev) => ({ ...prev, [serverId]: resp }));
      if (resp.status === "ok") {
        await onRefresh();
      }
    } catch (err) {
      setTestResults((prev) => ({
        ...prev,
        [serverId]: { status: "error", message: String(err) },
      }));
    } finally {
      setTestingId(null);
    }
  };

  const handleResetTofu = async (serverId: string) => {
    await api.resetServerTofu(serverId);
    setTestResults((prev) => {
      const copy = { ...prev };
      delete copy[serverId];
      return copy;
    });
    await onRefresh();
  };

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{t("servers.title")}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t("servers.subtitle")}</p>
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Add Server Form */}
        <Card className="lg:col-span-5">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Plus className="h-4 w-4 text-primary" />
              {t("servers.addServer")}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setRole("iran")}
                  className={`flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium transition ${
                    role === "iran"
                      ? "border-primary bg-primary/15 text-primary"
                      : "border-border bg-background/50 text-muted-foreground"
                  }`}
                >
                  <ServerIcon className="h-3.5 w-3.5" />
                  {t("common.iranVps")}
                </button>
                <button
                  type="button"
                  onClick={() => setRole("foreign")}
                  className={`flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium transition ${
                    role === "foreign"
                      ? "border-cyan-400 bg-cyan-500/15 text-cyan-400"
                      : "border-border bg-background/50 text-muted-foreground"
                  }`}
                >
                  <Globe className="h-3.5 w-3.5" />
                  {t("common.foreignVps")}
                </button>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-muted-foreground">
                  {t("servers.name")}
                </label>
                <Input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={role === "iran" ? "Tehran Datacenter" : "Hetzner DE"}
                />
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                <div className="col-span-2 space-y-1.5">
                  <label className="text-xs font-medium text-muted-foreground">
                    {t("servers.host")}
                  </label>
                  <Input
                    dir="ltr"
                    required
                    value={host}
                    onChange={(e) => setHost(e.target.value)}
                    placeholder="203.0.113.10"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-muted-foreground">
                    {t("servers.port")}
                  </label>
                  <Input
                    dir="ltr"
                    type="number"
                    value={port}
                    onChange={(e) => setPort(e.target.value)}
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-muted-foreground">
                  {t("servers.username")}
                </label>
                <Input
                  dir="ltr"
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-muted-foreground">
                  {t("servers.authType")}
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setAuthType("key")}
                    className={`flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-2 text-xs font-medium ${
                      authType === "key"
                        ? "border-primary bg-primary/15 text-primary"
                        : "border-border bg-background/50 text-muted-foreground"
                    }`}
                  >
                    <KeyRound className="h-3.5 w-3.5" />
                    SSH Key
                  </button>
                  <button
                    type="button"
                    onClick={() => setAuthType("password")}
                    className={`flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-2 text-xs font-medium ${
                      authType === "password"
                        ? "border-primary bg-primary/15 text-primary"
                        : "border-border bg-background/50 text-muted-foreground"
                    }`}
                  >
                    <Lock className="h-3.5 w-3.5" />
                    {t("servers.authPassword")}
                  </button>
                </div>
              </div>

              {authType === "key" && (
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-muted-foreground">
                    {t("servers.keyPath")}
                  </label>
                  <Input
                    dir="ltr"
                    value={keyPath}
                    onChange={(e) => setKeyPath(e.target.value)}
                    placeholder="~/.ssh/id_ed25519"
                  />
                </div>
              )}

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-muted-foreground">
                  {authType === "key"
                    ? t("servers.secretKey")
                    : t("servers.secretPassword")}
                </label>
                <Input
                  dir="ltr"
                  type="password"
                  value={secret}
                  onChange={(e) => setSecret(e.target.value)}
                  placeholder="••••••••"
                />
              </div>

              {role === "foreign" && (
                <div className="space-y-3 rounded-lg border border-border/70 bg-background/40 p-3">
                  <label className="text-xs font-medium text-foreground">
                    {t("servers.realityMode")}
                  </label>
                  <div className="space-y-1.5">
                    <label className="flex cursor-pointer items-center gap-2 text-xs">
                      <input
                        type="radio"
                        checked={realityMode === "temp_responder"}
                        onChange={() => setRealityMode("temp_responder")}
                      />
                      <span>{t("servers.tempResponder")}</span>
                    </label>
                    <label className="flex cursor-pointer items-center gap-2 text-xs">
                      <input
                        type="radio"
                        checked={realityMode === "existing_xray"}
                        onChange={() => setRealityMode("existing_xray")}
                      />
                      <span>{t("servers.existingXray")}</span>
                    </label>
                  </div>
                  {realityMode === "temp_responder" && (
                    <div className="space-y-1">
                      <label className="text-xs text-muted-foreground">
                        {t("servers.realityPort")}
                      </label>
                      <Input
                        dir="ltr"
                        type="number"
                        value={realityPort}
                        onChange={(e) => setRealityPort(e.target.value)}
                      />
                    </div>
                  )}
                </div>
              )}

              {error && (
                <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                  {error}
                </div>
              )}

              <Button type="submit" className="w-full" disabled={saving}>
                {t("common.save")}
              </Button>
            </form>
          </CardContent>
        </Card>

        {/* Server List */}
        <div className="space-y-4 lg:col-span-7">
          {servers.length === 0 ? (
            <Card>
              <CardContent className="flex flex-col items-center justify-center py-16 text-center">
                <ServerIcon className="mb-3 h-9 w-9 text-muted-foreground/50" />
                <p className="text-sm text-muted-foreground">{t("servers.noServers")}</p>
              </CardContent>
            </Card>
          ) : (
            servers.map((srv) => {
              const test = testResults[srv.id];
              const isTesting = testingId === srv.id;
              return (
                <Card key={srv.id}>
                  <CardHeader className="flex flex-row items-start justify-between space-y-0">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <CardTitle>{srv.name}</CardTitle>
                        <Badge variant={srv.role === "iran" ? "success" : "default"}>
                          {srv.role === "iran"
                            ? t("common.iranVps")
                            : t("common.foreignVps")}
                        </Badge>
                        {srv.asn && (
                          <Badge variant="outline" className="font-mono text-[10px]">
                            AS{srv.asn} {srv.country ? `· ${srv.country}` : ""}
                          </Badge>
                        )}
                      </div>
                      <CardDescription className="mt-1 font-mono" dir="ltr">
                        {srv.username}@{srv.host}:{srv.port}
                        {srv.org ? ` — ${srv.org}` : ""}
                      </CardDescription>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={isTesting}
                        onClick={() => handleTestSsh(srv.id, false)}
                      >
                        {isTesting ? (
                          <>
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            {t("servers.testing")}
                          </>
                        ) : (
                          t("servers.testSsh")
                        )}
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        onClick={() => onDeleteServer(srv.id)}
                        className="text-muted-foreground hover:text-destructive"
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  </CardHeader>

                  <CardContent className="space-y-3 pt-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="secondary" className="gap-1">
                        {srv.authType === "key" ? (
                          <KeyRound className="h-3 w-3" />
                        ) : (
                          <Lock className="h-3 w-3" />
                        )}
                        {srv.authType === "key" ? srv.keyPath || "SSH Key" : "Password"}
                      </Badge>
                      {srv.hasSecret && (
                        <Badge variant="success" className="gap-1">
                          <ShieldCheck className="h-3 w-3" />
                          {t("servers.keychainStored")}
                        </Badge>
                      )}
                      <Badge variant="outline" className="gap-1 font-mono">
                        <Fingerprint className="h-3 w-3" />
                        {srv.hostKeyFingerprint
                          ? `${t("servers.tofuVerified")}: ${srv.hostKeyFingerprint.slice(0, 22)}…`
                          : t("servers.tofuPending")}
                      </Badge>
                      {srv.role === "foreign" && (
                        <Badge variant="outline">
                          {srv.realityMode === "existing_xray"
                            ? "Existing Xray :443"
                            : `Temp Responder :${srv.realityPort}`}
                        </Badge>
                      )}
                    </div>

                    {/* TOFU First-Connect Approval */}
                    {test?.status === "tofu_challenge" && (
                      <div className="space-y-2.5 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3.5">
                        <div className="flex items-center gap-2 text-xs font-semibold text-amber-300">
                          <Fingerprint className="h-4 w-4" />
                          {t("servers.tofuTitle")}
                        </div>
                        <p className="text-xs text-muted-foreground">{test.message}</p>
                        <div
                          dir="ltr"
                          className="rounded bg-background/80 px-2.5 py-1.5 font-mono text-[11px] text-foreground"
                        >
                          {test.algorithm} · {test.fingerprint}
                        </div>
                        <Button
                          size="sm"
                          onClick={() => handleTestSsh(srv.id, true)}
                          disabled={isTesting}
                        >
                          <ShieldCheck className="h-3.5 w-3.5" />
                          {t("servers.trustConnect")}
                        </Button>
                      </div>
                    )}

                    {/* TOFU Host Key Changed Loud Warning */}
                    {test?.status === "host_key_changed" && (
                      <div className="space-y-2.5 rounded-lg border-2 border-destructive bg-destructive/15 p-3.5">
                        <div className="flex items-center gap-2 text-xs font-bold text-destructive">
                          <ShieldAlert className="h-4 w-4" />
                          {t("servers.hostKeyChangedTitle")}
                        </div>
                        <p className="text-xs text-foreground">{test.message}</p>
                        <div dir="ltr" className="space-y-1 font-mono text-[11px]">
                          <div className="text-emerald-300">
                            Stored: {test.expectedFingerprint}
                          </div>
                          <div className="text-destructive">
                            Actual: {test.fingerprint} ({test.algorithm})
                          </div>
                        </div>
                        <Button
                          size="sm"
                          variant="destructive"
                          onClick={() => handleResetTofu(srv.id)}
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                          {t("servers.resetTofu")}
                        </Button>
                      </div>
                    )}

                    {test?.status === "ok" && (
                      <div className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
                        <CheckCircle2 className="h-4 w-4 shrink-0" />
                        <span>{test.message}</span>
                      </div>
                    )}

                    {test?.status === "error" && (
                      <div className="flex items-center gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                        <AlertTriangle className="h-4 w-4 shrink-0" />
                        <span>{test.message}</span>
                      </div>
                    )}
                  </CardContent>
                </Card>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
