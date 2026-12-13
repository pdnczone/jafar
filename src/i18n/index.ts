import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import en from "./en.json";
import fa from "./fa.json";

// In the Linux server panel the "local" vantage point is the server itself,
// not the visitor's PC: relabel it so results are not misread.
const isServerPanel = import.meta.env.VITE_RUNTIME_MODE === "web";

function withServerLabels<T extends Record<string, unknown>>(
  base: T,
  labels: Record<string, Record<string, string>>
): T {
  if (!isServerPanel) return base;
  const out: Record<string, unknown> = { ...base };
  for (const [section, keys] of Object.entries(labels)) {
    out[section] = { ...(base[section] as Record<string, string>), ...keys };
  }
  return out as T;
}

const enServer = withServerLabels(en, {
  path: { yourPc: "This server" },
  home: { factLocal: "This server" },
  settings: { localMode: "Test from this server", localModeHint: "Compare this server with your Iran VPS" },
  detail: { sectionVantage: "Iran VPS vs this server", vantageLocal: "This server" },
});
const faServer = withServerLabels(fa, {
  path: { yourPc: "همین سرور" },
  home: { factLocal: "همین سرور" },
  settings: { localMode: "تست از همین سرور", localModeHint: "مقایسه این سرور با سرور ایران" },
  detail: { sectionVantage: "مقایسه سرور ایران و همین سرور", vantageLocal: "همین سرور" },
});

i18n.use(initReactI18next).init({
  resources: {
    en: { translation: enServer },
    fa: { translation: faServer },
  },
  lng: "en",
  fallbackLng: "en",
  interpolation: {
    escapeValue: false,
  },
});

export default i18n;
