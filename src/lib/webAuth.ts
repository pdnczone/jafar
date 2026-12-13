// Account API of the Linux server (jafar-server). Paths are relative so they
// keep working when the panel is served under a random base path (/<path>/).

export interface WebAccount {
  username: string;
  role: "admin" | "viewer" | string;
  must_change_password: boolean;
  via_hashem_sso: boolean;
  totp_enabled?: boolean;
  /** false where the server has no 2FA (the NX Panel addon). */
  totp_available?: boolean;
}

export const isWebRuntime = (): boolean => import.meta.env.VITE_RUNTIME_MODE === "web";

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    ...init,
  });
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const msg =
      data && typeof data === "object" && "error" in data
        ? String((data as { error: unknown }).error)
        : text || `HTTP ${res.status}`;
    throw new Error(msg);
  }
  return data as T;
}

export const webAuth = {
  me: () => call<WebAccount>("api/auth/me"),
  changePassword: (current_password: string, new_password: string) =>
    call<{ status: string }>("api/auth/change-password", {
      method: "POST",
      body: JSON.stringify({ current_password, new_password }),
    }),
  totpSetup: () =>
    call<{ secret: string; otpauth: string }>("api/auth/totp/setup", { method: "POST" }),
  totpEnable: (code: string) =>
    call<{ status: string }>("api/auth/totp/enable", {
      method: "POST",
      body: JSON.stringify({ code }),
    }),
  totpDisable: (password: string) =>
    call<{ status: string }>("api/auth/totp/disable", {
      method: "POST",
      body: JSON.stringify({ password }),
    }),
  logout: () => call<{ status: string }>("api/auth/logout", { method: "POST" }),
};
