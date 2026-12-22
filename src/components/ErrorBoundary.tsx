import React from "react";
import { isTauriRuntime } from "@/lib/api";
import { disconnect } from "@/lib/hashem";

interface ErrorBoundaryState {
  error: Error | null;
}

/**
 * Top-level render ErrorBoundary so an unexpected UI exception renders a
 * recoverable diagnostic card instead of leaving an empty dark window.
 */
export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  override componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error("Unhandled UI error:", error, info.componentStack);
  }

  private handleReload = () => {
    window.location.reload();
  };

  private handleDisconnectAndReload = async () => {
    try {
      await disconnect();
    } catch {
      // ignore disconnect errors during recovery
    }
    window.location.reload();
  };

  override render() {
    if (!this.state.error) {
      return this.props.children;
    }
    return (
      <div className="flex min-h-screen w-screen items-center justify-center bg-bg p-6 text-text">
        <div className="w-full max-w-[480px] rounded-[10px] border border-fail/40 bg-surface p-6 shadow-xl">
          <h1 className="text-[16px] font-semibold text-fail-text">
            Something went wrong
          </h1>
          <p className="mt-1.5 text-[13px] text-muted">
            Jafar hit an unexpected interface error. You can reload the window or reset the Hashem panel connection if needed.
          </p>
          <pre
            dir="ltr"
            className="mt-3 max-h-40 overflow-auto rounded-[6px] border border-border bg-bg p-3 font-mono text-[11.5px] text-text"
          >
            {this.state.error.message || String(this.state.error)}
          </pre>
          <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
            {isTauriRuntime() && (
              <button
                type="button"
                onClick={this.handleDisconnectAndReload}
                className="h-9 rounded-[8px] border border-fail/40 bg-fail/10 px-3.5 text-[12.5px] font-medium text-fail-text hover:bg-fail/20"
              >
                Disconnect Hashem &amp; Reload
              </button>
            )}
            <button
              type="button"
              onClick={this.handleReload}
              className="h-9 rounded-[8px] bg-accent px-4 text-[12.5px] font-semibold text-[#0B0C0E] hover:brightness-105"
            >
              Reload
            </button>
          </div>
        </div>
      </div>
    );
  }
}
