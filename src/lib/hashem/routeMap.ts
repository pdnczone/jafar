// Auto-generated from Hashem docs/api_manifest.json via scripts/build-hashem-client.mjs
export type HashemScreenId =
  | "overview"
  | "servers"
  | "tunnels"
  | "cluster"
  | "customers"
  | "health"
  | "sentinel"
  | "settings"
  | "terminal";

export interface MappedHashemRoute {
  screen: HashemScreenId;
  action: string;
  proFeature: string | null;
}

export const HASHEM_ROUTE_MAP: Record<string, MappedHashemRoute> = {
  "GET /api/2fa": {
    "screen": "settings",
    "action": "handle2FAStatus",
    "proFeature": null
  },
  "POST /api/2fa/disable": {
    "screen": "settings",
    "action": "handle2FADisable",
    "proFeature": null
  },
  "POST /api/2fa/enable": {
    "screen": "settings",
    "action": "handle2FAEnable",
    "proFeature": null
  },
  "POST /api/2fa/setup": {
    "screen": "settings",
    "action": "handle2FASetup",
    "proFeature": null
  },
  "GET /api/access": {
    "screen": "settings",
    "action": "handleAccessGet",
    "proFeature": null
  },
  "POST /api/access": {
    "screen": "settings",
    "action": "handleAccessPost",
    "proFeature": null
  },
  "POST /api/action": {
    "screen": "tunnels",
    "action": "handleAction",
    "proFeature": null
  },
  "GET /api/alerts": {
    "screen": "health",
    "action": "handleAlertsGet",
    "proFeature": null
  },
  "POST /api/alerts": {
    "screen": "health",
    "action": "handleAlertsPost",
    "proFeature": null
  },
  "POST /api/app/disconnect": {
    "screen": "overview",
    "action": "handleAppDisconnect",
    "proFeature": null
  },
  "GET /api/app/fleet": {
    "screen": "overview",
    "action": "handleJafarFleetGet",
    "proFeature": null
  },
  "GET /api/app/fleet/events": {
    "screen": "overview",
    "action": "handleJafarFleetSSE",
    "proFeature": null
  },
  "POST /api/app/xray/apply": {
    "screen": "tunnels",
    "action": "handleJafarXrayApply",
    "proFeature": null
  },
  "GET /api/apps": {
    "screen": "settings",
    "action": "handleAppsList",
    "proFeature": null
  },
  "POST /api/apps/enable-https": {
    "screen": "settings",
    "action": "handleAppsEnableHTTPS",
    "proFeature": null
  },
  "POST /api/apps/pair": {
    "screen": "settings",
    "action": "handleAppsPair",
    "proFeature": null
  },
  "POST /api/apps/pair-code": {
    "screen": "settings",
    "action": "handleAppsPairCode",
    "proFeature": null
  },
  "POST /api/apps/revoke": {
    "screen": "settings",
    "action": "handleAppsRevoke",
    "proFeature": null
  },
  "GET /api/audit": {
    "screen": "settings",
    "action": "handleAuditGet",
    "proFeature": null
  },
  "GET /api/autopilot": {
    "screen": "health",
    "action": "handleAutopilotGet",
    "proFeature": null
  },
  "POST /api/autopilot": {
    "screen": "health",
    "action": "handleAutopilotPost",
    "proFeature": null
  },
  "GET /api/bagher": {
    "screen": "tunnels",
    "action": "handleSSHFwdGet",
    "proFeature": null
  },
  "POST /api/bagher": {
    "screen": "tunnels",
    "action": "handleSSHFwdPost",
    "proFeature": "bagher"
  },
  "GET /api/benchmark": {
    "screen": "tunnels",
    "action": "handleBenchmarkGet",
    "proFeature": null
  },
  "POST /api/benchmark/apply": {
    "screen": "tunnels",
    "action": "handleBenchmarkApply",
    "proFeature": null
  },
  "POST /api/benchmark/run": {
    "screen": "tunnels",
    "action": "handleBenchmarkRun",
    "proFeature": null
  },
  "GET /api/carrier": {
    "screen": "tunnels",
    "action": "handleCarrierGet",
    "proFeature": null
  },
  "POST /api/carrier": {
    "screen": "tunnels",
    "action": "handleCarrierPost",
    "proFeature": null
  },
  "GET /api/carrier/advice": {
    "screen": "tunnels",
    "action": "handleCarrierAdvice",
    "proFeature": null
  },
  "POST /api/cluster/dns": {
    "screen": "cluster",
    "action": "handleClusterDNS",
    "proFeature": null
  },
  "POST /api/cluster/hubs/add": {
    "screen": "cluster",
    "action": "handleClusterHubAdd",
    "proFeature": null
  },
  "POST /api/cluster/hubs/delete": {
    "screen": "cluster",
    "action": "handleClusterHubDelete",
    "proFeature": null
  },
  "GET /api/cluster/hubs/sync": {
    "screen": "cluster",
    "action": "handleClusterHubSyncStatus",
    "proFeature": null
  },
  "POST /api/cluster/hubs/sync": {
    "screen": "cluster",
    "action": "handleClusterHubSync",
    "proFeature": null
  },
  "POST /api/cluster/join-code": {
    "screen": "cluster",
    "action": "handleClusterJoinCode",
    "proFeature": null
  },
  "POST /api/cluster/join-hub": {
    "screen": "cluster",
    "action": "handleClusterJoinHub",
    "proFeature": null
  },
  "POST /api/cluster/leave": {
    "screen": "cluster",
    "action": "handleClusterLeave",
    "proFeature": null
  },
  "POST /api/cluster/leave-hub": {
    "screen": "cluster",
    "action": "handleClusterLeaveHub",
    "proFeature": null
  },
  "POST /api/cluster/member": {
    "screen": "cluster",
    "action": "handleClusterMember",
    "proFeature": null
  },
  "POST /api/cluster/pool": {
    "screen": "cluster",
    "action": "handleClusterPool",
    "proFeature": null
  },
  "POST /api/cluster/pool/delete": {
    "screen": "cluster",
    "action": "handleClusterPoolDelete",
    "proFeature": null
  },
  "POST /api/cluster/pool/failback": {
    "screen": "cluster",
    "action": "handleClusterPoolFailback",
    "proFeature": null
  },
  "GET /api/cluster/rules": {
    "screen": "cluster",
    "action": "handleClusterRules",
    "proFeature": null
  },
  "POST /api/cluster/settings": {
    "screen": "cluster",
    "action": "handleClusterSettings",
    "proFeature": null
  },
  "GET /api/cluster/status": {
    "screen": "cluster",
    "action": "handleClusterStatus",
    "proFeature": null
  },
  "GET /api/customers": {
    "screen": "customers",
    "action": "handleCustomersGet",
    "proFeature": null
  },
  "POST /api/customers": {
    "screen": "customers",
    "action": "handleCustomersPost",
    "proFeature": null
  },
  "GET /api/customers/export.csv": {
    "screen": "customers",
    "action": "handleCustomersExport",
    "proFeature": null
  },
  "GET /api/customers/history": {
    "screen": "customers",
    "action": "handleCustomersHistory",
    "proFeature": null
  },
  "GET /api/customers/kit": {
    "screen": "customers",
    "action": "handleCustomersKit",
    "proFeature": null
  },
  "POST /api/danger/reset-tunnels": {
    "screen": "settings",
    "action": "handleDangerResetTunnels",
    "proFeature": null
  },
  "GET /api/dashboard": {
    "screen": "overview",
    "action": "handleDashboard",
    "proFeature": null
  },
  "GET /api/dial": {
    "screen": "servers",
    "action": "handleDialGet",
    "proFeature": null
  },
  "POST /api/dial": {
    "screen": "servers",
    "action": "handleDialPost",
    "proFeature": null
  },
  "GET /api/doctor": {
    "screen": "health",
    "action": "handleDoctorGet",
    "proFeature": null
  },
  "POST /api/doctor": {
    "screen": "health",
    "action": "handleDoctorPost",
    "proFeature": null
  },
  "GET /api/doctor/extra": {
    "screen": "health",
    "action": "handleDoctorExtraGet",
    "proFeature": null
  },
  "GET /api/errors": {
    "screen": "overview",
    "action": "handleErrors",
    "proFeature": null
  },
  "GET /api/fleet": {
    "screen": "overview",
    "action": "handleFleet",
    "proFeature": null
  },
  "GET /api/g6fwd": {
    "screen": "tunnels",
    "action": "handleG6Get",
    "proFeature": null
  },
  "POST /api/g6fwd": {
    "screen": "tunnels",
    "action": "handleG6Post",
    "proFeature": null
  },
  "GET /api/health": {
    "screen": "overview",
    "action": "handleHealth",
    "proFeature": null
  },
  "GET /api/history": {
    "screen": "overview",
    "action": "handleHistoryGet",
    "proFeature": null
  },
  "GET /api/jafar": {
    "screen": "tunnels",
    "action": "handleJafarGet",
    "proFeature": null
  },
  "POST /api/jafar": {
    "screen": "tunnels",
    "action": "handleJafarPost",
    "proFeature": null
  },
  "POST /api/jafar/sso": {
    "screen": "tunnels",
    "action": "handleJafarSSO",
    "proFeature": null
  },
  "POST /api/jafar/upload": {
    "screen": "tunnels",
    "action": "handleJafarUpload",
    "proFeature": null
  },
  "POST /api/jafar/xray/apply": {
    "screen": "tunnels",
    "action": "handleJafarXrayApply",
    "proFeature": null
  },
  "GET /api/license": {
    "screen": "settings",
    "action": "handleLicenseGet",
    "proFeature": null
  },
  "POST /api/license": {
    "screen": "settings",
    "action": "handleLicensePost",
    "proFeature": null
  },
  "GET /api/limits": {
    "screen": "health",
    "action": "handleLimitsGet",
    "proFeature": null
  },
  "POST /api/limits": {
    "screen": "health",
    "action": "handleLimitsPost",
    "proFeature": null
  },
  "POST /api/link-name": {
    "screen": "tunnels",
    "action": "handleLinkName",
    "proFeature": null
  },
  "GET /api/logs": {
    "screen": "settings",
    "action": "handleLogs",
    "proFeature": null
  },
  "GET /api/nodes": {
    "screen": "servers",
    "action": "handleNodesGet",
    "proFeature": null
  },
  "POST /api/nodes": {
    "screen": "servers",
    "action": "handleNodesPost",
    "proFeature": null
  },
  "GET /api/nodes/backup": {
    "screen": "servers",
    "action": "handleNodeBackupGet",
    "proFeature": null
  },
  "POST /api/password": {
    "screen": "settings",
    "action": "handlePassword",
    "proFeature": null
  },
  "GET /api/pathtest": {
    "screen": "tunnels",
    "action": "handlePathTestGet",
    "proFeature": null
  },
  "POST /api/pathtest": {
    "screen": "tunnels",
    "action": "handlePathTestPost",
    "proFeature": null
  },
  "GET /api/peers": {
    "screen": "servers",
    "action": "handlePeersGet",
    "proFeature": null
  },
  "PATCH /api/peers": {
    "screen": "servers",
    "action": "handlePeersPatch",
    "proFeature": null
  },
  "POST /api/peers": {
    "screen": "servers",
    "action": "handlePeersPost",
    "proFeature": null
  },
  "GET /api/perf": {
    "screen": "health",
    "action": "handlePerfGet",
    "proFeature": null
  },
  "POST /api/perf": {
    "screen": "health",
    "action": "handlePerfPost",
    "proFeature": null
  },
  "POST /api/proxy/probe": {
    "screen": "health",
    "action": "handleProxyProbe",
    "proFeature": null
  },
  "GET /api/releases": {
    "screen": "settings",
    "action": "handleReleases",
    "proFeature": null
  },
  "GET /api/rescue": {
    "screen": "health",
    "action": "handleRescueGet",
    "proFeature": null
  },
  "POST /api/rescue": {
    "screen": "health",
    "action": "handleRescuePost",
    "proFeature": null
  },
  "GET /api/revpath": {
    "screen": "tunnels",
    "action": "handleRevPathGet",
    "proFeature": null
  },
  "POST /api/revpath/fix": {
    "screen": "tunnels",
    "action": "handleRevPathFix",
    "proFeature": null
  },
  "GET /api/revpath/fixes": {
    "screen": "tunnels",
    "action": "handleRevPathFixes",
    "proFeature": null
  },
  "POST /api/revpath/run": {
    "screen": "tunnels",
    "action": "handleRevPathRun",
    "proFeature": null
  },
  "GET /api/selfstats": {
    "screen": "overview",
    "action": "handleSelfStats",
    "proFeature": null
  },
  "GET /api/sentinel": {
    "screen": "sentinel",
    "action": "handleSentinelGet",
    "proFeature": null
  },
  "POST /api/sentinel": {
    "screen": "sentinel",
    "action": "handleSentinelPost",
    "proFeature": null
  },
  "GET /api/session-settings": {
    "screen": "settings",
    "action": "handleSessionSettingsGet",
    "proFeature": null
  },
  "POST /api/session-settings": {
    "screen": "settings",
    "action": "handleSessionSettingsPost",
    "proFeature": null
  },
  "GET /api/setup": {
    "screen": "tunnels",
    "action": "handleSetupGet",
    "proFeature": null
  },
  "POST /api/setup": {
    "screen": "tunnels",
    "action": "handleSetupPost",
    "proFeature": null
  },
  "GET /api/setup/plan": {
    "screen": "tunnels",
    "action": "handleSetupPlan",
    "proFeature": null
  },
  "GET /api/spoof": {
    "screen": "tunnels",
    "action": "handleSpoofGet",
    "proFeature": null
  },
  "POST /api/spoof": {
    "screen": "tunnels",
    "action": "handleSpoofPost",
    "proFeature": null
  },
  "GET /api/spoof/tester": {
    "screen": "tunnels",
    "action": "handleSpoofTester",
    "proFeature": null
  },
  "POST /api/spoof/tester": {
    "screen": "tunnels",
    "action": "handleSpoofTester",
    "proFeature": null
  },
  "GET /api/sshfwd": {
    "screen": "tunnels",
    "action": "handleSSHFwdGet",
    "proFeature": null
  },
  "POST /api/sshfwd": {
    "screen": "tunnels",
    "action": "handleSSHFwdPost",
    "proFeature": "bagher"
  },
  "GET /api/status": {
    "screen": "overview",
    "action": "handleStatus",
    "proFeature": null
  },
  "GET /api/suggest": {
    "screen": "tunnels",
    "action": "handleSuggest",
    "proFeature": null
  },
  "GET /api/support": {
    "screen": "settings",
    "action": "handleSupport",
    "proFeature": null
  },
  "POST /api/support": {
    "screen": "settings",
    "action": "handleSupport",
    "proFeature": null
  },
  "GET /api/telegram-bot": {
    "screen": "settings",
    "action": "handleTGBotGet",
    "proFeature": null
  },
  "POST /api/telegram-bot": {
    "screen": "settings",
    "action": "handleTGBotPost",
    "proFeature": null
  },
  "GET /api/term/allowlist": {
    "screen": "terminal",
    "action": "handleTermAllowGet",
    "proFeature": null
  },
  "POST /api/term/allowlist": {
    "screen": "terminal",
    "action": "handleTermAllowPost",
    "proFeature": null
  },
  "POST /api/term/enable": {
    "screen": "terminal",
    "action": "handleTermEnable",
    "proFeature": null
  },
  "POST /api/term/kill": {
    "screen": "terminal",
    "action": "handleTermKill",
    "proFeature": null
  },
  "GET /api/term/status": {
    "screen": "terminal",
    "action": "handleTermStatus",
    "proFeature": null
  },
  "POST /api/term/ticket": {
    "screen": "terminal",
    "action": "handleTermTicket",
    "proFeature": null
  },
  "GET /api/term/ws": {
    "screen": "terminal",
    "action": "handleTermWS",
    "proFeature": null
  },
  "DELETE /api/tls": {
    "screen": "settings",
    "action": "handleTLSRemove",
    "proFeature": null
  },
  "GET /api/tls": {
    "screen": "settings",
    "action": "handleTLSGet",
    "proFeature": null
  },
  "POST /api/tls": {
    "screen": "settings",
    "action": "handleTLSIssue",
    "proFeature": null
  },
  "POST /api/tls/check": {
    "screen": "settings",
    "action": "handleTLSCheck",
    "proFeature": null
  },
  "POST /api/tls/custom": {
    "screen": "settings",
    "action": "handleTLSCustomPost",
    "proFeature": null
  },
  "POST /api/tls/ip": {
    "screen": "settings",
    "action": "handleTLSIPPost",
    "proFeature": null
  },
  "GET /api/tls/ip/ca": {
    "screen": "settings",
    "action": "handleTLSIPCAGet",
    "proFeature": null
  },
  "GET /api/tls/proxy-config": {
    "screen": "settings",
    "action": "handleReverseProxyConfig",
    "proFeature": null
  },
  "POST /api/tls/renew": {
    "screen": "settings",
    "action": "handleTLSRenew",
    "proFeature": null
  },
  "GET /api/traffic/usage": {
    "screen": "health",
    "action": "handleUsageGet",
    "proFeature": null
  },
  "GET /api/tunnel-health": {
    "screen": "tunnels",
    "action": "handleTunnelHealthGet",
    "proFeature": null
  },
  "POST /api/tunnel-health/run": {
    "screen": "tunnels",
    "action": "handleTunnelHealthRun",
    "proFeature": null
  },
  "GET /api/tunnel/swap": {
    "screen": "tunnels",
    "action": "handleSwapGet",
    "proFeature": null
  },
  "POST /api/tunnel/swap": {
    "screen": "tunnels",
    "action": "handleSwapPost",
    "proFeature": null
  },
  "POST /api/update": {
    "screen": "settings",
    "action": "handleUpdate",
    "proFeature": null
  },
  "GET /api/update/channel": {
    "screen": "settings",
    "action": "handleUpdateChannelGet",
    "proFeature": null
  },
  "POST /api/update/channel": {
    "screen": "settings",
    "action": "handleUpdateChannelPost",
    "proFeature": null
  },
  "POST /api/update/kind": {
    "screen": "settings",
    "action": "handleUpdateKind",
    "proFeature": null
  },
  "GET /api/update/peer": {
    "screen": "settings",
    "action": "handleUpdatePeer",
    "proFeature": null
  },
  "GET /api/update/remote": {
    "screen": "settings",
    "action": "handleRemoteUpdateGet",
    "proFeature": null
  },
  "POST /api/update/remote": {
    "screen": "settings",
    "action": "handleRemoteUpdatePost",
    "proFeature": null
  },
  "GET /api/version": {
    "screen": "overview",
    "action": "handleVersion",
    "proFeature": null
  },
  "GET /api/watchdog": {
    "screen": "health",
    "action": "handleWatchdogGet",
    "proFeature": null
  },
  "POST /api/watchdog": {
    "screen": "health",
    "action": "handleWatchdogPost",
    "proFeature": null
  },
  "GET /api/watchdog/backup-download": {
    "screen": "health",
    "action": "handleBackupDownload",
    "proFeature": null
  },
  "POST /api/watchdog/backup-download": {
    "screen": "health",
    "action": "handleBackupDownload",
    "proFeature": null
  },
  "GET /api/xray": {
    "screen": "tunnels",
    "action": "handleXrayGet",
    "proFeature": null
  },
  "POST /api/xray": {
    "screen": "tunnels",
    "action": "handleXrayPost",
    "proFeature": null
  }
};
