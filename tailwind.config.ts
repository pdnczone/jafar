import type { Config } from "tailwindcss";

const config: Config = {
  darkMode: ["class"],
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Geist Sans"', "Vazirmatn", "system-ui", "-apple-system", "sans-serif"],
        fa: ["Vazirmatn", '"Geist Sans"', "system-ui", "sans-serif"],
        mono: ['"Geist Mono"', "ui-monospace", "SFMono-Regular", "monospace"],
      },
      fontSize: {
        "2xs": ["12px", { lineHeight: "16px" }],
        xs: ["12px", { lineHeight: "16px" }],
        sm: ["13px", { lineHeight: "18px" }],
        base: ["14px", { lineHeight: "20px" }],
        md: ["16px", { lineHeight: "22px" }],
        lg: ["20px", { lineHeight: "26px" }],
        hero: ["28px", { lineHeight: "32px" }],
      },
      colors: {
        bg: "var(--bg)",
        surface: "var(--surface)",
        raised: "var(--raised)",
        border: "var(--border)",
        text: "var(--text)",
        muted: "var(--muted)",
        accent: "var(--accent)",
        "accent-text": "var(--accent-text)",
        "accent-fg": "var(--accent-fg)",
        ok: "var(--ok)",
        "ok-text": "var(--ok-text)",
        "ok-soft": "var(--ok-soft)",
        "ok-soft-text": "var(--ok-soft-text)",
        warn: "var(--warn)",
        "warn-text": "var(--warn-text)",
        fail: "var(--fail)",
        "fail-text": "var(--fail-text)",
        neutral: "var(--neutral)",
        // Compatibility aliases so legacy pages don't break during staged rollout
        background: "var(--bg)",
        foreground: "var(--text)",
        card: "var(--surface)",
        popover: "var(--surface)",
        primary: {
          DEFAULT: "var(--accent)",
          foreground: "var(--accent-fg)",
        },
        secondary: {
          DEFAULT: "var(--raised)",
          foreground: "var(--text)",
        },
        destructive: {
          DEFAULT: "var(--fail)",
          foreground: "#FFFFFF",
        },
        input: "var(--border)",
        ring: "var(--accent)",
      },
      borderRadius: {
        control: "6px",
        panel: "8px",
        lg: "8px",
        md: "6px",
        sm: "4px",
      },
      transitionDuration: {
        fast: "120ms",
        base: "160ms",
      },
    },
  },
  plugins: [require("tailwindcss-animate")],
};

export default config;
