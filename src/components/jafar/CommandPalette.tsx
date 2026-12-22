import React, { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  BookOpen,
  Copy,
  Languages,
  LayoutDashboard,
  Moon,
  Play,
  Search,
  Settings,
  SlidersHorizontal,
  Sun,
} from "lucide-react";
import { cn } from "@/lib/utils";

export type NavTab = "home" | "results" | "library" | "hashem" | "nx" | "settings";

interface CommandItem {
  id: string;
  group: "nav" | "actions";
  label: string;
  shortcut?: string;
  icon: React.ReactNode;
  onSelect: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  onNavigate: (tab: NavTab) => void;
  onStartScan: () => void;
  onToggleTheme: () => void;
  onToggleLanguage: () => void;
  onCopyTopXray?: () => void;
  theme: "dark" | "light";
}

export function CommandPalette({
  open,
  onClose,
  onNavigate,
  onStartScan,
  onToggleTheme,
  onToggleLanguage,
  onCopyTopXray,
  theme,
}: CommandPaletteProps) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const items: CommandItem[] = useMemo(() => {
    const base: CommandItem[] = [
      {
        id: "act-scan",
        group: "actions",
        label: t("command.startScan"),
        shortcut: "S",
        icon: <Play className="h-4 w-4 text-accent-text" strokeWidth={1.5} />,
        onSelect: () => {
          onStartScan();
          onClose();
        },
      },
      ...(onCopyTopXray
        ? [
            {
              id: "act-copy",
              group: "actions" as const,
              label: t("command.copyTopXray"),
              icon: <Copy className="h-4 w-4 text-muted" strokeWidth={1.5} />,
              onSelect: () => {
                onCopyTopXray();
                onClose();
              },
            },
          ]
        : []),
      {
        id: "act-theme",
        group: "actions",
        label: t("command.toggleTheme"),
        icon:
          theme === "dark" ? (
            <Sun className="h-4 w-4 text-muted" strokeWidth={1.5} />
          ) : (
            <Moon className="h-4 w-4 text-muted" strokeWidth={1.5} />
          ),
        onSelect: () => {
          onToggleTheme();
          onClose();
        },
      },
      {
        id: "act-lang",
        group: "actions",
        label: t("command.toggleLang"),
        icon: <Languages className="h-4 w-4 text-muted" strokeWidth={1.5} />,
        onSelect: () => {
          onToggleLanguage();
          onClose();
        },
      },
      {
        id: "nav-home",
        group: "nav",
        label: t("nav.home"),
        icon: <LayoutDashboard className="h-4 w-4 text-muted" strokeWidth={1.5} />,
        onSelect: () => {
          onNavigate("home");
          onClose();
        },
      },
      {
        id: "nav-results",
        group: "nav",
        label: t("nav.results"),
        icon: <SlidersHorizontal className="h-4 w-4 text-muted" strokeWidth={1.5} />,
        onSelect: () => {
          onNavigate("results");
          onClose();
        },
      },
      {
        id: "nav-library",
        group: "nav",
        label: t("nav.library"),
        icon: <BookOpen className="h-4 w-4 text-muted" strokeWidth={1.5} />,
        onSelect: () => {
          onNavigate("library");
          onClose();
        },
      },
      {
        id: "nav-settings",
        group: "nav",
        label: t("nav.settings"),
        icon: <Settings className="h-4 w-4 text-muted" strokeWidth={1.5} />,
        onSelect: () => {
          onNavigate("settings");
          onClose();
        },
      },
    ];
    return base;
  }, [t, theme, onNavigate, onStartScan, onToggleTheme, onToggleLanguage, onCopyTopXray, onClose]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter((item) => item.label.toLowerCase().includes(q));
  }, [items, query]);

  useEffect(() => {
    if (open) {
      setQuery("");
      setActiveIndex(0);
      setTimeout(() => inputRef.current?.focus(), 10);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        setActiveIndex((i) => (filtered.length ? (i + 1) % filtered.length : 0));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setActiveIndex((i) =>
          filtered.length ? (i - 1 + filtered.length) % filtered.length : 0
        );
      } else if (e.key === "Enter" && filtered[activeIndex]) {
        e.preventDefault();
        filtered[activeIndex].onSelect();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, filtered, activeIndex, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 pt-[14vh]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-[480px] overflow-hidden rounded-[8px] border border-border bg-surface">
        <div className="flex items-center gap-2 border-b border-border px-3 py-2.5">
          <Search className="h-4 w-4 text-muted" strokeWidth={1.5} />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            placeholder={t("command.placeholder")}
            className="w-full bg-transparent text-[13px] text-text placeholder:text-muted focus:outline-none"
          />
          <kbd className="rounded-[4px] border border-border bg-raised px-1.5 py-0.5 font-mono text-[11px] text-muted">
            ESC
          </kbd>
        </div>

        <div className="max-h-[320px] overflow-y-auto p-1.5">
          {filtered.length === 0 ? (
            <div className="px-3 py-6 text-center text-[13px] text-muted">
              {t("command.empty")}
            </div>
          ) : (
            filtered.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                onMouseEnter={() => setActiveIndex(idx)}
                onClick={item.onSelect}
                className={cn(
                  "flex w-full items-center justify-between rounded-[6px] px-2.5 py-2 text-start text-[13px] transition-colors duration-120",
                  idx === activeIndex
                    ? "bg-raised text-text"
                    : "text-muted hover:text-text"
                )}
              >
                <span className="flex items-center gap-2.5">
                  {item.icon}
                  <span>{item.label}</span>
                </span>
                {item.shortcut && (
                  <kbd className="rounded-[4px] border border-border bg-surface px-1.5 py-0.5 font-mono text-[11px] text-muted">
                    {item.shortcut}
                  </kbd>
                )}
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
